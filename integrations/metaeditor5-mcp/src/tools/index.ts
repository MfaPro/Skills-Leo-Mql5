import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveEnvironment } from "../env/resolver.js";
import { compile } from "../compile/compiler.js";
import { deleteFile, listFiles, readFile, writeFile } from "../fs/fileTools.js";
import { readJournal } from "../logs/journal.js";
import { runBacktest } from "../backtest/runner.js";
import type { EnvironmentInfo } from "../types.js";

function jsonResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: message }], isError: true as const };
}

/** Holds the last-resolved environment so tools don't each re-scan the filesystem. */
class EnvironmentState {
  private current: EnvironmentInfo;

  constructor() {
    this.current = resolveEnvironment();
  }

  get(): EnvironmentInfo {
    return this.current;
  }

  refresh(installDirHint?: string): EnvironmentInfo {
    this.current = resolveEnvironment(installDirHint ? { installDirHint } : undefined);
    return this.current;
  }
}

export function registerTools(server: McpServer): void {
  const envState = new EnvironmentState();

  server.registerTool(
    "get_environment_info",
    {
      title: "Get MetaTrader 5 environment info",
      description:
        "Resolves (or re-resolves) the MetaEditor/MetaTrader 5 installation and its MQL5 data folder. " +
        "Call this first, and again if you get an 'ambiguous' or 'error' result, passing installDirHint.",
      inputSchema: {
        installDirHint: z.string().optional().describe("Absolute path to the MT5 install dir, e.g. C:\\Program Files\\MetaTrader 5"),
      },
    },
    async ({ installDirHint }) => jsonResult(envState.refresh(installDirHint))
  );

  server.registerTool(
    "list_files",
    {
      title: "List MQL5 source files",
      description:
        "Lists files/directories under the sandboxed MQL5 data folder (Experts, Include, Indicators, " +
        "Scripts, Libraries, Files). Omit dir to see the top-level allowed folders.",
      inputSchema: {
        dir: z.string().optional().describe('Relative dir, e.g. "Experts/Advisors". Omit for top level.'),
        recursive: z.boolean().optional(),
      },
    },
    async ({ dir, recursive }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(listFiles(env.selected.dataFolder, dir, { recursive }));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "read_file",
    {
      title: "Read an MQL5 source file",
      description: "Reads a text file (e.g. .mq5/.mqh) from under the sandboxed MQL5 data folder.",
      inputSchema: { path: z.string().describe('e.g. "Experts/Advisors/MyEA.mq5"') },
    },
    async ({ path }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(readFile(env.selected.dataFolder, path));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "write_file",
    {
      title: "Write an MQL5 source file",
      description:
        "Creates or overwrites a .mq5/.mqh/.mqproj/.set file under the sandboxed MQL5 data folder " +
        '(e.g. write an EA to "Experts/MyStrategy/MyEA.mq5"). Set overwrite:true to replace an existing file.',
      inputSchema: {
        path: z.string(),
        content: z.string(),
        overwrite: z.boolean().optional(),
        createDirs: z.boolean().optional(),
      },
    },
    async ({ path, content, overwrite, createDirs }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(writeFile(env.selected.dataFolder, path, content, { overwrite, createDirs }));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "delete_file",
    {
      title: "Delete an MQL5 source file",
      description: "Deletes a single file (not a directory) under the sandboxed MQL5 data folder.",
      inputSchema: { path: z.string() },
    },
    async ({ path }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(deleteFile(env.selected.dataFolder, path));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "compile",
    {
      title: "Compile an MQL5 file",
      description:
        "Compiles a .mq5/.mqh/.mqproj file via MetaEditor's CLI and returns structured errors/warnings " +
        "parsed from the compile log, plus the resulting .ex5 path on success. Success requires both zero " +
        "parsed errors AND a freshly-written .ex5 (the process exit code is not trustworthy and is ignored).",
      inputSchema: {
        path: z.string().describe('e.g. "Experts/Advisors/MyEA.mq5"'),
        includePath: z.string().optional(),
        timeoutMs: z.number().int().positive().optional(),
      },
    },
    async ({ path, includePath, timeoutMs }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(await compile(env, path, { includePath, timeoutMs }));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "run_backtest",
    {
      title: "Run a Strategy Tester backtest",
      description:
        "Runs a compiled EA through MetaTrader's Strategy Tester (a closed historical simulation - no " +
        "live connection, no real orders) and returns parsed performance metrics. Requires the EA to " +
        "already be compiled (call compile first). Requires an account login: the Strategy Tester refuses " +
        "to start without one. Resolution order: the login argument, then MCP_MT5_LOGIN, then whichever " +
        "account is currently saved/logged into this terminal (from common.ini) - so if you're already " +
        "logged into a demo/live account with 'save password' checked, no login needs to be passed at all.",
      inputSchema: {
        expertPath: z.string().describe('Relative to Experts/, no extension, e.g. "Advisors/ExpertMACD"'),
        symbol: z.string(),
        period: z.string().describe("e.g. M15, H1, D1"),
        fromDate: z.string().describe("YYYY.MM.DD"),
        toDate: z.string().describe("YYYY.MM.DD"),
        deposit: z.number().positive().optional(),
        currency: z.string().length(3).optional(),
        leverage: z.string().optional().describe('e.g. "1:100"'),
        model: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]).optional(),
        executionMode: z.number().int().min(0).max(3).optional(),
        login: z.string().optional().describe("MT5 account number; falls back to MCP_MT5_LOGIN"),
        timeoutMs: z.number().int().positive().optional(),
      },
    },
    async ({ timeoutMs, ...params }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult(await runBacktest(env, params, { timeoutMs }));
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "get_journal",
    {
      title: "Read the MQL5 journal log",
      description: "Reads the terminal's MQL5 journal log for a given date (defaults to the latest).",
      inputSchema: {
        date: z.string().optional().describe("YYYYMMDD; defaults to the most recent log"),
        tailLines: z.number().int().positive().optional(),
      },
    },
    async ({ date, tailLines }) => {
      try {
        const env = envState.get();
        if (!env.selected) throw new Error(env.error ?? "Environment not resolved");
        return jsonResult({ text: readJournal(env.selected.dataFolder, { date, tailLines }) });
      } catch (e) {
        return errorResult(e);
      }
    }
  );
}
