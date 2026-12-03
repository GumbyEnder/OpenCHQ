// Node test: PB-510 - the site hover must not say the same noun twice.
//
// Frodo's 12426 nit (a), filed as PB-510 by PM 12462: `siteHoverLine` appends the kind tag unless
// the label is LITERALLY the kind's word. Since PB-503 an oil field's label is the exe's own
// sentence from the sitenames bake - "An oilfield in S Africa" - which is not the string "oil
// field", so the tag was appended and the line read
//
//     An oilfield in S Africa - oil field - neutral
//
// The exe prints its sentence and no second noun. PB-510 folds both sides to letters and allows a
// leading article, so a label that already SAYS the kind drops the tag; a label that does not -
// "Nagoya - city", "Mexico City - city" - keeps it.
//
// Arms:
//   (a) the exe's oil sentence appears with exactly one noun on the line (RED on c70a3f9: two).
//   (b) every hover kind still tags a label that does not name it (city/capital/base/oil field).
//   (c) the leading-match rule does not eat a tag from a label where the noun is not the head
//       ("Mexico City" keeps "city"; "Oil field" keeps its tag dropped, as before).
//   (d) the placeholder path (no name / site_64) is unchanged and still single-noun.
//   (e) the owner suffix still reads you / enemy / neutral beside the fixed label.
import { siteHoverLine } from "../../public/command.mjs";

export const name = "pb510_hover_noun";

function fail(message) {
  throw new Error("pb510: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

// Letters only, the same fold the fix uses, so "oil field" and "oilfield" are one noun.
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

function line(site, seat = "blue", names = null) {
  return siteHoverLine(site, seat, names);
}

export function run() {
  const OIL = { name: "An oilfield in S Africa", kind: "oilfield", country_id: 70, owner: "neutral" };
  const OIL_NAMES = { 70: "S Africa" };

  // (a) THE FIX: the exe's sentence, once.
  {
    const got = line(OIL, "blue", OIL_NAMES);
    must("a", got.length > 0, "an oil field has no hover line");
    const nouns = count(got, "oilfield");
    must("a", nouns === 1, "the hover says the noun " + nouns + " times: " + JSON.stringify(got));
    must("a", got.startsWith("An oilfield in S Africa"), "the label is no longer the exe's sentence: " + JSON.stringify(got));
    // and the line still carries the rest of its facts
    must("a", got.trim().endsWith("neutral"), "the owner suffix is gone: " + JSON.stringify(got));
  }

  // (b) the tag is only dropped when the label already says it.
  {
    const cases = [
      [{ name: "Nagoya", kind: "city", country_id: 2, owner: "neutral" }, { 2: "Japan" }, "city"],
      [{ name: "Washington", kind: "capital", country_id: 62, owner: "blue" }, { 62: "USA" }, "capital"],
      [{ name: "Somewhere", kind: "base", country_id: 3, owner: "red" }, { 3: "USSR" }, "base"],
      [{ name: "site_64", kind: "oilfield", country_id: 3, owner: "neutral" }, { 3: "USSR" }, null],
    ];
    for (const [site, names, want] of cases) {
      const got = line(site, "blue", names);
      if (want) {
        must("b", got.includes(" — " + want + " — "), "the " + want + " tag is missing from " + JSON.stringify(got));
        must("b", count(got, want) === 1, "the " + want + " tag repeats: " + JSON.stringify(got));
      } else {
        // the placeholder oil field falls back to the kind's own word, so it must not tag it again
        must("b", count(got, "oilfield") === 1, "the placeholder oil field repeats its noun: " + JSON.stringify(got));
      }
    }
  }

  // (c) leading-match only: the noun inside a proper name is not the head of the label.
  {
    const got = line({ name: "Mexico City", kind: "city", country_id: 53, owner: "neutral" }, "blue", { 53: "Mexico" });
    must("c", got.includes(" — city — "), "\"Mexico City\" lost its city tag: " + JSON.stringify(got));
    const own = line({ name: "Oil field", kind: "oilfield", country_id: 3, owner: "neutral" }, "blue", { 3: "USSR" });
    must("c", count(own, "oilfield") === 1, "the kind's own word was tagged twice: " + JSON.stringify(own));
  }

  // (d) placeholder path unchanged: no name, and the baked id form.
  {
    for (const site of [
      { kind: "oilfield", country_id: 3, owner: "neutral" },
      { name: "", kind: "oilfield", country_id: 3, owner: "neutral" },
      { name: "site_70", kind: "oilfield", country_id: 3, owner: "neutral" },
      { name: "site70", kind: "oilfield", country_id: 3, owner: "neutral" },
    ]) {
      const got = line(site, "blue", { 3: "USSR" });
      must("d", /^Oil field\b/.test(got), "the fallback label is not \"Oil field\": " + JSON.stringify(got));
      must("d", count(got, "oilfield") === 1, "the fallback label repeats the noun: " + JSON.stringify(got));
    }
  }

  // (e) owner suffix, beside the fixed label.
  {
    const mine = line(OIL, "blue", OIL_NAMES);
    const theirs = line({ ...OIL, owner: "red" }, "blue", OIL_NAMES);
    const free = line(OIL, "blue", OIL_NAMES);
    must("e", mine.endsWith("neutral") && free.endsWith("neutral"), "a neutral site is not neutral");
    must("e", theirs.endsWith("enemy"), "a red site read by blue is not \"enemy\": " + JSON.stringify(theirs));
    must("e", count(theirs, "oilfield") === 1, "the enemy line repeats the noun: " + JSON.stringify(theirs));
  }

  console.log("pb510_hover_noun ok: oil sentence carries one noun (" + JSON.stringify(line(OIL, "blue", OIL_NAMES)) +
    "), city/capital/base still tagged, \"Mexico City\" keeps its tag, placeholder path unchanged, owner suffix intact");
}
