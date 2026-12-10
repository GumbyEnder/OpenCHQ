// PB-720 (tests only): which new piece a buy CREDITED, and when the seat may ask for one at all.
//
// OM 15122 §1 accepts frodo's shape: creditBuy(before, after, side). `before` and `after` are the
// seat view's `pieces` arrays either side of the click; `side` is the seat under test (room().you).
//
// THE DEFECT. The room a leg reads is a SEAT view (web/server/view.mjs viewPiece): fogged, so a red
// piece that walks into the seat's sight is also "a piece that was not in the list a moment ago".
// Both buyNear helpers in tests/e2e credited the FIRST id they had not seen before, so an enemy buy
// in the same window - or an enemy column entering the sight ring - came back as the purchase.
// Measured on the 1986 arm (PB-717 first cut): `bought red:open:tank:4@177,30`,
// `bought red:infantry:12@183,25`, i.e. the Moscow garrison counted as a blue purchase and then
// answered a blue order.
//
// THE RULE. A buy is credited only to a new piece the seat under test OWNS (p.side === side). If no
// new piece of that side is in the view, the answer is a REFUSAL (null), never a red id.
//
// THE SECOND RULE (OM 15122 §1: "the 6ec97b2 inline rule moves into the helper"). A buy is ASKED
// FOR only when the seat's own cash covers the shop's own price for the kind - the same two numbers
// the page's Buy table greys the row out on. A click the server is going to refuse costs a leg the
// whole ack wait and buys nothing (measured: 15 s a pass on the PB-717 first cut).
//
// Nothing here is a product byte. The live legs import this module; the node arms are
// tests/e2e/buy-credit.test.mjs (hand-run, AC a) and web/test/nodes/pb720_buy_owner.mjs (suite);
// web/test/mutants/pb720_buy_owner_mutants.py drops the side test and proves both red by name.
//
// CHQ_BUY_NO_OWNER=1 reproduces the pre-PB-720 credit (first new id, whoever owns it) so a live leg
// can be measured before and after in one run.

export const LEGACY_ENV = "CHQ_BUY_NO_OWNER";
export const LEGACY_ON = () => process.env[LEGACY_ENV] === "1";

// `before` may arrive as pieces (room views, the node arms) OR as bare ids (the live legs build
// `had` as a Set of ids and pass [...had]). Both must mean the same thing; a list of ids matched
// against nothing is how the PB-717 re-cut credited blue:open:tank:0 while the real buy
// blue:tank:1 was the only new piece.
const idOf = (p) => (typeof p === "string" ? p : p && p.id);
const idSet = (pieces) =>
  new Set((Array.isArray(pieces) ? pieces : []).map(idOf).filter(Boolean));

// creditBuy(before, after, side[, kind])
//
//   before  the view's pieces BEFORE the click (array of pieces, or of ids; a Set works too)
//   after   the view's pieces AFTER the click
//   side    the seat under test - room().you
//   kind    optional; breaks a tie between TWO OF OURS. It can never admit another side's piece.
//
// Returns the credited piece, or null (a refusal). A refusal is a normal answer, not an error: the
// caller must not order anything on it.
export function creditBuy(before, after, side, kind = null) {
  const had = before instanceof Set ? before : idSet(before);
  const view = Array.isArray(after) ? after : [];
  const fresh = view.filter((p) => p && !had.has(p.id));
  if (!fresh.length) return null;
  if (LEGACY_ON()) return fresh[0]; // pre-PB-720 behaviour, for the measured before/after only
  const ours = fresh.filter((p) => p.side === side);
  if (!ours.length) return null; // a red buy (or a red column in sight) is a refusal
  if (kind === null || ours.length === 1) return ours[0];
  const typed = ours.filter((p) => p.kind === kind);
  return (typed.length ? typed : ours)[0];
}

// canAffordBuy(shop, seat, kind) -> { ok, price, cash, why }
//
// shop: the room's `shop` rows ({kind, price}). seat: room().seat ({cash}). Lifted verbatim from the
// PB-717 first cut's inline gate (6ec97b2).
//   why: null when ok; "purse" when the seat cannot pay; "unreadable" when either number is missing.
export function canAffordBuy(shop, seat, kind) {
  const row = (Array.isArray(shop) ? shop : []).find((r) => r && r.kind === kind) || null;
  const price = row ? Number(row.price) : NaN;
  const cash = seat && seat.cash !== undefined && seat.cash !== null ? Number(seat.cash) : NaN;
  if (!Number.isFinite(price) || !Number.isFinite(cash)) {
    return { ok: false, price: Number.isFinite(price) ? price : null, cash: Number.isFinite(cash) ? cash : null, why: "unreadable" };
  }
  if (cash < price) return { ok: false, price, cash, why: "purse" };
  return { ok: true, price, cash, why: null };
}
