import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readUtf16LeText } from "../env/iniCodec.js";

function journalDir(dataFolder: string): string {
  return join(dataFolder, "MQL5", "logs");
}

export function listJournalDates(dataFolder: string): string[] {
  const dir = journalDir(dataFolder);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{8}\.log$/.test(f))
    .map((f) => f.slice(0, 8))
    .sort();
}

export function readJournal(dataFolder: string, opts?: { date?: string; tailLines?: number }): string {
  const dates = listJournalDates(dataFolder);
  if (dates.length === 0) {
    return "No journal log files found under MQL5/logs.";
  }
  const date = opts?.date ?? dates[dates.length - 1];
  const path = join(journalDir(dataFolder), `${date}.log`);
  if (!existsSync(path)) {
    return `No journal for date ${date}. Available dates: ${dates.join(", ")}`;
  }

  const text = readUtf16LeText(path);
  if (!opts?.tailLines) return text;

  const lines = text.split(/\r?\n/);
  return lines.slice(-opts.tailLines).join("\n");
}
