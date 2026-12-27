// pb1023_buy_then_abandon_placement_refund_characterization — PB-1023: what the remake
// does today with a seat's purse when a unit is bought and its placement is then cancelled
// or abandoned, characterized as the code does it. Card queued 2026-12-27 11:25 ET,
// assigned #19970, base 2641689. Source: the PB-371 port decision's open question —
// "buy then abandon placement, refund?" Manual p.28 (manual_pages.txt L852): "The money is
// instantly subtracted from your funds and the production screen vanishes. You are then
// asked to place the new unit." The original's answer is open for this flow, and the
// DOSBox read is still owed. This pin is the remake characterization, not the exe answer;
// when the DOSBox answer lands and the product moves, the pin reds on its named arm and
// the card says which read moved.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-371 open (Manual p.28), not confirmed from the exe"
// rendered token-free per the standing rule (PM ruling #19893): the ledger scan
// (tools/pb719-ledger.py:300, the two scanner tokens over web/test/**) must stay at the
// counted hits, so neither token appears in this file or its battery.
//
// Code read at base 2641689 (AC1 census — every place a buy's purse can move):
//   the charge: economy.mjs:322 buy() — :328 the over-guard ("The match is over."),
//     :364 canPlace, :374 `seat.cash -= price;` the ONLY cash write in the buy body
//     (measured: the body between `export function buy(` and `// --- oil capture` holds
//     exactly two `cash` mentions — the :368 guard `seat.cash < price` and the :374
//     debit), :418 `match.pieces.push(piece);`. Charge and placement are ONE call: there
//     is no server-side pending-placement state (grep pendingPlace|awaitingPlace|
//     placePending over web/server + web/public = 0 hits), so no frame can ever observe
//     "charged, not placed".
//   arming is free: app.js:3652 `buying = row.kind;` — the arm handler sends
//     {op:"placement", kind} (the read-only mask request); lobby.mjs:1991 placementOp
//     returns the mask and never writes cash; placement.mjs:487 placementMask is a pure
//     function of (match, side, kind, board). The manual's "instantly subtracted" lands
//     at the placement CLICK (the buy op carries the cell), not at the arm.
//   the paths that end a pending placement (the card's list — cancel, timeout, round end,
//     reconnect, match end):
//     - CANCEL: app.js:2256-2260 — the Escape-buying branch runs clearCommand() and says
//       "Build cursor off." and sends NOTHING: clearCommand (app.js:1540-1553) nulls
//       buying/placement and the rest of the command state, with no send( and no cash in
//       its body. A cancel cannot charge and cannot refund, because arming was free.
//     - ROUND END/PASS: app.js:3326 (PB-182) `if (advanced && placement && buying)
//       send({ op: "placement", kind: buying });` — the round pass only re-asks the
//       read-only mask; owned by pb182_placement_refresh.mjs, cited not re-owned.
//     - RECONNECT/TRANSITION: app.js:5518-5519 the room:null branch clears buying/
//       placement — owned by pb919_buy_cursor_reset.mjs, cited not re-owned; the bought
//       ack clears the cursor at app.js:5684-5685.
//     - MATCH END: economy.mjs:328 — the over-guard refuses a buy BEFORE any charge: a
//       purchase at a finished war is refused and free (graded in arm C below; the panel
//       side is owned by pb147_buy_over.mjs, cited).
//     - SEAT LEAVES: forfeit.mjs holds ZERO `cash` mentions in the whole module (measured
//       at base): absenceEnd (:102-108) is a pure decision returning
//       {status, kind, side, winner, endReason}; lobby applies it at endByAbsence
//       (lobby.mjs:837). No absence path charges or refunds, because nothing was ever
//       held pending.
//   refund code: the ONLY refund in the tree is late.mjs:816-820 — the nuke
//     failed-strike refund (`seat.cash += paid.price`), which is not a buy path.
//     economy.mjs:832's comment lists "refund and foreign aid" as CREDIT shapes; credit()
//     (:836-844) adds aid money, it does not return a purchase.
//   config prices (config/game.json, read through priceOf() at runtime, never hardcoded):
//     infantry 10, tank 20, submarine 10, cruiser 10, carrier 20, aircraft 20, reconSat
//     10, killerSat 5, nuke 10, foreignAid 10, intelScan 10 (billions->millions per
//     rules.mjs:398 priceOf).
//
// Existing guards — cited, NOT re-owned (the PB-803 drift rule):
//   pb371_buy_flow.mjs owns the ARM -> place -> charge ordering, the one-call charge and
//     the refused-buy-costs-nothing half, and the arm handler's three obligations. Arm A
//     below is the characterization half of the same seam (free arming + the config price
//     at runtime), cited not re-owned.
//   pb934_buy_occupied_refusal.mjs (occupied-city refusal), pb902_buy_panel_guards.mjs
//     (the panel refusal chain), pb147_buy_over.mjs (panel/arm locked after the war ends),
//     pb940_buy_gate_order.mjs / pb807_buy_in_loop.mjs / pb370_buy_known.mjs /
//     pb224_ac1_buy.mjs / pb797_floor_ends_buying_only.mjs (the AI-buy and floor doors),
//     pb919_buy_cursor_reset.mjs (transition clear), pb182_placement_refresh.mjs (the
//     round-pass line), human_orders.mjs / placement.mjs / placement_highlights.mjs /
//     t017_placement_snap.mjs (placement rules, mask and snap) — all cited.
//   t034_absence.mjs and pb903_endgame_resign_door_guards.mjs own the absence DOOR
//     decisions and read ZERO `cash` (grep = 0 hits each, measured at base): the
//     purse-neutrality of the leave paths is graded by NOTHING in the tree. That is the
//     dark seam this pin's arm C grades (darkness probe P-3 below). No pin reads
//     clearCommand's `buying = null;` line either — pb145 grades clearCommand text-free,
//     pb919 grades the transition branch — so the cancel seam is dark too (probe P-2).
//
// DARKNESS (probe at base, pb1023-darkness-probe.py, 12-candidate census over the buy,
// cancel and absence pins through the suite's own single-node runner; 12/12 baseline
// green, 0 excluded, soundness floor pb371+t034 green; log
// /mnt/nas/host-ops/openchq/pb1023/darkness-probe.stdout, verdict PB1023_DARKNESS OK):
//   P-1 charge-drift (economy.mjs:374 off by one): pb371_buy_flow + pb934_buy_occupied_
//     refusal + economy.mjs red — corroborated (3 pins); arm A is the characterization
//     of the same charge (free arming + the config price at runtime), cited not re-owned.
//   P-2 cancel-keeps-cursor (clearCommand drops `buying = null;`): NOTHING in the census
//     reds (0/12) — the cancel seam is dark; the gap arm B closes.
//   P-3 forfeit-refunds (absenceEnd gains a cash write): NOTHING in the census reds
//     (0/12) — the absence purse-neutrality is dark; the gap arm C closes.
//
// Arms (the pin collects failures, so the battery grades the EXACT arm set through both
// legs, pb416/pb1021/pb1022's pattern):
//   A  the buy charge, before placement completes (Manual p.28): arming (the mask
//      request) is cash-neutral, and buy() drops the purse by EXACTLY priceOf(kind) and
//      lands +1 piece of that side/kind in the SAME call — the charge is grounded at the
//      buy, one state, no intermediate frame a cancel could strand.
//   B  buy, then cancel the placement explicitly, the purse as coded: the Escape branch
//      is local (clearCommand + a say, sends nothing), clearCommand nulls the cursor and
//      talks to neither server nor purse, and the buy path's only cash write is the
//      debit — there is no refund branch to take, because arming was free.
//   C  buy, then abandon (the round passes or the seat leaves without placing), the purse
//      and the pending unit's fate as coded: the forfeit module holds zero cash code,
//      absenceEnd is cash-neutral on a rated room, and the match-over door refuses a buy
//      before any charge — an abandoned placement has no unit and no refund, because the
//      remake never holds money pending. The round-pass re-request and the transition
//      clear are owned by pb182/pb919, cited.
//
// Harness note: a PURE pin — no requiresCtx, no ctx reads at all (the price comes from
// priceOf(), the same accessor the server reads; configPath() rules.mjs = OPENCHQ_CONFIG
// || shipped). So it goes ONE_OK on both harness generations: base 2641689 hands pure
// pins the bare {} census ctx, and after PB-1020 merges makeHelperCtx hands { fail } —
// this pin reads neither. The in-suite leg (OPENCHQ_NODES_ONLY) uses run.mjs's full ctx;
// the 1942 fixture is the bundled board (board.mjs falls back to the bundled data when
// OPENCHQ_DATA is unset — the same fixture pb371 grades, measured green standalone at
// base without OPENCHQ_DATA).
//
// Mutants: web/test/mutants/pb1023_buy_then_abandon_placement_refund_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1023_buy_then_abandon_placement_refund_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1023_buy_then_abandon_placement_refund_characterization.mjs node web/test/run.mjs

