import { CONFIG } from "../config.js";
import type { BacktestParams } from "../types.js";

const SYMBOL_RE = /^[A-Za-z0-9_.#!]{1,32}$/;
const PERIOD_RE = /^(M1|M2|M3|M4|M5|M6|M10|M12|M15|M20|M30|H1|H2|H3|H4|H6|H8|H12|D1|W1|MN1)$/;
const DATE_RE = /^\d{4}\.\d{2}\.\d{2}$/;
const LOGIN_RE = /^\d{1,15}$/;

class BacktestValidationError extends Error {}

function assertMatch(re: RegExp, value: string, field: string): void {
  if (!re.test(value)) {
    throw new BacktestValidationError(`Invalid ${field}: "${value}"`);
  }
}

/**
 * Every field is whitelist-validated before being embedded in the ini text below.
 * These values partly originate from AI tool-call arguments, and since we build the
 * ini by string concatenation (not a library), an unvalidated newline in a string
 * field could inject arbitrary ini keys/sections (e.g. ShutdownTerminal=0) - that is
 * the actual injection risk here, not shell interpolation (the process is spawned
 * with an argv array and never touches a shell).
 */
export function buildTesterIni(params: BacktestParams): string {
  assertMatch(SYMBOL_RE, params.symbol, "symbol");
  assertMatch(PERIOD_RE, params.period, "period");
  assertMatch(DATE_RE, params.fromDate, "fromDate");
  assertMatch(DATE_RE, params.toDate, "toDate");

  if (!/^[A-Za-z0-9_\\/-]{1,200}$/.test(params.expertPath)) {
    throw new BacktestValidationError(`Invalid expertPath: "${params.expertPath}"`);
  }

  const login = params.login ?? CONFIG.mt5Login;
  if (!login) {
    throw new BacktestValidationError(
      "No account login available. The Strategy Tester refuses to run without one " +
        "(verified: MetaTrader logs 'tester not started because the account is not specified'). " +
        "Log into a demo/live account in the terminal once with 'save password' checked, then set " +
        "MCP_MT5_LOGIN (or pass login) to that account number."
    );
  }
  assertMatch(LOGIN_RE, login, "login");

  const deposit = params.deposit ?? 10_000;
  if (!Number.isFinite(deposit) || deposit <= 0) throw new BacktestValidationError("Invalid deposit");

  const currency = params.currency ?? "USD";
  if (!/^[A-Z]{3}$/.test(currency)) throw new BacktestValidationError(`Invalid currency: "${currency}"`);

  const leverage = params.leverage ?? "1:100";
  if (!/^1:\d{1,4}$/.test(leverage)) throw new BacktestValidationError(`Invalid leverage: "${leverage}"`);

  const model = params.model ?? 1;
  if (![0, 1, 2, 4].includes(model)) throw new BacktestValidationError("Invalid model");

  const executionMode = params.executionMode ?? 0;
  if (!Number.isInteger(executionMode) || executionMode < 0 || executionMode > 3) {
    throw new BacktestValidationError("Invalid executionMode");
  }

  const reportName = `mcp-report-${Date.now()}`;

  // Verified empirically: MetaTrader expects Windows backslashes here. A forward-slash
  // Expert= value isn't rejected - it's silently ignored, and the terminal falls back to
  // whatever EA it last remembers running in the Strategy Tester, with no error at all.
  const expertPathForIni = params.expertPath.replace(/\//g, "\\");

  return [
    "[Common]",
    `Login=${login}`,
    "",
    "[Tester]",
    `Expert=${expertPathForIni}`,
    `Symbol=${params.symbol}`,
    `Period=${params.period}`,
    `Model=${model}`,
    `FromDate=${params.fromDate}`,
    `ToDate=${params.toDate}`,
    `Deposit=${deposit}`,
    `Currency=${currency}`,
    `Leverage=${leverage}`,
    `ExecutionMode=${executionMode}`,
    "Optimization=0",
    `Report=${reportName}`,
    "ReplaceReport=1",
    "ShutdownTerminal=1",
    "Visual=0",
    "",
  ].join("\r\n");
}

export function testerReportName(iniText: string): string {
  const match = iniText.match(/^Report=(.+)$/m);
  if (!match) throw new Error("buildTesterIni output missing Report= key");
  return match[1];
}

export { BacktestValidationError };
