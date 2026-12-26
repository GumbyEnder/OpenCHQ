// PB-996: the Intel Scan has NO cooldown. A repeat purchase in the same round is accepted,
// charged again, re-arms the bar for the same side, and tells the opponent again - and the
// refusal door for an empty board charges nothing. This pin grades the repeat-use and refusal
// rungs of late.mjs's intel branch (:668-693); the peace-gate rung is pb621's, the bar's
// geometry and payload are pb158/pb394/t022's. Manual p.31 (70-page edition, verified against
// /mnt/nas/host-ops/openchq/manual/chq-manual-layout.txt lines 1226-1237, printed page 31):
// "The Intel Scan represents the use of spies, and can give you an idea of his plans (i.e. his
// disposition of troops during war)." / "When you select Intel Scan from the Purchase Units
// menu, the world map shades over. A single bar runs across the screen, beneath which all units
// are revealed — including your opponents'." / "Your opponent receives a message that you are
// performing an Intel Scan, so be aware that his dispositions might be changing even as the scan
// is taking place." The manual ties the message to the ACT of scanning and states no frequency
// limit, no per-round ban and no cooldown; the price is on the purchase row (p.28, same file
// line 1120: "INTEL SCAN           10", the exe's 11th price byte per
// docs/re/INTEL_PEACE_GATE.md). The only "cannot use intel scans" sentence in the manual is the
// p.37 custom-layout sandbox exclusion (line 1450), a placement door the port already carries
// (lobby.mjs:2030, PB-304(c)) - not a match-round rule.
//
// The rule is exe-decided, on the same evidence pb621 used for the peace gate: the original's
// handler (FUN_1eb5_18de, docs/re/INTEL_PEACE_GATE.md) charges the price byte and prints the
// notification on EVERY call - no state check, no frequency reader, and the note's enumeration of
// every peace-flag reader in the export finds none of them in the scan path. The port's useTool
// intel branch (late.mjs:668-693) carries the same shape: no frequency guard, charge() always
// charges (late.mjs:174-187), beginScan() always re-arms match.scan (scan.mjs:38-46). Repeated
// use is therefore the faithful rule, and this pin grades it as shipped behavior.
//
// Verify-first census (this card, house rule #19219 item 3): the intel/fog/satellite domain is
// densely pinned and every covering family is cited, not re-armed - pb621_intel_war (the peace
// gate: war and peace rows, single-call charge, stamps, events), pb158_intel_server + pb394_intel_bar
// + t022_scan (the bar's span, per-round x, payload-level reveal, page constants), pb223_intel_concealed
// (the concealed-era gate: charged, counted, drew, sent nothing), pb404_reveal_attribution + pb408_stacked_reveal
// (the source word and the stacked-sighting sentence), pb523_era_gate (the era door), pb857_fog_peace
// (fog/peace/intel), late_kit/late_kit_visible/late_ops (the kit menu and its enable conditions),
// pb446_fog + pb869/pb938/pb889 + pb222/pb224/pb377 (the satellite and fog families pb938's own
// header censuses as fully pinned). UNMERGED domain siblings, cited by branch + sha per #19544:
// nas/pb989-fog-of-war-recon-intel-scan-satellite-visibility-discovery-guard @ cab509ef (fork
// discovery fog), nas/pb979-fog-of-war-intel-recon-visibility-guard @ 48f23d2f (recon flight-then-look),
// nas/pb982-nuclear-weapons-killer-satellites-strategic-strikes-escalation-guard @ 5b2bbd47 (satellite
// module over-match order doors), nas/pb962-sight-source @ 901da876 (pb566 logaudit mutants tweak only),
// nas/pb968-nuclear-satellite-warfare-guard @ b1d45aeb (nuclear-winter end); the stale cuts
// nas/pb826-coldwar-intel @ 7fc5326a, nas/pb857-fog-intel-peace @ 662c046d and
// nas/pb869-satellite-guard @ 19d61da3 add NO file over base (their pins are in the tree already).
// MEASURED darkness, both legs: (1) no pin in web/test calls useTool("intel") twice on one match -
// pb408's three calls are three fixtures, t022_scan's is one, pb621's two rows are two fresh
// fixtures - so the repeat-use rung has no arm anywhere; (2) the refusal sentence "There is
// nothing to reveal." has zero hits under web/test at base, so the empty-board door is dark too.
// A corroboration probe (/mnt/nas/host-ops/openchq/pb996/corroboration-probe.txt) runs all 13
// base pins that call the intel door under each battery mutant: the two new rungs' mutants red 0
// of 13, the four shared-run mutants are corroborated by pb621/pb158/pb394/pb404/pb408/pb523/
// pb857/late_kit and disclosed, not claimed unique.
//
// OPEN ITEMS the probe surfaced (named with their source lines, NOT graded, NOT marked - the
// card mints no ledger rows; probe log: /mnt/nas/host-ops/openchq/pb996/probe-no-cooldown.txt):
// (A) match.scan is ONE slot
// (scan.mjs:38-46) and a same-round scan by the OTHER side overwrites it (late.mjs:682); the
// first scanner's stamps then fall to seenReason's round rule (view.mjs:402-408, "an intel pass
// that is not this unit's ... keeps its own round's lifetime") and cross the wire ungated -
// measured: blue's payload carries every stamped red piece after red's same-round scan, where
// pb158's payload invariant owes only the bar-local slice. (B) the intel stamp loop
// (late.mjs:673-678) re-stamps EVERY enemy piece, absorbing a satellite attribution made the same
// round (revealedBy "satellite" -> "intel", measured), and scanGate's round check (scan.mjs:86)
// bar-gates a same-round satellite stamp; tick.mjs:163/179 (round increments before
// tickSatellites) is what keeps the two producers on separate rounds in live play. Both are PM
// rulings on the scan-slot design, not tests-only pins.
//
// Arms (the pb621 fixture shape - a 1986 board, clock running, round 19, three red pieces far
// from any blue piece so no ordinary sight or memory can stand in for the reveal; driven through
// the real useTool door; every price read from priceOf, never a literal, because the config price
// is a dollar figure):
//   (pb996-first-use)                A. the first scan is accepted, charges prices.intelScan once,
//                                    stamps every enemy piece for the round, arms the slot for the
//                                    buyer, and rides intel + intel_seen events
//   (pb996-nothing-to-reveal)        B. an empty board refuses ("There is nothing to reveal."),
//                                    charges nothing, arms nothing, says nothing
//   (pb996-second-use-no-cooldown)   C. a second scan on the same match in the same round is
//                                    accepted and charged AGAIN - no cooldown door exists
//   (pb996-bar-rearmed)              D. the repeat purchase leaves the slot armed for the SAME
//                                    side and round - re-armed by the buyer, not cleared, not
//                                    inherited from the opponent
//   (pb996-restamp-idempotent)       E. the repeat stamp is idempotent: the enemy pieces still
//                                    carry round + "intel", no drift
//   (pb996-told-twice)               F. the opponent is told once per act: two intel events and
//                                    two intel_seen events across the two returns (manual p.31
//                                    ties the message to the act of scanning)
//   (pb996-kit-still-offers)         G. the kit menu never grows a cooldown surface: the intel row
//                                    stays allowed with no reason before and after the repeat
import { openMatch } from "../../server/match.mjs";
import { priceOf } from "../../server/rules.mjs";
import { INTEL_NOTE, kitBriefing, useTool } from "../../server/late.mjs";

