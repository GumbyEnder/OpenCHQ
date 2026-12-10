// PB-720 (tests only): which new piece a buy CREDITED.
//
// The room a leg reads is a SEAT view (web/server/view.mjs viewPiece): fogged, so a red piece that
// walks into the seat's sight is also "a piece that was not in the list a moment ago". Both buyNear
// helpers in tests/e2e credited the FIRST id they had not seen before, so an enemy buy in the same
// window - or an enemy column entering the sight ring - came back as the purchase. Measured on the
// 1986 arm (PB-717 first cut): `bought red:open:tank:4@177,30`, `bought red:infantry:12@183,25`,
// i.e. the Moscow garrison counted as a blue purchase and then answered a blue order.
//
// The rule this file exists for: a buy is credited only to a piece the seat under test OWNS. If no
// new piece of that side is in the view, the answer is a REFUSAL (null), never a red id.
//
// Nothing here is a product byte. The live legs import this module, and web/test/nodes/
// pb720_buy_owner.mjs grades it with no browser.
//
// CHQ_BUY_NO_OWNER=1 reproduces the pre-PB-720 credit (first new id, whoever owns it) so a live leg
// can be measured before and after in one run; PB-720 AC (c) needs that delta, and the mutant
// battery in web/test/mutants/pb720_buy_owner_mutants.py proves the drop reds the node arm.

export const LEGACY_ENV = "CHQ_BUY_NO_OWNER";
export const LEGACY_ON = () => process.env[LEGACY_ENV] === "1";

// pieces: the seat view's `pieces` array. had: the ids the view carried before the click (a Set or
// an array). side: the seat under test (room().you). kind: what was bought, used only to break a
// tie between two of our own new pieces - never to admit a piece of another side.
export function freshPieces(had, pieces) {
  const before = had instanceof Set ? had : new Set(had || []);
  return (Array.isArray(pieces) ? pieces : []).filter((p) => p && !before.has(p.id));
}

export function creditBuy({ had, pieces, side, kind = null }) {
  const fresh = freshPieces(had, pieces);
  if (!fresh.length) return null;
  if (LEGACY_ON()) return fresh[0]; // pre-PB-720 behaviour, for the measured before/after only
  const ours = fresh.filter((p) => p.side === side);
  if (!ours.length) return null; // a red buy (or a red column in sight) is a refusal
  if (ours.length === 1) return ours[0];
  const typed = kind === null ? ours : ours.filter((p) => kind === null || p.kind === kind);
  return (typed.length ? typed : ours)[0];
}
