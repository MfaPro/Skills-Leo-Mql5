import { existsSync, readdirSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { CONFIG } from "../config.js";
import type { EnvironmentInfo, McInstallation } from "../types.js";
import { tryReadCommonIniLogin, tryReadUtf16LeText } from "./iniCodec.js";

const KNOWN_INSTALL_DIRS = [
  "C:\\Program Files\\MetaTrader 5",
  "C:\\Program Files (x86)\\MetaTrader 5",
];

function normalizeForCompare(path: string): string {
  return normalize(path).replace(/[\\/]+$/, "").toLowerCase();
}

function candidateInstallDirs(): string[] {
  const dirs = new Set<string>();
  if (CONFIG.installDirHint) dirs.add(CONFIG.installDirHint);
  for (const d of KNOWN_INSTALL_DIRS) dirs.add(d);
  return [...dirs];
}

function isValidInstallDir(dir: string): boolean {
  return (
    existsSync(join(dir, "MetaEditor64.exe")) && existsSync(join(dir, "terminal64.exe"))
  );
}

function terminalRoamingRoot(): string | null {
  const appData = process.env.APPDATA;
  if (!appData) return null;
  const root = join(appData, "MetaQuotes", "Terminal");
  return existsSync(root) ? root : null;
}

function scanDataFolders(): { hash: string; dataFolder: string; installDir: string }[] {
  const root = terminalRoamingRoot();
  if (!root) return [];

  const results: { hash: string; dataFolder: string; installDir: string }[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // "Common" and "Community" are fixed non-hash folders MetaQuotes creates alongside
    // per-installation hash folders; skip anything that isn't a real installation.
    if (entry.name === "Common" || entry.name === "Community") continue;

    const dataFolder = join(root, entry.name);
    const originPath = join(dataFolder, "origin.txt");
    if (!existsSync(originPath)) continue;

    const originInstallDir = tryReadUtf16LeText(originPath);
    if (!originInstallDir) continue;

    results.push({ hash: entry.name, dataFolder, installDir: originInstallDir });
  }
  return results;
}

export function resolveEnvironment(opts?: { installDirHint?: string }): EnvironmentInfo {
  const hint = opts?.installDirHint ?? CONFIG.installDirHint ?? undefined;

  const installDirs = (hint ? [hint, ...candidateInstallDirs()] : candidateInstallDirs()).filter(
    (dir, i, arr) => arr.indexOf(dir) === i && isValidInstallDir(dir)
  );

  if (installDirs.length === 0) {
    return {
      installations: [],
      selected: null,
      ambiguous: false,
      error:
        "No MetaTrader 5 installation found (looked for MetaEditor64.exe + terminal64.exe under " +
        `${KNOWN_INSTALL_DIRS.join(", ")}${hint ? `, ${hint}` : ""}). ` +
        "Set MCP_MT5_INSTALL_DIR to the install directory if it's somewhere else.",
    };
  }

  const dataFolders = scanDataFolders();

  const installations: McInstallation[] = [];
  for (const installDir of installDirs) {
    const match = dataFolders.find(
      (df) => normalizeForCompare(df.installDir) === normalizeForCompare(installDir)
    );
    if (!match) continue;
    installations.push({
      installDir,
      metaEditorExe: join(installDir, "MetaEditor64.exe"),
      terminalExe: join(installDir, "terminal64.exe"),
      dataFolderHash: match.hash,
      dataFolder: match.dataFolder,
      defaultLogin: tryReadCommonIniLogin(join(match.dataFolder, "config", "common.ini")),
    });
  }

  if (installations.length === 0) {
    return {
      installations: [],
      selected: null,
      ambiguous: false,
      error:
        `Found MetaTrader 5 install(s) at [${installDirs.join(", ")}] but no matching data folder ` +
        `under %APPDATA%\\MetaQuotes\\Terminal\\*\\origin.txt. Open the terminal at least once so it ` +
        "creates its data folder, then retry.",
    };
  }

  if (installations.length > 1 && !hint) {
    return {
      installations,
      selected: null,
      ambiguous: true,
      error:
        `Multiple MetaTrader 5 installations found: ${installations
          .map((i) => i.installDir)
          .join(", ")}. Set MCP_MT5_INSTALL_DIR to disambiguate.`,
    };
  }

  return {
    installations,
    selected: hint
      ? installations.find((i) => normalizeForCompare(i.installDir) === normalizeForCompare(hint)) ??
        installations[0]
      : installations[0],
    ambiguous: false,
  };
}

export function mqlRoot(dataFolder: string): string {
  return join(dataFolder, "MQL5");
}

// Re-exported for tests that want to assert path separator normalization behavior.
export const pathSep = sep;
export function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}
