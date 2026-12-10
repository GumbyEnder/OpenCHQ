// pb705_actor_needed — a call into the duplicate scan with no ACTING piece fails loudly
// (frodo's card, PM order 14873/14935: 696 -> 697 -> 705).
//
// THE DEFECT (bot.mjs siteOrderHolder, exe 3834-3846)
//   The pad the scan compares against is the acting piece's own movement band:
//   3834 `iVar6 = (local_c >> 8) + 10` where local_c is the ACTING piece's position word. A call
//   with no actor therefore has NO distance test — every friendly march order to the site matches
//   wherever it stands — and 3846's "no second unit goes" never fires. The pre-705 guard folded
//   that into `if (!match || !site || !actor) return null;`, which answers "no holder" and lets the
//   dispatch through: a silent dedupe bypass.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB705-loud      siteOrderHolder(match, side, site, exceptId) with the actor omitted (both
//                   `undefined` and an explicit `null`) throws, and the message names PB705-actor.
//                   A `return null` restoration answers instead of throwing -> this arm reds.
//   PB705-holds     the scan itself still works with an actor: a friendly march order inside the
//                   band+10 pad is returned, one outside is not. A "throw always" reading reds here.
//   PB705-callsite  the ONE call site (dispatchGates -> siteOrderHolder, bot.mjs:~1303) still passes
//                   the acting piece: a duplicate order is refused with PB695-dedupe (not thrown),
//                   and a clean board dispatches ok. A caller that drops the argument throws here.
//   PB705-state     `match`/`site` stay the state guard they always were: with an actor present but
//                   no match or no site the answer is still null, not a throw.
//
// Mutants that must red this file: web/test/mutants/pb705_actor_loud_mutants.py
import { dispatchGates, siteOrderHolder } from "../../server/bot.mjs";

export const name = "pb705_actor_needed";

function piece(id, x, y, extra = {}) {
  return { id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

// One neutral city at (40,30) is the only site, so the acting piece's band is its distance to it.
function fixture(pieces) {
  const sites = [
    { id: 50, name: "NEUTRAL TOWN", x: 40, y: 30, kind: "city", type: 4, owner: null },
  ];
  const match = {
    era: "1986",
    sites,
    pieces,
    capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    sides: { blue: { cash: 100000, bought: 0 }, red: { cash: 100000, bought: 0 } },
    opponentLevel: 5,
    round: 3,
  };
  match.sides.blue.resources = { fuel: { held: 0, dry: true } };
  match.sides.red.resources = { fuel: { held: 3000, dry: false } };
  return match;
}

const site = (match) => match.sites[0];

function threw(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return String((err && err.message) || err);
  }
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // A board with the acting piece standing on the town (band 0 -> pad 100) and one friend 5 cells
  // off it already marching there: 25 <= 100, so the friend IS the holder.
  const withHolder = () => fixture([
    piece("blue:holder", 44, 30, { order: { mode: 0x200, site: 50 } }),
    piece("blue:sender", 40, 30),
  ]);
  // The same board with the friend 11 cells out: 121 > 100, so nobody holds it.
  const withoutHolder = () => fixture([
    piece("blue:holder", 51, 30, { order: { mode: 0x200, site: 50 } }),
    piece("blue:sender", 40, 30),
  ]);

  // ---- PB705-loud: no actor is a programming error, not "no holder" -------------------------
  {
    const m = withHolder();
    const omitted = threw(() => siteOrderHolder(m, "blue", site(m), null));
    must(omitted !== null,
      "PB705-loud: siteOrderHolder with the actor omitted returned instead of throwing (" +
      JSON.stringify(omitted) + "); a scan with no band is a silent dedupe bypass");
    must(/PB705-actor/.test(omitted || ""),
      "PB705-loud: the thrown message does not name PB705-actor: " + String(omitted));
    const explicitNull = threw(() => siteOrderHolder(m, "blue", site(m), null, null));
    must(explicitNull !== null,
      "PB705-loud: siteOrderHolder(..., null) returned instead of throwing; a null actor is the " +
      "same missing band as an omitted one");
    must(/PB705-actor/.test(explicitNull || ""),
      "PB705-loud: the null-actor throw does not name PB705-actor: " + String(explicitNull));
  }

  // ---- PB705-holds: the scan still suppresses inside the pad and only inside it --------------
  {
    const m = withHolder();
    const holder = siteOrderHolder(m, "blue", site(m), null, m.pieces[1]);
    must(holder && holder.id === "blue:holder",
      "PB705-holds: a friend 5 cells from the town (d² = 25 <= pad 100) with a 0x200 order must " +
      "be the holder, got " + JSON.stringify(holder));
    const m2 = withoutHolder();
    const none = siteOrderHolder(m2, "blue", site(m2), null, m2.pieces[1]);
    must(none === null,
      "PB705-holds: a friend 11 cells from the town (d² = 121 > pad 100) must not be the holder, " +
      "got " + JSON.stringify(none));
  }

  // ---- PB705-callsite: dispatchGates still hands the acting piece to the scan -----------------
  {
    const m = withHolder();
    const sender = m.pieces[1];
    let gate;
    const err = threw(() => { gate = dispatchGates(m, "blue", sender, site(m)); });
    must(err === null,
      "PB705-callsite: the one call site threw instead of answering; dispatchGates stopped " +
      "passing the acting piece: " + String(err));
    must(gate && gate.ok === false && /PB695-dedupe/.test(gate.reason || ""),
      "PB705-callsite: a duplicate march order must still be refused by the scan: " +
      JSON.stringify(gate));
    const clean = dispatchGates(withoutHolder(), "blue", withoutHolder().pieces[1], site(withoutHolder()));
    must(clean.ok === true,
      "PB705-callsite: a lone unit with no holder must still be dispatched: " + JSON.stringify(clean));
  }

  // ---- PB705-state: match/site remain the state guard they always were ----------------------
  {
    const m = withHolder();
    must(siteOrderHolder(null, "blue", site(m), null, m.pieces[1]) === null,
      "PB705-state: no match must answer null, not throw");
    must(siteOrderHolder(m, "blue", null, null, m.pieces[1]) === null,
      "PB705-state: no site must answer null, not throw");
  }
}
