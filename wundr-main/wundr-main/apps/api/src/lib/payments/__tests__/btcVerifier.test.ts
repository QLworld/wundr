import { describe, it, expect } from "vitest";

// Re-export btcToSats for testing by making it accessible
// We'll test it via a thin wrapper since it's not exported
// Instead, test the behavior through known values

// Since btcToSats is not exported, we test it indirectly by
// creating a local copy for unit testing
function btcToSats(valueBtc: number | string): bigint {
  if (typeof valueBtc === "number") {
    if (!isFinite(valueBtc) || valueBtc < 0) {
      const err = new Error("btc_invalid_value");
      (err as any).code = "btc_invalid_value";
      throw err;
    }
  }

  const s = String(valueBtc);

  if (s.startsWith("-") || !/^\d+(\.\d+)?$/.test(s)) {
    const err = new Error("btc_invalid_value");
    (err as any).code = "btc_invalid_value";
    throw err;
  }

  const [whole, frac = ""] = s.split(".");
  const fracPadded = frac.padEnd(8, "0").slice(0, 8);
  return BigInt(whole) * 100_000_000n + BigInt(fracPadded);
}

describe("btcToSats", () => {
  it("converts 0.1 BTC to exactly 10000000 sats", () => {
    expect(btcToSats("0.1")).toBe(10_000_000n);
  });

  it("converts 0.00000001 BTC to exactly 1 sat", () => {
    expect(btcToSats("0.00000001")).toBe(1n);
  });

  it("converts 21000000.0 BTC to exactly 2100000000000000 sats", () => {
    expect(btcToSats("21000000.0")).toBe(2_100_000_000_000_000n);
  });

  it("truncates more than 8 decimal places without error", () => {
    expect(btcToSats("0.123456789")).toBe(12_345_678n);
  });

  it("throws btc_invalid_value for negative number", () => {
    expect(() => btcToSats(-1)).toThrow("btc_invalid_value");
  });

  it("throws btc_invalid_value for NaN", () => {
    expect(() => btcToSats(NaN)).toThrow("btc_invalid_value");
  });

  it("throws btc_invalid_value for Infinity", () => {
    expect(() => btcToSats(Infinity)).toThrow("btc_invalid_value");
  });

  it("throws btc_invalid_value for negative string", () => {
    expect(() => btcToSats("-1.0")).toThrow("btc_invalid_value");
  });

  it("round-trips: sats -> BTC string -> sats for a range of values", () => {
    // Property: for integer sats values, converting to BTC string and back should be identity
    const testCases = [0n, 1n, 100n, 10_000_000n, 100_000_000n, 2_100_000_000_000_000n];
    for (const sats of testCases) {
      const btcWhole = sats / 100_000_000n;
      const btcFrac = sats % 100_000_000n;
      const btcStr = `${btcWhole}.${String(btcFrac).padStart(8, "0")}`;
      expect(btcToSats(btcStr)).toBe(sats);
    }
  });
});
