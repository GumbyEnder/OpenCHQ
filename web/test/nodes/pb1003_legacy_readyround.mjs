// PB-1003: the T-011 legacy unready conversion in unpackMatch's rebuild loop (rooms.mjs:284-292)
// grades dark at base 25b6e1f9. The rung:
//
//   // A row from before T-011 carries the boolean only, with no duration: the city comes back on
//   // the next round rather than staying unready forever, so a loaded room can produce again.
//   const legacy = unready.has(key) && !Number.isFinite(Number(readyRounds[key]));
//   const readyRound = legacy ? (Number(rest.round) || 0) + 1 : Number(readyRounds[key]);
//
// A row written in the [T-001, T-011) window carries its unready cities as a plain boolean list
// (sitesUnready) with NO recorded round (siteReadyRounds absent). The current packer can never
// write that shape - packMatch writes the map and the list as a pair (rooms.mjs:166-172) - so the
// rung is only ever fed by a hand-edited or foreign row, and every pin at base that touches the
// fields plants the CURRENT shape (map present):
//   - pb872 D1/D2 grade the current-vintage map (readyRound 15 rides the row and comes back 15);
//   - pb855_save_resume_parity (UNMERGED, 4a06d37e) grades the same current-vintage fact over the
//     resume door (sitesUnready/siteReadyRounds survive, idB's recorded 12 comes back 12) - its
//     24 seam-token hits are all map-path, the legacy shape is never planted there either;
//   - pb124's legacy arm C (a row with no siteIds) carries sitesUnready: [] - EMPTY, so the
//     conversion's output is ungraded on the one arm that sounds like it covers legacy rows.
// The rung's own OUTPUT - the synthesized round+1 - is read by nothing on any remote.
//
// What fails if this node is removed:
//   - the legacy rung is deleted            -> a pre-T-011 save comes back with its unready cities
//     READY at the saved round: the list is destructured OUT of the row (rooms.mjs:237), no
//     readyRound rides it, readyRoundOf reads 0 -> isSiteReady TRUE: ERASED, early (p.16, A-1/A-4 red)
//   - the map check is dropped              -> a CURRENT row's recorded round is overwritten with
//     round+1, so a city saved unready-until-15 comes back ready next round (A-2 red; pb872 D2
//     corroborates the same fact on the in-process door)
//   - the map check is inverted             -> both vintages break at once (A-1/A-2/A-4 red)
//   - the round is written unconditionally  -> every site gains a readyRound field, marked or not
//     (A-3 red) - a NaN/zero stamp on clean rows is how a future "ready" scan starts seeing marks
//
// THE RULE (the rung's own comment, against the Manual): a legacy row's unready cities come back
// on the NEXT round rather than staying unready forever, so a loaded room can produce again. The
// Manual makes readiness ROUND-based and the resume door total:
//   - Manual p.28 (70-page edition, verified verbatim against
//     /mnt/nas/Projects/Command HQ/Manual.pdf via pdftotext; printed page = PDF page - p.16/28/36/37
//     each carry their printed number at the page foot): "Readiness: Each time a city or base
//     produces a unit, that city and several surrounding cities become unready, much in the same
//     way as air units. The amount of time a city is unready is proportional to the cost of the
//     unit built in or near it, and the number of friendly cities (and especially capitals)
//     nearby." and "If you attempt to place a new unit in an unready city, a message appears in
//     the mode bar, telling you in what round the city will be ready." - the unready state
//     RESOLVES BY ROUND; a row with no recorded round has no round to restore, so the loader
//     synthesizes the nearest honest one: the next round.
//   - Manual p.25: bombing "deducts resources from the opponent ... In addition, a city or base
//     will be unable to produce new units for five (additional) rounds (see page 28)." - the
//     duration is rounds, and p.28 is the readiness rule it points at.
//   - Manual p.36-37 (SAVING GAMES): "Once saved, to resume the game then or at any other time,
//     select 'Resume Saved War' from the Main Options menu, and select the game you wish to
//     resume." ... "game, it restarts at the moment it was saved." - every legacy row passes
//     through this door on resume.
//   - Manual p.16: "Resume a Saved War: This restarts a saved war. The game will begin using the
//     same parameters under which it was saved (e.g., a two-person saved war cannot be restarted
//     as a solo game)." - the resumed war begins under the SAME parameters: a city the save left
//     unready is still unready, with a duration, not instantly ready and not permanently stuck.
//
// Ground (docs/re/SAVE_FORMAT.md is NOT in docs/re/ at 25b6e1f9 - the pb915/pb942/pb946
// disclosure; the arms ground on the port's own documented contracts, the way pb915 grounds):
//   - rooms.mjs:166-172 (packMatch): the map and the list are written as a pair - the current
//     shape; the legacy shape is the list WITHOUT the map, which only an older build wrote.
//   - rooms.mjs:284-292 (unpackMatch): the rung itself, quoted above.
//   - readiness.mjs readyRoundOf: an absent readyRound is READY (it reads 0) - which is why a
//     lost conversion (city READY at the saved round, the unready state erased) and a dropped
//     map (recorded round overwritten with round+1) are both real produces-early regressions.
//   - migrate.mjs: the money marker (moneyUnit "millions") rides rows of T-001+ vintage; a legacy
//     row is marker-OR-marked per its own vintage, and the door must not re-scale a marked row.
//
// Verify-first (surveyed before writing, PB-1003 AC1):
//   - Merged pins CITED, not re-cut: pb205_save_slots/pb326 (slot wire rules), pb872 (in-process
//     save/resume, A1-A11/B/C/D incl. the current-vintage D1/D2 readyRound fact), pb915 (meters
//     across save/resume), pb741 (film packer whitelist), pb748 (film money GENERATION), pb716
//     (SIGKILL durability of the row), pb124 (site membership; its legacy arm C carries an EMPTY
//     unready list), pb381 (seeded-on-load), pb546 (levelled rows), pb710 (capital subtypes),
//     pb810 (held-room write throttle), prices.mjs arms 10/12 (the "ship" kind fence and the
//     ship->cruiser + scale-once migration - arm 12 owns the money migration fact this node does
//     NOT re-grade), t031_* + pb898 (the film/replay side of the same domain).
//   - Unmerged domain siblings, measured with `git diff 25b6e1f9..<sha> -- web/test/ web/server/`
//     for readyRound|sitesUnready|siteReadyRounds|T-011 (branch @ sha, both remotes):
//       pb942 @ 98694f29 (save payload integrity)      - 0 hits
//       pb946 @ 5dcc8504 (malformed slot refusal)      - 0 hits
//       pb957 @ 6a0a94fc (slot rejection ladder)       - 0 hits
//       pb970 @ 5a6d6642 (resume-claim rungs)          - 0 hits
//       pb986 @ 8cd14668 (room restore doors/grace)    - 0 hits
//       pb950 @ 4dd70099 (takeover stale close)        - 0 hits
//       pb871 @ 8fd62458 (war status)                  - 10 hits, ALL stale DELETIONS of pb872's
//                                                        D rows (branch older than the pb872
//                                                        merge); adds no pin - cited, not a owner
//       pb949 @ bb766ff6 (match history end reason)    - 0 hits
//       pb984 @ c0b41013 (film restore doors)          - 0 hits
//       pb855 @ 4a06d37e (save/resume parity)          - 24 hits, ALL current-vintage (map
//                                                        {id:12} survives the resume; the legacy
//                                                        shape is never planted) - the nearest
//                                                        sibling, cited above
//       pb961 @ 0e401d53 (seat payload leak)           - 0 hits
//       pb994 @ 108d922f (winter end settlement)       - 0 hits
//       pb967 @ 2acd9fc4 (decisive capture)            - 0 hits
//       pb823 @ 3d5d50a5 (tick slow)                   - 10 hits, ALL stale deletions (as pb871)
//       pb838/pb839 @ ff6a393c (loadrel pair)          - 10 hits, ALL stale deletions (as pb871)
//     (the remaining unmerged pb* branches add no web/test/ files in the domain - measured
//      `git diff --name-status 25b6e1f9..<sha> -- web/test/` across all 36 unmerged siblings).
//   - Corroboration probe (measured, not predicted): nine pins that drive unpackMatch through
//     fixtures - pb872, pb915, pb741, pb124, pb381, pb546, pb710, pb748, pb716 - under each of the
//     battery's four mutants (pb205 EXCLUDED: it crashes under _only.mjs at :262, a suite-only
//     pin - an exclusion is named, never counted as a reaction); log
//     /mnt/nas/host-ops/openchq/pb1003/corroboration.txt. MEASURED reactions: M-1 (the rung gone)
//     0/9 - the rung's own output, the synthesized round+1, is read by nothing. M-4 (the round
//     always written) 1/9 - pb710, whose site fingerprint (pb710_sitetype.mjs:117) carries
//     String(site.readyRound): collateral field sensitivity, not a readiness grading. M-2/M-3 (the
//     map check broken) 2/9 - pb872 (its D2 grades the recorded round: CORROBORATION of the map
//     path) + pb710 (same fingerprint). The rung is dark on its own fact; nothing at base
//     corroborates the legacy synthesis, which is what this node pins.
//
// Fixture arithmetic (deterministic): openMatch("1942", matchSites("1942", board), seed 19420003)
// at round 3; fs[0] is planted unready until round 15 (the current shape), fs[1] stays ready, every
// other site's readyRound/known is cleared. The legacy shape is the packed row with siteReadyRounds
// deleted - the one edit the current packer can never make, which is the whole point of the rung.
// Expected values: legacy -> readyRound 4 (3+1); current -> 15 (the map wins, 15 != 4); ready site
// -> no field at all; the whole-door arm also plants moneyUnit "millions" + cash 5000 and grades
// that a marked row is not re-scaled (the scale-ONCE fact itself is prices.mjs arm 12's, cited).
//
// Arms:
//   (pb1003-legacy-unready-returns-next-round)
//       A. a [T-001, T-011) row (unready list, no recorded round) comes the city back on the next
//          round: round 3 -> readyRound 4. Without the rung the field is absent: readyRoundOf reads
//          0 and the city is READY at the saved round - ERASED, produces early, not stuck-unready.
//   (pb1003-current-vintage-keeps-its-recorded-round)
//       B. a current row's recorded round (15) survives the rebuild untouched - the map path wins
//          and the legacy rung does NOT fire on a row that recorded its round.
//   (pb1003-ready-site-carries-no-round)
//       C. a site the row never marked carries NO readyRound field at all - the rebuild's
//          finite-and-positive gate keeps clean rows clean (a stamped NaN/zero is the regression).
//   (pb1003-legacy-row-survives-the-whole-door)
//       D. the legacy conversion survives the FULL load door - rebuild, migrateMatch, capital
//          subtypes, capitalSet, seededOnLoad, dropRetiredResources - and the row's own money
//          marker rides back intact with its marked cash unscaled.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb1003_legacy_readyround";

