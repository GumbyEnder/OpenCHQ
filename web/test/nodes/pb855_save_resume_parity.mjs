// pb855_save_resume_parity — the save -> reload/resume state-parity guard (PB-855 card, manual
// p.27-28 Save/Load Game; rooms.mjs packMatch/unpackMatch; slots.mjs saveSlot/roomFromSlot).
//
// What breaks if this is removed:
//   - a restored field is dropped or corrupted on load (seat cash, piece position/strength, the
//     planted order's path, the oil meter, a city's owner or readiness round) and the resumed war
//     silently differs from the saved one - the exact regression class PB-205 AC2/AC5 pinned for
//     round/pieces/purse only, now extended to the fields the card names;
//   - packMatch stops writing a row fact (siteOwners / sitesUnready / siteReadyRounds) and a
//     resumed room comes back with the wrong board ownership;
//   - the resume stops being held, or the holds/seats the slot recorded do not come back.
//
// The guard is serverless on purpose: a child process owns a throwaway store (OPENCHQ_WEB_DATA)
// and runs the REAL product path - saveSlot() packs the room through packMatch into the SQLite
// `saves` row, the row is read back, roomFromSlot() runs it through unpackMatch and rebuilds the
// room. Pre-save truth is the match the room held; stored truth is the slot body; post-resume
// truth is the rebuilt match. All three are compared field for field on:
//   round number; each seat's cash; the oil budget of the oil-using era (seat.resources.fuel
//   {held, dry} plus the legacy seat fuel/dry fields, 1986); city ownership (siteOwners and the
//   rebuilt sites' owner); city readiness (sitesUnready / siteReadyRounds and the rebuilt
//   site's readyRound); piece count, position, strength and the active order (a planted two-step
//   path and the fighting flag); and the resume contract (clock held, holds and seats kept).
// The cycle completing with zero thrown errors is this guard's node-level reading of the card's
// "0 page errors"; live page-error tracking stays with pb827-save-reload-live.mjs and
// pb205-save-resume.mjs, which run the same save/resume in a browser and count pageerror frames.
//
// Verify-first (the card's step 1): pb205_save_slots pins round/pieces/sides[].cash round-trip and
// slot-body-equals-packMatch; pb205-save-resume and pb827-save-reload-live pin the live wire
// (round, purse, piece cells, owner map, page errors). Neither compares the OIL budget, city
// OWNERSHIP-vs-readiness or the planted ORDER across pre-save and post-resume, and no restore-field
// mutant existed for them. This leg closes exactly that gap; tests/e2e/pb855-save-resume-mutants.mjs
// carries the mutant battery (drop/corrupt one restored field on load -> this leg must go RED,
// byte-identical restore -> GREEN).
//
// Site ids are never written into this pin: the child takes them from the product's own 1986
// roster (board.mjs matchSites over boardPayload), the same derivation unpackMatch rebuilds from.

import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb855_save_resume_parity";

