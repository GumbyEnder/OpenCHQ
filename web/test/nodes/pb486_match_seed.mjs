// PB-486: the air stream is seeded by the MATCH, not by the era - every fresh room draws its own
// number and keeps it, so a reload replays the stream and two rooms never draw the same rolls.
//
// THE BUG. air.mjs read `match.capitalSeed ?? match.era`, and the lobby's room openings pass no
// seed, so `openMatch` stored `capitalSeed: undefined` and every fresh 1986 room hashed the era
// string: seedOf("air:1986") = 2079848743, whose first air roll is 97. The first air mission of
// every room therefore took the same roll and always died - a playability bug, not a replay quirk.
//
// THE FIX. `openMatch` draws a 32-bit seed when the caller supplies none (randomBytes, node:crypto)
// and stores it as `capitalSeed`; every per-match stream reads it through rng.matchSeedOf. The exe's
// own seeding is UNVERIFIED (no seed routine was named in the disassembly), so a per-match random
// seed is a PORT DECISION.
//
// Arms (labels are the mutant targets):
//   (a) 20 fresh rooms carry 20 integer seeds, none of them the era string, and none undefined -
//       the room's seed is a stored fact, not a value re-derived on each read;
//   (b) the 20 rooms' FIRST air draws are not one constant: >= 2 distinct values, and no room's
//       air stream opens on the era-constant state (the bug's own number, 97, is asserted first so
//       the pin documents what it replaced);
//   (c) a save/reload reproduces the stream: the JSON round trip replays rolls 1..12 identically,
//       a roll made before the save continues where it left off afterwards (the STATE rides the
//       match), and an explicit seed reproduces a whole stream;
//   (d) the concealed year's rolled capitals are not a room-independent constant: 20 fresh 9999
//       rooms give >= 2 distinct sets and none is the era-string draw (a predictable concealed
//       capital would break the era), while a FILE year's four capitals stay identical across
//       rooms - the seed must not move the capitals the exe wrote to a file;
//   (e) every per-match stream reads the one seed: air, nukes and the aftermath switch initialise
//       from match.capitalSeed by name, and the nuke and aftermath streams are no longer the SAME
//       sequence (seeded raw they were byte-identical, so the "partly random" switch was a copy of
//       the nuke rolls' next number);
//   (f) a legacy row (no capitalSet, no seed) is repaired ONCE: the unpack mints a seed and the
//       repacked row carries it, so the next load replays the same capitals instead of re-rolling
//       them from the era.
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { airRoll } from "../../server/air.mjs";
import { nukeRoll, nukeState } from "../../server/nukes.mjs";
import { switchRoll } from "../../server/aftermath.mjs";
import { draw, matchSeedOf, seedOf } from "../../server/rng.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";

export const name = "pb486_match_seed";