export const name = "pb996_intel_no_cooldown";

// The pb621 fixture shape, extended with two tanks beside the sub so the repeat-use arms read a
// multi-piece board. Every red piece sits far from blue's one piece: ordinary sight and the
// sight memory cannot answer for any reveal here.
function fixture() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 19;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "London", x: 80, y: 40, kind: "city", owner: "blue" },
    { id: 12, name: "Kiev", x: 180, y: 22, kind: "city", owner: "red" },
  ];
  // The aid/intel paths read the capital set; this fixture carries no capitals, so it says so
  // instead of inheriting the opening board's misses.
  match.capitalSet = { era: "1986", source: "fixture", list: [], missing: [] };
  const piece = (id, side, domain, kind, x, y) => ({
    id, side, domain, kind, x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0,
    movedRound: -1,
  });
  match.pieces = [
    piece("blue:home", "blue", "land", "infantry", 80, 40),
    piece("red:a", "red", "land", "tank", 200, 100),
    piece("red:b", "red", "land", "tank", 260, 120),
    piece("red:sub", "red", "sea", "submarine", 300, 60),
  ];
  // The cold war holds: pb621 measured the scan accepted under both flags, and the manual frames
  // the scan as a peacetime spy tool (p.31).
  match.peace = { active: true, since: 1000, units: 0 };
  return match;
}