// The whole measurement, in a child that owns its store. One JSON verdict on the last stdout line;
// any throw escapes as a non-zero exit, which the parent reads as a FAIL (a throw is never ok).
function childScript(root) {
  const roomsUrl = JSON.stringify(path.join(root, "web/server/rooms.mjs"));
  const slotsUrl = JSON.stringify(path.join(root, "web/server/slots.mjs"));
  const dbUrl = JSON.stringify(path.join(root, "web/server/db.mjs"));
  const boardUrl = JSON.stringify(path.join(root, "web/server/board.mjs"));
  return `
import { db } from ${dbUrl};
import { packMatch } from ${roomsUrl};
import { saveSlot, roomFromSlot } from ${slotsUrl};
import { matchSites, boardPayload } from ${boardUrl};

const checks = [];
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => JSON.stringify(key) + ":" + canonical(value[key]))
      .join(",") + "}";
  }
  return JSON.stringify(value === undefined ? null : value);
}
function check(label, ok, actual, expected) {
  checks.push({ label, ok: Boolean(ok), actual: actual === undefined ? null : actual, expected: expected === null ? null : expected });
}
function siteOf(match, id) {
  return (match && Array.isArray(match.sites) ? match.sites : []).find((s) => String(s && s.id) === String(id)) || null;
}
function pieceOf(match, id) {
  return (match && Array.isArray(match.pieces) ? match.pieces : []).find((p) => p && p.id === id) || null;
}

try {
  // The roster is the product's own: the same matchSites(boardPayload) the rebuild reads from.
  const roster = (matchSites("1986", boardPayload()) || []).filter((s) => s && s.id !== undefined);
  if (roster.length < 3) {
    console.log(JSON.stringify({ fatal: "the 1986 roster names " + roster.length + " sites; the fixture needs three", checks }));
    process.exit(1);
  }
  const [idA, idB, idC] = roster.slice(0, 3).map((s) => String(s.id));

  // The room's held moment: an oil-using era, a round played, an oil budget that is NOT the
  // reserve (2500 < 3000, so a load that drops the meter and lets it re-seed cannot pass by
  // coincidence), a planted two-step order, a captured-and-unready city, a ready city, a neutral.
  const match = {
    era: "1986", mode: "bot", round: 7, clock: "held", moneyUnit: "millions",
    pieces: [
      { id: "blue:tank:1", side: "blue", domain: "land", kind: "tank", x: 3, y: 4,
        path: [{ x: 4, y: 4 }, { x: 5, y: 4 }], strength: 88, fighting: "red:infantry:1",
        entrenched: false, pinned: false, shots: 0, facing: "e", inactive: 0 },
      { id: "red:infantry:1", side: "red", domain: "land", kind: "infantry", x: 9, y: 2,
        path: [], strength: 100, shots: 0 },
    ],
    sides: {
      blue: { cash: 123456, fuel: 2500, dry: false, resources: { fuel: { held: 2500, dry: false } } },
      red: { cash: 654321, fuel: 3000, dry: false, resources: { fuel: { held: 3000, dry: false } } },
    },
    sites: [
      { id: idA, owner: "blue", readyRound: 0 },
      { id: idB, owner: "red", readyRound: 12 },
      { id: idC, owner: null },
    ],
  };
  const room = {
    id: "pb855-parity-room", mode: "bot", era: "1986", clock: "held", note: "",
    seats: { blue: { username: "pb855_parity", kind: "human" }, red: { username: "Bot", kind: "bot" } },
    holds: { blue: true, red: false }, holdRoom: false, speed: 2, match,
  };

  // --- the real product path: save into the store, read the row back, resume from it -----------
  const saved = saveSlot({ username: "pb855_parity", name: "Parity War", room, side: "blue" });
  if (!saved || !saved.ok) {
    console.log(JSON.stringify({ fatal: "saveSlot refused: " + JSON.stringify(saved), checks }));
    process.exit(1);
  }
  const row = db.prepare("SELECT * FROM saves WHERE id = ?").get(saved.slot.id);
  if (!row) {
    console.log(JSON.stringify({ fatal: "the slot row is missing after saveSlot", checks }));
    process.exit(1);
  }
  const state = JSON.parse(row.state);
  const stored = state.match || {};
  // Snapshot the SAVE-side facts before the resume runs: unpackMatch/migrateMatch spread shallowly,
  // so a load that corrupts a field can write through into this in-memory state object. The save
  // side must be graded on what the store actually holds, not on what the load left behind.
  const storedSnap = {
    canonical: canonical(stored),
    expectedPack: canonical(packMatch(match)),
    round: stored.round,
    blueCash: stored.sides && stored.sides.blue && stored.sides.blue.cash,
    redCash: stored.sides && stored.sides.red && stored.sides.red.cash,
    blueHeld: stored.sides && stored.sides.blue && stored.sides.blue.resources && stored.sides.blue.resources.fuel && stored.sides.blue.resources.fuel.held,
    siteOwners: structuredClone(stored.siteOwners),
    sitesUnready: structuredClone(stored.sitesUnready),
    siteReadyRounds: structuredClone(stored.siteReadyRounds),
  };
  const resumed = roomFromSlot(row, state);
  const post = resumed.match || {};

  // --- the save wrote the room's packed match, field for field (pb205 AC5, carried forward) ----
  check("the slot body is the room store's packed match",
    storedSnap.canonical === storedSnap.expectedPack, null, "canonical(packMatch(match))");

  // --- round number ----------------------------------------------------------------------------
  check("round survives the save", Number(storedSnap.round) === 7, storedSnap.round, 7);
  check("round survives the resume", Number(post.round) === 7, post.round, 7);

  // --- each seat's cash -------------------------------------------------------------------------
  check("blue cash survives the save", Number(storedSnap.blueCash) === 123456, storedSnap.blueCash, 123456);
  check("red cash survives the save", Number(storedSnap.redCash) === 654321, storedSnap.redCash, 654321);
  check("blue cash survives the resume", Number(post.sides && post.sides.blue && post.sides.blue.cash) === 123456,
    post.sides && post.sides.blue && post.sides.blue.cash, 123456);
  check("red cash survives the resume", Number(post.sides && post.sides.red && post.sides.red.cash) === 654321,
    post.sides && post.sides.red && post.sides.red.cash, 654321);

  // --- the oil budget of the oil-using era (meter + the legacy seat fields that ride with it) ---
  check("blue oil held survives the save", Number(storedSnap.blueHeld) === 2500, storedSnap.blueHeld, 2500);
  check("blue oil held survives the resume",
    Number(post.sides && post.sides.blue && post.sides.blue.resources && post.sides.blue.resources.fuel && post.sides.blue.resources.fuel.held) === 2500,
    post.sides && post.sides.blue && post.sides.blue.resources && post.sides.blue.resources.fuel && post.sides.blue.resources.fuel.held, 2500);
  check("blue oil dry flag survives the resume",
    Boolean(post.sides && post.sides.blue && post.sides.blue.resources && post.sides.blue.resources.fuel && post.sides.blue.resources.fuel.dry === false),
    post.sides && post.sides.blue && post.sides.blue.resources && post.sides.blue.resources.fuel && post.sides.blue.resources.fuel.dry, false);
  check("blue legacy seat fuel survives the resume",
    Number(post.sides && post.sides.blue && post.sides.blue.fuel) === 2500,
    post.sides && post.sides.blue && post.sides.blue.fuel, 2500);
  check("red oil held survives the resume",
    Number(post.sides && post.sides.red && post.sides.red.resources && post.sides.red.resources.fuel && post.sides.red.resources.fuel.held) === 3000,
    post.sides && post.sides.red && post.sides.red.resources && post.sides.red.resources.fuel && post.sides.red.resources.fuel.held, 3000);

  // --- city ownership: the packed row fact AND the rebuilt site ----------------------------------
  check("the packed row carries the owner map",
    Array.isArray(storedSnap.siteOwners && storedSnap.siteOwners.blue) && storedSnap.siteOwners.blue.map(String).includes(idA)
      && Array.isArray(storedSnap.siteOwners && storedSnap.siteOwners.red) && storedSnap.siteOwners.red.map(String).includes(idB),
    storedSnap.siteOwners, "blue:[" + idA + "] red:[" + idB + "]");
  const postA = siteOf(post, idA);
  const postB = siteOf(post, idB);
  const postC = siteOf(post, idC);
  check("the ready city keeps its owner on resume", postA && postA.owner === "blue", postA && postA.owner, "blue");
  check("the captured city keeps its owner on resume", postB && postB.owner === "red", postB && postB.owner, "red");
  check("the neutral city stays neutral on resume", postC && postC.owner === null, postC && postC.owner, null);

  // --- city readiness: the unready list, the ready rounds, and the rebuilt site -----------------
  check("the packed row lists the unready city",
    Array.isArray(storedSnap.sitesUnready) && storedSnap.sitesUnready.map(String).includes(idB)
      && !storedSnap.sitesUnready.map(String).includes(idA),
    storedSnap.sitesUnready, "[" + idB + "]");
  check("the packed row carries the ready round",
    storedSnap.siteReadyRounds && String(storedSnap.siteReadyRounds[idB] !== undefined ? storedSnap.siteReadyRounds[idB] : storedSnap.siteReadyRounds[String(idB)]) === "12",
    storedSnap.siteReadyRounds, { [idB]: 12 });
  check("the captured city keeps its ready round on resume",
    postB && Number(postB.readyRound) === 12, postB && postB.readyRound, 12);
  check("the ready city carries no ready round on resume",
    postA && (postA.readyRound === undefined || Number(postA.readyRound) === 0), postA && postA.readyRound, "absent or 0");

  // --- pieces: count, position, strength, the active order ---------------------------------------
  check("the piece count survives the resume", Array.isArray(post.pieces) && post.pieces.length === 2,
    post.pieces && post.pieces.length, 2);
  const tank = pieceOf(post, "blue:tank:1");
  const foot = pieceOf(post, "red:infantry:1");
  check("the tank keeps its cell on resume", tank && Number(tank.x) === 3 && Number(tank.y) === 4,
    tank ? tank.x + "," + tank.y : null, "3,4");
  check("the tank keeps its strength on resume", tank && Number(tank.strength) === 88, tank && tank.strength, 88);
  check("the planted order survives the resume",
    tank && Array.isArray(tank.path) && tank.path.length === 2
      && Number(tank.path[0].x) === 4 && Number(tank.path[0].y) === 4
      && Number(tank.path[1].x) === 5 && Number(tank.path[1].y) === 4,
    tank && tank.path, "[{4,4},{5,4}]");
  check("the fighting flag survives the resume", tank && tank.fighting === "red:infantry:1", tank && tank.fighting, "red:infantry:1");
  check("the infantry keeps its cell and strength on resume",
    foot && Number(foot.x) === 9 && Number(foot.y) === 2 && Number(foot.strength) === 100,
    foot ? foot.x + "," + foot.y + "," + foot.strength : null, "9,2,100");

  // --- the resume contract: held, and the holds/seats the slot recorded come back ----------------
  check("the resumed room is held", resumed.clock === "held" && post.clock === "held",
    resumed.clock + "/" + post.clock, "held/held");
  check("the recorded holds survive the resume",
    resumed.holds && resumed.holds.blue === true && resumed.holds.red === false,
    resumed.holds, "{blue:true, red:false}");
  check("the recorded seats survive the resume",
    resumed.seats && resumed.seats.blue && resumed.seats.blue.kind === "human"
      && String(resumed.seats.blue.username) === "pb855_parity"
      && resumed.seats.red && resumed.seats.red.kind === "bot",
    resumed.seats && resumed.seats.blue && resumed.seats.blue.kind + "/" + (resumed.seats.red && resumed.seats.red.kind),
    "human/bot");

  const failed = checks.filter((c) => !c.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, checks: checks.length, failed, siteIds: { idA, idB, idC } }));
  process.exit(failed.length === 0 ? 0 : 1);
} catch (err) {
  console.log(JSON.stringify({ fatal: err && err.message ? err.message : String(err), checks }));
  process.exit(1);
}
`;
}

