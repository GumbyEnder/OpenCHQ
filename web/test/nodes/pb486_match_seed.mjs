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
//       the room's seed is a stored fact, not a value re-derived on each read - and the FILM ROW's
//       packer records that same seed (frodo 12138 item 1: it wrote `match.seed` -> seed:null);
//   (b) the 20 rooms' FIRST air draws are not one constant: >= 2 distinct values, and no room's
//       air stream opens on the era-constant state (the bug's own number, 97, is asserted first so
//       the pin documents what it replaced); the FIRST NUKE draws too (frodo 12138 item 3);
//   (c) a save/reload reproduces the stream: the JSON round trip replays rolls 1..12 identically,
//       a roll made before the save continues where it left off afterwards (the STATE rides the
//       match), and an explicit seed reproduces a whole stream;
//   (d) the concealed year's rolled capitals are not a room-independent constant: 60 fresh 9999
//       rooms give >= 40 distinct sets (a measured bar - see the arm's comment: 19-of-20 at the
//       production door is a birthday coin toss) plus a PINNED 20-seed batch at 19 of 20 distinct,
//       and none is the era-string draw, while a FILE year's four capitals stay identical across
//       rooms - the seed must not move the capitals the exe wrote to a file;
//   (e) every per-match stream reads the one seed: air, nukes and the aftermath switch initialise
//       from match.capitalSeed by name, and the nuke and aftermath streams are no longer the SAME
//       sequence (seeded raw they were byte-identical, so the "partly random" switch was a copy of
//       the nuke rolls' next number);
//   (f) a legacy row (no capitalSet, no seed) is repaired ONCE: the unpack mints a seed and the
//       repacked row carries it, so the next load replays the same capitals instead of re-rolling
//       them from the era;
//   (g) the only seedless stream left is a bare FIXTURE, and it is pinned to seedOf("air:") - the
//       comment in air.mjs that described an era fallback is gone, so the constant is named.
//
// The node collects failures and throws them all at the end: M-6 (matchSeedOf -> match.era) is one
// seam that must red BOTH (b) and (d), which a stop-at-first node could not show.
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { airRoll } from "../../server/air.mjs";
import { nukeRoll, nukeState } from "../../server/nukes.mjs";
import { switchRoll } from "../../server/aftermath.mjs";
import { draw, matchSeedOf, seedOf } from "../../server/rng.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
// The film packer is history.mjs's own (pb305 imports history for a pure function the same way):
// item 1 of frodo's gate is about the ROW the film stores, so the arm grades that packer.
import { packMatch as filmPackMatch } from "../../server/history.mjs";

export const name = "pb486_match_seed";

const failures = [];

function fail(message) {
  // The node COLLECTS failures instead of stopping at the first one. One seam can violate two arms
  // at once - M-6 makes `matchSeedOf` the era string, which is arm (b)'s air draw AND arm (d)'s
  // capital roll - and a stop-at-first node would grade only whichever arm happened to run first,
  // so the battery could not show one seam breaking both reads. Every failure is reported, in order,
  // at the end of the run; a throw from production code still aborts as it should.
  failures.push("pb486: " + message);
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
  // The suite pins the in-process air stream (run.mjs) through the same loopback+token+seed gate the
  // spawned server uses, so its other node modules are not coin tosses now that every room has its
  // own seed. THIS node grades the unforced draw - a pinned stream would make every room's first air
  // roll identical and arm (b) meaningless - so the gate is cleared for the arms and restored
  // whatever happens (a thrown arm must not leave the suite's other nodes unpinned).
  const pinned = {
    seed: process.env.OPENCHQ_AIR_SEED,
    token: process.env.OPENCHQ_TEST_TOKEN,
    host: process.env.OPENCHQ_WEB_HOST,
  };
  const restore = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  delete process.env.OPENCHQ_AIR_SEED;
  delete process.env.OPENCHQ_TEST_TOKEN;
  delete process.env.OPENCHQ_WEB_HOST;
  try {
    await arms();
  } finally {
    restore("OPENCHQ_AIR_SEED", pinned.seed);
    restore("OPENCHQ_TEST_TOKEN", pinned.token);
    restore("OPENCHQ_WEB_HOST", pinned.host);
  }
}

