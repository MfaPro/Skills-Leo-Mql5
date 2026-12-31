# Quick Ref — MQL5 Market Validation (pre-upload gate)

Companion to `SKILL.md` §8 (Common Pitfalls). Everything here answers one
question: **what will the Market validator refuse, and what must the EA
check before it sends the request?**

Related:
- `assets/templates/market-guards.mqh` — one function per check, ASCII reason
  string, `CDeferredRequest` for keep-first-ticket retries.
- `assets/templates/MarketSpecProbe.mq5` — dumps every symbol property the
  guards read, plus `OrderCalcMargin` for market vs pending types.
- `assets/tester/validator-passes/` — the four-pass replay matrix as INIs.
- `../../mql5-code-review/scripts/mql5_redflags.py scan FILE --market` — static
  pre-upload scan (the same rules, checked before uploading).

Sources: [The checks a trading robot must pass before publication](https://www.mql5.com/en/articles/2555)
and [How to publish a product on the Market](https://www.mql5.com/en/articles/385).
Field evidence: three uploads of one production EA (reports A/B/C), 2026-12.

## 1. What "Validation completed with errors" actually counts

- It counts **journal lines at error severity produced by the tester passes**,
  not compiler warnings. A missed `ResultRetcode()` that prints a line is
  enough; a strategic skip that prints nothing costs nothing.
- **A request the server refuses is journalled by the tester, not by the EA.**
  The EA does not have to log anything for the line to appear.
- Every pass is a **different environment**: symbol, timeframe, deposit,
  leverage, netting/hedging, execution delay. The `.ex5` is judged on all of
  them, not on the one account the developer tested.
- One pass deliberately uses a **tiny deposit** (observed: 1.00 USD) whose only
  job is to reveal orders the account cannot afford.
- `there are no trading operations` is not an error by itself, but a pass with
  no deals is worth reading: in report C it was the symptom (no margin), not
  the cause.
- The validator runs on **MetaQuotes-Demo quotes** and takes about ten minutes;
  a local run on another broker is a different environment, not a rehearsal.
- The journal is therefore a **submission artifact**. Text, volume and encoding
  of every `Print` matter as much as the trade logic (§4).

Upload history of the reference EA (each upload re-rolls the matrix):

| report | passes | errors | class |
| --- | --- | ---: | --- |
| A | EURUSD H1 netting, 105 trades | 14 | 10 freeze-distance cancels + 4 non-ASCII journal lines |
| B | EURUSD H1 125, XAUUSD D1 209, GBPUSD M30 117 | 21 | volume limit on GBPUSD M30 |
| C | EURUSD H1 139, XAUUSD D1 244, GBPUSD M30 212, EURUSD M1 0 | 3 | margin on the 1.00 USD pass |

The checks the validator automates are exactly the article's list: insufficient
funds, invalid volumes, pending-order count, **per-symbol aggregate lot limit**,
stops level, freeze level, insufficient quote history, array out of range, zero
divide, modify-without-change, import of compiled files/DLL, `iCustom()` misuse,
invalid function parameters, access violation, CPU/memory consumption.

## 2. Retcode to pre-send guard

| retcode | journal string | what the EA did | pre-send guard | `market-guards.mqh` |
| ---: | --- | --- | --- | --- |
| 10014 | `[Invalid volume]` | wrong value in the volume slot (e.g. a symbol string in `CTrade::Buy(volume, symbol)` — compiles cleanly) | volume is positive, on the step, within `[MIN, MAX]` | `GuardVolumeValue` |
| 10015 | `[Invalid price]` | price moved between decision and execution under `ExecutionMode=500`; **not a source defect** | none (see §10) | — |
| 10016 | `[Invalid stops]` | SL/TP inside `SYMBOL_TRADE_STOPS_LEVEL` from entry/activation price | distance >= stops level, measured from the price the order closes at | `GuardStops` |
| 10018 | `[Market closed]` | entries/cancels/modifications inside the broker's daily break, where `SYMBOL_TRADE_MODE` still reports FULL | `SymbolInfoSessionTrade` for the current weekday + time | `GuardSession` |
| 10019 | `not enough money` | a pending leg armed with no margin check; it is refused when it triggers into a market order | `OrderCalcMargin` with the **market type it becomes**, at the trigger price, vs `ACCOUNT_MARGIN_FREE` | `GuardMoney` |
| 10025 | `[No changes]` | a modify request that changes nothing | compare old/new price/SL/TP with a 1-point tolerance | `GuardNoChange` |
| 10029 | `[Modification failed ... close to market]` | cancel/modify of a pending inside `SYMBOL_TRADE_FREEZE_LEVEL` of its activation quote | absolute distance to Ask (buys) / Bid (sells) >= freeze | `GuardFreeze` / `GuardFreezeTicket` |
| 10030 | `[Invalid fill]` | filling mode or order type not published by the symbol | `SYMBOL_FILLING_MODE`, `SYMBOL_ORDER_MODE` | `GuardTradeAllowed` |
| 10033 | `[Too many orders]` | pending count reached `ACCOUNT_LIMIT_ORDERS` | `OrdersTotal()` < limit (0 = unlimited) | `GuardPendingLimit` |
| 10034 | `[Volume limit reached]` | sized against `SYMBOL_VOLUME_MAX` only; the per-direction aggregate `SYMBOL_VOLUME_LIMIT` was never read | `min(MAX, LIMIT - committed_on_side)`, quantized **down** to the step | `GuardVolumeLimit` |

Two retcodes are **not** source defects and must not be "fixed" by changing the
strategy: 10015 under a 500 ms execution delay, and any 10032 `ONLY_REAL`
triggered by a tester/live branch. A 10015 that is frequent under
`ExecutionMode=0` is a real bug (wrong Ask/Bid or a stale price), so reproduce
with the delay off before blaming the environment (§10).

## 3. Platform facts that break naive guards

Both measured with a probe in the tester (see `MarketSpecProbe.mq5`).

- **A pending order reserves no margin while it rests.**
  `OrderCalcMargin(ORDER_TYPE_BUY_STOP, ...)` returns `0.00` and
  `OrderCalcMargin(ORDER_TYPE_BUY, ...)` returns `11.54` for the same 0.01 lots.
  A margin guard that passes the pending type therefore always passes. Price the
  market order it becomes, at the trigger price — the refusal otherwise arrives
  minutes later (report D: armed 15:29, refused 15:48).
- **`SYMBOL_VOLUME_LIMIT` is account-side.** The development broker published
  `0.00` for EURUSD/GBPUSD/XAUUSD — exactly one non-zero value across 453
  symbols. The validation account publishes a real value, so a local run cannot
  see the limit. Cap anyway: `min(MAX, LIMIT - committed)`, direction-aware, and
  quantize down. A value of `0.00` means "not published", never "zero allowed".
- The limit aggregates **open position + pending orders on one side**. On a
  hedging account that means a loop over `PositionsTotal()`; on netting the
  single `PositionSelect(symbol)`.
- `SYMBOL_TRADE_FREEZE_LEVEL` is an **absolute** distance in points to the
  activating quote: Ask for buy stop/limit, Bid for sell stop/limit. Comparing a
  signed offset instead lets a cancel through in the zone.
- **Stops level for a pending** is measured from the order's activation price,
  not from the current market price (article §"Setting the TakeProfit and
  StopLoss levels").
- A **deferred request must keep its ticket**. Once a pending exists, the retry
  is a modify/delete of that ticket; placing a second order duplicates exposure
  and the validator sees the duplicate as a defect too. `CDeferredRequest`
  exists for this: `ticket == 0` means nothing was sent yet.

## 4. Journal text is submitted text

- The validator counts **non-ASCII journal lines** as errors. Observed: a
  `Print` carrying U+2014 and U+00A7 produced 4 error lines for one message.
  Keep every `Print`/`PrintFormat`/`Comment`/`Alert` pure ASCII: a hyphen
  instead of an em/en dash, `Sec.` instead of `§`, no emoji, no arrows, no
  typographic quotes.
- **Journal volume is an artifact too.** A retry loop that logged one line per
  tick produced 1.29 M lines on one span. Log once per order: `LogOnce(key,
  message)` in `market-guards.mqh` (256-key table), or a `m_loggedTicket`
  marker. A refused request that is retried silently (no log) is acceptable;
  a refused request logged per tick is not.
- Every refusal worth keeping says what was needed and what was available
  (`need 11.54, free 9.80`), in ASCII, once.

## 5. The account type is not a precondition

The validator runs the same `.ex5` on a **netting** account, a **hedging**
account and a **demo** account. An EA that returns `INIT_FAILED` /
`INIT_PARAMETERS_INCORRECT` — or silently declines to trade — because of the
account fails twice: the "does the robot trade" check fails on that pass, and
half the buyers cannot use the product.

**Never refuse** on: `ACCOUNT_MARGIN_MODE` (netting/hedging/exchange), account
currency, leverage, `ACCOUNT_TRADE_MODE`, `MQLInfoInteger(MQL_TESTER)`, a demo
account (10032 `ONLY_REAL`), a symbol suffix/prefix, or the presence of other
experts. Read them, log them, adapt.

**Adapt instead**:

| property | adapt by |
| --- | --- |
| netting vs hedging | derive the one-position rule from the EA's own book (magic + ticket), not from "the account allows N positions" |
| account currency | convert with `OrderCalcProfit` / `FindFXRate`, not a hard-coded table |
| insufficient margin | skip that entry (class D), keep the EA running; log once |
| tester vs live | branch only for **data sources** (embedded `#resource` calendar vs live API), never for whether the EA runs |
| symbol suffix | use `_Symbol` and the chart symbol, never a literal; resolve FX proxies by search |

**Legitimate refusals stay**: inputs the EA cannot work with (e.g.
`TFLow < TFMid < TFHigh` violated) and a symbol it cannot trade at all. Those
are configuration errors, not account properties.

On netting, one product note replaces the removed gate: the EA must be the only
expert on the symbol, because the platform folds every expert's volume into the
position this one closes and modifies. That belongs in the listing text, not in
`OnInit`.

## 6. The blind spots that make every local run green

| blind spot | what it hides | how to see it locally |
| --- | --- | --- |
| `SYMBOL_VOLUME_LIMIT` = 0.00 | 10034 volume limit | probe the grid; or create a custom symbol with a limit and run on it |
| freeze = 0, stops = 0 | 10029 freeze / 10016 stops | probe `SYMBOL_TRADE_FREEZE_LEVEL`; test the predicates with synthetic distances |
| dev account is hedging and funded | 10019 no money | replay the pass with `Deposit=1` |
| no pass runs M1 / the break window | 10018 market closed | run the session probe; print the schedule for every symbol |
| execution delay is a report setting | 10015 invalid price | set `ExecutionMode=500` to reproduce, `0` to isolate |
| one broker's symbol set | suffix/prefix, filling, order mode | scan `SymbolsTotal(true)` and print the spec per symbol |

The general lesson: **a green local run is not evidence about validation.**
Write the guards from the documented rules, then force the condition with
probes — a synthetic ceiling, a loaded book, a 1.00 USD account — because the
development broker publishes none of it.

`assets/templates/MarketSpecProbe.mq5` collapses the per-broker probing into
one tester run: an ENV card (account/terminal/tester flags), and per symbol
volume min/max/step/limit, stops and freeze levels, trade/exec/fill/order
masks, the weekday session schedule, and `OrderCalcMargin` for the six order
types (buy vs buy stop side by side, to show the 0.00). It writes a 33-column
CSV into the tester agent's `MQL5/Files/`. Run it on the account you develop
on and again on a MetaQuotes-Demo account; the diff is the list of guards your
local run cannot exercise.

## 7. The four-pass replay matrix

The validator's own matrix is not published, but replaying these four passes
locally surfaces every class observed so far. INIs:
`assets/tester/validator-passes/`.

| INI | symbol / TF | deposit | what it catches |
| --- | --- | --- | --- |
| `pass1-EURUSD-H1-netting.ini` | EURUSD H1 | 10 000 | baseline, netting, merged volume |
| `pass2-XAUUSD-D1.ini` | XAUUSD D1 | 10 000 | contract size / tick value, stops level |
| `pass3-GBPUSD-M30.ini` | GBPUSD M30 | 10 000 | per-direction volume cap, pending lifecycle |
| `pass4-EURUSD-M1-tiny.ini` | EURUSD M1 | 1 | margin (10019) on a pass that sends nothing |

Run each with `mql5_helper.py tester INI -o OUTDIR`, then **grep the tester
journal for the refusal strings** before reading the profit metrics. A single
hit is a validation blocker even when the report looks fine:

```
not enough money|Volume limit|Market closed|Invalid price|close to market|Invalid volume|Invalid stops|No changes
```

`ExecutionMode=500` reproduces the invalid-price class; leave it at the
validator-like 500 ms for the replay and switch to 0 only to prove a price bug
is real.

## 8. Pre-upload checklist

- [ ] Every send path (signal entry, straddle legs, panel button, recovery
      logic) runs volume, margin, freeze, session, stops and trade-allowed
      guards; a failed guard skips the request and places no partial pair.
- [ ] Margin is priced with the order type that will **execute** (pending ->
      market at the trigger price), against `ACCOUNT_MARGIN_FREE`.
- [ ] Volume is capped at `min(SYMBOL_VOLUME_MAX, SYMBOL_VOLUME_LIMIT -
      committed_on_side)` and quantized **down** to the step.
- [ ] Freeze is tested as an absolute distance to the activation quote, and a
      deferred request keeps its ticket.
- [ ] Every `Print`/`PrintFormat` is ASCII; no emoji, no U+2014/U+00A7, no
      arrows.
- [ ] A one-day retry loop cannot print more than one line per order
      (`LogOnce` / `m_loggedTicket`).
- [ ] The four-pass matrix has been replayed locally; the 1.00 USD pass sends
      nothing and logs nothing at error severity.
- [ ] The EA initialises and trades on a **netting** account, a hedging
      account, a demo account and in the tester; no `INIT_*` refusal depends on
      any of those.
- [ ] `mql5_redflags.py scan FILE.mq5 --market` reports no blocking findings.
- [ ] `#property version` follows `X.YY` and is higher than the uploaded
      version; one `.ex5` only, extras embedded as `#resource`.
- [ ] Description and input names are English, no profit promises, no emoji,
      no third-party links.

The worked example of this checklist is `assets/experts/multi-fx-ea/` (a
multi-symbol EA whose §9.5 documents the gate, the guard-to-retcode map and a
journal audit with zero refusal lines). Copy its structure rather than its
strategy.

## 9. Publishing mechanics that interact with the above

- Validation is automatic and instant on upload: the file is run several times
  in the tester on different symbols/timeframes/deposits on MetaQuotes-Demo
  data (about ten minutes). A failure produces a private report listing the
  journal errors.
- Upload **one** EX4/EX5. Indicators, images and sounds must be embedded as
  resources, not shipped beside it.
- `#property version "X.YY"` must be raised on every upload, and must be higher
  than the published version. `#property copyright` / `link` / `description` /
  `icon` are recommended; all text English and ASCII.
- The same rules apply to the description, screenshots and product name: no
  emoji or icons, no enrichment promises, no links to third-party resources.
- Updating after publication is the same path (`Versions` section); the
  validation matrix re-runs, so a fix that only covers one pass can regress the
  others.

## 10. What is still open

- **10015 at `ExecutionMode=500`** cannot be removed at the source; it is a
  report setting (measured: 4 lines at 500 ms, 0 at 0 ms). Not counted by the
  validator today, but a known cost of the listing environment.
- **A leg armed while funded can still be refused at trigger** if the account
  loses margin afterwards. No client-side check can promise a balance at a later
  trigger; the guard covers the arm on an account that already cannot afford it.
- **The session schedule is read from the symbol.** A symbol that publishes no
  schedule is treated as open, so a broker with an unpublished break still
  produces 10018 lines. Log the schedule at start-up so a report can tell the
  two apart.
- **Netting coexistence is a product note, not an EA guard** (§5). The
  one-position rule holds in both modes, but on netting another expert on the
  symbol has its volume folded into the position this EA manages.
