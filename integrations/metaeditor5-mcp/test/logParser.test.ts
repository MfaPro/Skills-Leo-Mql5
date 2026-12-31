import { describe, expect, it } from "vitest";
import { parseCompileLog } from "../src/compile/logParser.js";

// Fixture built from a real MetaEditor64.exe /log run against a deliberately broken .mq5
// file during implementation verification.
const SAMPLE_LOG_LINES = [
  String.raw`C:\dev\BrokenTest.mq5 : information: compiling C:\dev\BrokenTest.mq5`,
  String.raw`C:\dev\BrokenTest.mq5(4,13) : warning 93: implicit conversion from 'string' to 'int'`,
  String.raw`C:\dev\BrokenTest.mq5(5,10) : error 256: undeclared identifier 'y'`,
  "Result: 1 errors, 1 warnings",
];

function toUtf16LeBuffer(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
}

describe("parseCompileLog", () => {
  it("parses errors, warnings, and the summary line from a real captured log", () => {
    const parsed = parseCompileLog(toUtf16LeBuffer(SAMPLE_LOG_LINES.join("\r\n")));

    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toMatchObject({ line: 5, column: 10, code: "256", text: "undeclared identifier 'y'" });

    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toMatchObject({
      line: 4,
      column: 13,
      code: "93",
      text: "implicit conversion from 'string' to 'int'",
    });

    expect(parsed.summaryLine).toBe("Result: 1 errors, 1 warnings");
  });

  it("parses a clean compile with zero errors", () => {
    const parsed = parseCompileLog(
      toUtf16LeBuffer(["C:\\a.mq5 : information: compiling C:\\a.mq5", "Result: 0 errors, 0 warnings, 4289 ms elapsed, cpu='X64 Regular'"].join("\r\n"))
    );
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.summaryLine).toMatch(/^Result: 0 errors, 0 warnings/);
  });
});
