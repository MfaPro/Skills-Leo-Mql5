import { spawn } from "node:child_process";

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Spawns exePath with an argv array (never a shell string), so no caller-supplied
 * value (file path, symbol, date) can ever be interpreted as a shell metacharacter.
 * On timeout, kills the full process tree via taskkill: MetaEditor/terminal can spin
 * up helper processes that a plain child.kill() would leave orphaned/hung.
 */
export function runProcess(exePath: string, args: string[], opts: { timeoutMs: number }): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(exePath, args, { windowsHide: true });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      }
    }, opts.timeoutMs);

    child.stdout?.on("data", (d) => (stdout += d.toString()));
    child.stderr?.on("data", (d) => (stderr += d.toString()));

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ exitCode, stdout, stderr, timedOut });
    };

    child.on("exit", (code) => finish(code));
    child.on("error", () => finish(null));
  });
}

export function killProcessTree(pid: number): void {
  spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
}
