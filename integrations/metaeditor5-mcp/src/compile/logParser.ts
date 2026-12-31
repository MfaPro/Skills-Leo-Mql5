import type { CompileMessage } from "../types.js";

// Verified empirically against a real MetaEditor64.exe /log output:
//   C:\path\file.mq5(4,13) : warning 93: implicit conversion from 'string' to 'int'
//   C:\path\file.mq5(5,10) : error 256: undeclared identifier 'y'
//   Result: 1 errors, 1 warnings
const MESSAGE_RE = /^(.*)\((\d+),(\d+)\)\s*:\s*(error|warning)\s+(\d+):\s*(.*)$/;
const SUMMARY_RE = /^Result:\s*(\d+)\s*errors?,\s*(\d+)\s*warnings?/i;

export interface ParsedLog {
  errors: CompileMessage[];
  warnings: CompileMessage[];
  summaryLine: string | null;
  lines: string[];
}

export function parseCompileLog(rawUtf16leBuffer: Buffer): ParsedLog {
  const text = rawUtf16leBuffer.toString("utf16le").replace(/^﻿/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);

  const errors: CompileMessage[] = [];
  const warnings: CompileMessage[] = [];
  let summaryLine: string | null = null;

  for (const line of lines) {
    const summaryMatch = line.match(SUMMARY_RE);
    if (summaryMatch) {
      summaryLine = line;
      continue;
    }

    const match = line.match(MESSAGE_RE);
    if (!match) continue;
    const [, file, lineNo, col, kind, code, text] = match;
    const message: CompileMessage = {
      file,
      line: Number(lineNo),
      column: Number(col),
      code,
      text,
    };
    if (kind === "error") errors.push(message);
    else warnings.push(message);
  }

  return { errors, warnings, summaryLine, lines };
}