// The packed row is all JSON-safe values; a deep copy per arm keeps the arms independent (the
// loader mutates nothing it reads, but a mutant that did would leak across arms otherwise).
const clone = (value) => JSON.parse(JSON.stringify(value));

const siteById = (sites, id) => (sites || []).find((s) => String(s.id) === String(id));

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // The board comes first (pb124's order), THEN the throwaway data root: db.mjs opens the store at
  // import, and rooms.mjs imports it (pb915's shape). The root is only removed when this node was
  // the one that bound the store (pb915's guard).
  const board = boardPayload();
  if (!board || !Array.isArray(board.sites) || !board.sites.length) {
    throw new Error("pb1003: no board extract or bundled board - the fixture has no ground");
  }
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1003-"));
  let dataRootRef = null;
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { packMatch, unpackMatch } = await import("../../server/rooms.mjs");

    const launched = matchSites("1942", board);
    const match = openMatch("1942", launched, { seed: 19420003 });
    match.round = 3;
    const fs = match.sites || [];
    if (fs.length < 3) {
      throw new Error("pb1003: the 1942 fixture carried " + fs.length + " sites, need >= 3");
    }
    for (const site of fs) { delete site.readyRound; delete site.known; }
    fs[0].readyRound = 15; // unready until round 15: the CURRENT shape (map + list as a pair)
    const packed = packMatch(match);
    if (!packed) throw new Error("pb1003: packMatch returned nothing");

    // ---- A. the legacy rung synthesizes the next round ------------------------------------------
    {
      const arm = "pb1003-legacy-unready-returns-next-round";
      const p = clone(packed);
      delete p.siteReadyRounds; // the [T-001, T-011) shape: the boolean list, no recorded round
      want(Array.isArray(p.sitesUnready) && p.sitesUnready.map(String).includes(String(fs[0].id)),
        arm, "the fixture must carry fs[0] on the unready list, got " + JSON.stringify(p.sitesUnready));
      const out = unpackMatch(p);
      want(out && Array.isArray(out.sites), arm, "unpackMatch returned no sites for the legacy row");
      const site = out && siteById(out.sites, fs[0].id);
      want(site, arm, "the legacy row lost fs[0] (" + fs[0].id + ") from the rebuilt board");
      want(site && site.readyRound === 4, arm,
        "a pre-T-011 row must come the city back on the next round (saved at round 3, so 4), got "
        + (site && site.readyRound));
    }

    // ---- B. the current vintage's recorded round survives ---------------------------------------
    {
      const arm = "pb1003-current-vintage-keeps-its-recorded-round";
      const p = clone(packed); // current shape: siteReadyRounds {id: 15} rides the row
      const out = unpackMatch(p);
      const site = out && siteById(out.sites, fs[0].id);
      want(site, arm, "the current row lost fs[0] (" + fs[0].id + ") from the rebuilt board");
      want(site && site.readyRound === 15, arm,
        "the row's recorded round (15) must survive the rebuild - the map path wins and the legacy "
        + "rung must not fire on a row that recorded its round, got " + (site && site.readyRound));
    }

    // ---- C. an unmarked site carries no round field at all --------------------------------------
    {
      const arm = "pb1003-ready-site-carries-no-round";
      const p = clone(packed); // fs[0] marked (15); fs[1] never marked
      const out = unpackMatch(p);
      const clean = out && siteById(out.sites, fs[1].id);
      want(clean, arm, "the fixture lost fs[1] (" + fs[1].id + ") from the rebuilt board");
      want(clean && clean.readyRound === undefined, arm,
        "a site the row never marked must carry no readyRound field (the finite-and-positive gate "
        + "keeps clean rows clean), got " + (clean && clean.readyRound));
    }

    // ---- D. the legacy row survives the whole load door -----------------------------------------
    {
      const arm = "pb1003-legacy-row-survives-the-whole-door";
      const p = clone(packed);
      delete p.siteReadyRounds; // the legacy shape ...
      p.moneyUnit = "millions"; // ... of T-001+ vintage: its own money marker rides the row
      p.sides.blue.cash = 5000;
      const out = unpackMatch(p);
      const site = out && siteById(out.sites, fs[0].id);
      want(site && site.readyRound === 4, arm,
        "the legacy conversion must survive the full door (rebuild, migrateMatch, capital subtypes, "
        + "capitalSet, seededOnLoad, dropRetiredResources), got " + (site && site.readyRound));
      want(out && out.moneyUnit === "millions", arm,
        "the row's money marker must ride back intact, got " + (out && out.moneyUnit));
      want(out && out.sides && out.sides.blue && out.sides.blue.cash === 5000, arm,
        "a marked row must not be re-scaled by the money migration, got "
        + (out && out.sides && out.sides.blue && out.sides.blue.cash));
    }

    if (fails.length) throw new Error("pb1003: " + fails.join(" | "));
    console.log("pb1003: a pre-T-011 row (unready list, no recorded round) comes its cities back on "
      + "the next round, a current row's recorded round survives untouched, an unmarked site carries "
      + "no round field, and the legacy row survives the full load door with its marked cash "
      + "unscaled (Manual p.28 readiness resolves by round; p.36-37 resume restarts at the moment "
      + "it was saved; 70-page edition)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}