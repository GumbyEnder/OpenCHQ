// PB-720 AC (a) — the same-round fixture, node only, no browser and no server.
//
//   node tests/e2e/buy-credit.test.mjs
//
// THE RULE UNDER TEST: creditBuy(before, after, side) in tests/e2e/lib/buy-credit.mjs. A buy is
// credited only to a new piece the seat under test OWNS. The live defect it exists for: the 1986
// opponent buys nine pieces at r1 (PB-611) in the same window the leg buys in, so the first new id
// in the fogged seat view was frequently `red:open:tank:4` / `red:infantry:12` (the Moscow garrison)
// and the arm then issued a blue order at a red body.
//
// THE FIXTURE IS THE CARD'S: red buys FIRST in the array, blue SECOND, and the red piece is the
// SAME KIND as the blue one - so a kind check cannot stand in for the side check, and list order
// cannot stand in for either. The mirror (blue first) is here as well: an answer of "whatever is
// last" is not an answer of "ours".
//
// Exits 1 on any case that does not behave as named. The mutant that must red this file:
// web/test/mutants/pb720_buy_owner_mutants.py, row M-1-drop-side.
import { creditBuy, canAffordBuy, LEGACY_ENV } from "./lib/buy-credit.mjs";

const MUST = (ok, token, why) => {
  if (!ok) throw new Error(token + " " + why);
};

const piece = (side, kind, n, x = 183, y = 25) => ({
  id: side + ":open:" + kind + ":" + n, side, kind, x, y, domain: "land",
});

// Same kind on purpose: the opponent's opening pass and the leg's buy are both infantry.
const RED_GARRISON = piece("red", "infantry", 4);
const BLUE_BUY = piece("blue", "infantry", 6);
const BLUE_TANK = piece("blue", "tank", 7, 180, 24);

const before = [piece("blue", "infantry", 1, 160, 30)]; // the seat's view before the click
const passing = [];

// --- PB720-blue-only: the ordinary case still credits -------------------------------------
{
  const got = creditBuy(before, [...before, BLUE_BUY], "blue", "infantry");
  MUST(got && got.id === BLUE_BUY.id, "PB720-blue-only", "a lone blue buy was not credited: " + JSON.stringify(got && got.id));
  MUST(got.side === "blue", "PB720-blue-only", "the credit is not blue: " + got.side);
  passing.push("PB720-blue-only");
}

// --- PB720-same-round: AC (a), RED LISTED FIRST ------------------------------------------
{
  const got = creditBuy(before, [...before, RED_GARRISON, BLUE_BUY], "blue", "infantry");
  MUST(got, "PB720-same-round", "a blue buy in a round red also bought returned a refusal");
  MUST(got.side === "blue", "PB720-same-round", "credited the red buy: " + got.id);
  MUST(got.id === BLUE_BUY.id, "PB720-same-round", "credited the wrong blue piece: " + got.id);
  passing.push("PB720-same-round");
}

// --- PB720-same-round-mirror: blue listed first, a red buy after it -----------------------
{
  const got = creditBuy(before, [...before, BLUE_BUY, RED_GARRISON], "blue", "infantry");
  MUST(got && got.id === BLUE_BUY.id, "PB720-same-round-mirror", "answer followed list order, not side: " + JSON.stringify(got && got.id));
  passing.push("PB720-same-round-mirror");
}

// --- PB720-red-only: nothing of ours arrived -> REFUSAL, never the red id ------------------
{
  const got = creditBuy(before, [...before, RED_GARRISON], "blue", "infantry");
  MUST(got === null, "PB720-red-only", "a red-only window was credited: " + JSON.stringify(got && got.id));
  passing.push("PB720-red-only");
}

// --- PB720-sight: a red column walks into the fog, nothing of ours arrives ----------------
{
  const had = [piece("blue", "infantry", 1, 160, 30), piece("blue", "tank", 2, 161, 31)];
  const walked = piece("red", "tank", 9, 170, 30);
  const got = creditBuy(had, [...had, walked], "blue", "tank");
  MUST(got === null, "PB720-sight", "an enemy piece entering sight was credited: " + JSON.stringify(got && got.id));
  passing.push("PB720-sight");
}

