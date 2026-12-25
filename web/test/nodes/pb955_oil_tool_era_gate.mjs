// PB-955 - the oil tool door's era set, pinned on the members that were open: 1942 hides the oil
// door, 1986 and 2023 show it. Manual p.27: "In the 1986 and later scenarios, however, oil becomes
// a major consideration." The era split is the manual's; the door mechanism is the port's.
//
// PORT DECISION: the command bar's "oil" tool is a port surface. The archive prints an oil status
// readout; the port carries it as a tool on the wire tool list (lobby.mjs sends
// `tools: toolsForEra(room.era)`) with no server-side use branch - useTool("oil") in an oil era
// falls through to the module's "not a tool this module runs." line (late.mjs:926). The era gate
// (OIL_ERAS, late.mjs:192, read by eraHas at :205) is what keeps the button off the 1918/1942 bars
// and puts it on the 1986/2023/9999 bars; this node grades that the set is complete and era-scoped.
//
// VERIFY-FIRST (the PB-941 AC1 pattern) - census at f4269a4e. The late-kit era sets are densely
// pinned: LATE_ERAS (intel/aid/ceasefire/nuke) is graded across the eras by t022_scan (intel
// presence/absence in 1918/1942/1986/2023), late_kit (1918 early set, 1986 late set, 9999
// concealed set), pb523 (the nuke door) and pb874 (the aid door). The oil purse/readout is pinned
// by t033/pb365/pb812/pb366/pb850/pb899/pb939 and the era reserves by pb496_reserve_by_era.
// OIL_ERAS was the one era-gated set whose MIDDLE members were pinned nowhere: late_kit grades
// 1918-absent (:48) and 9999-present (:60) only, and a mutant that added "1942" to OIL_ERAS - or
// dropped "2023" - reds no node on the tree. 1918 and 9999 are deliberately NOT repeated here
// (late_kit owns them); this card pins the members that were open: 1942-absent, 1986-present,
// 2023-present.
//
// Arms (each failure names its own letter; the pin COLLECTS every failure and throws once, so a
// mutant that reds two arms is graded on both - the battery requires the exact set):
//   (pb955-oil-bar-1942)  the 1942 wire tool list never carries "oil"
//   (pb955-oil-door-1942) a hand-made tool=oil POST in 1942 is refused with the era sentence and
//                         spends nothing (the gate sits above charge(), late.mjs:651)
//   (pb955-oil-bar-1986)  the 1986 wire tool list carries "oil"
//   (pb955-oil-door-1986) the same POST in 1986 passes the era gate - whatever the tool body then
//                         says, it is NOT the era sentence
//   (pb955-oil-bar-2023)  the 2023 wire tool list carries "oil"
//   (pb955-oil-door-2023) the same POST in 2023 passes the era gate
//
// Mutation: web/test/mutants/pb955_oil_tool_era_gate_mutants.py moves OIL_ERAS members and kills
//   the oil branch of eraHas; each mutant's declared arm set must red BY NAME and EXACTLY (a
//   mutant that reds an undeclared arm fails too).
//
// What breaks if this node is removed: OIL_ERAS could lose 2023/1986 or gain 1942 with no node
//   red - the 1942 bar could grow an oil button the module cannot run, or the 2023 bar could lose
//   the door the manual puts there (p.27), and nothing on the tree would say so.
//
// Harness: hermetic. The oil door reads only match.era / match.over (and match.round on the paths
// it does not take), so the fixture is a literal match shaped like a real one - no openMatch, no
// board data, no disk, no RNG.

export const name = "pb955_oil_tool_era_gate";

// A literal match carrying only what the oil door reads. Shape mirrors a real match so the door
// code under test (eraHas -> the fall-through) sees the fields it would see in production.
function fixture(era) {
  return {
    era,
    clock: "running",
    round: 4,
    over: false,
    sides: { blue: { cash: 500000 }, red: { cash: 500000 } },
    pieces: [],
    satellites: [],
    late: { launched: {} },
  };
}

function cashOf(match) {
  return Number(match.sides.blue.cash);
}

export async function run() {
  const { toolsForEra, useTool } = await import("../../server/late.mjs");
  const fails = [];

  // ---- the bar surface: which eras' wire tool lists carry "oil" --------------------------------
  // toolsForEra is what lobby.mjs sends as the seat's tool list; the page paints a button per row.
  const bar1942 = toolsForEra("1942");
  if (bar1942.includes("oil")) {
    fails.push("(pb955-oil-bar-1942) the 1942 wire tool list carries oil: " + JSON.stringify(bar1942)
      + " - p.27 puts oil in 1986 and later, not 1942");
  }
  const bar1986 = toolsForEra("1986");
  if (!bar1986.includes("oil")) {
    fails.push("(pb955-oil-bar-1986) the 1986 wire tool list lost oil: " + JSON.stringify(bar1986)
      + " - p.27 makes oil a major consideration from 1986");
  }
  const bar2023 = toolsForEra("2023");
  if (!bar2023.includes("oil")) {
    fails.push("(pb955-oil-bar-2023) the 2023 wire tool list lost oil: " + JSON.stringify(bar2023));
  }

  // ---- the wire door surface: a hand-made tool=oil POST hits the same gate ---------------------
  // 1942: refused with the era sentence, above charge() - nothing spent.
  {
    const match = fixture("1942");
    const before = cashOf(match);
    const refused = useTool(match, "blue", "oil", null);
    if (!refused || refused.error !== "oil is not in this era.") {
      fails.push("(pb955-oil-door-1942) a 1942 tool=oil POST must be refused with the era sentence, got "
        + JSON.stringify(refused));
    }
    if (cashOf(match) !== before) {
      fails.push("(pb955-oil-door-1942) the refused 1942 oil POST spent: " + before + " -> " + cashOf(match));
    }
  }
  // 1986 + 2023: the era gate ADMITS the tool. The body then falls through (PORT DECISION: the oil
  // tool has no server-side use branch), so the only thing graded here is that the refusal - if any
  // - is NOT the era sentence. No cash assertion: a future real oil tool may charge, and that is a
  // behaviour change this arm must not pre-judge.
  for (const era of ["1986", "2023"]) {
    const label = era === "1986" ? "pb955-oil-door-1986" : "pb955-oil-door-2023";
    const match = fixture(era);
    const result = useTool(match, "blue", "oil", null);
    const text = String((result && result.error) || "");
    if (/not in this era/.test(text)) {
      fails.push("(" + label + ") the " + era + " oil POST was refused by the era gate (" + JSON.stringify(text)
        + ") - the gate must admit oil from 1986 (p.27)");
    }
  }

  if (fails.length) throw new Error("PB955_PIN FAIL: " + fails.join("; "));
  console.log("PB955_OK the oil tool door's era set is complete: 1942 hides it (bar + wire POST refused "
    + "with the era sentence, nothing spent), 1986 and 2023 show it (bar carries it, wire POST passes "
    + "the gate); 1918/9999 stay with late_kit");
}