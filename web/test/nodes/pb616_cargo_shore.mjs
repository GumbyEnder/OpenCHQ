// PB-616: cargo fires ashore with 0xc46 & 0x40 CLEAR - the destinationless case.
//
// Frodo's condition 2 (room 13694): "No live arm covers cargo firing ashore with 0xc46 & 0x40
// clear. Keep that sentence in the report verbatim until an arm exists; a PASS on the pin is not a
// PASS on live cargo behaviour."
//
// WHAT THE EXE FLAG IS
//  0xc46 bit 0x40 = "has a destination". FUN_194c_000e (:7020-7133) is reached from the per-piece
//  pass only while `0xbde != 0xff` (a target is held) and `(0xc46 & 0x20)` (the active flag); the
//  destination bit is not in that gate. The one place 0x40 changes an acquisition is
//  FUN_194c_0832:7474, which doubles a SUBMARINE's notice range at a stationary target - there is no
//  cargo branch there. PB-608 s5 records that read.
//
// WHAT THE PORT HAS INSTEAD
//  There is no 0x40 byte. A piece's destination is `piece.path`; empty means no destination. This
//  arm builds the exact shape the sentence names - a cargo (transport, sea domain) with an EMPTY
//  path, in reach of land - and requires the resolver to fire its row, which is the port's analogue
//  of "0x40 clear". It does NOT prove the live behaviour: only a live leg that lets a cargo sit with
//  no order and watches it shoot does that, and this node cannot stand in for it.
import { resolve } from "../../server/combat.mjs";

export const name = "pb616_cargo_shore";

const must = (ok, message) => {
  if (!ok) throw new Error("pb616: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb616: " + message + ": " + a + " !== " + b);
};

const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, ...extra,
});

export async function run() {
  // A cargo two cells off a land unit: the shore clause's range (d^2 > 2) but inside the sea
  // cargo row's reach. No path on either piece - this is the destinationless case.
  const boat = piece("blue:boat", "blue", "infantry", 40, 41, {
    domain: "sea", transport: true, path: [],
  });
  const ashore = piece("red:ashore", "red", "infantry", 41, 41, { path: [] });
  eq(boat.path.length, 0, "the cargo carries no destination (0xc46 & 0x40 clear)");
  eq(ashore.path.length, 0, "and neither does the target");

  const events = resolve({ round: 3, pieces: [boat, ashore] });
  const shot = events.find((event) => event.type === "shot" && event.pieceId === "blue:boat");
  must(shot, "a destinationless cargo did not fire ashore: " + JSON.stringify(events.map((e) => e.type + ":" + e.pieceId)));
  eq(shot.amount, 18, "the infantry-cargo row against land is 18");
  eq(shot.target, "red:ashore", "and it is aimed at the land unit");

  // The same shape as a TANK cargo reads 9 (PB-609's row), which keeps this arm from passing on a
  // single constant row.
  const tankBoat = piece("blue:tankboat", "blue", "tank", 40, 41, {
    domain: "sea", transport: true, path: [],
  });
  const tankShore = piece("red:tankshore", "red", "infantry", 41, 41, { path: [] });
  const tankEvents = resolve({ round: 3, pieces: [tankBoat, tankShore] });
  const tankShot = tankEvents.find((event) => event.type === "shot" && event.pieceId === "blue:tankboat");
  must(tankShot, "a destinationless TANK cargo did not fire ashore");
  eq(tankShot.amount, 9, "the tank-cargo row against land is 9");

  // A cargo with no target at all stays silent rather than erroring on the empty path.
  const quiet = resolve({ round: 3, pieces: [piece("blue:lonely", "blue", "infantry", 40, 41, {
    domain: "sea", transport: true, path: [],
  })] });
  eq(quiet.length, 0, "a lone cargo with no target fires nothing");
}
