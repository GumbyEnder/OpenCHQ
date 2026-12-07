// pb666_escort_row - the Escort row is painted wherever a transport can be crossing unscreened.
//
// PB-666: in 1942 the seat is told "a transport is crossing unscreened", the Kit panel opens, and
// toolRow() returns null because the era's tools list has no late-war entry - so the alarm is a dead
// end and no Escort button exists. The row must exist even when the kit row prints nothing.
//
// This node runs the SERVED function, not a copy: toolRow() is sliced out of web/public/app.js and
// evaluated against a three-node DOM shim, exactly as the page builds the row. Arms:
//
//   a  1918: a selected warship + one unscreened transport paints exactly one "Escort" button, and
//      pressing it sends the server's own op:"escort" {ship, transport};
//   b  1942: the same, in the era the card is about;
//   c  1986: the same with a kit present, and STILL exactly one button (the row is not doubled);
//   d  the gate's other arms paint no Escort button: no unscreened transport, a transport selected,
//      a land piece selected, an enemy piece selected;
//   e  non-vacuity: the old kit-gated policy (tools empty -> null) is computed here from the same
//      room frames, and it returns null in 1918/1942 - so arms a/b cannot pass by luck.
//
// Mutant battery: web/test/mutants/pb666_escort_row_mutants.py (M-666 restores the kit early return).
import { readFileSync } from "node:fs";
import { toolsForEra } from "../../server/late.mjs";

export const name = "pb666_escort_row";

const TOOL_WORDS_KEYS = ["intel", "satellite", "aid", "ceasefire", "nuke", "oil"];

