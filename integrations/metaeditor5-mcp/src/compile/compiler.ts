import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { CONFIG } from "../config.js";
import { resolveSandboxedPath, SandboxViolationError } from "../fs/sandbox.js";
import { runProcess } from "../process/exec.js";
import type { CompileResult, EnvironmentInfo } from "../types.js";
import { parseCompileLog } from "./logParser.js";

const COMPILABLE_EXTENSIONS = [".mq5", ".mqh", ".mqproj"];

export async function compile(
  env: EnvironmentInfo,
  relativeSourcePath: string,
  opts?: { includePath?: string; timeoutMs?: number }
): Promise<CompileResult> {
  const install = requireSelected(env);
  const dataFolder = install.dataFolder;

  const sourceAbs = resolveSandboxedPath(dataFolder, relativeSourcePath);
  if (!existsSync(sourceAbs)) {
    throw new SandboxViolationError(`Source file not found: "${relativeSourcePath}"`);
  }
  const ext = extname(sourceAbs).toLowerCase();
  if (!COMPILABLE_EXTENSIONS.includes(ext)) {
    throw new SandboxViolationError(
      `Not a compilable file (${COMPILABLE_EXTENSIONS.join(", ")}): "${relativeSourcePath}"`
    );
  }

  const scratchDir = join(dataFolder, "MQL5", "Files", ".mcp");
  mkdirSync(scratchDir, { recursive: true });
  const logAbs = join(scratchDir, `compile-${Date.now()}.log`);

  const args = [`/compile:${sourceAbs}`, `/log:${logAbs}`];
  if (opts?.includePath) {
    const incAbs = resolveSandboxedPath(dataFolder, opts.includePath);
    args.push(`/inc:${incAbs}`);
  }

  const compileStartMs = Date.now();
  const { timedOut } = await runProcess(install.metaEditorExe, args, {
    timeoutMs: opts?.timeoutMs ?? CONFIG.compileTimeoutMs,
  });

  if (!existsSync(logAbs)) {
    return {
      success: false,
      errors: [],
      warnings: [],
      summaryLine: null,
      ex5Path: null,
      logPath: logAbs,
      timedOut,
      rawLogTail: timedOut
        ? "MetaEditor did not finish within the timeout and produced no log (it may be stuck on a dialog)."
        : "No log file was produced.",
    };
  }

  const rawLog = readFileSync(logAbs);
  const parsed = parseCompileLog(rawLog);

  // Exit code conventions vary across MetaEditor builds and were observed to disagree
  // with the actual error count during verification, so success is derived only from
  // the parsed log plus confirming a freshly-written .ex5, never from the exit code.
  const ex5Abs = sourceAbs.slice(0, -extname(sourceAbs).length) + ".ex5";
  const ex5Stat = existsSync(ex5Abs) ? statSync(ex5Abs) : null;
  const ex5IsFresh = !!ex5Stat && ex5Stat.mtimeMs >= compileStartMs;

  const success = !timedOut && parsed.errors.length === 0 && ex5IsFresh;

  return {
    success,
    errors: parsed.errors,
    warnings: parsed.warnings,
    summaryLine: parsed.summaryLine,
    ex5Path: ex5IsFresh ? ex5Abs : null,
    logPath: logAbs,
    timedOut,
    rawLogTail: parsed.lines.slice(-15).join("\n"),
  };
}

function requireSelected(env: EnvironmentInfo) {
  if (!env.selected) {
    throw new Error(env.error ?? "No MetaTrader 5 installation resolved; call get_environment_info first.");
  }
  return env.selected;
}

export function cleanupCompileScratch(dataFolder: string): void {
  const scratchDir = join(dataFolder, "MQL5", "Files", ".mcp");
  if (existsSync(scratchDir)) rmSync(scratchDir, { recursive: true, force: true });
}
