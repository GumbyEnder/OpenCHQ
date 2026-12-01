// PB-456: a player-facing title carries the command and its meaning, never the port's bookkeeping.
//
// The #msgLevelBtn tooltip used to read: "Message level 3 of 3: ... Click to cycle. The original sets
// no default level: 3 is this port's choice. Port decision: what counts as 'serious' is ... (PB-451:
// manual p.32 l.1031, p.19 l.504)." A tooltip is shown on hover AND read aloud by a screen reader, so
// the ticket id, the manual line and the provenance read to the player as noise. app.js sets both the
// title and the aria-label from messageLevelTitle(), so the cut lives inside the function: patching
// the title assignment alone would leave the prose in the accessible name.
//
// This leg grades the two halves the PM's gate names (room 11780):
//   A. messageLevelTitle(level), all four levels: the exact sentence, and no ticket id, no manual
//      line reference, no provenance phrase in any of them.
//   B. the source gate the grep arm cannot do on its own: every `.title =` assignment and every
//      aria-label assignment under web/public is read up to its terminating `;` and must carry no
//      PB-<digits>, no l.<digits> and none of the port-prose phrases. It is the same instrument the
//      page leg runs on the live DOM (tests/e2e/pb263-message-level.mjs), applied to the literals.
//   C. the two prose changes this ticket made: the Show Paths tooltip (shown to the player) loses its
//      "Off on first load is this port's choice" clause, and the note survives in a code comment, so
//      the fact is not lost with the sentence.
//
// A title built from SERVER text (a refusal reason, a stock title) cannot be read here — those are
// dynamic — which is exactly why the page leg walks the live DOM as well.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGE_LEVELS, MESSAGE_LEVEL_MEANING, messageLevelTitle } from "../../public/messagelevel.mjs";

export const name = "pb456_titles";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(here, "..", "..", "public");

