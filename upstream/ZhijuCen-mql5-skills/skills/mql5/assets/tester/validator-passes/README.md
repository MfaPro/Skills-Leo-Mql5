# Validator-pass replay matrix (pre-upload)

Four single-test INIs that replay the four passes the MQL5 Market validator
runs in spirit: a funded FX major, a metal on a higher timeframe, a second FX
major on a lower timeframe, and a **1.00 USD margin pass**. The full rationale,
retcode-to-guard table and checklist live in
`references/quick-ref-market-validation.md`; this directory is only the runnable
half.

The validator's exact matrix is not published and its broker is MetaQuotes-Demo.
These files reproduce the *conditions*, not the results. A green run here is
evidence; a green run on one broker with one deposit is not.

## Procedure

1. Compile and deploy the EA: `mql5_helper.py deploy YOUR_EA.mq5`.
2. Make one INI concrete (all four share the same two TODOs):
   - `Expert=YOUR_EA.ex5` -> the deployed file name;
   - regenerate `[TesterInputs]` with
     `mql5_helper.py init-ini YOUR_EA.mq5` and paste its output, so no input
     falls back to a last-used value.
3. Keep the INI's path **space-free** (the tester uses it in place as
   `/config:`).
4. Run each pass, collecting reports into one directory:
   `mql5_helper.py tester pass1-EURUSD-H1-netting.ini -o OUTDIR`.
5. **Grep the tester journal before reading the profit metrics.** A single hit
   is a validation blocker even when the report looks profitable:

   ```
   not enough money|Volume limit|Market closed|Invalid price|close to market|Invalid volume|Invalid stops
   ```

   `mql5_helper.py tester` prints the journal path; the day file is UTF-16LE
   (`logs\YYYYMMDD.log`), so grep it after conversion, or read the helper's
   summary which already extracts key lines.
6. For pass 4 (1.00 USD) the acceptance criterion is inverted: the EA may open
   nothing at all, but it must **not** emit an error line and must keep running
   (the report shows no deals, not a stopped EA).

## Pass notes

| INI | purpose | typical history need |
| --- | --- | --- |
| `pass1-EURUSD-H1-netting.ini` | baseline; netting account, merged volume | 2 years H1 |
| `pass2-XAUUSD-D1.ini` | contract size / tick value / stops level differ from FX | 2 years D1 |
| `pass3-GBPUSD-M30.ini` | per-direction volume cap + pending lifecycle | 2 years M30 |
| `pass4-EURUSD-M1-tiny.ini` | margin (10019) on a 1.00 USD account | 3 months M1 |

`ExecutionMode=500` reproduces the validator's execution delay (2 × 250 ms).
Under this delay a few 10015 `[Invalid price]` lines are environmental, not a
source defect; set `ExecutionMode=0` to isolate a real price bug
(`references/quick-ref-market-validation.md` §10).

## Notes and limitations

- Symbol names are broker-specific. If the terminal has `XAUUSD.a` or no metal
  at all, adjust the INI (and `SYMBOL_TRADE_STOPS_LEVEL` understanding) instead
  of assuming the guard is unnecessary.
- `Model=4` (real ticks) is the honest model but slow; `Model=1` is acceptable
  for a quick guard smoke test, never for a performance verdict.
- The date ranges are placeholders. Keep the same *shape* (2 years H1/M30/D1,
  3 months M1) rather than the exact dates.
- Pass 4 is the cheapest way to catch class D (pending leg armed, refused at
  trigger) — do not skip it because "the EA has a balance check".
- The INIs are ASCII on purpose: MT5's own export is UTF-16LE, and both
  encodings are accepted. Do not add non-ASCII comment text; the files are
  read by the tester, and this directory doubles as documentation.
