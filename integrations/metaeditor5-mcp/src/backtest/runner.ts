import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../config.js";
import { resolveSandboxedPath, SandboxViolationError } from "../fs/sandbox.js";
import { runProcess } from "../process/exec.js";
import type { BacktestParams, BacktestResult, EnvironmentInfo } from "../types.js";
import { buildTesterIni, testerReportName } from "./iniBuilder.js";
import { parseTesterReport } from "./reportParser.js";

function requireSelected(env: EnvironmentInfo) {
  if (!env.selected) {
    throw new Error(env.error ?? "No MetaTrader 5 installation resolved; call get_environment_info first.");
  }
  return env.selected;
}

export async function runBacktest(
  env: EnvironmentInfo,
  params: BacktestParams,
  opts?: { timeoutMs?: number }
): Promise<BacktestResult> {
  const install = requireSelected(env);
  const dataFolder = install.dataFolder;

  // expertPath is "Advisors/MyEA" (relative to Experts/, no extension) - validate the
  // compiled .ex5 actually exists before spending minutes on a tester run that can't work.
  const ex5Relative = `Experts/${params.expertPath}.ex5`;
  let ex5Abs: string;
  try {
    ex5Abs = resolveSandboxedPath(dataFolder, ex5Relative);
  } catch (e) {
    if (e instanceof SandboxViolationError) {
      throw new SandboxViolationError(`Invalid expertPath "${params.expertPath}": ${e.message}`);
    }
    throw e;
  }
  if (!existsSync(ex5Abs)) {
    throw new SandboxViolationError(
      `No compiled EA at "${ex5Relative}". Run the compile tool on the .mq5 source first.`
    );
  }

  const scratchDir = join(dataFolder, "MQL5", "Files", ".mcp");
  mkdirSync(scratchDir, { recursive: true });

  // Fall back to the account MetaTrader already has saved as its active login (just the
  // account number, read from common.ini - never a password) if neither the caller nor
  // MCP_MT5_LOGIN supplied one. The Strategy Tester refuses to run with no account at all.
  const effectiveParams: BacktestParams = {
    ...params,
    login: params.login ?? CONFIG.mt5Login ?? install.defaultLogin ?? undefined,
  };

  const iniText = buildTesterIni(effectiveParams);
  const reportName = testerReportName(iniText);
  const iniAbs = join(scratchDir, `tester-${Date.now()}.ini`);
  writeFileSync(iniAbs, iniText, "utf8");

  // Verified empirically: MetaTrader writes the report directly under the data folder root
  // (not under Tester/ as MT5's own docs might suggest), as "<Report>.htm" plus companion
  // chart images ("<Report>-holding.png", "-hst.png", "-mfemae.png", "<Report>.png").
  const reportBase = join(dataFolder, reportName);
  const timeoutMs = opts?.timeoutMs ?? CONFIG.backtestTimeoutMs;

  const { timedOut } = await runProcess(install.terminalExe, [`/config:${iniAbs}`], { timeoutMs });

  if (timedOut) {
    return {
      success: false,
      reportPath: null,
      timedOut: true,
      raw: {},
      warnings: [],
      error: `terminal64.exe did not finish within ${timeoutMs}ms; the process tree was killed.`,
    };
  }

  // ShutdownTerminal=1 should make the process exit once the run completes, but the report
  // file can be flushed slightly after process exit - poll briefly for it to appear/stabilize
  // before giving up, rather than trusting process-exit as the sole completion signal.
  const reportReady = await waitForStableReport(reportBase, 15_000);
  if (!reportReady) {
    return {
      success: false,
      reportPath: null,
      timedOut: false,
      raw: {},
      warnings: [],
      error:
        `terminal64.exe exited but no report file appeared at "${reportBase}.{xml,htm}". ` +
        "Check MQL5/logs and the Tester/logs journal for the actual failure reason " +
        "(e.g. missing account login, no history data for the symbol/period).",
    };
  }

  // MetaTrader writes the report and its companion chart images directly into the data
  // folder root (Report= is resolved by the terminal itself, not by us), which would
  // otherwise permanently litter the user's live MetaTrader data folder on every run.
  // Move everything into our sandboxed scratch dir before parsing, so read_file can still
  // fetch the raw report/images afterward via the normal MQL5/Files sandbox if wanted.
  const movedReportBase = join(scratchDir, reportName);
  moveReportArtifacts(dataFolder, reportName, scratchDir);

  return parseTesterReport(movedReportBase);
}

function moveReportArtifacts(dataFolder: string, reportName: string, destDir: string): void {
  for (const entry of readdirSync(dataFolder)) {
    if (entry.startsWith(reportName)) {
      renameSync(join(dataFolder, entry), join(destDir, entry));
    }
  }
}

async function waitForStableReport(reportBaseNoExt: string, maxWaitMs: number): Promise<boolean> {
  const candidates = [`${reportBaseNoExt}.xml`, `${reportBaseNoExt}.htm`];
  const deadline = Date.now() + maxWaitMs;
  let lastSize = -1;
  let stableCount = 0;

  while (Date.now() < deadline) {
    const existing = candidates.find((p) => existsSync(p));
    if (existing) {
      const size = statSync(existing).size;
      if (size === lastSize && size > 0) {
        stableCount++;
        if (stableCount >= 2) return true;
      } else {
        stableCount = 0;
      }
      lastSize = size;
    }
    await new Promise((r) => setTimeout(r, CONFIG.processPollIntervalMs));
  }
  return false;
}

export function cleanupBacktestScratch(dataFolder: string): void {
  const scratchDir = join(dataFolder, "MQL5", "Files", ".mcp");
  if (existsSync(scratchDir)) rmSync(scratchDir, { recursive: true, force: true });
}
