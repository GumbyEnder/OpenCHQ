// pb687_garrison_pin — FUN_107e_1ace's garrison hold, wired where 0bd6 calls it (PM 14707).
//
// THE RULE (decompiled.c cites)
//   0bd6's counter local_c (1142) is the three-action cap. The hold is called at 1194, i.e. after the
//   buy (1185) and the site-defence dispatch (1190) and before the army pass `ai_turn_process(3 -
//   local_c)` (1216-1218), and the call SPENDS one action:
//       if ((local_c < 3) && (iVar4 = FUN_107e_1ace(), iVar4 != 0)) local_c = local_c + 1;
//   The tail repeats it while the counter is not full (1253), so one pass can mark more than one
//   piece. FUN_107e_1ace (1785-1818) scans slots 0..99, takes the FIRST piece that is own (1800),
//   has an order on file (`0xc46 & 0x40`, 1800), is not moving (1801), stands on the cell it was
//   sent to (1802-1803), stands on an own site that is idle (`0xc46 & 0x58` clear, 1806-1807) whose
//   strength byte is over 0x4f (1808), is not kind 2 unless riding (1809-1810), and accepts command
//   2 (1811-1813); it sets `0xcae |= 4` (1816) and returns 1. FUN_107e_3bd0 reads that bit as the
//   has-acted gate (3710-3714) and skips the new-destination, re-path, combat-path and site-search
//   arms (3739-3755, 3757, 3765, 3785-3812) while the merge/reinforce arm at 3760+ still runs.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB687-holds     an arrived, ordered, strong piece on an own city files a bot_garrison row and
//                   gets NO bot_order; its path stays empty and the marker is on the piece
//   PB687-verbs     the pin spends one of the three actions: the rows sum to the cap, and the march
//                   is handed what the pin left (1194 before 1216-1218), never a fourth verb
//   PB687-control   the same board at strength 50 does not pin, and the march's order reappears -
//                   the threshold, not the absence of a march
//   PB687-neutralsite  the same piece on a site the side does not own is not pinned, order reappears
//   PB687-notarrived   a piece still walking (path non-empty) is not pinned
//   PB687-tank      kind 2 is refused unless riding (transport), and a riding tank is pinned
//   PB687-onepin    a second eligible piece is NOT pinned while the counter is full: the pass marks
//                   in slot order and stops on the cap
//
// Mutants that must red this file: web/test/mutants/pb687_garrison_pin_mutants.py
import { ordersFor, garrisonPin } from "../../server/bot.mjs";

export const name = "pb687_garrison_pin";