import { readFileSync } from "node:fs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { buy } from "../../server/economy.mjs";
import { placementMask } from "../../server/placement.mjs";
import { priceOf } from "../../server/rules.mjs";
import { absenceEnd, ABSENCE } from "../../server/forfeit.mjs";

export const name = "pb1023_buy_then_abandon_placement_refund_characterization";

const LABEL = "remake characterization; PB-371 open (Manual p.28), not confirmed from the exe";

const APP_SRC = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
const ECON_SRC = readFileSync(new URL("../../server/economy.mjs", import.meta.url), "utf8");
const FORFEIT_SRC = readFileSync(new URL("../../server/forfeit.mjs", import.meta.url), "utf8");

const failures = [];
function armFail(arm, message) { failures.push(arm + ": " + message); }
function must(arm, ok, message) { if (!ok) armFail(arm, message); }

// The brace-matched body of one block, stated exactly as the source carries it (pb182's
// bodyOf shape): the start anchor, then the first balanced close.
function bodyOf(source, start, arm) {
  const at = source.indexOf(start);
  if (at < 0 || source.indexOf(start, at + start.length) !== -1) {
    armFail(arm, "the source anchor is missing or not unique: " + start);
    return null;
  }
  let depth = 0;
  for (let i = source.indexOf("{", at); i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(at, i + 1);
    }
  }
  armFail(arm, "unbalanced braces after " + start);
  return null;
}

