// PB-358: the number the live hand-check compares against.
//
// The leg reads the raw 0x18f0 matrix cell and compares it with the strength the defender lost. The
// fight that actually ships is not that cell: `damageFor` applies the defender's terrain cover, then
// flank/rear and entrenchment, and only then hands the server the number it takes off the bar
// (web/server/combat.mjs:357, resolve() at :508). A city fight is 20 raw and 13 shipped, a mountain
// 20 and 15, a rear hit 26 - so the old comparison sat red against 20 with the note "a modifier was
// in play", and 10659 filed it.
//
// `gradeFight` is the one comparison the leg grades: `shipped` is damageFor's amount, never the raw
// matrix row. The mutant that puts the raw row back (see the test's mutant row) reds the city case by
// name. This module imports nothing, so the frame test can replay a fight with no browser.

// Terrain id under a piece, exactly as web/server/combat.mjs names it: X wraps at the row edge, Y
// does not, and an absent board answers null (the cell is then unnamed, not "open ground").
export function terrainAt(cells, x, y) {
  if (!Array.isArray(cells) || !cells.length) return null;
  const width = 320;
  const rawX = Number(x);
  const row = Number(y);
  if (!Number.isFinite(rawX) || !Number.isInteger(row) || row < 0) return null;
  const wx = ((rawX % width) + width) % width;
  const id = cells[row * width + wx];
  return id === undefined || id === null ? null : Number(id);
}

// A short, stable digest of a served cell grid (FNV-1a over the ids, 8 hex chars). Two boards agree
// when the digests agree; `served` and `instrument` in the leg are the same board or they are not.
export function boardDigest(cells) {
  if (!Array.isArray(cells) || !cells.length) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < cells.length; i++) {
    hash ^= Number(cells[i]) || 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0") + ":" + cells.length;
}

// The verdict for one witnessed exchange.
//   fight    the record damageFor() returned for the witnessed pair
//   observed the strength the defender actually lost
//   rawCell  the raw matrix cell, carried in the detail so a reader sees 13 against 20
export function gradeFight({ fight, observed, rawCell }) {
  // PB-358: this is the shipped fight - damageFor's amount, the figure resolve() applies. It is
  // never the raw matrix cell: a leg that compares `rawCell` here accepts 20 for a city fight that
  // ships 13, which is the defect this row was filed for.
  const shipped = Number(fight && fight.amount);
  const base = Number(fight && fight.base);
  const covered = Number(fight && fight.covered);
  const delta = Number(observed);
  const modifiers = [];
  if (fight && fight.flank) modifiers.push("flank");
  if (fight && fight.rear) modifiers.push("rear");
  if (fight && fight.entrenched) modifiers.push("entrenched");
  if (fight && fight.shoreFire) modifiers.push("shore fire");
  const cover = Number.isFinite(covered) && covered !== base ? { base, covered } : null;
  const compared = "the shipped fight: " + base + " raw"
    + (cover ? ", " + covered + " under cover" : ", no cover")
    + (modifiers.length ? ", then " + modifiers.join(" + ") + " = " + shipped : " = " + shipped);
  const ok = Number.isFinite(base) && base > 0
    && Number.isFinite(delta) && Math.abs(delta - shipped) < 1e-9;
  let note = "no modifier applied";
  if (ok && (cover || modifiers.length)) note = "the shipped fight is the cell plus its modifiers";
  if (!ok) {
    note = Number.isFinite(delta) && Number.isFinite(rawCell) && Math.abs(delta - Number(rawCell)) < 1e-9
      && Number(rawCell) !== shipped
      ? "the observed loss is the RAW matrix cell (" + Number(rawCell) + "); this fight ships " + shipped
      : "the observed loss is not the shipped fight (" + shipped + ")";
  }
  return {
    ok,
    shipped,
    base,
    covered,
    rawCell: rawCell === null || rawCell === undefined ? null : Number(rawCell),
    cover,
    modifiers: {
      flank: Boolean(fight && fight.flank),
      rear: Boolean(fight && fight.rear),
      entrenched: Boolean(fight && fight.entrenched),
      shoreFire: Boolean(fight && fight.shoreFire),
    },
    compared,
    note,
  };
}