// --- PB720-ours-only: an own piece already in `before` is not re-credited ------------------
{
  const had = [piece("blue", "infantry", 1, 160, 30)];
  const got = creditBuy(had, [...had, RED_GARRISON], "blue", "infantry");
  MUST(got === null, "PB720-ours-only", "an own piece already in the view was returned as a new buy: " + JSON.stringify(got && got.id));
  passing.push("PB720-ours-only");
}

// --- PB720-id-list: `before` as bare ids (the shape the live legs pass) -------------------
{
  const got = creditBuy(["blue:open:infantry:1"], [RED_GARRISON, BLUE_BUY], "blue", "infantry");
  MUST(got && got.id === BLUE_BUY.id, "PB720-id-list", "a list of ids was matched against nothing: " + JSON.stringify(got && got.id));
  const none = creditBuy(["blue:open:infantry:1", BLUE_BUY.id], [BLUE_BUY, RED_GARRISON], "blue", "infantry");
  MUST(none === null, "PB720-id-list", "an id already in the list was credited as new: " + JSON.stringify(none && none.id));
  passing.push("PB720-id-list");
}

// --- PB720-kind-tie: two of ours are new -> the kind asked for wins over list order --------
{
  const got = creditBuy(before, [...before, BLUE_BUY, BLUE_TANK], "blue", "tank");
  MUST(got && got.id === BLUE_TANK.id, "PB720-kind-tie", "the kind asked for did not break the tie: " + JSON.stringify(got && got.id));
  passing.push("PB720-kind-tie");
}

// --- PB720-legacy: CHQ_BUY_NO_OWNER=1 reproduces the pre-720 credit, then restores --------
{
  const prior = process.env[LEGACY_ENV];
  process.env[LEGACY_ENV] = "1";
  try {
    const got = creditBuy(before, [...before, RED_GARRISON, BLUE_BUY], "blue", "infantry");
    MUST(got && got.id === RED_GARRISON.id, "PB720-legacy", "the legacy switch no longer reproduces the first-new-id credit: " + JSON.stringify(got && got.id));
  } finally {
    if (prior === undefined) delete process.env[LEGACY_ENV];
    else process.env[LEGACY_ENV] = prior;
  }
  const back = creditBuy(before, [...before, RED_GARRISON, BLUE_BUY], "blue", "infantry");
  MUST(back && back.id === BLUE_BUY.id, "PB720-legacy", "the legacy switch did not restore the owner rule: " + JSON.stringify(back && back.id));
  passing.push("PB720-legacy");
}

// --- PB720-afford: the 6ec97b2 purse rule, now in the helper ------------------------------
{
  const shop = [{ kind: "infantry", price: 120 }, { kind: "tank", price: 300 }];
  const poor = canAffordBuy(shop, { cash: 119 }, "infantry");
  MUST(poor.ok === false && poor.why === "purse", "PB720-afford-poor", "cash below the shop price was allowed: " + JSON.stringify(poor));
  const exact = canAffordBuy(shop, { cash: 120 }, "infantry");
  MUST(exact.ok === true && exact.price === 120, "PB720-afford-exact", "cash equal to the price was refused: " + JSON.stringify(exact));
  const noCash = canAffordBuy(shop, {}, "infantry");
  MUST(noCash.ok === false && noCash.why === "unreadable", "PB720-afford-unreadable", "a missing cash figure was treated as affordable: " + JSON.stringify(noCash));
  const noRow = canAffordBuy(shop, { cash: 9999 }, "infantry-x");
  MUST(noRow.ok === false && noRow.why === "unreadable", "PB720-afford-norow", "a kind absent from the shop was treated as affordable: " + JSON.stringify(noRow));
  passing.push("PB720-afford");
}

console.log("PASS " + passing.length + " arms: " + passing.join(" "));
