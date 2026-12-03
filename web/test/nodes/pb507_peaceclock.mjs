// pb507_peaceclock — the mandatory peace window is a REAL-TIME clock, not a round count.
//
// PB-507 (PM 12352, report 12346). The original counts DS:0x157E: seeded per scenario (0x1DDE =
// 7646 in 1986, 0x4AAB = 19115 in 2023, 0xFFFF = none in 1942), decremented at ~59.17 units/s of
// wall time at EVERY speed including 0, stopping at 0. The printed counter runs at 0.926x wall
// time, so the readout is units / 63.717: 1986 opens at 2:00.0, 2023 at 5:00.0.
//
// What breaks if this is removed:
//   (a) the seeds and the readout divisor stop coming from config and a round count creeps back;
//   (b) `stepPeace` is not wired into the lobby ABOVE the speed-0 branch, so a paused room's window
//       freezes - which is the "speed-0 leak" the card copies from the exe;
//   (c) the window re-arms on an agreed cease fire, when it is armed once, at the deal;
//   (d) the displayed value is computed on the page instead of from the server's own label.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs, the same way clock_gate.mjs does.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import {
  PEACE_NOT_ELAPSED,
  enterPeace,
  mandatoryUnitsForEra,
  openingPeace,
  peaceLabel,
  peaceOf,
  resumeWar,
  stepPeace,
} from "../../server/peace.mjs";
import { peaceRules, resetRules } from "../../server/rules.mjs";

export const name = "pb507_peaceclock";

const here = path.dirname(fileURLToPath(import.meta.url));
const shippedPath = path.resolve(here, "..", "..", "..", "config", "game.json");

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label) {
  if (!value) fail(label);
}

function near(actual, expected, tolerance, label) {
  if (!(Math.abs(Number(actual) - expected) <= tolerance)) {
    fail(label + ": expected " + expected + " +/- " + tolerance + ", got " + actual);
  }
}

function coldWar(era = "1986") {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  return match;
}

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}


// The window's numbers live in config, and the SUITE runs its server on a config that clears them
// (web/test/run.mjs writes suite-game.json so its wartime socket legs do not wait two minutes).
// This test grades the SHIPPED numbers, so every arm that reads them runs on a config that carries
// them, exactly as the deployed file does - the same shape pb245's withPeaceConfig uses.
async function withShippedPeace(fn) {
  const base = process.env.OPENCHQ_CONFIG || shippedPath;
  const cfg = JSON.parse(readFileSync(base, "utf8"));
  cfg.peace = {
    ...(cfg.peace || {}),
    mandatoryUnits: { "1986": 7646, "2023": 19115 },
    unitsPerSecond: 59.17,
    displayUnitsPerSecond: 63.717,
  };
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb507-cfg-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(cfg, null, 2));
  const before = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = before;
    resetRules();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
  }
}