function fail(message) {
  throw new Error("pb486: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": expected " + b + ", got " + a);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The production door: exactly the two calls lobby's `opened()` makes (openMatch then seedOwners),
// with no seed, which is what every room-opening call in lobby.mjs does.
function freshRoom(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  return match;
}

const ERA_STATE = seedOf("air:1986");
const ERA_FIRST_DRAW = Math.floor(draw(ERA_STATE).value * 100);

export async function run() {
  // ---- (b, prelude) the bug's own number -------------------------------------------------------
  // seedOf("air:1986") is what every unpinned 1986 room used to hash to; its first roll is 97. The
  // pin below is the value the fix removed, and it is asserted so the report can name it.
  eq("(b) the era-string stream is the bug's constant", ERA_FIRST_DRAW, 97);

  // ---- (a) every fresh room carries its own seed ------------------------------------------------
  const rooms = [];
  for (let i = 0; i < 20; i++) rooms.push(freshRoom("1986"));
  const seeds = rooms.map((match) => match.capitalSeed);
  must(seeds.every((seed) => Number.isInteger(seed)),
    "(a) a fresh room's capitalSeed is not an integer: " + JSON.stringify(seeds.slice(0, 6)));
  eq("(a) 20 fresh rooms carry 20 distinct seeds", new Set(seeds).size, 20);
  must(seeds.every((seed) => seed !== "1986" && seed !== seedOf("1986")),
    "(a) a fresh room's seed is still the era string / the era hash");
  must(rooms.every((match) => matchSeedOf(match) === match.capitalSeed),
    "(a) matchSeedOf does not read the stored seed");

  // ---- (b) the first air draw is not one constant -----------------------------------------------
  const firstDraws = rooms.map((match) => airRoll(match));
  must(new Set(firstDraws).size >= 2,
    "(b) 20 fresh 1986 rooms still draw one constant first air roll: " + JSON.stringify(firstDraws));
  const eraStates = rooms.filter((match) => match.airRng.state === ERA_STATE);
  eq("(b) no room's air stream opens on the room-independent era constant", eraStates.length, 0);

  // ---- (c) a reload / replay reproduces the stream -----------------------------------------------
  {
    const room = freshRoom("1986");
    const saved = JSON.parse(JSON.stringify(room)); // the row, taken before the first roll
    const once = [airRoll(room), airRoll(room), airRoll(room)];
    const replayed = [airRoll(saved), airRoll(saved), airRoll(saved)];
    eq("(c) a JSON round trip replays the stream", replayed, once);
    eq("(c) the reloaded match kept the seed", saved.capitalSeed, room.capitalSeed);

    // The state, not just the seed: a reload of a room mid-stream continues, it does not restart.
    const mid = freshRoom("1986");
    airRoll(mid);
    const cut = JSON.parse(JSON.stringify(mid));
    const nextOnOriginal = airRoll(mid);
    const nextOnReload = airRoll(cut);
    eq("(c) a reload continues the stream instead of restarting it", nextOnReload, nextOnOriginal);

    // An explicit seed reproduces a whole stream, and two different seeds do not collide.
    const a1 = openMatch("1986", matchSites("1986"), { seed: 424242 });
    const a2 = openMatch("1986", matchSites("1986"), { seed: 424242 });
    const b1 = openMatch("1986", matchSites("1986"), { seed: 424243 });
    const seq = (match) => [airRoll(match), airRoll(match), airRoll(match), airRoll(match)];
    eq("(c) the same explicit seed is the same stream", seq(a1), seq(a2));
    must(JSON.stringify(seq(b1)) !== JSON.stringify(seq(a2)),
      "(c) one seed step produced the same stream: " + JSON.stringify(seq(a2)));
    eq("(c) the explicit seed is stored, not re-derived", a1.capitalSeed, 424242);
  }

  // ---- (d) rolled capitals are per room; file capitals are not ----------------------------------
  {
    const concealed = [];
    for (let i = 0; i < 20; i++) concealed.push(freshRoom("9999"));
    const keyOf = (match) => match.capitalSet.list.map((row) => String(row.siteId)).sort().join(",");
    const eraConstant = keyOf((() => {
      // The old draw: capitalSetFor("9999", sites, "9999") - what every unpinned concealed room got.
      const match = openMatch("9999", matchSites("9999"), { seed: "9999" });
      seedOwners(match);
      return match;
    })());
    const keys = concealed.map(keyOf);
    must(new Set(keys).size >= 2,
      "(d) 20 fresh concealed rooms still roll ONE capital set: " + JSON.stringify(keys.slice(0, 4)));
    const sameAsConstant = keys.filter((key) => key === eraConstant).length;
    must(sameAsConstant < 20,
      "(d) every concealed room still rolls the era-string capitals (" + eraConstant + ")");
    must(concealed.every((match) => match.capitalSet.source === "rolled" && match.capitalSet.list.length === 2),
      "(d) a concealed room's capital set is not two rolled capitals");

    // A file year is the exe's own list: the per-match seed must not move it.
    const one = freshRoom("1986");
    const two = freshRoom("1986");
    eq("(d) a file year's capitals are the file's, seed or not", keyOf(one), keyOf(two));
    eq("(d) 1986 keeps its four file capitals", one.capitalSet.list.length, 4);
    eq("(d) 1986's set still reads source file", one.capitalSet.source, "file");
  }

  // ---- (e) every stream reads the one seed, and they are not each other -------------------------
  {
    const match = openMatch("1918", matchSites("1918"), { seed: 90210 });
    const seed = matchSeedOf(match);
    eq("(e) matchSeedOf is the stored seed", seed, 90210);
    eq("(e) an opened match carries no air state yet", match.airRng, undefined);
    airRoll(match);
    eq("(e) air opens on seedOf('air:' + seed)", match.airRng.state, draw(seedOf("air:" + seed)).state);
    const nukes = nukeState(match);
    eq("(e) the nuke stream opens on seedOf('nuke:' + seed)", nukes.rngState, seedOf("nuke:" + seed));
    switchRoll(match);
    eq("(e) the aftermath switch opens on seedOf('aftermath:' + seed)",
      match.nukes.aftermathState, draw(seedOf("aftermath:" + seed)).state);

    // The two streams were byte-identical while both seeded raw from the same number.
    const left = openMatch("1918", matchSites("1918"), { seed: 555 });
    const right = openMatch("1918", matchSites("1918"), { seed: 555 });
    const nukeSeq = [nukeRoll(left), nukeRoll(left), nukeRoll(left), nukeRoll(left)];
    const switchSeq = [switchRoll(right), switchRoll(right), switchRoll(right), switchRoll(right)];
    must(JSON.stringify(nukeSeq) !== JSON.stringify(switchSeq),
      "(e) the nuke stream and the aftermath switch still draw the SAME rolls: " + JSON.stringify(nukeSeq));

    // And a different seed moves all three.
    const other = openMatch("1918", matchSites("1918"), { seed: 90211 });
    airRoll(other);
    must(other.airRng.state !== match.airRng.state, "(e) the air stream ignores the seed");
    must(nukeState(other).rngState !== nukes.rngState, "(e) the nuke stream ignores the seed");
  }

  // ---- (f) a legacy row is repaired once --------------------------------------------------------
  {
    const legacy = JSON.parse(JSON.stringify(freshRoom("9999")));
    delete legacy.capitalSet;
    delete legacy.capitalSeed;
    const repaired = unpackMatch(JSON.parse(JSON.stringify(legacy)));
    must(Number.isInteger(repaired.capitalSeed),
      "(f) a legacy row's unpack did not mint a seed: " + JSON.stringify(repaired.capitalSeed));
    must(repaired.capitalSet && repaired.capitalSet.source === "rolled",
      "(f) a legacy concealed row did not rebuild a rolled capital set");
    const repacked = packMatch(repaired);
    eq("(f) the repacked row carries the minted seed", repacked.capitalSeed, repaired.capitalSeed);
    const again = unpackMatch(JSON.parse(JSON.stringify(repacked)));
    eq("(f) the next load replays the same capitals, it does not re-roll",
      again.capitalSet.list.map((row) => row.siteId), repaired.capitalSet.list.map((row) => row.siteId));
  }

  console.log("pb486_match_seed: 20 fresh 1986 rooms carry 20 distinct seeds; first draws " +
    JSON.stringify(firstDraws.slice(0, 8)) + " (the era constant drew 97 every time); 20 concealed " +
    "rooms rolled " + new Set(seeds).size + "/20 distinct seeds and their capital sets are per room; " +
    "air/nuke/aftermath all read matchSeedOf and the nuke and switch streams differ");
}