// The 1942 fixture, exactly as pb371 grades it: round 3, war on, so a refusal cannot pass
// for an unrelated reason.
function fixture1942() {
  const board = boardPayload();
  const match = openMatch("1942", matchSites("1942", board));
  match.round = 3;
  match.peace = { ...(match.peace || {}), active: false };
  return { board, match };
}

// Arm A — the buy charge, before placement completes: arming is free, and the charge is
// grounded at the buy by the config price, in the same call that places.
function armA() {
  const { board, match } = fixture1942();
  const side = "blue";
  const kind = "infantry";
  const price = priceOf(kind);
  must("A", Number.isFinite(price),
    `the runtime rules carry no price for ${kind}, so the charge arm proves nothing: ${JSON.stringify(price)} - ${LABEL}`);

  // (i) arming is free: the mask request (what the arm handler sends) moves no purse.
  const seat = match.sides[side];
  const cashArm = Number(seat.cash);
  const mask = placementMask(match, side, kind, board);
  // The mask bytes are a Uint8Array (not an Array), so the shape check is pb371's: the
  // frame is there and carries bytes.
  must("A", mask && mask.mask && typeof mask.mask.length === "number",
    `the placement mask is missing for ${kind}, so the arming half cannot be graded - ${LABEL}`);
  must("A", Number(seat.cash) === cashArm,
    `arming moved the purse from ${cashArm} to ${seat.cash}: the mask request must be free - ${LABEL}`);

  // (ii) the charge is grounded at the buy: one call, the config price, +1 piece.
  let target = null;
  for (let i = 0; i < (mask && mask.mask ? mask.mask.length : 0); i += 1) {
    if (mask.mask[i] === 1) {
      target = { x: i % mask.width, y: Math.floor(i / mask.width) };
      break;
    }
  }
  must("A", target !== null,
    "the mask offers no ready cell, so the charge arm cannot sample a purchase - " + LABEL);
  if (!target) return;

  const cashBefore = Number(seat.cash);
  const piecesBefore = match.pieces.length;
  const result = buy(match, side, kind, target.x, target.y, board);
  must("A", result && !result.error,
    `the purchase at ${target.x},${target.y} was refused: ${result && result.error} - ${LABEL}`);
  const cashAfter = Number(seat.cash);
  must("A", cashAfter === cashBefore - price,
    `one buy charged ${cashBefore - cashAfter} from a purse of ${cashBefore}; the price is ${price} - ${LABEL}`);
  must("A", match.pieces.length === piecesBefore + 1,
    `the same buy added ${match.pieces.length - piecesBefore} pieces, expected 1 - ${LABEL}`);
  const landed = match.pieces[match.pieces.length - 1];
  must("A", landed && landed.side === side && landed.kind === kind,
    `the piece the buy added is not this seat's ${kind}: ${JSON.stringify(landed && landed.kind)} - ${LABEL}`);
}

