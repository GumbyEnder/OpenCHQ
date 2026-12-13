// PB-736 node leg: box load is neither a red nor a pass.
//
// AC: load1 is recorded at the start of a run; above the threshold the bench waits for quiet up to a
// deadline and then leaves with a distinct BUSY status; the 8x/10x floor is untouched. The busy
// fixture below drives the gate with OPENCHQ_LOAD_FIXTURE, so the self-test does not have to make
// the box busy (and never runs the 1000-room probe): the gate is the code under test, not the host.

import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb736_load_busy";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // A cache-busted import: the fixture env below has to be read by a fresh module, and the suite has
  // already imported load_test.mjs once (pb234_threshold does), so a plain import would reuse it.
  const mod = await import(pathToFileURL(target).href + "?pb736=" + Date.now());
  const { busyVerdict, loadBusyThreshold, load1Now } = mod;

  // ---- the pure decision ---------------------------------------------------------------------
  if (!busyVerdict(4.86, 4.0).busy) fail("pb736: load1 4.86 against a 4.00 threshold was not read as BUSY (that is frodo's deploy window)");
  if (busyVerdict(2.5, 4.0).busy) fail("pb736: load1 2.50 against a 4.00 threshold was read as BUSY");
  if (busyVerdict(4.0, 4.0).busy) fail("pb736: the threshold must be exclusive - load1 exactly at the cut is not busy");
  if (busyVerdict(Number.NaN, 4.0).busy) fail("pb736: an unreadable load1 was read as BUSY instead of unknown");

  // ---- the fixture: a busy box leaves BUSY, and BUSY is not a pass ---------------------------
  const saved = {
    fixture: process.env.OPENCHQ_LOAD_FIXTURE,
    quiet: process.env.OPENCHQ_LOAD_QUIET_MS,
    poll: process.env.OPENCHQ_LOAD_POLL_MS,
    busy: process.env.OPENCHQ_LOAD_BUSY,
  };
  try {
    process.env.OPENCHQ_LOAD_FIXTURE = "9.5";
    process.env.OPENCHQ_LOAD_QUIET_MS = "0";
    process.env.OPENCHQ_LOAD_POLL_MS = "1";
    delete process.env.OPENCHQ_LOAD_BUSY;
    if (!busyVerdict(load1Now(), loadBusyThreshold()).busy) {
      fail("pb736: the fixture did not make the gate read a busy box (load1 " + load1Now() + ")");
    }
    let skipMessage = null;
    let threw = null;
    const busyCtx = {
      fail: (message) => { throw new Error(message); },
      skip: (message) => { skipMessage = String(message || ""); const err = new Error(skipMessage); err.skip = true; throw err; },
    };
    try {
      await mod.run(busyCtx);
    } catch (err) {
      threw = err;
    }
    if (!threw) fail("pb736: a busy fixture ran to completion - box load became a PASS");
    const message = String((threw && threw.message) || skipMessage || "");
    if (!/^BUSY:/.test(message)) fail("pb736: the busy fixture left with '" + message.slice(0, 80) + "', expected a BUSY status");
    if (!threw.skip) fail("pb736: the busy exit is not marked skip, so the suite would count it as a failure - BUSY must be its own status");
    if (!/NOT a pass/i.test(message)) fail("pb736: the BUSY line does not say it is not a pass");
  } finally {
    for (const [key, value] of Object.entries({
      OPENCHQ_LOAD_FIXTURE: saved.fixture,
      OPENCHQ_LOAD_QUIET_MS: saved.quiet,
      OPENCHQ_LOAD_POLL_MS: saved.poll,
      OPENCHQ_LOAD_BUSY: saved.busy,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // ---- the floor is the PM 15788 calibration -------------------------------------------------
  // PB-779 moved it 10 -> 9 by name (PM 15788, on frodo's fifteen samples); this pin still fails if it
  // moves without a card, which is the point of pinning it at all.
  if (mod.DEFAULT_HEADROOM !== 9) fail("pb736: DEFAULT_HEADROOM moved to " + mod.DEFAULT_HEADROOM + "; PM 15788 set the 9x floor and no later card has moved it");
  if (mod.LOAD_BUSY !== 4.0) fail("pb736: the busy threshold moved to " + mod.LOAD_BUSY + " without a calibration behind it");
}
