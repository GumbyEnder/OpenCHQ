// pb426_plain_copy - the leaderboard footer speaks to a player, not to the person who built it
// (PB-426).
//
// What fails if this is removed:
//   - the retired internal sentence comes back: "The split reads the opponent stored on each
//     finished war - a computer war keeps the bot's level as its key" is storage wording in a
//     player-facing panel (PM 11485, frodo 11489);
//   - the replacement loses its trailing separator, so the count runs into the sentence: the clause
//     is concatenated straight into `rows.length`, and a string without its own " " would render
//     "...under vs the computer.7 ranked account(s)...";
//   - the copy drifts out of the leaderboard footer into some other note, where nobody reads it.
//
// This is a source pin on web/public/app.js, the same shape pb182_placement_refresh.mjs uses. It
// pins the replacement clause and the seam, not the whole interpolated sentence: rows.length, where
// and splitLabel change with the board, so a full-string pin would red on a count change.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb426_plain_copy";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const RETIRED = "The split reads the opponent stored on each finished war - a computer war keeps the bot's level as its key";
const PLAIN = "A war against a computer opponent counts under vs the computer. ";
const SEAM = PLAIN + "\" +";

function count(haystack, needle) {
  return haystack.split(needle).length - 1;
}

export async function run({ fail }) {
  const source = readFileSync(path.join(web, "public", "app.js"), "utf8");

  // The footer is the one note() call that starts with the ranking rule; scope the copy to it so a
  // match elsewhere in the bundle cannot stand in for the panel.
  const at = source.indexOf("Ranked by wins, then fewer losses, then fewer resignations.");
  if (at < 0) {
    fail("the leaderboard footer note is missing from web/public/app.js");
    return;
  }
  const footer = source.slice(at, at + 1200);

  if (count(source, RETIRED) !== 0) {
    fail("the retired internal sentence is still in web/public/app.js: " + RETIRED);
  }
  if (count(footer, PLAIN) !== 1) {
    fail("the plain sentence is not in the leaderboard footer exactly once: " + PLAIN);
  }
  if (footer.indexOf(PLAIN) > footer.indexOf("rows.length")) {
    fail("the plain sentence must sit before the count it introduces");
  }
  if (count(source, SEAM) !== 1) {
    fail("the plain sentence lost its trailing separator before rows.length (expected `" + SEAM + "`)");
  }
  if (count(source, "keeps the bot's level as its key") !== 0) {
    fail("the bot-level phrasing is still in web/public/app.js");
  }
}
