import { describe, expect, it } from "vitest";
import { resolveSandboxedPath, SandboxViolationError } from "../src/fs/sandbox.js";

const DATA_FOLDER = "C:\\fake\\data";

describe("resolveSandboxedPath", () => {
  it("resolves a valid path under an allowed subdir", () => {
    const resolved = resolveSandboxedPath(DATA_FOLDER, "Experts/Advisors/MyEA.mq5");
    expect(resolved).toMatch(/MQL5[\\/]Experts[\\/]Advisors[\\/]MyEA\.mq5$/);
  });

  it("rejects .. traversal", () => {
    expect(() => resolveSandboxedPath(DATA_FOLDER, "Experts/../../../Windows/System32")).toThrow(
      SandboxViolationError
    );
  });

  it("rejects absolute paths", () => {
    expect(() => resolveSandboxedPath(DATA_FOLDER, "C:\\Windows\\System32\\evil.dll")).toThrow(
      SandboxViolationError
    );
  });

  it("rejects UNC paths", () => {
    expect(() => resolveSandboxedPath(DATA_FOLDER, "//server/share/file.mq5")).toThrow(SandboxViolationError);
  });

  it("rejects paths outside the allowed subdirs", () => {
    expect(() => resolveSandboxedPath(DATA_FOLDER, "config/terminal.ini")).toThrow(SandboxViolationError);
  });

  it("rejects an empty path", () => {
    expect(() => resolveSandboxedPath(DATA_FOLDER, "")).toThrow(SandboxViolationError);
  });
});