// The class of prose the PM ruled out of a player-facing title, plus the two markers that pull a
// player into the port's paperwork. Each pattern is allowed to be blunt: a false positive here is a
// real sentence in a tooltip, which is the thing the ticket is about.
const DEV_PROSE = [
  [/PB-[0-9]+/, "a ticket id"],
  [/\bl\.[0-9]+/, "a manual line reference"],
  [/\bUNVERIFIED\b/, "a maintainer marker"],
  [/port'?s choice/i, "port provenance"],
  [/port decision/i, "port provenance"],
];

function proseHits(text) {
  return DEV_PROSE.filter(([pattern]) => pattern.test(String(text))).map(([, what]) => what);
}

// Every assignment statement that can reach a player as hover text or an accessible name. A statement
// runs to the next `;` — these are all `x.title = "..."` / `setAttribute("aria-label", ...)` forms,
// long strings are `+`-joined and the operator never puts a bare `;` inside a string literal here.
function titleStatements(source) {
  const statements = [];
  const starts = /(?:\.title\s*=)|(?:setAttribute\(\s*["']aria-label["'])/g;
  let match;
  while ((match = starts.exec(source)) !== null) {
    const end = source.indexOf(";", match.index);
    statements.push({ at: match.index, text: source.slice(match.index, end === -1 ? match.index + 400 : end) });
  }
  return statements;
}

// The index.html title= attributes are the only titles that exist before any script runs.
function htmlTitles(source) {
  const found = [];
  const pattern = /\stitle\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = pattern.exec(source)) !== null) found.push(match[1]);
  return found;
}

const read = (file) => readFileSync(path.join(PUBLIC, file), "utf8");

export async function run(ctx) {
  const { fail } = ctx;
  const expect = (condition, message) => {
    if (!condition) fail("pb456: " + message);
  };

  // ---- A. the tooltip itself, all four levels --------------------------------------------------
  for (const level of MESSAGE_LEVELS) {
    const title = messageLevelTitle(level);
    const want = "Message level " + level + " of 3: " + MESSAGE_LEVEL_MEANING[level] + ". Click to cycle.";
    expect(title === want, "messageLevelTitle(" + level + ") reads " + JSON.stringify(title) +
      ", not " + JSON.stringify(want));
    const hits = proseHits(title);
    expect(hits.length === 0, "messageLevelTitle(" + level + ") still carries " + hits.join(", ") +
      ": " + JSON.stringify(title));
  }
  // A missing or junk level falls back to the default and still reads as a level, not as an id.
  expect(messageLevelTitle(null) === messageLevelTitle(3), "a null level does not fall back to level 3's sentence");
  expect(messageLevelTitle(9) === messageLevelTitle(3), "an out-of-range level does not fall back to level 3's sentence");
  // The aria-label path is the same call, so an accessible name that disagrees is a wiring defect.
  const app = read("app.js");
  expect(app.includes('button.setAttribute("aria-label", messageLevelTitle(messageLevel))'),
    "app.js no longer derives the control's aria-label from messageLevelTitle()");
  expect(app.includes("button.title = messageLevelTitle(messageLevel)"),
    "app.js no longer derives the control's title from messageLevelTitle()");

  // ---- B. every title assignment under web/public ----------------------------------------------
  const files = readdirSync(PUBLIC).filter((file) => /\.(?:js|mjs|html)$/.test(file)).sort();
  expect(files.length > 5, "the public tree looks empty (" + files.length + " files) — refusing to grade nothing");
  let statements = 0;
  const offenders = [];
  for (const file of files) {
    const source = read(file);
    if (file.endsWith(".html")) {
      for (const text of htmlTitles(source)) {
        statements += 1;
        const hits = proseHits(text);
        if (hits.length) offenders.push(file + ' title="' + text + '" -> ' + hits.join(", "));
      }
      continue;
    }
    // A comment may cite the ticket and the manual line — that is where they belong. Only the
    // assignment statement is graded, so blank the comment lines first and keep the offsets.
    const code = source.replace(/^[ \t]*\/\/.*$/gm, (line) => " ".repeat(line.length));
    for (const statement of titleStatements(code)) {
      statements += 1;
      const literal = source.slice(statement.at, statement.at + statement.text.length);
      const hits = proseHits(literal);
      if (hits.length) offenders.push(file + " @" + statement.at + " " + literal.replace(/\s+/g, " ").trim() +
        " -> " + hits.join(", "));
    }
  }
  expect(statements >= 40, "only " + statements + " title/aria-label assignments were read — the scanner found the wrong tree");
  expect(offenders.length === 0, offenders.length + " title assignment(s) carry port bookkeeping: " +
    offenders.join(" | "));

  // ---- C. the two prose changes, and where the note went ---------------------------------------
  const pathsAt = app.indexOf("paths.title =");
  const pathsTitle = app.slice(pathsAt, app.indexOf(";", pathsAt) + 1);
  const joined = (pathsTitle.match(/"[^"]*"/g) || []).map((part) => JSON.parse(part)).join("");
  expect(/^Show Paths \(D\): every own unit's ordered path as a line, in the whole-world view and in zoom\.$/.test(joined),
    "the Show Paths tooltip reads " + JSON.stringify(joined));
  expect(!/port'?s choice|original sets no default/i.test(joined),
    "the Show Paths tooltip still carries the provenance clause: " + JSON.stringify(joined));
  // The sentence was not deleted, it moved: the toggle's default-off choice is still explained in a
  // comment a maintainer reads. Losing it would be a regression dressed as a text tidy-up.
  const render = read("render.mjs");
  const pendingBlock = render.slice(render.indexOf("PB-272: Show Paths is the manual's own display command"),
    render.indexOf("PB-272: Show Paths is the manual's own display command") + 600);
  expect(/off by default\s*\n?\/\/\s*is this port's choice/.test(pendingBlock.replace(/\r/g, "")),
    "render.mjs no longer records that Show Paths is off by default by the port's choice");

  // The provenance the tooltip used to carry is in the module header, next to its sibling note.
  const messagelevel = read("messagelevel.mjs");
  const header = messagelevel.slice(0, messagelevel.indexOf("export const MESSAGE_LEVELS"));
  expect(/this port's choice/.test(header), "messagelevel.mjs's header lost the no-default-level note");
  expect(/PORT DECISION, UNVERIFIED/.test(header), "messagelevel.mjs's header lost the 'serious' note");
}
