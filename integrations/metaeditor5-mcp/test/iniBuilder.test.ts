import { describe, expect, it } from "vitest";
import { buildTesterIni } from "../src/backtest/iniBuilder.js";
import type { BacktestParams } from "../src/types.js";

const VALID: BacktestParams = {
  expertPath: "Advisors/ExpertMACD",
  symbol: "EURUSD",
  period: "H1",
  fromDate: "2024.01.01",
  toDate: "2024.02.01",
  login: "12345678",
};

describe("buildTesterIni", () => {
  it("builds a well-formed ini for valid params", () => {
    const ini = buildTesterIni(VALID);
    expect(ini).toContain("Login=12345678");
    expect(ini).toContain("Symbol=EURUSD");
    expect(ini).toContain("ShutdownTerminal=1");
  });

  it("converts expertPath to backslashes (MetaTrader ignores forward slashes silently)", () => {
    const ini = buildTesterIni(VALID);
    expect(ini).toContain("Expert=Advisors\\ExpertMACD");
    expect(ini).not.toContain("Expert=Advisors/ExpertMACD");
  });

  it("rejects a missing login with no MCP_MT5_LOGIN fallback", () => {
    const { login, ...rest } = VALID;
    expect(() => buildTesterIni(rest as BacktestParams)).toThrow(/no account login/i);
  });

  it("rejects an invalid symbol", () => {
    expect(() => buildTesterIni({ ...VALID, symbol: "EUR/USD; [Other]" })).toThrow();
  });

  it("rejects ini-injection via a newline in a string field", () => {
    expect(() => buildTesterIni({ ...VALID, symbol: "EURUSD\r\nShutdownTerminal=0" })).toThrow();
  });

  it("rejects a malformed date", () => {
    expect(() => buildTesterIni({ ...VALID, fromDate: "01/01/2024" })).toThrow();
  });

  it("rejects an invalid login", () => {
    expect(() => buildTesterIni({ ...VALID, login: "not-a-number" })).toThrow();
  });

  it("rejects a bad leverage format", () => {
    expect(() => buildTesterIni({ ...VALID, leverage: "100:1" })).toThrow();
  });
});