function piece(id, x, y, extra = {}) {
  return { id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

// The enemy capital is the focus; the OUTPOST city sits right beside its approach ring, so a piece
// that is not pinned has a short legal order to file and the control row can see it.
function fixture(options = {}) {
  const sites = [
    { id: 10, name: "HOME", x: 20, y: 30, kind: "city", owner: "blue" },
    { id: 57, name: "OUTPOST", x: options.outpostOwner === undefined ? 57 : options.outpostOwner,
      y: 30, kind: "city", owner: "blue" },
    { id: 40, name: "FOE CITY", x: 60, y: 30, kind: "capital", owner: "red" },
  ];
  const orders = options.orderCell === undefined ? { x: 57, y: 30 } : options.orderCell;
  const match = {
    era: "1942",
    sites,
    pieces: [
      piece("blue:1", 57, 30, { strength: options.strength ?? 100, kind: options.kind ?? "infantry",
        orderCell: orders, ...(options.pieceExtra || {}) }),
      piece("blue:2", 30, 30),
      piece("blue:3", 32, 32),
      // PB-891: the fourth marchable piece. M-2 frees the pin's action, and the verbs arm can only
      // see a freed action if the march has a candidate left to spend it on: with two marchable
      // pieces the freed third slot has no one to march, and the free pass is byte-identical to
      // the clean one on this board. blue:4 sits off every site cell and off the buyslot foes.
      piece("blue:4", 34, 34),
    ],
    capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    sides: { blue: { cash: 100000, bought: 0 }, red: { cash: 100000, bought: 0 } },
    opponentLevel: 5,
    round: 3,
  };
  match.sides.blue.resources = { fuel: { held: 3000, dry: false } };
  match.sides.red.resources = { fuel: { held: 3000, dry: false } };
  return match;
}

const rows = (events, type) => events.filter((event) => event && event.type === type);
// The buy (1188), the site dispatch (1192), the pin (1194/1253) and each march dispatch (1216-1218)
// all increment 0bd6's one counter. PB-807: the dispatch was missing from this helper while the buy
// was hoisted out of the loop (a hoisted buy never shared a pass with a dispatch on these fixtures);
// with the buy back on 1185 the two sit in one pass and both have to be counted.
const verbs = (events) => rows(events, "bot_buy").length + rows(events, "bot_defend").length +
  rows(events, "bot_garrison").length + rows(events, "bot_order").length;

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB687-notarrived: a piece under way, or never ordered, is not pinned -------------------
  {
    const walking = fixture();
    walking.pieces.find((row) => row.id === "blue:1").path = [{ x: 58, y: 30, pace: 1 }];
    must(rows(ordersFor(walking, "blue"), "bot_garrison").length === 0,
      "PB687-notarrived: a piece under way was pinned");

    // 1800's `0xc46 & 0x40`: no order on file, no pin. A piece standing on its own city that no one
    // ever ordered has nothing to hold to.
    const never = fixture({ orderCell: null });
    must(rows(ordersFor(never, "blue"), "bot_garrison").length === 0,
      "PB687-notarrived: a piece with no order on file was pinned");
  }

  // ---- PB687-holds: the pin fires, and the march leaves the piece alone ----------------------
  {
    const match = fixture();
    const events = ordersFor(match, "blue");
    const pin = rows(events, "bot_garrison");
    must(pin.length === 1, "PB687-holds: expected exactly one bot_garrison row, got " + JSON.stringify(pin));
    must(pin[0].pieceId === "blue:1", "PB687-holds: the row names the wrong piece: " + pin[0].pieceId);
    must(pin[0].siteId === 57, "PB687-holds: the row names the wrong site: " + pin[0].siteId);
    must(pin[0].to && pin[0].to.x === 57 && pin[0].to.y === 30, "PB687-holds: the row's cell is not the piece's cell");
    must(Number(pin[0].strength) > 0x4f, "PB687-holds: the row's strength is not over 0x4f");
    const orders = rows(events, "bot_order").filter((event) => event.pieceId === "blue:1");
    must(orders.length === 0, "PB687-holds: the pinned piece still filed a bot_order");
    const stander = match.pieces.find((row) => row.id === "blue:1");
    must(stander.garrisonPin === true, "PB687-holds: the marker is not on the piece");
    must(!Array.isArray(stander.path) || stander.path.length === 0, "PB687-holds: the pinned piece was given a path");
  }

  // ---- PB687-verbs: the pin is one of the three actions -------------------------------------
  {
    const match = fixture();
    const events = ordersFor(match, "blue");
    must(verbs(events) <= 3, "PB687-verbs: the pass spent " + verbs(events) + " actions against a cap of 3");
    must(verbs(events) === 3, "PB687-verbs: the pass left an action unused (spent " + verbs(events) + " of 3)");
    // PB-807 re-anchor: 0bd6 picks a site only while its score is negative (`0xea6e < 0`, 1178) and
    // leaves the loop at 1183 when none is, so the buy at 1185 is NOT reached on a board where no own
    // site scores negative - this fixture has no enemy piece at all. The three actions here are the
    // tail's pin (1194) and the army pass's two marches (1216-1218 hands it `3 - local_c`). The buy's
    // own slot is graded by PB687-buyslot below, on a board where the loop does open.
    must(rows(events, "bot_buy").length === 0,
      "PB687-verbs: a defender buy fired on a board where no own site scores negative (1178, 1183, 1185)");
    must(rows(events, "bot_garrison").length === 1, "PB687-verbs: the pin is not one of the spent actions");
    must(rows(events, "bot_order").length === 2,
      "PB687-verbs: the march did not take the slot the pin left (1194, 1216-1218): " + rows(events, "bot_order").length);
  }

  // ---- PB687-buyslot: on a board the loop opens, 1185's buy spends one of the three ------------
  // The buy is INSIDE the loop (decompiled.c 1185-1189) and it increments the counter at 1188:
  //     if ((local_a == 0) && (iVar4 = FUN_107e_1612(local_6), iVar4 != 0)) {
  //       ...
  //       local_c = local_c + 1;                       // 1188
  //     }
  // The dispatch to the same site follows at 1190-1193 and spends the next one, so the byte's order
  // on a contested board is buy -> dispatch -> hold. Two enemy records beside OUTPOST put its score
  // under the garrison's own weight, which is what makes the loop pick it (1178).
  {
    const match = fixture();
    match.pieces.push(
      { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 58, y: 30, path: [], pace: 1,
        strength: 100, maxStrength: 100 },
      { id: "red:2", side: "red", domain: "land", kind: "infantry", x: 58, y: 31, path: [], pace: 1,
        strength: 100, maxStrength: 100 });
    const events = ordersFor(match, "blue");
    const order = events.map((event) => event && event.type);
    must(rows(events, "bot_buy").length === 1,
      "PB687-buyslot: the loop opened but 1185's buy did not fire: " + JSON.stringify(order));
    must(rows(events, "bot_defend").length === 1, "PB687-buyslot: 1190 did not dispatch to the picked site");
    must(order.indexOf("bot_buy") < order.indexOf("bot_defend"),
      "PB687-buyslot: the dispatch is filed before the buy; 1185 sits before 1190");
    must(verbs(events) === 3,
      "PB687-buyslot: the pass spent " + verbs(events) + " of 3 - the buy (1188) plus the dispatch (1192) plus the pin (1194) must fill it exactly");
  }

  // ---- PB687-control: strength 0x4f or less does not pin, and the order reappears -------------
  {
    const match = fixture({ strength: 0x4f });
    const events = ordersFor(match, "blue");
    must(rows(events, "bot_garrison").length === 0, "PB687-control: strength 0x4f was pinned (the test is `0x4f <`)");
    must(rows(events, "bot_order").filter((event) => event.pieceId === "blue:1").length === 1,
      "PB687-control: the unpinned piece filed no order, so this row proves nothing");
    must(match.pieces.find((row) => row.id === "blue:1").garrisonPin !== true, "PB687-control: the marker is set");
  }

  // ---- PB687-neutralsite: a site the side does not own is not a garrison ---------------------
  {
    const match = fixture();
    match.sites.find((site) => site.id === 57).owner = "red";
    const events = ordersFor(match, "blue");
    must(rows(events, "bot_garrison").length === 0, "PB687-neutralsite: an enemy city was pinned");
  }

  // ---- PB687-tank: kind 2 is refused unless riding -------------------------------------------
  {
    const match = fixture({ kind: "tank" });
    const events = ordersFor(match, "blue");
    must(rows(events, "bot_garrison").length === 0, "PB687-tank: a tank on its own city was pinned");

    const riding = fixture({ kind: "tank", pieceExtra: { transport: true } });
    const rode = garrisonPin(riding, "blue", [], 3, null);
    must(rode.actions === 1, "PB687-tank: a riding tank (transport) was not pinned");
  }

  // ---- PB687-cap: the counter stops the pass, and each pin spends its own action ---------------
  {
    const match = fixture();
    // FOUR eligible pieces, each on its own own-city cell - the cap, not the candidate list,
    // decides how many are pinned. PB-807: with the buy back on 1185 this board (no enemy in reach,
    // so no site scores negative and 1183 exits before the buy) spends all three actions on pins.
    match.sites = [
      { id: 10, name: "HOME", x: 20, y: 30, kind: "city", owner: "blue" },
      { id: 57, name: "OUTPOST", x: 57, y: 30, kind: "city", owner: "blue" },
      { id: 58, name: "OUTPOST2", x: 56, y: 30, kind: "city", owner: "blue" },
      { id: 59, name: "OUTPOST3", x: 55, y: 30, kind: "city", owner: "blue" },
      { id: 40, name: "FOE CITY", x: 60, y: 30, kind: "capital", owner: "red" },
    ];
    match.pieces = [
      piece("blue:1", 57, 30, { orderCell: { x: 57, y: 30 } }),
      piece("blue:2", 56, 30, { orderCell: { x: 56, y: 30 } }),
      piece("blue:3", 20, 30, { orderCell: { x: 20, y: 30 } }),
      piece("blue:4", 55, 30, { orderCell: { x: 55, y: 30 } }),
    ];
    const events = ordersFor(match, "blue");
    const pinned = rows(events, "bot_garrison").map((event) => event.pieceId);
    must(pinned.length === 3, "PB687-cap: expected three pins (the cap of 3, no buy spent), got " + JSON.stringify(pinned));
    must(pinned[0] === "blue:1" && pinned[1] === "blue:2" && pinned[2] === "blue:3",
      "PB687-cap: the pins are not in slot order: " + JSON.stringify(pinned));
    must(!pinned.includes("blue:4"), "PB687-cap: a fourth pin was filed; the counter is 3 (1194 tests `local_c < 3`)");
    must(verbs(events) === 3, "PB687-cap: the pass spent " + verbs(events) + " actions against a cap of 3");
  }
}
