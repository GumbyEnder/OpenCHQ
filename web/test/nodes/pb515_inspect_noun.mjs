// Node test: PB-515 - the site INSPECT line must not say the same noun twice either.
//
// PM 12490 s1, frodo 12495: PB-510 folded the HOVER ("An oilfield in S Africa - oil field") but the
// inspect sentence, which is the same pair of facts in prose, still pasted the kind after the name:
//
//     An oilfield in S Africa - oil field, unheld. No production timer.
//
// The exe prints its own sentence and no second noun. PB-515 gives the inspect line the SAME
// predicate the hover uses (labelSaysKind in web/public/command.mjs) instead of a second fold, so the
// two surfaces cannot drift apart again. Only a LEADING match counts: "Mexico City" keeps "city",
// "Nagoya" keeps it, and a label that says nothing about its kind keeps it.
//
// Arms (each failure names its own letter):
//   (a) the exe's oil sentence appears with exactly one noun, and no "oil field" tag after it.
//   (b) every kind still tags a label that does not name it (city/capital/base/oil field by blank).
//   (c) leading-match only: "Mexico City" keeps its city tag; the kind's own word is not tagged twice.
//   (d) the readiness sentences are untouched: Ready. / Unready - ready at round N (k rounds). /
//       No production timer.
//   (e) the HOVER still folds on the same predicate (PB-510 regression guard on the shared helper).
//   (f) no site answers "".
//   (g) the player-visible aiming sentence names the capital's ABM shield, not the retired "ring"
//       (frodo 12505 s4 (i), PM 12506 s3 (i)).
//
// Mutant battery: web/test/mutants/pb510_515_noun_fold_mutants.py (M-1 drops the inspect fold, M-2
// drops the hover fold, M-3 narrows the predicate to an exact match, M-4 puts the ring back in the
// aiming sentence).
import { readFileSync } from "node:fs";
import { siteHoverLine, siteInspectText } from "../../public/command.mjs";

export const name = "pb515_inspect_noun";

function fail(message) {
  throw new Error("pb515: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

// Letters only, the same fold the product uses, so "oil field" and "oilfield" are one noun.
function fold(text) {
  return String(text || "").toLowerCase().replace(/[^a-z]/g, "");
}

function count(haystack, needle) {
  const h = fold(haystack);
  const n = fold(needle);
  if (!n) return 0;
  let at = 0;
  let seen = 0;
  for (;;) {
    const i = h.indexOf(n, at);
    if (i < 0) return seen;
    seen += 1;
    at = i + n.length;
  }
}

const OIL = { name: "An oilfield in S Africa", kind: "oilfield", country_id: 70, owner: "neutral" };
const OIL_NAMES = { 70: "S Africa" };
// type 4 is the era table's city subtype (1/2 capital, 3 base, 4 city, 5 oil field); the served
// `siteKind` wins over it when present, which is what the live payload carries.
const CITY = { name: "Nagoya", siteKind: "city", type: 4, country_id: 2, owner: "neutral", readyRound: 9 };

function inspect(site, round = 4) {
  return siteInspectText(site, round);
}

export function run() {
  // (a) THE FIX: the exe's sentence, once, and no tag after it.
  {
    const got = inspect(OIL);
    must("a", got.length > 0, "an oil field has no inspect line");
    const nouns = count(got, "oilfield");
    must("a", nouns === 1, "the inspect line says the noun " + nouns + " times: " + JSON.stringify(got));
    must("a", !got.includes("— oil field"), "the inspect line still tags the kind after the sentence: " + JSON.stringify(got));
    must("a", got.startsWith("An oilfield in S Africa,"), "the label is no longer the exe's sentence: " + JSON.stringify(got));
    must("a", got.trim().endsWith("No production timer."), "the line lost its tail: " + JSON.stringify(got));
  }

  // (b) a label that does not name its kind keeps the tag.
  {
    const cases = [
      [CITY, "city"],
      [{ name: "Washington", kind: "capital", type: 2, country_id: 62, owner: "blue" }, "capital"],
      [{ name: "Somewhere", kind: "base", type: 3, country_id: 3, owner: "red" }, "base"],
      [{ name: "site_64", kind: "oilfield", country_id: 3, owner: "neutral" }, "oil field"],
    ];
    for (const [site, want] of cases) {
      const got = inspect(site);
      must("b", got.includes(" — " + want + ","), "the " + want + " tag is missing from " + JSON.stringify(got));
      must("b", count(got, want) === 1, "the " + want + " tag repeats: " + JSON.stringify(got));
    }
  }

  // (c) leading-match only.
  {
    const mexico = inspect({ name: "Mexico City", siteKind: "city", type: 4, country_id: 53, owner: "neutral" });
    must("c", mexico.includes("Mexico City — city,"), "\"Mexico City\" lost its city tag: " + JSON.stringify(mexico));
    const own = inspect({ name: "Oil field", kind: "oilfield", country_id: 3, owner: "neutral" });
    must("c", count(own, "oilfield") === 1, "the kind's own word was tagged twice: " + JSON.stringify(own));
    must("c", own.startsWith("Oil field,"), "the kind's own word should read once and untagged: " + JSON.stringify(own));
  }

  // (d) the readiness sentences are untouched by the fold.
  {
    must("d", inspect(CITY, 4).endsWith("Unready — ready at round 9 (5 rounds)."),
      "the unready sentence moved: " + JSON.stringify(inspect(CITY, 4)));
    must("d", inspect(CITY, 9).endsWith("Ready."), "the ready sentence moved: " + JSON.stringify(inspect(CITY, 9)));
    must("d", inspect(CITY, 20).endsWith("Ready."), "a past-due site is not ready: " + JSON.stringify(inspect(CITY, 20)));
    must("d", inspect(OIL).endsWith("No production timer."), "the no-timer sentence moved: " + JSON.stringify(inspect(OIL)));
  }

  // (e) the hover still folds on the same predicate - PB-510 must not regress through the shared helper.
  {
    const got = siteHoverLine(OIL, "blue", OIL_NAMES);
    must("e", count(got, "oilfield") === 1, "the hover says the noun " + count(got, "oilfield") + " times: " + JSON.stringify(got));
    must("e", !got.includes(" — oil field —"), "the hover tags the kind again: " + JSON.stringify(got));
  }

  // (f) the empty case.
  {
    must("f", inspect(null) === "", "a missing site says something");
    must("f", inspect(undefined) === "", "an undefined site says something");
  }

  // (g) the aiming sentence names the shield. PB-514 made the refusal the archive's own 0xDC text
  // ("Capital protected by abm system"); the hint still sold the retired 2-cell box as a "ring", and
  // nothing pinned it (frodo 12505 s4 i). Read the served page source, not a copy of the sentence.
  {
    const src = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
    const hit = src.match(/const NUKE_PICK_HINT = "([^"]*)";/);
    must("g", Boolean(hit), "the page has no NUKE_PICK_HINT constant");
    const hint = hit ? hit[1] : "";
    must("g", /a capital's ABM shield/.test(hint),
      "the aiming sentence does not name the capital's ABM shield: " + JSON.stringify(hint));
    must("g", !/capital's ring/.test(hint),
      "the aiming sentence still calls the shield a ring: " + JSON.stringify(hint));
  }

  console.log("pb515_inspect_noun ok: oil sentence carries one noun (" + JSON.stringify(inspect(OIL)) +
    "), city/capital/base/blank-oil still tagged, \"Mexico City\" keeps its tag, readiness sentences intact, " +
    "hover still single-noun, aiming sentence names the ABM shield");
}