const stampShape = (match) => match.pieces
  .filter((piece) => piece.side === "red")
  .map((piece) => [Number(piece.revealedRound), piece.revealedBy])
  .sort();

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const eqJson = (actual, expected, arm, msg) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      fails.push("(" + arm + ") " + msg + ": expected " + JSON.stringify(expected)
        + ", got " + JSON.stringify(actual));
    }
  };

  const price = priceOf("intelScan");
  want(Number.isFinite(price) && price > 0, "pb996-first-use",
    "prices.intelScan must be a positive price for every arm to mean anything, got " + JSON.stringify(price));

  // ---- A. the first scan: accepted, charged once, stamped, armed, told ------------------------
  const m = fixture();
  const beforeA = m.sides.blue.cash;
  const first = useTool(m, "blue", "intel");
  const armA = "pb996-first-use";
  want(!first.error, armA, "the first Intel Scan was refused: " + JSON.stringify(first.error || null));
  want(beforeA - m.sides.blue.cash === price, armA,
    "the first scan must charge prices.intelScan once, charged " + (beforeA - m.sides.blue.cash));
  eqJson(stampShape(m), [[19, "intel"], [19, "intel"], [19, "intel"]], armA,
    "every enemy piece must carry the round and the producer");
  want(Boolean(m.scan) && m.scan.side === "blue" && Number(m.scan.round) === 19
    && Number.isFinite(Number(m.scan.startedAt)), armA,
    "the pass must be armed for the buyer at the buy round: " + JSON.stringify(m.scan || null));
  const firstIntel = (first.events || []).filter((e) => e.type === "intel");
  const firstSeen = (first.events || []).filter((e) => e.type === "intel_seen");
  eqJson(firstIntel.length, 1, armA, "the first return must carry exactly one intel event");
  want(firstIntel.length === 1 && firstIntel[0].side === "blue" && Number(firstIntel[0].round) === 19
    && Number(firstIntel[0].reveals) === 3 && Number(firstIntel[0].cost) === price
    && String(firstIntel[0].note).startsWith(INTEL_NOTE), armA,
    "the intel event must carry side/round/reveals/cost/note: " + JSON.stringify(firstIntel[0] || null));
  want(firstSeen.length === 1 && firstSeen[0].side === "red" && firstSeen[0].by === "blue", armA,
    "the opponent must be told by the buyer: " + JSON.stringify(firstSeen[0] || null));

  // ---- G. the kit menu carries no cooldown surface (read here, between the two uses) -----------
  const kitAfterFirst = kitBriefing(m, "blue").find((row) => row.name === "intel");
  const armG = "pb996-kit-still-offers";
  want(Boolean(kitAfterFirst) && kitAfterFirst.allowed === true && kitAfterFirst.reason === null,
    armG, "the intel row must stay allowed with no reason after the first scan: "
      + JSON.stringify(kitAfterFirst || null));

  // ---- C/D/E/F. the repeat purchase on the SAME match, SAME round ------------------------------
  const beforeC = m.sides.blue.cash;
  const second = useTool(m, "blue", "intel");
  const armC = "pb996-second-use-no-cooldown";
  want(!second.error, armC,
    "the repeat scan must be accepted - no cooldown door exists: " + JSON.stringify(second.error || null));
  want(beforeC - m.sides.blue.cash === price, armC,
    "the repeat scan must charge prices.intelScan again, charged " + (beforeC - m.sides.blue.cash));
  want(50000 - m.sides.blue.cash === 2 * price, armC,
    "the two scans together must cost exactly twice the price, spent " + (50000 - m.sides.blue.cash));

  const armD = "pb996-bar-rearmed";
  want(Boolean(m.scan) && m.scan.side === "blue" && Number(m.scan.round) === 19
    && Number.isFinite(Number(m.scan.startedAt)), armD,
    "the slot must still be armed for the SAME side and round after the repeat: "
      + JSON.stringify(m.scan || null));

  const armE = "pb996-restamp-idempotent";
  eqJson(stampShape(m), [[19, "intel"], [19, "intel"], [19, "intel"]], armE,
    "the repeat stamp must not drift the enemy pieces");

  const armF = "pb996-told-twice";
  const seenAcross = [...(first.events || []), ...(second.events || [])]
    .filter((e) => e.type === "intel_seen");
  const intelAcross = [...(first.events || []), ...(second.events || [])]
    .filter((e) => e.type === "intel");
  eqJson(seenAcross.length, 2, armF, "the opponent must be told once per act: two intel_seen events");
  want(seenAcross.length === 2 && seenAcross.every((e) => e.side === "red" && e.by === "blue"), armF,
    "each notification must name the buyer and the told side: " + JSON.stringify(seenAcross));
  eqJson(intelAcross.length, 2, armF, "each act must ride its own intel event");

  // ---- B. the empty board: refused, and the refusal costs nothing ------------------------------
  const empty = fixture();
  empty.pieces = empty.pieces.filter((piece) => piece.side === "blue");
  const beforeB = empty.sides.blue.cash;
  const refused = useTool(empty, "blue", "intel");
  const armB = "pb996-nothing-to-reveal";
  want(refused.error === "There is nothing to reveal.", armB,
    "an empty board must refuse with the kit's own sentence: " + JSON.stringify(refused.error || null));
  want(beforeB - empty.sides.blue.cash === 0, armB,
    "the refusal must charge nothing, charged " + (beforeB - empty.sides.blue.cash));
  want(empty.scan === undefined || empty.scan === null, armB,
    "the refusal must arm no pass: " + JSON.stringify(empty.scan || null));
  want(!refused.events || refused.events.length === 0, armB,
    "the refusal must say nothing: " + JSON.stringify(refused.events || null));

  // ---- G again: the row is still offered after the repeat --------------------------------------
  const kitAfterSecond = kitBriefing(m, "blue").find((row) => row.name === "intel");
  want(Boolean(kitAfterSecond) && kitAfterSecond.allowed === true && kitAfterSecond.reason === null,
    armG, "the intel row must stay allowed after the repeat scan: "
      + JSON.stringify(kitAfterSecond || null));

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb996 ok: the Intel Scan has no cooldown - a repeat purchase in the same round is "
    + "accepted, charged again, re-arms the slot for the same side, re-stamps idempotently and "
    + "tells the opponent again, the kit row never grows a cooldown surface, and an empty board "
    + "refuses for free");
}