import { resolve, sep } from "node:path";
import { mqlRoot } from "../env/resolver.js";

export const ALLOWED_SUBDIRS = [
  "Experts",
  "Include",
  "Indicators",
  "Scripts",
  "Libraries",
  "Files",
] as const;

export class SandboxViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxViolationError";
  }
}

/**
 * Resolves a caller-supplied relative path against `<dataFolder>/MQL5`, rejecting
 * anything that isn't a plain relative path staying inside one of ALLOWED_SUBDIRS.
 * This is the single choke point every file/compile/backtest path must pass through.
 */
export function resolveSandboxedPath(dataFolder: string, relativePath: string): string {
  if (!relativePath || typeof relativePath !== "string") {
    throw new SandboxViolationError("Path must be a non-empty string");
  }

  const normalized = relativePath.replace(/\\/g, "/");

  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.startsWith("//")) {
    throw new SandboxViolationError(
      `Path must be relative to the MQL5 folder, got an absolute/rooted path: "${relativePath}"`
    );
  }

  const segments = normalized.split("/");
  if (segments.some((s) => s === "..")) {
    throw new SandboxViolationError(`Path traversal ("..") is not allowed: "${relativePath}"`);
  }

  const root = mqlRoot(dataFolder);
  const resolved = resolve(root, normalized);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;

  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new SandboxViolationError(`Resolved path escapes the MQL5 sandbox: "${relativePath}"`);
  }

  const firstSegment = segments[0];
  if (!ALLOWED_SUBDIRS.includes(firstSegment as (typeof ALLOWED_SUBDIRS)[number])) {
    throw new SandboxViolationError(
      `Path must start with one of ${ALLOWED_SUBDIRS.join(", ")}, got: "${relativePath}"`
    );
  }

  return resolved;
}