function fail(message) {
  throw new Error("pb666: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": " + a + " !== " + b);
}

// A three-method DOM: document.createElement returns a node that records its children, its click
// handler, and its text. Nothing else in app.js's toolRow() is touched on the escort-only path.
function makeDom() {
  const document = {
    createElement(tag) {
      const el = {
        tag,
        className: "",
        children: [],
        title: "",
        disabled: false,
        textContent: "",
        classList: { add() {}, remove() {}, contains() { return false; } },
        append(child) { this.children.push(child); return child; },
        addEventListener(type, fn) { if (type === "click") this.onclick = fn; },
      };
      return el;
    },
  };
  return document;
}

function appSource() {
  return readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
}

// The served toolRow, out of the served file. The next top-level function is syncLogJump(), so the
// slice cannot silently take a neighbouring body: if that boundary is gone the node says so.
// The closure names toolRow reads are passed in as parameters, so the evaluated function is the
// served body with the node's selection and its own DOM, not a re-implementation.
function servedToolRow(src, dom, selected, send) {
  const from = src.indexOf("function toolRow(room) {");
  const to = src.indexOf("\nfunction syncLogJump(list) {", from);
  if (from < 0 || to <= from) fail("app.js no longer carries one function toolRow(room) before syncLogJump()");
  const block = src.slice(from, to);
  if (!/const wanted = list\.filter/.test(block)) fail("the toolRow slice is empty (no `const wanted = list.filter`)");
  const wordsFrom = src.indexOf("const TOOL_WORDS = {");
  const wordsTo = src.indexOf("};", wordsFrom);
  if (wordsFrom < 0 || wordsTo <= wordsFrom) fail("app.js no longer carries the TOOL_WORDS table, so the row's words cannot be read");
  const words = src.slice(wordsFrom, wordsTo + 2);
  const build = new Function(
    "document", "selected", "missionButtonLabel", "bombArmText", "send", "sendOrder",
    "armTool", "TOOL_PICKERS", "closeDialog",
    words + "\n" + block + "\nreturn toolRow;"
  );
  return build(dom, selected, () => "", () => "", send, () => {}, () => {}, new Set(), () => {});
}

function eraRoom(era, extra = {}) {
  return {
    era,
    you: "blue",
    round: 12,
    tools: toolsForEra(era).map((name) => ({ name, allowed: true })),
    pieces: [ship, transport, landPiece],
    unscreened: [transport.id],
    seat: { kit: [], air: [], ceasefire: null },
    ...extra,
  };
}

const ship = { id: "blue:open:cruiser:16", side: "blue", domain: "sea", kind: "cruiser", transport: false, x: 120, y: 40 };
const transport = { id: "blue:open:infantry:21", side: "blue", domain: "land", kind: "infantry", transport: true, x: 121, y: 40 };
const landPiece = { id: "blue:open:tank:3", side: "blue", domain: "land", kind: "tank", transport: false, x: 118, y: 40 };
const enemy = { id: "red:open:destroyer:4", side: "red", domain: "sea", kind: "destroyer", transport: false, x: 140, y: 40 };

function escortButtons(row) {
  return (row && Array.isArray(row.children) ? row.children : [])
    .filter((child) => child && child.textContent === "Escort");
}

function painted(era) {
  const room = eraRoom(era);
  let sent = null;
  const dom = makeDom();
  const toolRow = servedToolRow(appSource(), dom, ship, (order) => { sent = order; });
  const row = toolRow(room);
  const buttons = escortButtons(row);
  return { row, buttons, getSent: () => sent, room };
}

export async function run() {
  // --- a/b/c: the three eras the card names ------------------------------------------------
  for (const [arm, era] of [["a", "1918"], ["b", "1942"], ["c", "1986"]]) {
    const { row, buttons, getSent, room } = painted(era);
    if (!row) fail("arm " + arm + ": the " + era + " room painted no tools row at all");
    eq("arm " + arm + ": Escort buttons painted in " + era, buttons.length, 1);
    const button = buttons[0];
    if (button.disabled) fail("arm " + arm + ": the " + era + " Escort button is disabled");
    if (typeof button.onclick !== "function") fail("arm " + arm + ": the " + era + " Escort button has no click handler");
    // The page's own click: the row is only an offer if the click sends the server's escort op.
    button.onclick();
    eq("arm " + arm + ": the " + era + " button sends the server's own order", getSent(),
      { op: "escort", ship: ship.id, transport: transport.id });
    // The eras the card is about really are the ones with no named tool (or the arm is vacuous).
    const wanted = room.tools.filter((tool) => TOOL_WORDS_KEYS.includes(tool.name));
    if (era === "1986") {
      if (!wanted.length) fail("arm c: 1986 has no named tool, so it is not the control the arm needs");
    } else if (wanted.length) {
      fail("arm " + arm + ": " + era + " has a named tool (" + wanted.map((t) => t.name).join(",")
        + "), so the kit would paint the row anyway and the arm proves nothing");
    }
  }

  // --- d: the gate's other arms ------------------------------------------------------------
  const other = (room, selected) => servedToolRow(appSource(), makeDom(), selected, () => {})(room);
  const calls = [
    ["no unscreened transport", other(eraRoom("1942", { unscreened: [] }), ship)],
    ["a transport selected", other(eraRoom("1986", { unscreened: [transport.id] }), transport)],
    ["a land piece selected", other(eraRoom("1986", { unscreened: [transport.id] }), landPiece)],
    ["an enemy piece selected", other(eraRoom("1986", { unscreened: [transport.id] }), enemy)],
    ["no selection", other(eraRoom("1986", { unscreened: [transport.id] }), null)],
  ];
  for (const [label, row] of calls) {
    const n = escortButtons(row).length;
    if (n !== 0) fail("arm d: " + label + " painted " + n + " Escort button(s), wanted 0");
  }

  // --- e: non-vacuity - the kit gate cannot paint the row in 1918/1942 ---------------------
  for (const era of ["1918", "1942"]) {
    const room = eraRoom(era);
    const wanted = room.tools.filter((tool) => TOOL_WORDS_KEYS.includes(tool.name));
    if (wanted.length) fail("arm e: " + era + " passes the kit gate, so arms a/b are vacuous");
  }

  console.log("pb666: row painted in 1918/1942/1986 for a selected warship while unscreened is non-empty"
    + " (one button each, order {op:escort} sent); 0 buttons on the five gate arms;"
    + " 1918 tools=" + JSON.stringify(eraRoom("1918").tools.map((t) => t.name))
    + " 1942 tools=" + JSON.stringify(eraRoom("1942").tools.map((t) => t.name))
    + " 1986 named tools=" + eraRoom("1986").tools.filter((t) => TOOL_WORDS_KEYS.includes(t.name)).length);
}
