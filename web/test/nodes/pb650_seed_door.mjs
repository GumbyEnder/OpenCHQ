// PB-650 — room creation takes an optional match seed, honoured ONLY through the e2e/test door.
//
// The card (PM 14104 §4, 14123 §4): a pinned deal has to be the SAME board `capital_open` grades, or
// a leg that quotes a seed is quoting a deal the server never dealt. Before this, the bot op carried
// no seed field at all (soak.mjs's own header said so), so `--capital-seed` only re-opened the deal
// in-process and compared it to a frame that had been drawn from a FRESH random seed: the
// 403252527 deal that produced New York/Leningrad in a room produced San Francisco/Leningrad through
// capital_open.
//
// Pinned here, all against a real lobby object (createLobby, the same one main.mjs builds):
//   a. a forced seed on the test door is the room's own seed, and the room deals exactly what
//      openMatch + seedOwners (capital_open's path) deals for that seed - 1918, 1942, 1986 and the
//      rolled 2023 board at 403252527, plus one 1986 arm at a second seed;
//   b. the same seed opens the same deal twice (2023, the only era whose capitals the seed draws);
//   c. the PUBLIC room-open path ignores a supplied seed: an ordinary account that sends one gets a
//      freshly minted seed, not the pinned one, so the lobby can never be made to deal a chosen
//      board;
//   d. the door needs BOTH facts - a marked test account AND the host flag. A marked account on a
//      host without OPENCHQ_DEBUG=1 is ignored too, which is the deployed-host shape.
//
// The seed is not player furniture: the launch form (web/public/app.js) carries no such field, and
// the only leg that sends one is a soak on a test host, through the page's own send().

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { makeAsserts } from "../pb224_helpers.mjs";

export const name = "pb650_seed_door";

const PIN = 403252527;
const SECOND_1986_SEED = 8675309;

// capital_open's own path, in-process: the board the era's site list makes, seedOwners, then the
// capital set joined to the live site records - the same three calls capital_open.mjs makes.
function capitalOpenDeal(era, seed) {
  const match = openMatch(era, matchSites(era), seed === null ? {} : { seed });
  seedOwners(match);
  const list = (match.capitalSet && match.capitalSet.list) || [];
  return {
    seed: match.capitalSeed ?? null,
    capitals: list.map((capital) => {
      const site = (match.sites || []).find((place) => String(place.id) === String(capital.siteId));
      const owner = site && (site.owner === "blue" || site.owner === "red") ? site.owner : null;
      return { siteId: Number(capital.siteId), name: String(capital.name || ""), owner };
    }),
  };
}

// One bot room through the wire op the page sends. `test` is PB-437's marker, passed exactly as
// main.mjs passes it (the session row's users.is_test), never as a field of the message.
function openRoom(gate, who, { test, era, seed }) {
  const sent = [];
  gate.join(who, { send: (message) => sent.push(message), close() {}, onclose: null }, test ? { test: true } : {});
  const started = gate.handle(who, { op: "bot", era, side: "blue", seed });
  if (!started || started.error) {
    throw new Error("PB-650 fixture: the bot room was refused: " + (started && started.error));
  }
  const frame = sent.filter((message) => message.op === "room" && message.room).pop();
  const id = frame && frame.room ? frame.room.id : null;
  if (!id) throw new Error("PB-650 fixture: the bot room never sent a room frame");
  const dump = gate.debugRoom(id);
  if (!dump) throw new Error("PB-650 fixture: the room has no debug dump");
  return { id, dump };
}

export async function run() {
  const t = makeAsserts(name);
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb650-"));
  const savedData = process.env.OPENCHQ_WEB_DATA;
  const savedDebug = process.env.OPENCHQ_DEBUG;
  process.env.OPENCHQ_WEB_DATA = dir;
  process.env.OPENCHQ_DEBUG = "1";
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();

    // ---- (a) the test door pins the deal, and it is capital_open's deal ------------------------
    for (const era of ["1918", "1942", "1986", "2023"]) {
      const room = openRoom(gate, "pb650_pin_" + era, { test: true, era, seed: PIN });
      const want = capitalOpenDeal(era, PIN);
      t.eq("PB-650 AC(c): " + era + " 403252527 - the room's own seed is the pinned seed",
        room.dump.capitalSeed, PIN);
      t.eq("PB-650 AC(c): " + era + " 403252527 - the room deals what capital_open deals",
        room.dump.capitals, want.capitals);
    }

    // The second 1986 seed: the seed is carried even where the era's capitals come from the file, so
    // the arm proves the field reaches openMatch rather than riding a coincidental roll.
    {
      const room = openRoom(gate, "pb650_pin_1986b", { test: true, era: "1986", seed: SECOND_1986_SEED });
      t.eq("PB-650 AC(c): 1986 second seed - the room carries it", room.dump.capitalSeed, SECOND_1986_SEED);
      t.eq("PB-650 AC(c): 1986 second seed - the file capitals are unchanged",
        room.dump.capitals, capitalOpenDeal("1986", SECOND_1986_SEED).capitals);
    }

    // ---- (b) the same seed opens the same deal twice (2023 is the rolled board) ---------------
    {
      const first = openRoom(gate, "pb650_repeat_a", { test: true, era: "2023", seed: PIN });
      const second = openRoom(gate, "pb650_repeat_b", { test: true, era: "2023", seed: PIN });
      t.eq("PB-650 AC: the same seed deals the same capitals twice",
        [first.dump.capitalSeed, first.dump.capitals], [second.dump.capitalSeed, second.dump.capitals]);
      t.eq("PB-650 AC: the repeat is the capital_open deal, not merely self-consistent",
        second.dump.capitals, capitalOpenDeal("2023", PIN).capitals);
    }

    // ---- (c) the public path ignores a supplied seed ------------------------------------------
    {
      const room = openRoom(gate, "pb650_public", { test: false, era: "2023", seed: PIN });
      const seed = Number(room.dump.capitalSeed);
      t.ok("PB-650 AC: an ordinary lobby room does NOT take the supplied seed",
        Number.isInteger(seed) && seed !== PIN, "capitalSeed " + room.dump.capitalSeed);
      t.eq("PB-650 AC: the public room still deals a full capital set",
        room.dump.capitals.length, capitalOpenDeal("2023", PIN).capitals.length);
    }

    // ---- (d) a marked account on a host without the flag is ignored too ------------------------
    {
      delete process.env.OPENCHQ_DEBUG;
      const room = openRoom(gate, "pb650_hostflag", { test: true, era: "2023", seed: PIN });
      const seed = Number(room.dump.capitalSeed);
      t.ok("PB-650: the test door needs the host flag as well as the marked account",
        Number.isInteger(seed) && seed !== PIN, "capitalSeed " + room.dump.capitalSeed);
    }
    process.env.OPENCHQ_DEBUG = "1";

    return t.line();
  } finally {
    if (savedData === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = savedData;
    if (savedDebug === undefined) delete process.env.OPENCHQ_DEBUG;
    else process.env.OPENCHQ_DEBUG = savedDebug;
    rmSync(dir, { recursive: true, force: true });
  }
}
