import { readFileSync } from "node:fs";

/**
 * origin.txt and MetaTrader's own *.ini files are written UTF-16LE with a BOM
 * (verified: 0xFF 0xFE prefix). Node's utf16le decoder ignores the BOM value
 * itself but doesn't strip it, so we trim the leading U+FEFF/whitespace here.
 */
export function readUtf16LeText(path: string): string {
  const buf = readFileSync(path);
  const text = buf.toString("utf16le");
  return text.replace(/^﻿/, "").trim();
}

export function tryReadUtf16LeText(path: string): string | null {
  try {
    return readUtf16LeText(path);
  } catch {
    return null;
  }
}

/**
 * Reads the account number (never the password) that MetaTrader currently has saved as its
 * active login, from config/common.ini's `[Common]` `Login=` key. Used only as a convenience
 * default for the Strategy Tester, which otherwise refuses to run with no account specified.
 */
export function tryReadCommonIniLogin(commonIniPath: string): string | null {
  const text = tryReadUtf16LeText(commonIniPath);
  if (!text) return null;
  const match = text.match(/^Login=(\d+)\s*$/m);
  return match ? match[1] : null;
}
