import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseTesterReport } from "../src/backtest/reportParser.js";

// The real MT5 tester report layout was NOT captured during implementation (the verification
// run hit "no account configured" before producing one - see README). This fixture is a
// minimal synthetic table shaped like MT5's documented label:value row pairs, used only to
// exercise the pairwise-cell parsing and label lookup logic; it should be replaced/extended
// with a real captured report's HTML once a backtest has actually been run.
const SAMPLE_HTML = `
<html><body><table>
<tr><td>Total Net Profit:</td><td>123.45</td><td>Total Trades:</td><td>10</td></tr>
<tr><td>Gross Profit:</td><td>500.00</td><td>Profit Trades (% of total):</td><td>6 (60.00%)</td></tr>
<tr><td>Gross Loss:</td><td>-376.55</td><td>Loss Trades (% of total):</td><td>4 (40.00%)</td></tr>
<tr><td>Profit Factor:</td><td>1.33</td><td>Expected Payoff:</td><td>12.34</td></tr>
<tr><td>Balance Drawdown Maximal:</td><td>50.00 (5.00%)</td></tr>
<tr><td>Time</td><td>Deal</td><td>Symbol</td><td>Type</td></tr>
<tr><td>2024.01.01 00:00:00</td><td>1</td><td></td><td>Deposit</td></tr>
</table></body></html>
`;

const tmpFiles: string[] = [];

afterEach(() => {
  tmpFiles.length = 0;
});

describe("parseTesterReport", () => {
  it("parses a synthetic HTML report's label/value pairs", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-report-"));
    const base = join(dir, "report");
    writeFileSync(`${base}.htm`, SAMPLE_HTML, "utf8");
    tmpFiles.push(`${base}.htm`);

    const result = parseTesterReport(base);

    expect(result.success).toBe(true);
    expect(result.netProfit).toBe(123.45);
    expect(result.totalTrades).toBe(10);
    expect(result.grossProfit).toBe(500.0);
    expect(result.grossLoss).toBe(-376.55);
    expect(result.profitFactor).toBe(1.33);
    expect(result.drawdownMaximal).toBe(50.0);
    expect(result.raw["Total Net Profit"]).toBe("123.45");
    expect(result.warnings).toContain("XML report not found, parsed the HTML report table instead.");

    // The Deals sub-table further down the report has no colon-terminated labels and
    // should be excluded entirely, not misread as more label:value pairs.
    expect(result.raw["Time"]).toBeUndefined();
    expect(result.raw["2024.01.01 00:00:00"]).toBeUndefined();
  });

  it("reports failure when no report file exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-report-"));
    const result = parseTesterReport(join(dir, "missing"));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/no report file/i);
  });
});