// The arms, run with the suite's air pin cleared.
async function arms() {
  // ---- (b, prelude) the bug's own number -------------------------------------------------------
  // seedOf("air:1986") is what every unpinned 1986 room used to hash to; its first roll is 97. The
  // pin below is the value the fix removed, and it is asserted so the report can name it.
  eq("(b) the era-string stream is the bug's constant", ERA_FIRST_DRAW, 97);

  // ---- (a) every fresh room carries its own seed ------------------------------------------------
  const rooms = [];
  let concealedKeys = [];
  let pinnedDistinct = 0;
  for (let i = 0; i < 20; i++) rooms.push(freshRoom("1986"));
  const seeds = rooms.map((match) => match.capitalSeed);
  must(seeds.every((seed) => Number.isInteger(seed)),
    "(a) a fresh room's capitalSeed is not an integer: " + JSON.stringify(seeds.slice(0, 6)));
  eq("(a) 20 fresh rooms carry 20 distinct seeds", new Set(seeds).size, 20);
  must(seeds.every((seed) => seed !== "1986" && seed !== seedOf("1986")),
    "(a) a fresh room's seed is still the era string / the era hash");
  must(rooms.every((match) => matchSeedOf(match) === match.capitalSeed),
    "(a) matchSeedOf does not read the stored seed");
  // frodo 12138 item 1: the film row records the MATCH's seed. It read `match.seed`, a field that
  // never existed, so every row carried seed:null and a replay of a rolled era could not reproduce
  // the room's air/nuke streams. This is the packer's own output - the row the film stores.
  eq("(a) the film row carries the room's stored seed", filmPackMatch(rooms[0]).seed, rooms[0].capitalSeed);

  // ---- (b) the first air draw is not one constant -----------------------------------------------
  const firstDraws = rooms.map((match) => airRoll(match));
  must(new Set(firstDraws).size >= 2,
    "(b) 20 fresh 1986 rooms still draw one constant first air roll: " + JSON.stringify(firstDraws));
  const eraStates = rooms.filter((match) => match.airRng.state === ERA_STATE);
  eq("(b) no room's air stream opens on the room-independent era constant", eraStates.length, 0);
  // frodo 12138 item 3: the NUKE stream gets the same arm. (e) proves the nuke rolls differ from the
  // aftermath switch on ONE match; without this, nothing says the nuke stream is per match.
  const firstNukes = rooms.map((match) => nukeRoll(match));
  must(new Set(firstNukes).size >= 2,
    "(b) 20 fresh 1986 rooms still draw one constant first nuke roll: " + JSON.stringify(firstNukes));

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
  // frodo 12138 item 5 wants >= 19 distinct capital sets of 20. MEASURED, the production door cannot
  // hold that bar: a rolled set is one of ~200 site pairs, so 20 independent draws collide by
  // birthday. 300 batches of 20 fresh 9999 rooms gave mean 18.62, sd 1.07, min 14 - >= 19 passes
  // roughly a third of the time. An arm that fails two runs in three is a coin toss, not a pinned
  // tolerance, so the bar is graded on two batches and the tight one is deterministic:
  //   (d-1) the PRODUCTION door (openMatch + seedOwners, no seed - the lobby's own two calls):
  //         60 rooms, >= 40 distinct. The same measurement over 150 batches of 60 gave mean 48.12,
  //         sd 2.39, min 43, so 40 sits ~3.4 sd below the mean and a stream that mostly repeats
  //         (M-3/M-6 collapse it to 1) reds it;
  //   (d-2) a PINNED batch of 20 seeds (1000..1019): exactly 19 distinct sets - frodo's number,
  //         stable run to run, and it reds on the same two mutants.
  const keyOf = (match) => match.capitalSet.list.map((row) => String(row.siteId)).sort().join(",");
  {
    const concealed = [];
    for (let i = 0; i < 60; i++) concealed.push(freshRoom("9999"));
    const eraConstant = keyOf((() => {
      // The old draw: capitalSetFor("9999", sites, "9999") - what every unpinned concealed room got.
      const match = openMatch("9999", matchSites("9999"), { seed: "9999" });
      seedOwners(match);
      return match;
    })());
    const keys = concealed.map(keyOf);
    concealedKeys = keys;
    must(new Set(keys).size >= 40,
      "(d) 60 fresh concealed rooms rolled only " + new Set(keys).size + " distinct capital sets: "
      + JSON.stringify(keys.slice(0, 4)));
    const sameAsConstant = keys.filter((key) => key === eraConstant).length;
    must(sameAsConstant < 60,
      "(d) every concealed room still rolls the era-string capitals (" + eraConstant + ")");
    must(concealed.every((match) => match.capitalSet.source === "rolled" && match.capitalSet.list.length === 2),
      "(d) a concealed room's capital set is not two rolled capitals");

    // (d-2) frodo's 19-of-20, on a pinned batch: the production door's 20 draws are a birthday
    // sample, a pinned batch is a fact. M-3 (economy re-rolls from the era) and M-6 (matchSeedOf is
    // the era) both collapse this to one set.
    const pinned = [];
    for (let i = 0; i < 20; i++) {
      const match = openMatch("9999", matchSites("9999"), { seed: 1000 + i });
      seedOwners(match);
      pinned.push(keyOf(match));
    }
    pinnedDistinct = new Set(pinned).size;
    eq("(d) 20 PINNED seeds roll 19 of 20 distinct capital sets", pinnedDistinct, 19);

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

  // ---- (g) a bare fixture is the only seedless stream, and it is a pinned constant ---------------
  // frodo 12138 item 6: air.mjs's comment described an era fallback that no longer exists. It now
  // says plainly that a seedless match is a bare FIXTURE and that it streams on `seedOf("air:")`.
  // This arm pins that: the constant is a documented fixture value, and a match that ever went
  // through openMatch or the legacy repair can never reach it.
  {
    const bare = { era: "1986", pieces: [], sites: [] };
    eq("(g) a seedless fixture has no seed to read", matchSeedOf(bare), undefined);
    airRoll(bare);
    eq("(g) a seedless fixture streams on the fixture constant seedOf('air:')",
      bare.airRng.state, draw(seedOf("air:")).state);
    const seeded = openMatch("1986", matchSites("1986"));
    must(seedOf("air:" + String(matchSeedOf(seeded))) !== seedOf("air:"),
      "(g) an opened match still streams on the fixture constant");
  }

  if (failures.length) throw new Error(failures.join("\n"));

  console.log("pb486_match_seed: 20 fresh 1986 rooms carry 20 distinct seeds; first draws " +
    JSON.stringify(firstDraws.slice(0, 8)) + " (the era constant drew 97 every time); first nuke " +
    "draws " + JSON.stringify(firstNukes.slice(0, 6)) + "; 60 concealed rooms rolled " +
    new Set(concealedKeys).size + "/60 distinct capital sets (" + pinnedDistinct +
    "/20 on the pinned batch); the film row carries the room's seed; " +
    "air/nuke/aftermath all read matchSeedOf and the nuke and switch streams differ");
}
