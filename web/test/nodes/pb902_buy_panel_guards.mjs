// PB-902 - the buy panel's refusal chain, pinned at the lobby door (Manual p.28: Buy panel -
// prices, city readiness rounds, special-weapon/unit availability, refusal feedback).
//
// Manual p.28 names four things the Buy panel must get right. Three of them are already pinned
// elsewhere and this node only grades the fourth's front door:
//   * prices and the pool deduction        -> economy.mjs node + pb499_unit_cap (cap refusal)
//                                              + pb151_cash_ceiling / pb481_bot_cash_floor;
//   * city readiness rounds (a buy tires   -> readiness pins: pb154_readiness, pb292_readiness,
//     the city it happened in and its       pb163_readiness_pool, pb589_readiness_exe; the
//     neighbours, Manual p.27)              charge order lives inside economy.buy;
//   * special-weapon/unit availability     -> PB-224 satellite pins (pb224_ac1_buy,
//     (satellites, killer satellites)        pb224_satellite_*, pb869_satellite_guard re-armed by
//                                              PB-900) and PB-377 (pb377_killer_sat) pin the
//                                              routing arms inside buyOp;
//   * refusal feedback                     -> UNGUARDED at the door. economy.buy's own refusal
//                                              strings were only ever seen through the money arm
//                                              ("Not enough in" - pb499/pb874); the seat/side
//                                              gates in front of them, the unknown-unit refusal,
//                                              the whole-cell refusal and the nuke refusal had
//                                              zero test references anywhere under web/test.
//
// What breaks if this node is removed: a client could claim any side and buy for the enemy
// (buyOp's claimed-vs-held check is the only gate), a stranger's buy could reach the economy
// with a null room, an unknown kind could slip past the unit table into a priced lookup, a
// fractional cell could reach the placement module, and the nuke refusal could stop firing -
// each with the wrong refusal text on the wire, which is exactly the "refusal feedback" the
// manual names.
//
// MEASURED AT 288b39ed (PB-902 verify-first): "That side is not yours" and "No such unit" appear
// nowhere in web/test before this node. "You are not in a match." is pinned in
// pb894_scenario_options_guard.mjs but at the scenario-options door, not at buyOp. "A nuke is
// refused." is pinned at the VIEW layer (dialogs.mjs buyRows fixture) and at the attack door
// (pb523_era_gate, era-scoped tool=nuke) - the economy.buy kind-table gate itself has zero test
// references. "A purchase needs whole cells." has zero test references. "Not enough in" appears
// in pb499_unit_cap.mjs, pb874_foreign_aid_guard.mjs and the pb499 battery only. The routing
// ternaries (killerSat -> buyKiller, SAT_KINDS -> buySatellite, else buy()) are pinned by
// pb224/pb377/pb869 and are NOT re-graded here. This node adds no new ledger marks of either
// kind: every arm asserts a string the shipped code already produces, read off
// web/server/lobby.mjs:3061-3089 and web/server/economy.mjs:322-345.
//
// Mutation: web/test/mutants/pb902_buy_panel_mutants.py restores one defect at a time (the
// claimed-side check, the no-match gate, the unit-table gate, the nuke gate) and each of those
// four arms must red BY NAME on the restored defect. The whole-cell arm is guard-only:
// placement.mjs:663 carries the identical string as a depth twin, so no single-file mutant can
// kill it - disabling economy's check alone leaves canPlace to catch the buy (measured: the
// first battery draft's M-4 came back green for exactly this reason).

import { createLobby } from "../../server/lobby.mjs";

export const name = "pb902_buy_panel_guards";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function peerFor(sent) {
  return { sent, send(value) { this.sent.push(value); }, onclose: null };
}

export async function run() {
  const lobby = createLobby();

  // One human seat (blue) against the computer. The war only has to exist so the buy has a
  // room and a match to be refused against; no order is ever given and no cell is ever bought.
  const blue = peerFor([]);
  lobby.join("p902_blue", blue);
  const opened = lobby.handle("p902_blue", { op: "bot", era: "1986", side: "blue" });
  must(opened && opened.ok !== false,
    "(p902-harness) the bot war would not open, so the buy door has nothing to guard: "
    + JSON.stringify(opened));

  // (p902-no-match) A username that is in no room at all. The door must answer before any
  // seat or economy code runs - lobby.mjs buyOp's first gate.
  const stranger = lobby.handle("p902_stranger", { op: "buy", kind: "infantry", x: 80, y: 40 });
  must(stranger && stranger.error === "You are not in a match.",
    "(p902-no-match) a buy from no room must be refused with the not-in-a-match line, got "
    + JSON.stringify(stranger));

  // (p902-impersonation) The held seat claims the OTHER side. buyOp resolves the side from the
  // username's seat and refuses any claim that does not match - the only gate between a client
  // and buying for the enemy's pool. The refusal must name the side the seat actually holds.
  const cross = lobby.handle("p902_blue", { op: "buy", side: "red", kind: "infantry", x: 80, y: 40 });
  must(cross && cross.error === "That side is not yours. You hold blue.",
    "(p902-impersonation) a blue seat buying as red must be refused with the held-side line, got "
    + JSON.stringify(cross));

  // (p902-unknown-kind) A held seat, its own side, and a kind the unit table does not know.
  // economy.buy must refuse at the table - never price an unknown kind, never reach placement.
  const unknown = lobby.handle("p902_blue", { op: "buy", kind: "zzz", x: 80, y: 40 });
  must(unknown && unknown.error === "No such unit: zzz.",
    "(p902-unknown-kind) an unknown kind must be refused at the unit table, got "
    + JSON.stringify(unknown));

  // (p902-whole-cells) A held seat, a known kind, and a fractional cell. The purchase must be
  // refused before the placement module ever sees the coordinate. NOTE: this arm is guard-only -
  // placement.mjs:663 carries the identical refusal string as a depth twin, so no single-file
  // mutant can kill it (measured: disabling economy's check leaves canPlace to catch the buy, and
  // the pin stays green); the battery therefore grades the four single-killable doors - claim
  // check, no-match gate, unit table, nuke gate - and this arm pins the whole-cell door as-is.
  const fractional = lobby.handle("p902_blue", { op: "buy", kind: "infantry", x: 1.5, y: 40 });
  must(fractional && fractional.error === "A purchase needs whole cells.",
    "(p902-whole-cells) a fractional cell must be refused before placement, got "
    + JSON.stringify(fractional));

  // (p902-nuke-refused) The one special weapon the Buy panel must never sell: economy.buy keeps
  // the nuke refused at every round, pool and clock state (Manual p.28 special-weapon
  // availability). The refusal must fire at the kind table, before price or placement.
  const nuke = lobby.handle("p902_blue", { op: "buy", kind: "nuke", x: 80, y: 40 });
  must(nuke && nuke.error === "A nuke is refused.",
    "(p902-nuke-refused) buying a nuke must be refused at the kind table, got "
    + JSON.stringify(nuke));

  // The refusals above must not have bought anything: no "bought" frame may have reached the
  // seat, and the seat must still hold its side (the impersonation refusal names it).
  must(!blue.sent.some((frame) => frame && frame.op === "bought"),
    "(p902-no-charge) a refused buy must not answer with a bought frame, got "
    + JSON.stringify(blue.sent));

  console.log("PB902_OK five buy-door refusals pinned");
}