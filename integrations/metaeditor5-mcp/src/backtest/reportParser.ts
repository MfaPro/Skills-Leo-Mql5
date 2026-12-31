import { existsSync, readFileSync } from "node:fs";
import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import type { BacktestResult } from "../types.js";

// Label variants observed across MT5 builds/locales for the tester's HTML report table.
// Verified empirically against a real report (MT5 build 6182): the exact
// labels below (Total Net Profit, Balance/Equity Drawdown Absolute/Maximal/Relative, Gross
// Profit/Loss, Profit Factor, Expected Payoff, Total Trades, Profit/Loss Trades (% of total))
// all matched directly - kept as a list (rather than a single string) in case other
// builds/locales vary. The `raw` bag on the result always carries every parsed
// label/value pair so nothing is silently lost if a label here doesn't match.
const LABEL_MAP: Record<keyof Pick<
  BacktestResult,
  | "netProfit"
  | "grossProfit"
  | "grossLoss"
  | "profitFactor"
  | "expectedPayoff"
  | "drawdownAbsolute"
  | "drawdownMaximal"
  | "drawdownRelativePct"
  | "totalTrades"
  | "profitTrades"
  | "lossTrades"
>, string[]> = {
  netProfit: ["Total Net Profit", "Net Profit"],
  grossProfit: ["Gross Profit"],
  grossLoss: ["Gross Loss"],
  profitFactor: ["Profit Factor"],
  expectedPayoff: ["Expected Payoff"],
  drawdownAbsolute: ["Balance Drawdown Absolute", "Equity Drawdown Absolute"],
  drawdownMaximal: ["Balance Drawdown Maximal", "Equity Drawdown Maximal", "Maximal Drawdown"],
  drawdownRelativePct: ["Balance Drawdown Relative", "Equity Drawdown Relative"],
  totalTrades: ["Total Trades"],
  profitTrades: ["Profit Trades (% of total)", "Profit Trades"],
  lossTrades: ["Loss Trades (% of total)", "Loss Trades"],
};

function firstNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = raw.replace(/\s/g, "").match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return undefined;
  return Number(match[0].replace(",", "."));
}

/**
 * MT5 writes the tester's .htm report UTF-16LE with a BOM, same as every other file this
 * project touches under the data folder (origin.txt, config/*.ini) - verified empirically
 * on a real report. Sniff the BOM rather than hardcoding the encoding so a differently
 * encoded report (or the plain-UTF-8 fixture in reportParser.test.ts) still parses.
 */
function readReportText(path: string): string {
  const buf = readFileSync(path);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString("utf16le").replace(/^﻿/, "");
  }
  return buf.toString("utf8").replace(/^﻿/, "");
}

function parseHtmlReport(html: string): Record<string, string> {
  const $ = cheerio.load(html);
  const raw: Record<string, string> = {};

  $("tr").each((_, row) => {
    const cells = $(row)
      .find("td")
      .map((__, td) => $(td).text().trim())
      .get();

    for (let i = 0; i + 1 < cells.length; i += 2) {
      // Verified empirically: a real label:value cell always literally ends with ':' in
      // this report (e.g. "Total Net Profit:"). Requiring that excludes the Orders/Deals/
      // Holding sub-tables further down the same document, whose cells (deal timestamps,
      // column headers like "Symbol"/"Type" with no colon) would otherwise be misread as
      // more label:value pairs.
      if (!/:$/.test(cells[i].trim())) continue;
      const label = cells[i].replace(/:$/, "").trim();
      const value = cells[i + 1].trim();
      if (label && value) raw[label] = value;
    }
  });

  return raw;
}

function parseXmlReport(xml: string): Record<string, string> {
  const parser = new XMLParser({ ignoreAttributes: false });
  const doc = parser.parse(xml);
  const raw: Record<string, string> = {};

  const flatten = (node: unknown, prefix = "") => {
    if (node === null || node === undefined) return;
    if (typeof node !== "object") {
      raw[prefix || "value"] = String(node);
      return;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      flatten(value, prefix ? `${prefix}.${key}` : key);
    }
  };
  flatten(doc);
  return raw;
}

export function parseTesterReport(reportBasePathNoExt: string): BacktestResult {
  const warnings: string[] = [];
  let raw: Record<string, string> = {};
  let reportPath: string | null = null;

  const xmlPath = `${reportBasePathNoExt}.xml`;
  const htmlPath = `${reportBasePathNoExt}.htm`;

  if (existsSync(xmlPath)) {
    reportPath = xmlPath;
    raw = parseXmlReport(readReportText(xmlPath));
  } else if (existsSync(htmlPath)) {
    reportPath = htmlPath;
    warnings.push("XML report not found, parsed the HTML report table instead.");
    raw = parseHtmlReport(readReportText(htmlPath));
  } else {
    return {
      success: false,
      reportPath: null,
      timedOut: false,
      raw: {},
      warnings: [`No report file found at ${reportBasePathNoExt}.{xml,htm}`],
      error: "Tester produced no report file.",
    };
  }

  const lookup = (labels: string[]): string | undefined => {
    for (const label of labels) {
      if (raw[label] !== undefined) return raw[label];
    }
    return undefined;
  };

  const result: BacktestResult = {
    success: true,
    reportPath,
    timedOut: false,
    netProfit: firstNumber(lookup(LABEL_MAP.netProfit)),
    grossProfit: firstNumber(lookup(LABEL_MAP.grossProfit)),
    grossLoss: firstNumber(lookup(LABEL_MAP.grossLoss)),
    profitFactor: firstNumber(lookup(LABEL_MAP.profitFactor)),
    expectedPayoff: firstNumber(lookup(LABEL_MAP.expectedPayoff)),
    drawdownAbsolute: firstNumber(lookup(LABEL_MAP.drawdownAbsolute)),
    drawdownMaximal: firstNumber(lookup(LABEL_MAP.drawdownMaximal)),
    drawdownRelativePct: firstNumber(lookup(LABEL_MAP.drawdownRelativePct)),
    totalTrades: firstNumber(lookup(LABEL_MAP.totalTrades)),
    profitTrades: firstNumber(lookup(LABEL_MAP.profitTrades)),
    lossTrades: firstNumber(lookup(LABEL_MAP.lossTrades)),
    raw,
    warnings,
  };

  if (result.netProfit === undefined && result.totalTrades === undefined) {
    result.warnings.push(
      "Could not match any known report labels - check the `raw` field for the actual labels this " +
        "MT5 build/locale produced and extend LABEL_MAP in reportParser.ts."
    );
  }

  return result;
}
