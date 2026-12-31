export interface McInstallation {
  installDir: string;
  metaEditorExe: string;
  terminalExe: string;
  dataFolderHash: string;
  dataFolder: string;
  /** Account number currently saved in config/common.ini's [Common] Login=, if any (never a password). */
  defaultLogin: string | null;
}

export interface EnvironmentInfo {
  installations: McInstallation[];
  selected: McInstallation | null;
  ambiguous: boolean;
  error?: string;
}

export interface FileEntry {
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: string;
}

export interface CompileMessage {
  file: string;
  line: number;
  column: number;
  code: string;
  text: string;
}

export interface CompileResult {
  success: boolean;
  errors: CompileMessage[];
  warnings: CompileMessage[];
  summaryLine: string | null;
  ex5Path: string | null;
  logPath: string;
  timedOut: boolean;
  rawLogTail: string;
}

export interface BacktestParams {
  expertPath: string;
  symbol: string;
  period: string;
  fromDate: string;
  toDate: string;
  deposit?: number;
  currency?: string;
  leverage?: string;
  model?: 0 | 1 | 2 | 4;
  executionMode?: number;
  login?: string;
}

export interface BacktestResult {
  success: boolean;
  reportPath: string | null;
  timedOut: boolean;
  netProfit?: number;
  grossProfit?: number;
  grossLoss?: number;
  profitFactor?: number;
  expectedPayoff?: number;
  drawdownAbsolute?: number;
  drawdownMaximal?: number;
  drawdownRelativePct?: number;
  totalTrades?: number;
  profitTrades?: number;
  lossTrades?: number;
  raw: Record<string, string>;
  warnings: string[];
  error?: string;
}