// Arm B — buy, then cancel the placement explicitly: the purse as coded. The cancel is a
// local act — it sends nothing — and the buy path holds no refund branch to take.
function armB() {
  // (i) the Escape-buying branch: clearCommand + a say, and NO wire message. A cancel
  //     cannot charge and cannot refund, because it never reaches the server.
  const esc = bodyOf(APP_SRC, 'if (event.key === "Escape" && buying) {', "B");
  if (esc) {
    must("B", esc.includes("clearCommand();"),
      "the Escape-buying branch does not call clearCommand(): the cancel would not disarm - " + LABEL);
    must("B", esc.includes('say("Build cursor off.");'),
      "the Escape-buying branch does not say the cancel line - " + LABEL);
    must("B", !esc.includes("send("),
      `the Escape-buying branch sends a wire message; the cancel must be local - ${LABEL}`);
  }

  // (ii) clearCommand: it nulls the cursor and talks to neither server nor purse.
  const clear = bodyOf(APP_SRC, "function clearCommand() {", "B");
  if (clear) {
    must("B", clear.includes("buying = null;"),
      "clearCommand does not null `buying`: the build cursor would survive the cancel - " + LABEL);
    must("B", clear.includes("placement = null;"),
      "clearCommand does not null `placement`: the stale mask would survive the cancel - " + LABEL);
    must("B", !clear.includes("send(") && !clear.includes("cash"),
      "clearCommand talks to the server or the purse; the clear must be page-local - " + LABEL);
  }

  // (iii) the buy path holds no refund branch: the only cash write in the buy body is the
  //      debit (economy.mjs:374). The tree's only refund is the nuke failed-strike path
  //      (late.mjs:819), which is not a buy path.
  const at = ECON_SRC.indexOf("export function buy(");
  const end = ECON_SRC.indexOf("// --- oil capture", at);
  if (at < 0 || end < 0) {
    armFail("B", "the buy body cannot be located in economy.mjs - " + LABEL);
  } else {
    const body = ECON_SRC.slice(at, end);
    const debits = body.match(/cash\s*-=\s*price\b/g) || [];
    const increases = body.match(/cash\s*(\+=|\+\+)/g) || [];
    must("B", debits.length === 1 && increases.length === 0,
      `the buy body holds ${debits.length} debit(s) and ${increases.length} cash-increasing write(s); ` +
      `the census says exactly one debit and no refund - ${LABEL}`);
  }
}

