#!/usr/bin/env -S npx tsx
// End-to-end manual verification: write a trivial EA, compile it, and (if MCP_MT5_LOGIN is
// set) run a short backtest. Run with: npm run smoke-test
import { compile } from "../src/compile/compiler.js";
import { runBacktest } from "../src/backtest/runner.js";
import { resolveEnvironment } from "../src/env/resolver.js";
import { deleteFile, writeFile } from "../src/fs/fileTools.js";

const TRIVIAL_EA = `//+------------------------------------------------------------------+
//| Smoke-test EA: does nothing, exists only to prove the pipeline    |
//| write -> compile -> (optionally) backtest works end to end.       |
//+------------------------------------------------------------------+
int OnInit() { return(INIT_SUCCEEDED); }
void OnTick() {}
`;

const RELATIVE_PATH = "Experts/mcp-smoke-test/SmokeTestEA.mq5";
const EXPERT_PATH_FOR_TESTER = "mcp-smoke-test/SmokeTestEA";

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  console.log("1. Resolving environment...");
  const env = resolveEnvironment();
  assert(env.selected, `Environment did not resolve: ${env.error}`);
  console.log(`   -> ${env.selected.dataFolder}`);

  console.log("2. Writing trivial EA...");
  writeFile(env.selected.dataFolder, RELATIVE_PATH, TRIVIAL_EA, { overwrite: true, createDirs: true });
  console.log(`   -> wrote ${RELATIVE_PATH}`);

  console.log("3. Compiling...");
  const compileResult = await compile(env, RELATIVE_PATH);
  console.log(JSON.stringify(compileResult, null, 2));
  assert(compileResult.success, "Compile did not succeed");
  assert(compileResult.ex5Path, "No .ex5 path returned");
  console.log("   -> compile OK");

  if (process.env.MCP_MT5_LOGIN) {
    console.log("4. Running a short backtest (MCP_MT5_LOGIN is set)...");
    const backtestResult = await runBacktest(env, {
      expertPath: EXPERT_PATH_FOR_TESTER,
      symbol: "EURUSD",
      period: "H1",
      fromDate: "2024.01.01",
      toDate: "2024.01.08",
    });
    console.log(JSON.stringify(backtestResult, null, 2));
    assert(backtestResult.success, `Backtest did not succeed: ${backtestResult.error}`);
    console.log("   -> backtest OK");
  } else {
    console.log("4. Skipping backtest step - set MCP_MT5_LOGIN to an account already logged into");
    console.log("   this terminal (with 'save password' checked) to exercise it.");
  }

  console.log("5. Cleaning up smoke-test EA...");
  deleteFile(env.selected.dataFolder, RELATIVE_PATH);
  console.log("\nSMOKE TEST PASSED");
}

main().catch((err) => {
  console.error("\nSMOKE TEST FAILED:", err);
  process.exit(1);
});
