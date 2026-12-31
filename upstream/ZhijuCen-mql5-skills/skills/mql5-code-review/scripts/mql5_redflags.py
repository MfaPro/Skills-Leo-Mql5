#!/usr/bin/env python3
"""mql5_redflags.py — static red-flag scanner for MQL5 EA source.

Static-only companion of the mql5-code-review skill: flags known
anti-patterns in *.mq5 / *.mqh sources with severity levels matching
the skill's review labels (blocking / important / nit).

Usage:
    python mql5_redflags.py scan FILE.mq5 [MORE.mq5 ...] [DIR ...]
    python mql5_redflags.py scan src/ --json -o findings.json
    python mql5_redflags.py scan FILE.mq5 --market   # + Market-validation rules
    python mql5_redflags.py --list-rules

Scanning a single .mq5 automatically pulls in its project-local module
tree (`#include "..."` resolved recursively; use --no-includes to
restrict the scan to exactly the paths given). Built-in/stdlib includes
(`#include <...>`) are never followed.

Exit codes:
    0  scan completed, no blocking findings
    1  scan completed, at least one blocking finding
    2  usage or I/O error

Scanner output is evidence, not conclusions: findings need human
review (false positives happen; false negatives always do).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Iterable

SEV_BLOCKING = "blocking"
SEV_IMPORTANT = "important"
SEV_NIT = "nit"

SEV_ICON = {SEV_BLOCKING: "\U0001F534", SEV_IMPORTANT: "\U0001F7E1", SEV_NIT: "\U0001F7E2"}

MAX_FINDINGS_PER_RULE = 5

# ---------------------------------------------------------------- rules meta

RULES = {
    "no-retcode-check": (SEV_BLOCKING,
        "CTrade order call: return discarded (blocking); bool-conditioned but "
        "no ResultRetcode verification (important)",
        "Check ResultRetcode()==TRADE_RETCODE_DONE — CTrade bool true only "
        "means the request was communicated, not accepted."),
    "object-cleanup-missing": (SEV_BLOCKING,
        "Chart objects created but no OnDeinit cleanup (or cleanup without delete)",
        "Delete your objects in OnDeinit via ObjectsDeleteAll(0, prefix) or a name loop."),
    "objects-delete-all-noprefix": (SEV_BLOCKING,
        "ObjectsDeleteAll() wipes the whole chart including user objects",
        "Scope cleanup to your object-name prefix: ObjectsDeleteAll(0, PREFIX)."),
    "notify-no-throttle": (SEV_BLOCKING,
        "Alert/SendNotification/SendMail in per-tick path without visible throttle guard",
        "Edge-trigger + cooldown + daily budget before notifying (gui-ux-review §5)."),
    "trade-in-oninit": (SEV_BLOCKING,
        "Order/position call inside OnInit — no valid tick yet",
        "Wait for the first OnTick; OnInit should only configure."),
    "sleep-in-event": (SEV_IMPORTANT,
        "Sleep() inside an event handler blocks the terminal event thread",
        "Use new-bar gating / state machines instead of sleeping."),
    "print-flood": (SEV_IMPORTANT,
        "Print/PrintFormat/Comment in OnTick — journal flood, real incidents drown",
        "Gate logs to new bar or state change; add a debug input."),
    "object-create-in-ontick": (SEV_IMPORTANT,
        "Object create/delete or per-tick ObjectSet without change check",
        "Create objects once in OnInit; update properties change-driven."),
    "chartredraw-in-ontick": (SEV_IMPORTANT,
        "ChartRedraw() in OnTick forces a repaint per tick",
        "Batch object updates; one ChartRedraw(false) per batch, or timer-driven."),
    "discarded-copy-return": (SEV_IMPORTANT,
        "Copy* return value (count/-1) discarded — stale/garbage data path",
        "Compare against the exact requested count; skip trading on mismatch."),
    "handle-release-missing": (SEV_IMPORTANT,
        "Indicator handles created but IndicatorRelease never called",
        "Release every handle in OnDeinit."),
    "ontick-no-newbar-guard": (SEV_IMPORTANT,
        "Trade logic in OnTick with no new-bar gate — full logic every tick",
        "Gate bar-close logic on an iTime() compare (indicator-review)."),
    "fileopen-no-check": (SEV_IMPORTANT,
        "FileOpen used but INVALID_HANDLE never checked",
        "Check FileOpen against INVALID_HANDLE; fail loudly."),
    "webrequest-usage": (SEV_NIT,
        "WebRequest — URL whitelist + error 4014 handling reminder",
        "Off the tick path; handle 4014; parse defensively."),
    "dll-import": (SEV_NIT,
        "DLL import — permission/security review reminder",
        "Justify the binary source; refuse third-party DLLs without a reason."),
    "hardcoded-symbol": (SEV_NIT,
        "Hardcoded symbol-name literal",
        "Use _Symbol or an input parameter."),
    "double-equality": (SEV_NIT,
        "Equality comparison on a price-like variable (sentinel-zero and "
        "enum-constant comparisons exempted)",
        "Compare with a 1-point tolerance (MathAbs(a-b) <= _Point)."),
    "todo-fixme": (SEV_NIT,
        "TODO/FIXME/XXX/HACK left in source",
        "Resolve or track externally before deployment."),
    "commented-code": (SEV_NIT,
        "3+ consecutive commented-out code lines (dead code)",
        "Delete; version control remembers."),
    # -- market-validation profile (only scanned with --market) ---------
    "print-non-ascii": (SEV_BLOCKING,
        "Non-ASCII byte inside a journal/user-facing string literal "
        "(Print/PrintFormat/Comment/Alert/SendNotification/SendMail)",
        "Journal text is submission text: keep it pure ASCII (- for U+2014, "
        "Sec. for U+00A7, no emoji). The Market validator counts non-ASCII "
        "journal lines as errors."),
    "send-no-volume-guard": (SEV_BLOCKING,
        "Order-send call, but SYMBOL_VOLUME_LIMIT is never read",
        "Read SYMBOL_VOLUME_LIMIT (per-direction aggregate cap; usually 0.00 "
        "on a dev broker) and cap volume at min(SYMBOL_VOLUME_MAX, LIMIT - "
        "committed on that side), quantized down to the step — else 10034."),
    "margin-pending-type": (SEV_BLOCKING,
        "OrderCalcMargin() priced with a pending order type — it returns 0.00",
        "Pendings reserve no margin: price the market order the pending "
        "becomes, at its trigger price (ORDER_TYPE_BUY/ORDER_TYPE_SELL). "
        "Otherwise the guard never fires and the refusal (10019) arrives at "
        "trigger time."),
    "send-no-margin-check": (SEV_BLOCKING,
        "Order-send call with no usable margin guard (OrderCalcMargin / "
        "ACCOUNT_MARGIN_FREE)",
        "Check margin before every send (OrderCalcMargin or "
        "ACCOUNT_MARGIN_FREE); the validator's tiny-deposit pass answers "
        "10019 on an unguarded send."),
    "pending-op-no-freeze-check": (SEV_IMPORTANT,
        "Pending modify/delete or position modify with no "
        "SYMBOL_TRADE_FREEZE_LEVEL read",
        "Read SYMBOL_TRADE_FREEZE_LEVEL and skip a modify/cancel whose "
        "pending sits inside that absolute distance of its activation quote "
        "(10029); keep the ticket when a request is deferred."),
    "retry-log-unthrottled": (SEV_IMPORTANT,
        "Failure-path Print in OnTick/OnTimer with no once-per-ticket "
        "throttle marker",
        "Log once per ticket/order (m_loggedTicket, lastLogTicket, rateLimit): "
        "a retry loop can print >1M lines, every one error-counted."),
    "init-account-gate": (SEV_BLOCKING,
        "OnInit refuses to start (INIT_FAILED/INIT_PARAMETERS_INCORRECT) on "
        "an account/environment condition",
        "Never refuse on margin mode, trade mode, currency, leverage, "
        "MQL_TESTER or a symbol name: read, log and adapt instead. The "
        "validator runs netting, hedging and demo passes on the same .ex5."),
}

# Rule ids that only exist in the --market profile. Scanned only when the
# flag is given — never run (not even downgraded) in the default profile.
MARKET_RULES = frozenset({
    "print-non-ascii", "send-no-volume-guard", "margin-pending-type",
    "send-no-margin-check", "pending-op-no-freeze-check",
    "retry-log-unthrottled", "init-account-gate",
})

# ------------------------------------------------------------ masking

STRING_MASK_RE = re.compile(r'"(?:[^"\\]|\\.)*"')
LINE_COMMENT_RE = re.compile(r"//[^\n]*")
BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)
LITERAL_OR_COMMENT_RE = re.compile(r'"(?:[^"\\]|\\.)*"|//[^\n]*|/\*.*?\*/', re.S)

# handlers that constitute the per-tick / event hot paths
TICK_HANDLERS = ("OnTick", "OnTimer", "OnTradeTransaction", "OnChartEvent")
ALL_HANDLERS = ("OnInit", "OnDeinit", "OnTick", "OnTimer", "OnStart",
                "OnCalculate", "OnTrade", "OnTradeTransaction",
                "OnChartEvent", "OnTester", "OnTesterInit", "OnTesterPass")

HANDLER_RE = re.compile(
    r"(?:^|\n)\s*(?:void|int|double|bool|datetime|string|long)\s+"
    r"(" + "|".join(ALL_HANDLERS) + r")\s*\(")

INCLUDE_QUOTED_RE = re.compile(r'^\s*#include\s+"([^"]+)"', re.M)
TRADE_CALL_RE = re.compile(
    r"\.\s*(PositionOpen|PositionClose|PositionClosePartial|PositionCloseTicket"
    r"|PositionModify|Buy|Sell|BuyLimit|SellLimit|BuyStop|SellStop"
    r"|OrderModify|OrderDelete|OrderSend)\s*\(")

RETRECON_RE = re.compile(r"ResultRetcode|ResultOrder|ResultDeal")
GUARD_RE = re.compile(
    r"IsNewBar|isNewBar|lastBarTime|m_lastBar|prevBar|iTime\s*\("
    r"|AllowNotify|m_lastNotify|cooldown|Cooldown|throttle|Throttle"
    r"|notifyBudget|NewSignal|lastSignal", re.I)

COPY_FN_RE = re.compile(
    r"^\s*(CopyBuffer|CopyRates|CopyTime|CopyOpen|CopyHigh|CopyLow|CopyClose"
    r"|CopyTickVolume|CopyRealVolume|CopyTicks|CopyTicksRange)\s*\(")

INDICATOR_CREATE_RE = re.compile(
    r"\b(iMA|iRSI|iMACD|iADX|iATR|iBands|iCustom|iCCI|iMomentum|iOsMA"
    r"|iStochastic|iWPR|iDeMarker|iForce|iVolumes|iBullsPower|iBearsPower"
    r"|Ichimoku|iSAR|iEnvelopes|iAlligator|iFractals|iRVI|iStdDev)\s*\(")

NOTIFY_RE = re.compile(r"\b(Alert|SendNotification|SendMail|SendAppMessage)\s*\(")
SLEEP_RE = re.compile(r"\bSleep\s*\(")
PRINT_RE = re.compile(r"\b(Print|PrintFormat|Comment)\s*\(")
OBJECT_ANY_RE = re.compile(r"\b(ObjectCreate|ObjectSet\w+|ObjectDelete\w*)\s*\(")
OBJECT_CREATE_RE = re.compile(r"\b(ObjectCreate|ObjectsDeleteAll)\s*\(")
CHARTREDRAW_RE = re.compile(r"\bChartRedraw\s*\(")
OBJDELALL_RE = re.compile(r"\bObjectsDeleteAll\s*\(([^)]*)\)")
FILEOPEN_RE = re.compile(r"\bFileOpen\s*\(")
WEBREQUEST_RE = re.compile(r"\bWebRequest\s*\(")
DLL_IMPORT_RE = re.compile(r'^\s*#import\s+"[^"<]+\.dll"', re.I | re.M)
SYMBOL_RE = re.compile(
    r'"((?:XAUUSD|XAGUSD|EURUSD|GBPUSD|USDJPY|USDCAD|AUDUSD|NZDUSD|USDCHF'
    r"|EURJPY|GBPJPY|EURGBP|DE30|DAX30|US30|NAS100|SPX500|UK100|WTI|BRENT)"
    r'[A-Za-z0-9._]*)"', re.I)
DOUBLE_EQ_RE = re.compile(
    r"\b(bid|ask|price|entry|openPrice|closePrice|slPrice|tpPrice|sl|tp|atr"
    r"|rsi|mid|spread)\d*\s*(?<![=!<>])==(?!=)")
# exemptions for double-equality: sentinel-zero checks (sl == 0) and
# enum-constant comparisons (entry == DEAL_ENTRY_OUT — an enum named like
# a price variable)
DOUBLE_EQ_EXEMPT_RE = re.compile(r"==\s*(?:0(?:\.0+)?\b|[A-Z][A-Z0-9_]{2,}\b)")
PRINT_FAILCONTEXT_RE = re.compile(
    r"ResultRetcode|GetLastError|ResultOrder|ResultDeal|failed|\berror\b",
    re.I)
TODO_RE = re.compile(r"//.*\b(TODO|FIXME|XXX|HACK)\b")
COMMENTED_CODE_RE = re.compile(r"^\s*//(?!\s*[+|\-]|\s*$)(.*[;{}].*)$")

# ------------------------------------------------- market-profile patterns
# Journal/user-facing output whose literal text becomes a submission artifact.
JOURNAL_CALL_RE = re.compile(
    r"\b(Print|PrintFormat|Comment|Alert|SendNotification|SendMail)\s*\(")
RETRY_LOG_RE = re.compile(r"\b(Print|PrintFormat)\s*\(")
PROPERTY_DESC_RE = re.compile(r'#property\s+description\s+"(.*?)"', re.S)
# Order-send entry points: free OrderSend() and CTrade methods.
SEND_CALL_RE = re.compile(
    r"\bOrderSend\s*\(|\.\s*(?:Buy|Sell|BuyLimit|SellLimit|BuyStop|SellStop"
    r"|PositionOpen|OrderSend)\s*\(")
MARGIN_CALL_RE = re.compile(r"\bOrderCalcMargin\s*\(")
PENDING_MARGIN_TYPE_RE = re.compile(
    r"ORDER_TYPE_(?:BUY|SELL)_(?:STOP|LIMIT)(?:_LIMIT)?")
PENDING_OP_RE = re.compile(
    r"\bOrderModify\s*\(|\bOrderDelete\s*\("
    r"|\.\s*(?:PositionModify|OrderModify|OrderDelete)\s*\(")
FREEZE_LEVEL_RE = re.compile(r"\bSYMBOL_TRADE_FREEZE_LEVEL\b")
# A call into the market-guards.mqh API is direct evidence of a guard even
# when the header is included with <> (stdlib style, not followed by the
# include walker). GuardOrder bundles volume/margin/stops/freeze/session.
GUARD_VOLUME_RE = re.compile(r"GuardVolumeLimit\s*\(|GuardOrder\s*\(")
GUARD_MARGIN_RE = re.compile(r"GuardMoney\s*\(|GuardOrder\s*\(")
GUARD_FREEZE_RE = re.compile(r"GuardFreeze(?:Ticket)?\s*\(")
# refusal/failure context that makes a per-tick log line a validator error
RETRY_CONTEXT_RE = re.compile(
    r"ResultRetcode|retcode|failed|error|10019|10029|10034", re.I)
THROTTLE_MARKER_RE = re.compile(
    r"m_loggedTicket|loggedTicket|lastLogTicket|oncePer|PrintOnce|m_lastLog"
    r"|rateLimit|LogOnce", re.I)
ACCOUNT_GATE_RE = re.compile(
    r"\b(?:ACCOUNT_MARGIN_MODE|ACCOUNT_TRADE_MODE|ACCOUNT_CURRENCY"
    r"|ACCOUNT_LEVERAGE|ACCOUNT_TRADE_ALLOWED|ACCOUNT_TRADE_EXPERT)\b"
    r"|\bMQL_TESTER\b")
SYMBOL_GATE_RE = re.compile(
    r'(?:Symbol\s*\(\s*\)|_Symbol)\s*[=!]=\s*"'
    r"|String(?:Find|Substr)\s*\(\s*(?:Symbol\s*\(\s*\)|_Symbol)")
INIT_REFUSAL_RE = re.compile(r"\bINIT_FAILED\b|\bINIT_PARAMETERS_INCORRECT\b")
# if(...) conditions, multi-line tolerant; greedy up to the last ')' before
# a statement/block boundary so nested calls stay inside the capture
IF_COND_RE = re.compile(r"\bif\s*\(([^;{]*)\)", re.S)


def resolve_include(inc: str, including_file: Path) -> Path | None:
    """Resolve a quoted #include target: relative to the including file
    first (MQL5 semantics), then to the cwd. Backslashes normalized."""
    inc_path = Path(inc.replace("\\", "/"))
    for base in (including_file.parent, Path.cwd()):
        candidate = base / inc_path
        if candidate.is_file():
            return candidate.resolve()
    return None


@dataclass
class Finding:
    file: str
    line: int
    rule: str
    severity: str
    message: str
    code: str = ""


@dataclass
class RuleCount:
    count: int = 0
    suppressed: int = 0


def mask_code(text: str) -> str:
    """Blank comments and string contents, preserving offsets/newlines."""
    def keep_str(m: re.Match) -> str:
        s = m.group(0)
        return s[0] + "x" * (len(s) - 2) + s[-1]
    text = STRING_MASK_RE.sub(keep_str, text)
    text = BLOCK_COMMENT_RE.sub(lambda m: re.sub(r"[^\n]", " ", m.group(0)), text)
    text = LINE_COMMENT_RE.sub(lambda m: " " * len(m.group(0)), text)
    return text


def mask_comments(text: str) -> str:
    """Blank comments only; string literals stay verbatim (market profile
    inspects literal bytes, so it needs a comment-free but unmasked view)."""
    def repl(m: re.Match) -> str:
        s = m.group(0)
        return s if s.startswith('"') else re.sub(r"[^\n]", " ", s)
    return LITERAL_OR_COMMENT_RE.sub(repl, text)


def handler_ranges(text: str) -> dict[str, tuple[int, int]]:
    """Handler name -> (start_line, end_line) 1-based, inclusive."""
    ranges: dict[str, tuple[int, int]] = {}
    for m in HANDLER_RE.finditer(text):
        name = m.group(1)
        if name in ranges:      # first occurrence only (redefinitions rare)
            continue
        brace = text.find("{", m.end() - 1)
        if brace < 0:
            continue
        depth = 0
        end = -1
        for i in range(brace, len(text)):
            c = text[i]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    end = i
                    break
        if end < 0:
            continue
        start_line = text.count("\n", 0, m.start()) + 1
        end_line = text.count("\n", 0, end) + 1
        ranges[name] = (start_line, end_line)
    return ranges


class ScanState:
    def __init__(self, path: Path):
        self.path = path
        self.raw = path.read_text(encoding="utf-8", errors="replace")
        self.raw_lines = self.raw.splitlines()
        self.code = mask_code(self.raw)
        self.code_lines = self.code.splitlines()
        self.handlers = handler_ranges(self.code)
        self.findings: list[Finding] = []
        self.counts: dict[str, RuleCount] = {r: RuleCount() for r in RULES}

    # -- helpers -------------------------------------------------------
    def add(self, rule: str, line: int, message: str = "", code: str = "",
            severity: str | None = None):
        self.counts[rule].count += 1
        if self.counts[rule].count > MAX_FINDINGS_PER_RULE:
            self.counts[rule].suppressed += 1
            return
        sev = severity or RULES[rule][0]
        if not message:
            message = RULES[rule][1]
        snippet = code.strip()[:100] if code else \
            (self.raw_lines[line - 1].strip()[:100] if 0 < line <= len(self.raw_lines) else "")
        self.findings.append(Finding(str(self.path), line, rule, sev, message, snippet))

    def handler_of(self, line: int) -> str | None:
        for name, (s, e) in self.handlers.items():
            if s <= line <= e:
                return name
        return None

    def handler_lines(self, name: str) -> list[int]:
        if name not in self.handlers:
            return []
        s, e = self.handlers[name]
        return list(range(s, e + 1))


def scan_file(path: Path, market: bool = False,
              guard_text: str | None = None,
              cleanup_text: str | None = None) -> ScanState:
    st = ScanState(path)
    code_lines = st.code_lines

    # ---- file-level rules ----
    if DLL_IMPORT_RE.search(st.raw):
        m = DLL_IMPORT_RE.search(st.raw)
        st.add("dll-import", st.raw.count("\n", 0, m.start()) + 1)

    for m in SYMBOL_RE.finditer(st.raw):
        st.add("hardcoded-symbol", st.raw.count("\n", 0, m.start()) + 1,
               f"symbol literal {m.group(0)}")

    for i, line in enumerate(code_lines, 1):
        if DOUBLE_EQ_RE.search(line) and not DOUBLE_EQ_EXEMPT_RE.search(line):
            st.add("double-equality", i)

    for i, line in enumerate(st.raw_lines, 1):
        if TODO_RE.search(line):
            st.add("todo-fixme", i)

    # commented-out code blocks (3+ consecutive code-ish comment lines)
    run_start = None
    run_len = 0
    for i, line in enumerate(st.raw_lines, 1):
        if COMMENTED_CODE_RE.match(line):
            if run_start is None:
                run_start, run_len = i, 1
            else:
                run_len += 1
        else:
            if run_start is not None and run_len >= 3:
                st.add("commented-code", run_start,
                       f"{run_len} consecutive commented-out code lines")
            run_start, run_len = None, 0
    if run_start is not None and run_len >= 3:
        st.add("commented-code", run_start,
               f"{run_len} consecutive commented-out code lines")

    # ---- trade call rules ----
    # Calibration notes (from a real-world EA review, 6 FP / 5 TP on the
    # first run):
    #  - retcode check can legitimately live at the end of an if/else-if
    #    dispatch chain (up to ~24 lines below the call) — widen the window
    #    for calls whose return is consumed (assigned / conditioned);
    #  - a bool-conditioned call without retcode verification is still a gap
    #    (CTrade bool true = communicated, not accepted) but not blocking;
    #  - a discarded return stays blocking (silent failure path).
    trade_lines = [i for i, l in enumerate(code_lines, 1) if TRADE_CALL_RE.search(l)]
    for ln in trade_lines:
        if st.handler_of(ln) == "OnInit":
            st.add("trade-in-oninit", ln)
        line = code_lines[ln - 1]
        stripped = line.strip()
        fn = TRADE_CALL_RE.search(line).group(1)
        prefix = line.split(fn)[0]
        assigned = "=" in prefix and not prefix.strip().startswith("if")
        in_if = bool(re.match(r"^if\s*\(", stripped))
        if not (assigned or in_if) and ln >= 2:
            prev = code_lines[ln - 2].strip()
            in_if = prev.endswith(("if (", "if("))
        window = code_lines[ln - 1: ln + 23]      # 24 lines ahead
        if any(RETRECON_RE.search(l) for l in window[:8]):
            continue                              # retcode verified close by
        if (assigned or in_if) and any(RETRECON_RE.search(l) for l in window[8:]):
            continue                              # verified after dispatch chain
        if assigned or in_if:
            st.add("no-retcode-check", ln,
                   f"{fn} result is {'conditioned' if in_if else 'assigned'}, but "
                   "no ResultRetcode verification — CTrade bool true only means "
                   "the request was communicated",
                   severity=SEV_IMPORTANT)
        else:
            st.add("no-retcode-check", ln,
                   f"{fn} return value discarded — no retcode or failure handling")

    # ---- OnTick / event-handler rules ----
    for h in TICK_HANDLERS:
        hlines = st.handler_lines(h)
        if not hlines:
            continue
        body = [code_lines[i - 1] for i in hlines if i <= len(code_lines)]
        for ln in hlines:
            if ln > len(code_lines):
                break
            line = code_lines[ln - 1]
            if SLEEP_RE.search(line):
                st.add("sleep-in-event", ln, f"Sleep() in {h}")
            if h == "OnTick" and PRINT_RE.search(line):
                # failure-path logs (retcode/error context) are mandated by
                # the skill's diagnosability rules — exempt them
                ctx = " ".join(code_lines[max(0, ln - 4):ln]) + " " + st.raw_lines[ln - 1]
                if not PRINT_FAILCONTEXT_RE.search(ctx):
                    st.add("print-flood", ln, "per-tick Print/PrintFormat/Comment")
            if h == "OnTick" and OBJECT_CREATE_RE.search(line):
                st.add("object-create-in-ontick", ln, f"object create/delete in {h}")
            if h == "OnTick" and CHARTREDRAW_RE.search(line):
                st.add("chartredraw-in-ontick", ln, f"ChartRedraw() in {h}")
            nm = NOTIFY_RE.search(line)
            if nm and h in ("OnTick", "OnTimer", "OnTradeTransaction"):
                has_guard = any(GUARD_RE.search(b) for b in body)
                if has_guard:
                    st.add("notify-no-throttle", ln,
                           f"{nm.group(1)} in {h}: guard tokens present — verify "
                           "edge+cooldown+budget (downgrade to important if verified)",
                           severity=SEV_IMPORTANT)
                else:
                    st.add("notify-no-throttle", ln,
                           f"{nm.group(1)} in {h} with no visible throttle guard")
        # new-bar gate for trade logic
        if h == "OnTick" and any(TRADE_CALL_RE.search(b) for b in body):
            if not any(GUARD_RE.search(b) for b in body):
                start = st.handlers["OnTick"][0]
                st.add("ontick-no-newbar-guard", start,
                       "trade calls in OnTick, no new-bar/state gate visible")

    # ---- object cleanup rules ----
    if OBJECT_ANY_RE.search(st.code):
        if "OnDeinit" not in st.handlers:
            # A module may own the creates while the program file (or a
            # sibling module) owns OnDeinit and the deletes. When the
            # caller supplies the include closure, accept that split.
            closure = cleanup_text if cleanup_text is not None else (guard_text or "")
            closure_cleans = (re.search(r"\bOnDeinit\b", closure) is not None
                              and re.search(r"ObjectsDeleteAll|ObjectDelete",
                                            closure) is not None)
            if not closure_cleans:
                m = OBJECT_ANY_RE.search(st.code)
                st.add("object-cleanup-missing",
                       st.code.count("\n", 0, m.start()) + 1,
                       "objects created, no OnDeinit handler at all")
        else:
            deinit_body = "\n".join(code_lines[i - 1] for i in st.handler_lines("OnDeinit"))
            if not re.search(r"ObjectsDeleteAll|ObjectDelete", deinit_body):
                st.add("object-cleanup-missing", st.handlers["OnDeinit"][0],
                       "OnDeinit exists but deletes no objects")

    for m in OBJDELALL_RE.finditer(st.code):
        args = m.group(1).strip()
        line = st.code.count("\n", 0, m.start()) + 1
        if "," not in args:
            st.add("objects-delete-all-noprefix", line,
                   "ObjectsDeleteAll with a single argument wipes the whole chart")
        else:
            prefix = args.split(",", 1)[1].strip()
            if prefix in ('""', "''"):
                st.add("objects-delete-all-noprefix", line,
                       "ObjectsDeleteAll with an empty prefix wipes the whole chart")

    # ---- copy-return rules ----
    for i, line in enumerate(code_lines, 1):
        m = COPY_FN_RE.match(line)
        if not m:
            continue
        if "=" in line.split(m.group(1))[0]:
            continue                     # assigned to something
        prev = code_lines[i - 2] if i >= 2 else ""
        if prev.rstrip().endswith(("if (", "if(", "&&", "||", ",")):
            continue                     # part of a condition
        st.add("discarded-copy-return", i, f"{m.group(1)}() return value discarded")

    # ---- handle release ----
    if INDICATOR_CREATE_RE.search(st.code) and "IndicatorRelease" not in st.code:
        m = INDICATOR_CREATE_RE.search(st.code)
        st.add("handle-release-missing", st.code.count("\n", 0, m.start()) + 1,
               "indicator handle created, IndicatorRelease never used")

    # ---- file I/O ----
    if FILEOPEN_RE.search(st.code) and "INVALID_HANDLE" not in st.code:
        m = FILEOPEN_RE.search(st.code)
        st.add("fileopen-no-check", st.code.count("\n", 0, m.start()) + 1)

    # ---- web request ----
    for m in WEBREQUEST_RE.finditer(st.raw):
        st.add("webrequest-usage", st.raw.count("\n", 0, m.start()) + 1)

    if market:
        scan_market(st, guard_text=guard_text)

    return st


def scan_market(st: ScanState, guard_text: str | None = None) -> None:
    """Market-validation profile (runs only with --market).

    Each rule encodes a refusal class the MQL5 Market validator's tester
    passes produce on the same .ex5: 10034 volume limit, 10019 no money,
    10029 frozen, non-ASCII journal lines, and a start-up refusal that
    depends on the account/environment. See
    skills/mql5/references/quick-ref-market-validation.md.
    """
    code_lines = st.code_lines
    raw_lines = st.raw_lines
    uncommented_text = mask_comments(st.raw)
    uncommented = uncommented_text.splitlines()
    # Guard presence may live in a quoted header (market-guards.mqh): the
    # caller supplies the masked union of this file and its include closure.
    guard = st.code if guard_text is None else guard_text

    # ---- print-non-ascii ----
    # Literal bytes only: a trailing comment or an escape (\u2014) is ASCII
    # source and must not fire.
    for i, line in enumerate(code_lines, 1):
        if not JOURNAL_CALL_RE.search(line):
            continue
        raw_line = uncommented[i - 1] if i <= len(uncommented) else ""
        if any(ch >= "\x80"
               for m in STRING_MASK_RE.finditer(raw_line) for ch in m.group(0)):
            st.add("print-non-ascii", i,
                   "non-ASCII byte inside a journal/user-facing string literal "
                   "— the Market validator counts non-ASCII journal lines as "
                   "errors")
    for m in PROPERTY_DESC_RE.finditer(uncommented_text):
        if any(ch >= "\x80" for ch in m.group(1)):
            st.add("print-non-ascii",
                   uncommented_text.count("\n", 0, m.start()) + 1,
                   "#property description contains non-ASCII text — it is "
                   "part of the submitted product page/journal")

    # ---- send-site guards ----
    send_lines = [i for i, l in enumerate(code_lines, 1) if SEND_CALL_RE.search(l)]
    if send_lines:
        first = send_lines[0]
        if ("SYMBOL_VOLUME_LIMIT" not in guard
                and not GUARD_VOLUME_RE.search(guard)):
            st.add("send-no-volume-guard", first,
                   "order-send call but SYMBOL_VOLUME_LIMIT is never read — it "
                   "is the per-direction aggregate cap and is usually 0.00 on a "
                   "dev broker, so the local run cannot see it")
        if not _has_margin_guard(guard):
            st.add("send-no-margin-check", first,
                   "order-send call with no usable margin guard — neither "
                   "OrderCalcMargin (for the type that will execute) nor "
                   "ACCOUNT_MARGIN_FREE is used; the validator's tiny-deposit "
                   "pass refuses the request (10019)")

    # ---- margin priced with a pending type ----
    for m in MARGIN_CALL_RE.finditer(st.code):
        args = _call_args(st.code, m.end() - 1)
        tm = PENDING_MARGIN_TYPE_RE.search(args)
        if tm:
            st.add("margin-pending-type", st.code.count("\n", 0, m.start()) + 1,
                   f"OrderCalcMargin() called with {tm.group(0)} — a pending "
                   "order reserves no margin, so the call returns 0.00 and the "
                   "guard silently never fires; price the market order it "
                   "becomes at the trigger price")

    # ---- freeze guard for pending/position modifications ----
    pending_lines = [i for i, l in enumerate(code_lines, 1)
                     if PENDING_OP_RE.search(l)]
    if (pending_lines and not FREEZE_LEVEL_RE.search(guard)
            and not GUARD_FREEZE_RE.search(guard)):
        st.add("pending-op-no-freeze-check", pending_lines[0],
               "pending/position modify or delete with no "
               "SYMBOL_TRADE_FREEZE_LEVEL read — a ticket inside the freeze "
               "distance answers 10029")

    # ---- unthrottled failure logging in the per-tick path ----
    for h in ("OnTick", "OnTimer"):
        hlines = [i for i in st.handler_lines(h) if i <= len(code_lines)]
        if not hlines:
            continue
        body = "\n".join(code_lines[i - 1] for i in hlines)
        if THROTTLE_MARKER_RE.search(body):
            continue
        for ln in hlines:
            if not RETRY_LOG_RE.search(code_lines[ln - 1]):
                continue
            ctx = " ".join(raw_lines[max(0, ln - 4):ln])
            if RETRY_CONTEXT_RE.search(ctx):
                st.add("retry-log-unthrottled", ln,
                       f"{h}: failure-path Print with no once-per-ticket "
                       "throttle marker in the handler body")

    # ---- account/environment start-up gate ----
    # Calibration: gate tokens are read from the *conditions* of the OnInit
    # body, not from any line of it — otherwise a benign `g_tester =
    # MQLInfoInteger(MQL_TESTER)` or a margin-mode log line would flag the
    # legitimate input-validation refusals next to it. A gate carried in a
    # variable set up outside the condition is a known false negative.
    if "OnInit" in st.handlers:
        hlines = [i for i in st.handler_lines("OnInit") if i <= len(code_lines)]
        refusals = [i for i in hlines if INIT_REFUSAL_RE.search(code_lines[i - 1])]
        if refusals:
            body = "\n".join(code_lines[i - 1] for i in hlines)
            conds = " ".join(m.group(1) for m in IF_COND_RE.finditer(body))
            gate = ACCOUNT_GATE_RE.search(conds) or SYMBOL_GATE_RE.search(conds)
            if gate:
                tok = INIT_REFUSAL_RE.search(code_lines[refusals[0] - 1]).group(0)
                st.add("init-account-gate", refusals[0],
                       f"OnInit returns {tok} on an account/environment "
                       f"condition ({gate.group(0)}) — the validator runs "
                       "netting, hedging and demo passes on the same .ex5; "
                       "read, log and adapt instead of refusing")


def _call_args(code: str, open_paren: int) -> str:
    """Argument text of the call whose '(' is at open_paren (balanced)."""
    depth = 0
    for i in range(open_paren, len(code)):
        c = code[i]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return code[open_paren:i + 1]
    return code[open_paren:]


def _has_margin_guard(code: str) -> bool:
    """True when the file holds a margin guard that can actually fire.

    A pending-type OrderCalcMargin() is not a guard — it returns 0.00, so the
    caller always passes; ACCOUNT_MARGIN_FREE always counts.
    """
    if "ACCOUNT_MARGIN_FREE" in code or GUARD_MARGIN_RE.search(code):
        return True
    for m in MARGIN_CALL_RE.finditer(code):
        if not PENDING_MARGIN_TYPE_RE.search(_call_args(code, m.end() - 1)):
            return True
    return False


# ---------------------------------------------------------------- output

def render_text(states: Iterable[ScanState], market: bool = False) -> str:
    out: list[str] = []
    total = {SEV_BLOCKING: 0, SEV_IMPORTANT: 0, SEV_NIT: 0}
    for st in states:
        n = len(st.findings)
        by = {s: sum(1 for f in st.findings if f.severity == s) for s in total}
        for s in total:
            total[s] += by[s]
        profile = "  [market]" if market else ""
        out.append(f"== {st.path}  ({n} findings: "
                   f"{by[SEV_BLOCKING]} blocking, {by[SEV_IMPORTANT]} important, "
                   f"{by[SEV_NIT]} nit){profile}")
        for f in sorted(st.findings, key=lambda f: (f.line, f.rule)):
            out.append(f"  {SEV_ICON[f.severity]} [{f.severity}] {f.rule}  "
                       f"{st.path.name}:{f.line}")
            out.append(f"      {f.message}")
            if f.code:
                out.append(f"      > {f.code}")
        for rule, rc in sorted(st.counts.items()):
            if rc.suppressed:
                out.append(f"  … {rule}: {rc.suppressed} more finding(s) suppressed "
                           f"(cap {MAX_FINDINGS_PER_RULE}/rule)")
        out.append("")
    summary = (f"summary: {sum(len(s.findings) for s in states)} findings "
               f"(after per-rule cap) — {total[SEV_BLOCKING]} blocking, "
               f"{total[SEV_IMPORTANT]} important, {total[SEV_NIT]} nit")
    if market:
        summary += "  [profile: market]"
    out.append(summary)
    return "\n".join(out)


def render_json(states: Iterable[ScanState], market: bool = False) -> str:
    payload = {
        "tool": "mql5_redflags",
        "profile": "market" if market else "default",
        "files": [],
        "summary": {SEV_BLOCKING: 0, SEV_IMPORTANT: 0, SEV_NIT: 0},
    }
    for st in states:
        payload["files"].append({
            "file": str(st.path),
            "findings": [asdict(f) for f in st.findings],
            "suppressed": {r: rc.suppressed for r, rc in st.counts.items() if rc.suppressed},
        })
        for f in st.findings:
            payload["summary"][f.severity] += 1
    return json.dumps(payload, indent=2)


def list_rules() -> str:
    out = ["mql5_redflags rules:", ""]
    for rid, (sev, desc, fix) in RULES.items():
        label = rid + ("  [market]" if rid in MARKET_RULES else "")
        out.append(f"  {SEV_ICON[sev]} [{sev:>9}] {label:<37} {desc}")
        out.append(f"      fix: {fix}")
    out += ["", "market-only rules: enable with --market"]
    return "\n".join(out)


def include_closure(path: Path) -> list[Path]:
    """Files in `path` + its transitive QUOTED include tree (project-local)."""
    out: list[Path] = []
    seen: set[Path] = set()
    stack = [path]
    while stack:
        cur = stack.pop()
        rp = cur.resolve()
        if rp in seen:
            continue
        seen.add(rp)
        out.append(rp)
        if cur.suffix.lower() not in (".mq5", ".mqh"):
            continue
        try:
            text = cur.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for m in INCLUDE_QUOTED_RE.finditer(text):
            target = resolve_include(m.group(1), cur)
            if target is not None:
                stack.append(target)
    return out


def collect_files(args_paths: list[str], follow_includes: bool = True) -> list[Path]:
    """Expand CLI paths into the scan set.

    Directories contribute every *.mq5/*.mqh below them (rglob).
    Files are scanned directly, and — when follow_includes is True —
    their QUOTED includes (`#include "..."`, project-local by MQL5
    convention) are resolved and pulled in recursively, so scanning a
    single .mq5 covers its whole module tree. Angle-bracket includes
    (`#include <Trade\\Trade.mqh>` — stdlib) are NOT followed.
    """
    files: list[Path] = []
    seen: set[Path] = set()

    def add(p: Path):
        rp = p.resolve()
        if rp in seen:
            return
        seen.add(rp)
        files.append(rp)
        if not follow_includes or p.suffix.lower() not in (".mq5", ".mqh"):
            return
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return
        for m in INCLUDE_QUOTED_RE.finditer(text):
            target = resolve_include(m.group(1), p)
            if target is None:
                # not a finding: the file may legitimately live in the
                # MQL5 tree; note it so coverage gaps stay visible
                print(f"note: unresolved #include \"{m.group(1)}\" in {p}",
                      file=sys.stderr)
                continue
            add(target)

    for p in args_paths:
        path = Path(p)
        if path.is_dir():
            for f in sorted(path.rglob("*.mq5")):
                add(f)
            for f in sorted(path.rglob("*.mqh")):
                add(f)
        elif path.is_file():
            add(path)
        else:
            print(f"error: no such file or directory: {p}", file=sys.stderr)
            sys.exit(2)
    return files


def main(argv: list[str]) -> int:
    if len(argv) == 1 and argv[0] in ("--list-rules", "list-rules", "rules"):
        print(list_rules())
        return 0

    ap = argparse.ArgumentParser(prog="mql5_redflags.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["scan"], help="scan — scan files/dirs")
    ap.add_argument("paths", nargs="+", help=".mq5/.mqh files or directories")
    ap.add_argument("--json", action="store_true", help="emit JSON")
    ap.add_argument("-o", "--output", metavar="FILE", help="write output to FILE")
    ap.add_argument("--no-includes", action="store_true",
                    help="do not follow quoted #include directives")
    ap.add_argument("--market", action="store_true",
                    help="enable Market-validation rules (pre-upload profile)")
    args = ap.parse_args(argv)

    files = collect_files(args.paths, follow_includes=not args.no_includes)
    if not files:
        print("error: no .mq5/.mqh files found", file=sys.stderr)
        return 2

    mask_cache: dict[Path, str] = {}

    def masked(p: Path) -> str:
        if p not in mask_cache:
            try:
                mask_cache[p] = mask_code(p.read_text(encoding="utf-8",
                                                       errors="replace"))
            except OSError:
                mask_cache[p] = ""
        return mask_cache[p]

    # Cleanup ownership may sit in a file that includes the module (the
    # program's OnDeinit calling a class Destroy), which the downward
    # include closure cannot see: use the whole scan set for that check.
    cleanup_text = "\n".join(masked(p) for p in files)

    states = []
    for f in files:
        guard_text = "\n".join(masked(p) for p in include_closure(f))
        states.append(scan_file(f, market=args.market, guard_text=guard_text,
                                cleanup_text=cleanup_text))
    text = (render_json(states, market=args.market) if args.json
            else render_text(states, market=args.market))
    if args.output:
        Path(args.output).write_text(text + "\n", encoding="utf-8")
        print(f"written: {args.output}")
    else:
        print(text)

    blocking = sum(1 for st in states for f in st.findings if f.severity == SEV_BLOCKING)
    return 1 if blocking else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