// Arm C — buy, then abandon (the round passes or the seat leaves without placing): the
// purse and the pending unit's fate as coded. The remake never holds money pending, so
// there is nothing to refund and no unit to strand.
function armC() {
  // (i) the forfeit module is cash-free: zero `cash` mentions in the whole module. An
  //     absence decision cannot charge or refund because it holds no purse code at all.
  const cashMentions = (FORFEIT_SRC.match(/cash/g) || []).length;
  must("C", cashMentions === 0,
    `forfeit.mjs holds ${cashMentions} cash mention(s); the census says zero - the absence ` +
    `door must not touch the purse - ${LABEL}`);

  // (ii) absenceEnd is cash-neutral on a rated room: the decision moves no money, and the
  //      result carries no purse field.
  const room = {
    match: { round: 3, over: false, pieces: [], sides: { blue: { cash: 100 }, red: { cash: 50 } } },
    seats: { blue: { kind: "human", username: "ana" }, red: { kind: "human", username: "bob" } },
    clock: "running",
    mode: null,
  };
  const purseBefore = JSON.stringify([room.match.sides.blue.cash, room.match.sides.red.cash]);
  const result = absenceEnd(room, "red", ABSENCE.abandon);
  must("C", result && result.status === "forfeit" && result.kind === "rated"
    && result.winner === "blue" && result.endReason === "abandon",
    `the abandon decision on a rated two-human room is not the forfeit the census names: ${JSON.stringify(result)} - ${LABEL}`);
  const purseAfter = JSON.stringify([room.match.sides.blue.cash, room.match.sides.red.cash]);
  must("C", purseBefore === purseAfter,
    `the absence decision moved the purse from ${purseBefore} to ${purseAfter} - ${LABEL}`);
  must("C", result && !/cash|refund/.test(Object.keys(result).join(",")),
    `the absence result carries a purse field: ${JSON.stringify(result && Object.keys(result))} - ${LABEL}`);

  // (iii) the match-over door: a buy at a finished war is refused BEFORE any charge. The
  //      fate of a purchase pending at match end: it cannot exist — the door is closed,
  //      and nothing is refunded because nothing was ever held.
  const { board, match } = fixture1942();
  match.over = true;
  const seat = match.sides.blue;
  const cashBefore = Number(seat.cash);
  const piecesBefore = match.pieces.length;
  const refused = buy(match, "blue", "infantry", 0, 0, board);
  must("C", refused && refused.error === "The match is over.",
    `a buy at a finished war was not refused by the over-guard: ${JSON.stringify(refused)} - ${LABEL}`);
  must("C", Number(seat.cash) === cashBefore && match.pieces.length === piecesBefore,
    `the refused buy moved the purse (${cashBefore} -> ${seat.cash}) or the pieces ` +
    `(${piecesBefore} -> ${match.pieces.length}) - ${LABEL}`);
}

export async function run() {
  armA();
  armB();
  armC();
  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
  const price = priceOf("infantry");
  const report = [
    `A the buy charge: arming (the mask request) is cash-neutral; buy() drops the purse by exactly priceOf(infantry)=${price} and lands +1 piece in the same call - ${LABEL}`,
    "B the explicit cancel: the Escape branch sends nothing, clearCommand nulls the cursor and talks to neither server nor purse, and the buy path's only cash write is the debit - no refund branch - " + LABEL,
    "C the abandon: the forfeit module holds zero cash code, absenceEnd is cash-neutral on a rated room, and the match-over door refuses a buy before any charge - no pending unit, no refund - " + LABEL,
  ];
  for (const line of report) console.log("pb1023 " + line);
  console.log("PB1023_BUY_ABANDON_PURSE_OK price=" + price + " forfeitCashMentions=0");
  return report;
}