export async function run(ctx) {
  await withShippedPeace(async () => {

  // ---- (a) the seeds and the divisor are the shipped config's ------------------------------
  {
    const shipped = JSON.parse(readFileSync(shippedPath, "utf8"));
    const block = shipped.peace || {};
    eq(block.mandatoryUnits, { "1986": 7646, "2023": 19115 }, "the shipped seeds are the exe's 0x1DDE and 0x4AAB");
    eq(Object.hasOwn(block, "mandatoryRounds"), false, "no round-count window survives in the config");
    eq(block.unitsPerSecond, 59.17, "the shipped decrement is the measured 59.17 units/s");
    eq(block.displayUnitsPerSecond, 63.717, "the readout divisor is the measured 0.926x display rate");
    eq(mandatoryUnitsForEra("1986"), 7646, "1986's seed");
    eq(mandatoryUnitsForEra("2023"), 19115, "2023's seed");
    eq(mandatoryUnitsForEra("1942"), 0, "1942 seeds 0xFFFF: no window at all");
    eq(openingPeace("1942"), null, "1942 does not open at peace");
    eq(peaceRules().mandatoryUnits["1986"], 7646, "peaceRules carries the same seed the module reads");
    // The card forbids the retired per-round constant: it must not be anywhere in the peace block.
    ok(!/47\.[0-9]/.test(JSON.stringify(block)), "a 47.x-per-second constant is back in the peace config");
  }

  // ---- (d) the readout is units / 63.717, M:SS.d --------------------------------------------
  {
    eq(peaceLabel(120), "2:00.0", "7646 / 63.717 = 2:00.0");
    eq(peaceLabel(300), "5:00.0", "19115 / 63.717 = 5:00.0");
    eq(peaceLabel(0), "0:00.0", "zero prints 0:00.0");
    eq(peaceLabel(0.04), "0:00.0", "four hundredths prints 0:00.0");
    eq(peaceLabel(0.05), "0:00.1", "the tenths are the exe's displayed tenths");
    eq(peaceLabel(1.99), "0:02.0", "the label rounds, so the seed prints the value the exe prints");
    eq(peaceLabel(-4), "0:00.0", "a negative count reads as elapsed, not as negative time");
    eq(peaceLabel(129.6), "2:09.6", "the last wall second of the 1986 window");
    const match = coldWar("1986");
    eq(peaceOf(match).label, "2:00.0", "a dealt 1986 match prints 2:00.0");
    near(peaceOf(match).seconds, 120, 0.01, "7646 units display as 120.0 s");
    eq(peaceOf(match).canResume, false, "the counter holds Begin Hostilities at the deal");
    eq(peaceOf(coldWar("2023")).label, "5:00.0", "a dealt 2023 match prints 5:00.0");
  }

  // ---- (b) the rate, in isolation ---------------------------------------------------------
  {
    const match = coldWar("1986");
    eq(stepPeace(match, 1000, true), 0, "the first beat only stamps the clock - a load must not spend time");
    near(stepPeace(match, 2000, true), 59.17, 1e-9, "one second of running peace spends 59.17 units");
    near(match.peace.units, 7646 - 59.17, 1e-9, "the window holds seed - rate x seconds");
    near(peaceOf(match).seconds, (7646 - 59.17) / 63.717, 1e-9, "the readout divides by the display rate");
    // A held clock pauses the window, and the pause is not spent on the resume.
    const before = match.peace.units;
    stepPeace(match, 3000, false);
    eq(match.peace.units, before, "a held room spends no peace time");
    stepPeace(match, 4000, true);
    near(match.peace.units, before - 59.17, 1e-9, "the held second is not charged on the resume");
    // No backlog: a gap longer than a beat is a reload, not play.
    const stale = match.peace.units;
    eq(stepPeace(match, 4000 + 60000, true), 0, "a 60 s gap spends nothing");
    eq(match.peace.units, stale, "a reload does not eat the window");
    // Clamp at zero, and once zero it stays zero.
    const done = coldWar("1986");
    let t = 1000;
    stepPeace(done, t, true);
    // Beats of a real length, not one impossible jump: the backlog guard is the previous arm.
    for (let beat = 0; beat < 200 && done.peace.units > 0; beat += 1) {
      t += 2000;
      stepPeace(done, t, true);
    }
    eq(done.peace.units, 0, "the window clamps at zero, never negative");
    const after = stepPeace(done, t + 50, true);
    eq(after, 0, "an elapsed window spends nothing more");
    eq(done.peace.units, 0, "an elapsed window never re-arms itself");
    eq(peaceOf(done).canResume, true, "the war opens at zero");
  }

  // ---- (c) the gate is the counter, and an agreed cease fire arms no window ----------------
  {
    const match = coldWar("1986");
    const early = resumeWar(match, "blue", 4);
    ok(early.error, "Begin Hostilities was allowed while the counter runs");
    eq(early.error, PEACE_NOT_ELAPSED + ": 2:00.0 left.", "the refusal's whole sentence: rule and clock");
    eq(early.remaining, "2:00.0", "the refusal names the time left, in the display unit");
    eq(peaceOf(match).active, true, "a refused press changes nothing");
    match.peace.units = 0;
    const at = resumeWar(match, "blue", 4);
    ok(at && at.ok, "Begin Hostilities at zero was refused: " + JSON.stringify(at && at.error));
    eq(peaceOf(match).active, false, "the war is on");
    eq(peaceOf(match).brokenBy, "blue", "the state names the breaker");
    // Never re-arm: a truce agreed during the war carries no mandatory units.
    const truce = enterPeace(match, "red", 9);
    eq(truce.units, 0, "an agreed cease fire arms no window");
    eq(peaceOf(match).canResume, true, "an agreed cease fire may be left at once");
    ok(resumeWar(match, "blue", 9).ok, "the agreed cease fire was refused: the window re-armed itself");
  }

  // ---- (b, wiring) the LOBBY steps the window above the speed-0 branch -------------------
  {
    const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb507-"));
    const saved = process.env.OPENCHQ_WEB_DATA;
    process.env.OPENCHQ_WEB_DATA = dir;
    try {
      const { createLobby } = await import("../../server/lobby.mjs");
      const gate = createLobby();
      const users = { 0: "pb507_zero", 1: "pb507_one", held: "pb507_held" };
      const peers = {};
      for (const [tag, user] of Object.entries(users)) {
        const peer = fakePeer();
        peers[tag] = peer;
        gate.join(user, peer);
        const room = gate.handle(user, { op: "bot", era: "1986", side: "blue" });
        if (!room || room.error) fail("could not open a 1986 bot room for " + user + ": " + JSON.stringify(room));
        gate.handle(user, { op: "fullframes", on: true });
        if (tag === "held") continue;
        const runResult = gate.handle(user, { op: "run" });
        if (!runResult || runResult.error) fail("could not start the clock for " + user + ": " + JSON.stringify(runResult));
        gate.handle(user, { op: "speed", speed: Number(tag) });
      }

      const start = Date.now() + 1000;
      const BEATS = 40; // 2 s of wall clock
      for (let beat = 0; beat <= BEATS; beat++) gate.tickRooms(start + beat * 50);

      const latest = (tag) => {
        const frames = peers[tag].box.filter((message) => message && message.op === "room" && message.room);
        if (!frames.length) fail(tag + " received no room frame at all");
        return frames[frames.length - 1].room;
      };

      const zero = latest("0");
      ok(zero.peace && zero.peace.active === true, "the speed-0 room lost its peace state");
      eq(zero.round, 0, "speed 0 advanced a round; the fixture would not prove the peace clock");
      near(zero.peace.units, 7646 - 59.17 * (BEATS * 50) / 1000, 1.0,
        "the speed-0 room's window did not run (the exe's clock does not stop at speed 0)");
      ok(zero.peace.label !== "2:00.0", "the served counter never moved at speed 0");

      const one = latest("1");
      near(one.peace.units, zero.peace.units, 1.5, "the window ran at a different rate at speed 1");

      const held = latest("held");
      ok(held.peace && held.peace.active === true, "the held room lost its peace state");
      eq(held.peace.units, 7646, "a held room's window moved; a held clock pauses the peace");
      eq(held.peace.label, "2:00.0", "a held room still prints the deal's 2:00.0");

      console.log(
        "peace clock: " + BEATS + " beats of 50 ms at speed 0 -> " + zero.peace.units.toFixed(2) +
        " units (" + zero.peace.label + "), speed 1 -> " + one.peace.units.toFixed(2) +
        " units, held -> " + held.peace.units + " units"
      );
    } finally {
      if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
      else process.env.OPENCHQ_WEB_DATA = saved;
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
    }
  }
  });
}