export async function run(ctx) {
  const { fail } = ctx;
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
  const data = mkdtempSync(path.join(tmpdir(), "openchq-pb855-data-"));
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb855-child-"));
  const script = path.join(dir, "parity.mjs");
  writeFileSync(script, childScript(root));
  const run = spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, OPENCHQ_WEB_DATA: data },
    encoding: "utf8",
    timeout: 120000,
  });
  const stdout = String(run.stdout || "");
  const line = stdout.trim().split("\n").filter(Boolean).pop() || "";
  let verdict = null;
  try {
    verdict = JSON.parse(line);
  } catch {
    fail("pb855: the child produced no verdict: rc " + run.status + " stderr " + String(run.stderr || "").slice(0, 600));
    return;
  }
  if (verdict.fatal) {
    fail("pb855: the save/resume cycle threw: " + verdict.fatal + " :: " + String(run.stderr || "").slice(0, 400));
    return;
  }
  if (!verdict.ok || (verdict.failed || []).length) {
    const detail = (verdict.failed || [])
      .map((c) => c.label + " [actual " + JSON.stringify(c.actual) + " expected " + JSON.stringify(c.expected) + "]")
      .join("; ");
    fail("pb855: " + (detail || "the child reported failure without listing checks"));
    return;
  }
  if (run.status !== 0) {
    fail("pb855: the child exited rc " + run.status + " with no failing checks recorded: " + String(run.stderr || "").slice(0, 300));
    return;
  }
  if (!(verdict.checks >= 20)) {
    fail("pb855: the child ran only " + verdict.checks + " checks; the guard lost its teeth");
  }
}