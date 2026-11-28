// PB-353: the fight sampler's frame test. No browser, no match - the shipped sampler is fed the
// frames 10578 produced and the ones that must be refused.
//
//   node tests/e2e/combat-handcheck-witness.test.mjs
//
// Exits 1 on any case that does not behave as named.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWitness, landRangeFromConfig } from "./combat-handcheck-witness.mjs";

// PB-353 re-cut: the frame test uses the same range read as the leg, so the shipped literal is the
// only source. A caller that hard-codes a range (the 4 that read 0 reds on the first cut) moves
// case C below, which is three cells out at the shipped 2 and therefore reds by name.
const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(path.join(here, "..", "..", "config", "game.json"), "utf8"));
const LAND_RANGE = landRangeFromConfig(config);

const TANK = "blue:tank:1";
const FOE = "red:open:infantry:9";
const piece = (id, side, x, y, strength, extra = {}) => ({ id, side, domain: "land", kind: "infantry", x, y, strength, ...extra });
const tank = (x, y, extra = {}) => piece(TANK, "blue", x, y, 100, { kind: "tank", ...extra });
const foe = (x, y, strength, extra = {}) => piece(FOE, "red", x, y, strength, { entrenched: true, ...extra });
const frame = (round, pieces) => ({ round, pieces, you: "blue", tankId: TANK });

let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log((ok ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail));
}

// A. The 10578 shape: the tank is gone on the drop sample, the target link it carried is the witness.
{
  const w = createWitness({ landRange: LAND_RANGE });
  const f1 = w.observe(frame(36, [tank(150, 31, { fighting: FOE }), foe(150, 32, 100)]));
  const f2 = w.observe(frame(37, [foe(150, 32, 87)]));
  const f3 = w.observe(frame(38, [foe(150, 32, 87)]));
  check("A1 first frame samples without a grade", f1.kind === "none", f1.kind);
  check("A2 dead attacker is witnessed from the carried link", f2.kind === "pending"
    && f2.pending.witness === "the target link carried from the tank's last frame names the defender"
    && f2.pending.attacker.present === false
    && JSON.stringify(f2.pending.attacker.lastSeen) === JSON.stringify({ x: 150, y: 31, round: 36 }), f2.pending && f2.pending.witness);
  check("A3 the strike grades one sample later", f3.kind === "graded"
    && f3.loss.delta === 13 && f3.loss.before === 100 && f3.loss.after === 87
    && f3.loss.monotonic === true && f3.loss.confirm.strength === 87, f3.loss && { delta: f3.loss.delta, monotonic: f3.loss.monotonic });
}

// B. Same, by cell distance: no target link, the defender is inside land range of the last-seen cell.
{
  const w = createWitness({ landRange: LAND_RANGE });
  w.observe(frame(36, [tank(150, 31), foe(150, 32, 100)]));
  const f2 = w.observe(frame(37, [foe(150, 32, 80)]));
  const f3 = w.observe(frame(38, [foe(150, 32, 80)]));
  check("B1 dead attacker is witnessed by the last-seen cell", f2.kind === "pending"
    && f2.pending.witness === "the defender is inside land range of the tank's last-seen cell", f2.pending && f2.pending.witness);
  check("B2 and it grades", f3.kind === "graded" && f3.loss.delta === 20, f3.loss && f3.loss.delta);
}

// C. A drop with no witness is not graded. Three cells: outside the shipped 2, inside a 4 - a leg
// that hard-codes or widens the range grades this drop instead of naming the attacker gone.
{
  const w = createWitness({ landRange: LAND_RANGE });
  w.observe(frame(36, [tank(150, 31), foe(153, 32, 100)]));
  const f2 = w.observe(frame(37, [foe(153, 32, 80)]));
  check("C1 an out-of-range drop is not graded", f2.kind === "attacker-gone" && !f2.loss, f2.kind);
  check("C2 the FAIL carries the last-seen sample", f2.gone && f2.gone.lastSeen
    && f2.gone.lastSeen.x === 150 && f2.gone.lastSeen.round === 36, f2.gone && f2.gone.lastSeen);
}

// D. 100 -> 96 -> 100 is a repair or a re-read, not a strike; the leg still ends by name.
{
  const w = createWitness({ landRange: LAND_RANGE });
  w.observe(frame(36, [tank(150, 31, { fighting: FOE }), foe(150, 32, 100)]));
  const f2 = w.observe(frame(37, [foe(150, 32, 96)]));
  const f3 = w.observe(frame(38, [foe(150, 32, 100)]));
  check("D1 the transient drop is held, not graded", f2.kind === "pending", f2.kind);
  check("D2 a bar that rises back is refused and named", f3.kind === "attacker-gone"
    && f3.gone.refusals.length === 1 && /rose back/.test(f3.gone.refusals[0])
    && /100 -> 96 -> 100/.test(f3.gone.refusals[0]), f3.gone && f3.gone.refusals);
}

// E. The live path: the attacker is still in the list and adjacent.
{
  const w = createWitness({ landRange: LAND_RANGE });
  w.observe(frame(36, [tank(150, 31), foe(150, 32, 100)]));
  const f2 = w.observe(frame(37, [tank(150, 31), foe(150, 32, 87)]));
  const f3 = w.observe(frame(38, [tank(150, 31), foe(150, 32, 87)]));
  check("E1 a live adjacent attacker is witnessed", f2.kind === "pending"
    && f2.pending.witness === "the tank is inside land range" && f2.pending.attacker.present === true, f2.pending && f2.pending.witness);
  check("E2 and it grades", f3.kind === "graded" && f3.loss.delta === 13 && f3.loss.monotonic === true, f3.loss && f3.loss.delta);
}

// F. The monotonic guard sees a bar that rose earlier: no grade from a series that went up then down.
{
  const w = createWitness({ landRange: LAND_RANGE });
  w.observe(frame(36, [tank(150, 31), foe(150, 32, 100)]));
  w.observe(frame(37, [tank(150, 31), foe(150, 32, 104)]));
  const f3 = w.observe(frame(38, [tank(150, 31), foe(150, 32, 96)]));
  check("F1 a drop after a rise is refused", f3.kind === "none", f3.kind);
  check("F2 the refusal names the rise", w.refusals.length === 1 && /history rose/.test(w.refusals[0]), w.refusals);
}

console.log("\nwitness frames: " + (failed ? failed + " failed" : "all pass"));
process.exit(failed ? 1 : 0);
