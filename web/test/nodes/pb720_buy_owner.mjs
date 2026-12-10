// PB-720 arm — a buy is credited to the seat under test, never to the other side.
//
// THE DEFECT. Both buyNear helpers in tests/e2e credited the FIRST piece id the seat view did not
// carry before the click. The view is fogged (web/server/view.mjs viewPiece): an enemy piece that
// walks into the sight ring is also "a piece that was not there a moment ago", and the 1986
// opponent buys nine pieces in its opening pass (PB-611) - in the same window a leg buys in. So the
// arm could log `bought red:open:tank:4@177,30` and then order a red body as if it were the blue
// purchase. Measured on the PB-717 first cut of the 1986 leg.
//
// THE RULE. tests/e2e/lib/buy-credit.mjs creditBuy(): a buy is credited only when the new piece is
// owned by `side` (room().you). No such piece -> the answer is a REFUSAL (null), not the enemy's id.
//
// WHAT THIS ARM GRADES (each failure names its token)
//   PB720-blue-only    blue buys alone: the blue id is credited
//   PB720-same-round   red and blue buy in the same window, RED listed first: the blue id is
//                      credited, never the red one (PB-720 AC (a), the card's own fixture)
//   PB720-red-only     only a red piece is new: the answer is a refusal, not the red id
//   PB720-sight        a red piece walks into the fogged view and nothing of ours arrives: refusal
//   PB720-ours-only    an own piece already in `had` is NOT re-credited when a red one turns up
//   PB720-kind-tie     two of ours are new: the kind asked for wins over list order
//   PB720-legacy       CHQ_BUY_NO_OWNER=1 reproduces the old credit (the red id) - the measured
//                      before/after the live legs use, and the shape the mutant drops to
//   PB720-before       the helper reads `had` as ids, so a blue piece bought EARLIER is not credited
//                      twice when a later buy adds a second one
//
// Mutant that must red this file: web/test/mutants/pb720_buy_owner_mutants.py
import { creditBuy, freshPieces, LEGACY_ENV } from "../../../tests/e2e/lib/buy-credit.mjs";

export const name = "pb720_buy_owner";

const must = (ok, message) => {
  if (!ok) throw new Error("pb720: " + message);
};

const piece = (side, kind, n, x = 10, y = 10) => ({
  id: side + ":open:" + kind + ":" + n, side, kind, x, y, domain: "land",
});

export async function run(ctx) {
  const BLUE_CAP = piece("blue", "infantry", 6, 183, 25);
  // The red body is the SAME kind as the blue buy on purpose: the 1986 opponent buys infantry in
  // its opening pass and the leg buys infantry too, so a kind check alone cannot stand in for the
  // owner check (and must not be allowed to hide its absence).
  const RED_GARRISON = piece("red", "infantry", 4, 183, 25);
  const BLUE_TANK = piece("blue", "tank", 7, 180, 24);

  // --- PB720-blue-only: the ordinary case still credits -------------------------------
  {
    const got = creditBuy({ had: [], pieces: [BLUE_CAP], side: "blue", kind: "infantry" });
    must(got && got.id === BLUE_CAP.id, "PB720-blue-only a lone blue buy was not credited: " + JSON.stringify(got && got.id));
    must(got.side === "blue", "PB720-blue-only the credit is not blue: " + got.side);
  }

  // --- PB720-same-round: AC (a), red listed FIRST ------------------------------------
  {
    const got = creditBuy({ had: [], pieces: [RED_GARRISON, BLUE_CAP], side: "blue", kind: "infantry" });
    must(got, "PB720-same-round a blue buy in a round red also bought returned a refusal");
    must(got.side === "blue", "PB720-same-round credited the red buy: " + got.id);
    must(got.id === BLUE_CAP.id, "PB720-same-round credited the wrong blue piece: " + got.id);
  }

  // --- PB720-red-only: a refusal, not the enemy's id ---------------------------------
  {
    const got = creditBuy({ had: [], pieces: [RED_GARRISON], side: "blue", kind: "infantry" });
    must(got === null, "PB720-red-only returned a red piece as our purchase: " + JSON.stringify(got && got.id));
  }

  // --- PB720-sight: a red column entering the fog is not a purchase ------------------
  {
    const had = new Set([BLUE_CAP.id]);
    const walked = piece("red", "infantry", 12, 177, 30);
    const got = creditBuy({ had, pieces: [BLUE_CAP, walked], side: "blue", kind: "tank" });
    must(got === null, "PB720-sight a red piece that walked into sight was credited: " + JSON.stringify(got && got.id));
  }

  // --- PB720-ours-only: our own earlier piece is not re-credited ---------------------
  {
    const had = new Set([BLUE_CAP.id]);
    const got = creditBuy({ had, pieces: [BLUE_CAP, RED_GARRISON], side: "blue", kind: "infantry" });
    must(got === null, "PB720-ours-only re-credited a piece already in the view: " + JSON.stringify(got && got.id));
  }

  // --- PB720-before: a SECOND own buy is credited, the first is not ------------------
  {
    const had = new Set([BLUE_CAP.id]);
    const got = creditBuy({ had, pieces: [BLUE_CAP, BLUE_TANK], side: "blue", kind: "tank" });
    must(got && got.id === BLUE_TANK.id, "PB720-before did not credit the second blue buy: " + JSON.stringify(got && got.id));
  }

  // --- PB720-kind-tie: two of ours are new, the kind asked for wins ------------------
  {
    const extra = piece("blue", "infantry", 9, 170, 41);
    const got = creditBuy({ had: [], pieces: [extra, BLUE_TANK], side: "blue", kind: "tank" });
    must(got && got.id === BLUE_TANK.id, "PB720-kind-tie took the wrong own piece: " + JSON.stringify(got && got.id));
    const lot = freshPieces([], [extra, BLUE_TANK]);
    must(lot.length === 2, "PB720-kind-tie freshPieces dropped a new piece");
  }

  // --- PB720-legacy: the pre-PB-720 credit, exactly, so the delta is measurable ------
  {
    const before = process.env[LEGACY_ENV];
    process.env[LEGACY_ENV] = "1";
    try {
      const got = creditBuy({ had: [], pieces: [RED_GARRISON, BLUE_CAP], side: "blue", kind: "infantry" });
      must(got && got.id === RED_GARRISON.id,
        "PB720-legacy " + LEGACY_ENV + "=1 did not reproduce the first-new-id credit: " + JSON.stringify(got && got.id));
    } finally {
      if (before === undefined) delete process.env[LEGACY_ENV];
      else process.env[LEGACY_ENV] = before;
    }
    const back = creditBuy({ had: [], pieces: [RED_GARRISON, BLUE_CAP], side: "blue", kind: "infantry" });
    must(back && back.id === BLUE_CAP.id, "PB720-legacy the legacy switch was not restored");
  }

  if (ctx && typeof ctx.skip === "function") { /* no skip: every arm above is deterministic */ }
}
