// pb971_transfer_state_clear — PB-971 (verify-first, tests-only): transferPiece's state-clear
// block, move.mjs:712-731 — "A transfer ends whatever the piece was doing, exactly as a new
// order does: digging, repairing, a pin and the still/fight counters all belong to the old
// location." Grounding: Manual p.31 (an instant peacetime transfer, the unit is in its new
// location this round) + Manual p.22 via the planOrder parallel at move.mjs:600-604 ("a new
// order ends digging, repairing and pinning") + the port's own noteHold contract
// (move.mjs:1151-1153: "A new order or a real step clears the memory, so a second hold speaks
// again") + PB-687's order-cell note (move.mjs:721: "a transfer ends the order, so the pin no
// longer sees an arrival").
//
// CENSUS (base 25b6e1f9, verified against arm text, not grep): the block is DARK. pb245 AC5
// (pb245_peace.mjs:274-384) pins the transfer BASICS — same round (:304), position (:305), no
// path queued (:306), rounds quoted (:307), the war/neutral/enemy refusals (:291-325), the
// hull's water door (:328-340) and the aircraft's readiness read INCLUDING the still-unready
// plane (:354-368: inactiveRounds === 0 and done.ready) — so the air-ready write at :729-732
// is CITED, not re-pinned. pb491 (d) pins the peacetime door itself (legality and landing,
// not readiness). pb687 pins the garrison-pin ARRIVAL the orderCell deletion serves; pb941
// the postgame refusal; pb920 the move refusals; pb959 the repair doors. No node and no
// battery at base asserts that a transfer ends entrenched, repairing, pinned, the order cell,
// the hold memory or the still/fight counters — those six are the arms below.
// path/pace/credit/detours are cited-not-re-pinned (pb245 :306-307 names the queued-walk
// facts). Open siblings pb952 (destination launch) and pb956 (war gates) touch neither the
// block nor these fields.
//
// Grounding is Manual p.22/p.31 + the port's own code parallels, so NO ledger mark is minted
// (the ledger stays at its checked-in counts; pb719-ledger --check at tip and base). The
// transfer-ends-activity rule is the port's shipped contract (move.mjs:712-713), pinned here
// as shipped, in the pb970 (#19232 item 6) shape.
//
// Arms (the battery's exact-set unit is the arm token; one FAIL line per token):
//   pb971-transfer-ends-entrench     entrenched true -> false across the transfer
//   pb971-transfer-ends-repair       repairing true -> false
//   pb971-transfer-ends-pin          pinned true -> false
//   pb971-transfer-ends-order-cell   the order cell is gone (PB-687: the pin no longer sees an arrival)
//   pb971-transfer-ends-hold         heldBy/heldCell -> null, holdRounds -> 0
//   pb971-transfer-ends-counters     stillRounds/fightRounds -> 0
//
// Fixture discipline (the battery's exact arm-set depends on it): must() guards ONLY fixture
// ground the mutants never touch (the cold-war opening, the piece/site search, the transfer's
// acceptance and landing); every state-clear check is armFail, so a mutant reddens its named
// arm instead of crashing the node and blanking the arm set. The fixture is state-driven: the
// six facts are SET on the piece, not waited for. The 1986 opening is the cold war as the
// scenario deals it (pb245b AC5: p.31 names 1986/2023 open at peace), so no truce and no
// config wrapping are needed; the board is baked, so matchSites/openMatch are deterministic
// with or without OPENCHQ_DATA.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { transferPiece } from "../../server/move.mjs";
import { peaceActive } from "../../server/peace.mjs";

export const name = "pb971_transfer_state_clear";

export async function run(ctx) {
  const fails = [];
  const armFail = (token, message) => fails.push(token + " :: " + message);
  const must = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  // ---- fixture ground (mutants never touch these) ------------------------------------------
  const match = openMatch("1986", matchSites("1986"));
  match.clock = "running";
  match.round = 3;
  must(peaceActive(match), "the 1986 opening is not the cold war - the fixture's ground is broken");
  const soldier = match.pieces.find((piece) => piece && piece.side === "blue"
    && piece.domain !== "sea" && piece.kind !== "aircraft");
  const city = match.sites.find((site) => site && site.owner === "blue"
    && ["city", "capital", "base"].includes(String(site.kind)));
  must(soldier, "the fixture has no blue land piece");
  must(city, "the fixture has no blue city");
  must(!(soldier.x === city.x && soldier.y === city.y), "the soldier already stands on the destination");

  // The six facts a transfer must end (move.mjs:712-713). SET, not waited for.
  soldier.entrenched = true;
  soldier.repairing = true;
  soldier.pinned = true;
  soldier.orderCell = { x: soldier.x, y: soldier.y };
  soldier.heldBy = "pb971-blocker";
  soldier.heldCell = "9,9";
  soldier.holdRounds = 2;
  soldier.stillRounds = 3;
  soldier.fightRounds = 2;

  const done = transferPiece(match, "blue", soldier.id, city.x, city.y);
  must(done && done.ok, "the peacetime transfer was refused: " + JSON.stringify(done && done.error));
  must(soldier.x === city.x && soldier.y === city.y, "the transferred piece did not land on the destination");

  // ---- the arms ------------------------------------------------------------------------------
  const T1 = "pb971-transfer-ends-entrench";
  if (soldier.entrenched !== false) {
    armFail(T1, "a transferred unit kept its old-location dig: entrenched=" + JSON.stringify(soldier.entrenched));
  }
  const T2 = "pb971-transfer-ends-repair";
  if (soldier.repairing !== false) {
    armFail(T2, "a transferred unit kept repairing at the old place: repairing=" + JSON.stringify(soldier.repairing));
  }
  const T3 = "pb971-transfer-ends-pin";
  if (soldier.pinned !== false) {
    armFail(T3, "a transferred unit kept its old-location pin: pinned=" + JSON.stringify(soldier.pinned));
  }
  const T4 = "pb971-transfer-ends-order-cell";
  if (soldier.orderCell !== undefined) {
    armFail(T4, "the order cell survived the transfer, so the pin still sees an arrival: "
      + JSON.stringify(soldier.orderCell));
  }
  const T5 = "pb971-transfer-ends-hold";
  if (soldier.heldBy !== null || soldier.heldCell !== null || soldier.holdRounds !== 0) {
    armFail(T5, "the hold memory dragged along: " + JSON.stringify({
      heldBy: soldier.heldBy, heldCell: soldier.heldCell, holdRounds: soldier.holdRounds,
    }));
  }
  const T6 = "pb971-transfer-ends-counters";
  if (soldier.stillRounds !== 0 || soldier.fightRounds !== 0) {
    armFail(T6, "the old-location counters dragged along: " + JSON.stringify({
      stillRounds: soldier.stillRounds, fightRounds: soldier.fightRounds,
    }));
  }

  // One FAIL line per arm token: the battery grades with exact arm-SET equality, so a token
  // failing twice is still one red arm.
  if (fails.length) {
    const byToken = new Map();
    for (const line of fails) {
      const cut = line.indexOf(" :: ");
      const token = line.slice(0, cut);
      const message = line.slice(cut + 4);
      if (!byToken.has(token)) byToken.set(token, []);
      byToken.get(token).push(message);
    }
    for (const [token, messages] of byToken) {
      console.error("FAIL " + token + " :: " + messages.join(" | "));
    }
    throw new Error("pb971: " + byToken.size + " arm(s) red: " + [...byToken.keys()].join(", "));
  }
}