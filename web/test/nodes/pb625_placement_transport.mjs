// pb625_placement_transport — a land piece placed on water is CARGO at the moment of placement.
//
// PB-625 (low). The original stamps the transport bit in the placement routine, not on the first
// step: FUN_1ac5_12da @ 1ac5:12da rewrites the unit's kind byte and, when the kind nibble is a land
// kind (`< 5`) and the terrain under the new cell is water (`get_terrain_type < 3`), sets bit 0x04
// (:8953-8959). The port derived `transport` only in move.mjs syncTransport, so a land piece put in
// a harbour stood un-flagged: it fired the shore row, defended like infantry and never read as cargo
// until it moved.
//
// Placement paths a land piece can take, and whether they reach water:
//   buy       economy.buy -> placement.canPlace -> piece at placement.place   REACHES water
//             (a coastal city's measured footprint carries the cells the painter turned into docks;
//             the mask offers them and canPlace accepts them at war)
//   setup     match.openMatch -> openingPieces -> dispositions.json            REACHES water
//             (1942 blue infantry 276,93 and red tank 168,52 sit on ocean cells)
//   air-drop  air.paradrop -> the explicit overWater refusal (:1289-1291)     does NOT reach water
//   aid       late.mjs foreign aid turns city ownership, places no piece       no piece
//   handover  lobby.acceptHandover moves a SEAT between accounts, no piece move no piece
//
// What breaks if this node is removed: the two arms below go back to reading undefined, and a
// harbour buy is indistinguishable from a shore buy until the piece takes its first step.
//
// Every arm runs BEFORE advance()/tick: "transport true before any step" is the card's sentence.

import { bundledBoard, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { buy } from "../../server/economy.mjs";
import { placementCells } from "../../server/placement.mjs";

export const name = "pb625_placement_transport";

const W = 320;

export async function run(ctx) {
  const { fail } = ctx;
  const board = bundledBoard();
  if (!board || !Array.isArray(board.cells)) fail("no terrain grid is available, so placement water cannot be read");
  const water = (x, y) => {
    const id = Number(board.cells[Number(y) * W + Number(x)]);
    return Number.isFinite(id) && id <= 2;
  };

  // --- arm 1: the 1942 opening army is stamped where it stands at sea -----------------------
  // The measured layout (web/data/dispositions.json, read out of the original's unit arrays) puts
  // two land pieces on ocean cells. They open as cargo, before any order and before any tick.
  const open = openMatch("1942", matchSites("1942"));
  // PB-792: a plane is domain "land" and may stand on a carrier at sea; it is air, never cargo, so
  // the cargo arm grades the ground kinds only and checks the planes separately.
  const openingWater = open.pieces.filter((piece) => piece.domain === "land"
    && piece.kind !== "aircraft" && water(piece.x, piece.y));
  if (openingWater.length !== 2) {
    fail("the 1942 layout no longer has its two water placements: " + JSON.stringify(openingWater.map((p) => [p.id, p.x, p.y])));
  }
  for (const piece of openingWater) {
    if (piece.transport !== true) {
      fail("an opening land piece on water is not cargo: " + piece.id + " at " + piece.x + "," + piece.y);
    }
  }
  const seaPlanes = open.pieces.filter((piece) => piece.kind === "aircraft" && water(piece.x, piece.y));
  if (!seaPlanes.length) fail("no 1942 aircraft opens on a carrier, so the air/cargo split is not graded");
  for (const plane of seaPlanes) {
    if (plane.transport === true) fail("an opening aircraft on a carrier was stamped cargo: " + plane.id);
  }
  const openingLand = open.pieces.find((piece) => piece.domain === "land" && !water(piece.x, piece.y));
  if (!openingLand) fail("the 1942 layout has no land opening piece to use as a control");
  if (openingLand.transport === true) fail("a dry opening piece was stamped as a transport: " + openingLand.id);

  // --- arm 2: a bought infantry placed on a dock cell is cargo at placement ------------------
  // The 1942 board is at war, so the wartime mask applies: it is the site FOOTPRINT, and a coastal
  // city's measured footprint carries its harbour. The cell below is one the server itself offers.
  // (Its pool is 50000 and an infantry is 10000, so this match can afford the control buy too;
  // 1918's whole pool is one infantry.)
  const war = open;
  war.clock = "running";
  const offered = placementCells(war, "blue", "infantry", board);
  const harbour = offered.find((cell) => water(cell.x, cell.y));
  if (!harbour) fail("no coastal blue site offers a water footprint cell, so this arm cannot be placed");
  const bought = buy(war, "blue", "infantry", harbour.x, harbour.y, board);
  if (bought.error) fail("the buy onto an offered water cell was refused: " + bought.error);
  if (bought.piece.x !== harbour.x || bought.piece.y !== harbour.y) {
    fail("the bought piece did not stand on the clicked water cell: " + JSON.stringify([bought.piece.x, bought.piece.y]));
  }
  if (!water(bought.piece.x, bought.piece.y)) fail("the arm's cell is not water: " + bought.piece.x + "," + bought.piece.y);
  if (bought.piece.transport !== true) {
    fail("a land piece bought onto water is not cargo before its first step: " + JSON.stringify(bought.piece));
  }

  // --- control: the same buy on the site's DRY ground is not stamped ------------------------
  // A different site: production tires the city it happened in (readiness.mjs), so the harbour's
  // own city is unready for the rest of this round. Some cities are still counting down at round 0
  // (the box's yellow/red states), so the first READY dry cell is the control - a refusal for any
  // other reason is the arm failing.
  let onLand = null;
  let refusal = "";
  for (const cell of offered) {
    if (water(cell.x, cell.y)) continue;
    if (!cell.site || cell.site.owner !== "blue") continue;
    if (String(cell.site.id) === String(harbour.site.id)) continue;
    const attempt = buy(war, "blue", "infantry", cell.x, cell.y, board);
    if (!attempt.error) { onLand = attempt; break; }
    refusal = attempt.error;
  }
  if (!onLand) fail("no dry blue cell took the control buy: " + refusal);
  if (onLand.piece.transport === true) fail("a dry placement was stamped as a transport: " + onLand.piece.id);

  // --- arm 3: an AIRCRAFT on the same kind of cell is NOT cargo -----------------------------
  // Aircraft are domain "land" in the shop but are their own array in the exe and never reach the
  // 0x906 |= 4 branch. A carrier's cell is water, and that is exactly where a plane may base.
  const air = openMatch("1986", matchSites("1986"));
  air.clock = "running";
  const seaCell = placementCells(air, "blue", "cruiser", board).find((cell) => water(cell.x, cell.y))
    || { x: 0, y: 15 };
  air.pieces.push({
    id: "blue:carrier:test", side: "blue", domain: "sea", kind: "carrier",
    x: seaCell.x, y: seaCell.y, path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
  });
  if (!water(seaCell.x, seaCell.y)) fail("the carrier control is not standing on water");
  const plane = buy(air, "blue", "aircraft", seaCell.x, seaCell.y, board);
  if (plane.error) fail("the aircraft could not buy onto its carrier's cell: " + plane.error);
  if (plane.piece.transport === true) fail("an aircraft based on water was stamped as a transport: " + plane.piece.id);
}
