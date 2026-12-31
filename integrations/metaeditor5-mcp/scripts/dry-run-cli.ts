#!/usr/bin/env -S npx tsx
// Standalone CLI to exercise the resolver/compile/backtest modules without an MCP client.
// Usage:
//   npm run dry-run -- env
//   npm run dry-run -- list [dir]
//   npm run dry-run -- compile <relativePath>
//   npm run dry-run -- backtest <expertPath> <symbol> <period> <fromDate> <toDate>

import { compile } from "../src/compile/compiler.js";
import { runBacktest } from "../src/backtest/runner.js";
import { resolveEnvironment } from "../src/env/resolver.js";
import { listFiles } from "../src/fs/fileTools.js";

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const env = resolveEnvironment();

  switch (cmd) {
    case "env":
      console.log(JSON.stringify(env, null, 2));
      break;

    case "list": {
      if (!env.selected) throw new Error(env.error ?? "not resolved");
      console.log(JSON.stringify(listFiles(env.selected.dataFolder, args[0], { recursive: true }), null, 2));
      break;
    }

    case "compile": {
      if (!env.selected) throw new Error(env.error ?? "not resolved");
      const result = await compile(env, args[0]);
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "backtest": {
      if (!env.selected) throw new Error(env.error ?? "not resolved");
      const [expertPath, symbol, period, fromDate, toDate] = args;
      const result = await runBacktest(env, { expertPath, symbol, period, fromDate, toDate });
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    default:
      console.error("Unknown command. Use: env | list [dir] | compile <path> | backtest <expertPath> <symbol> <period> <from> <to>");
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
