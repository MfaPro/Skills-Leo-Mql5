export const CONFIG = {
  installDirHint: process.env.MCP_MT5_INSTALL_DIR ?? null,
  mt5Login: process.env.MCP_MT5_LOGIN ?? null,
  compileTimeoutMs: numEnv('MCP_MT5_COMPILE_TIMEOUT_MS', 120_000),
  backtestTimeoutMs: numEnv('MCP_MT5_BACKTEST_TIMEOUT_MS', 10 * 60_000),
  processPollIntervalMs: 500,
} as const;

function numEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
