// pb604-ordinary-two-account-live - the wire leg for PB-604, with ORDINARY sessions.
//
// PB-604 (PM 13537): on live 6fbb13b two browser accounts in the lobby could not invite each
// other - "That player is not online." for a user the server's own People list showed online and
// not busy. The node pin (web/test/nodes/pb604_list_is_invitable.mjs) grades the rule; this leg
// grades the same card on a SERVED host over the real wire, with the two things a browser can do:
//
//   1. invite: A reads B off the People list, addresses the invite with that exact string, and B
//      receives the offer;
//   2. handover: A starts a solo 1942 war, presses Solo to Two-Player at the same listed row, and
//      B receives the offer; B accepts and both seats land in ONE room, mode human, clock held.
//
// AC4 of the card: ORDINARY accounts, no test token. The leg asserts the marker itself -
// /api/register answers `test: false` - so an account that would be refused a mixed invite can
// never be mistaken for a player again (that is what the PM's two accounts must have been, and it
// is the whole of the difference between "the invite is broken" and "one of these is a leg").
//
// No war is finished, so nothing is ranked: the leaderboard total is read before and after and a
// move is a red. Usage:
//   node tests/e2e/pb604-ordinary-two-account-live.mjs --url=https://host [--era=1942]
// Prints PASS/FAIL lines and one verdict line; rc 0 only when every arm passed.

import { connectWebSocket } from "./ws.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.join("=") || true];
  }),
);
const BASE = String(args.url || process.env.CHQ_BASE || "").replace(/\/$/, "");
const ERA = String(args.era || "1942");
if (!BASE) { console.error("no --url=<host>"); process.exit(64); }
let reds = 0;
function ok(condition, line, detail) {
  if (condition) { console.log("PASS " + line); return true; }
  reds += 1;
  console.log("FAIL " + line + (detail === undefined ? "" : ": " + JSON.stringify(detail)));
  return false;
}

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
  // fetch hands the cookie back as ONE string (node:http hands an array); split the attributes off
  // the first cookie rather than indexing a string by 0, which quietly signs in as "o".
  const set = res.headers.get("set-cookie");
  return { status: res.status, body: parsed, cookie: set ? String(set).split(";")[0].trim() : "" };
}

async function boardTotal() {
  const res = await fetch(BASE + "/api/leaderboard");
  const body = await res.json().catch(() => null);
  return body && typeof body.total === "number" ? body.total : null;
}

function connect(cookie, label) {
  return connectWebSocket(BASE, cookie, label);
}

function waitFor(peer, predicate, ms = 8000) {
  return peer.waitFor(predicate, ms);
}

function peopleOf(peer) {
  const list = peer.frames.filter((m) => m && m.op === "presence");
  const last = list[list.length - 1];
  if (last) return last.users;
  const welcome = peer.frames.find((m) => m && m.op === "welcome");
  return welcome ? welcome.users : [];
}

const stamp = Math.random().toString(16).slice(2, 8);
const nameA = "pb604o" + stamp + "a";
const nameB = "pb604o" + stamp + "b";

async function main() {
  console.log("LEG pb604 ordinary two-account live @ " + BASE + " era " + ERA);
  const version = await fetch(BASE + "/api/version").then((r) => r.json()).catch(() => null);
  console.log("SERVED " + JSON.stringify(version));

  const before = await boardTotal();
  console.log("BOARD_BEFORE " + before);

  const regA = await post("/api/register", { username: nameA, password: "pb604-leg-pass" });
  const regB = await post("/api/register", { username: nameB, password: "pb604-leg-pass" });
  ok(regA.status === 200 && regA.cookie, "A registered as an ordinary account", regA);
  ok(regB.status === 200 && regB.cookie, "B registered as an ordinary account", regB);
  // The marker is the whole of PB-604: an account with users.is_test=1 is refused a mixed invite
  // by design, and no browser signup may carry it.
  ok(regA.body && regA.body.test === false, "A is NOT a marked (test) account", regA.body);
  ok(regB.body && regB.body.test === false, "B is NOT a marked (test) account", regB.body);
  if (reds) return;

  const A = await connect(regA.cookie, "A");
  const B = await connect(regB.cookie, "B");
  const bootA = await waitFor(A, (m) => m && m.op === "welcome", 20000);
  const bootB = await waitFor(B, (m) => m && m.op === "welcome", 20000);
  ok(Boolean(bootA) && Boolean(bootB), "both ordinary sessions reach the lobby");
  if (!bootA || !bootB) return;
  await new Promise((r) => setTimeout(r, 500));

  const welcomeA = A.frames.find((m) => m && m.op === "welcome");
  const welcomeB = B.frames.find((m) => m && m.op === "welcome");
  const meA = welcomeA ? welcomeA.username : null;
  const meB = welcomeB ? welcomeB.username : null;
  console.log("ME " + JSON.stringify({ A: meA, B: meB }));

  const rowB = (peopleOf(A) || []).find((u) => u.username === meB);
  const rowA = (peopleOf(B) || []).find((u) => u.username === meA);
  ok(Boolean(rowB), "A's People list carries B", peopleOf(A));
  ok(Boolean(rowA), "B's People list carries A", peopleOf(B));
  ok(rowB && rowB.busy === false && rowB.roomId === "", "B's row is free (busy false, no room)", rowB);
  if (!rowB) return;

  // ---- 1. the invite, addressed with exactly the string the list carried ----------------------
  A.send({ op: "invite", user: rowB.username, era: ERA, side: "blue" });
  const offer = await waitFor(B, (m) => m && m.op === "invite");
  ok(Boolean(offer), "an invite to a listed, free row reaches that user");
  const refused = await waitFor(A, (m) => m && m.op === "error" && /not online/i.test(String(m.error)), 600);
  ok(!refused, "the inviter was not answered \"That player is not online.\"", refused);
  ok(Boolean(await waitFor(A, (m) => m && m.op === "invited")), "the inviter is told the invite went out");
  if (offer) B.send({ op: "answer", id: offer.invite.id, accept: false });
  await new Promise((r) => setTimeout(r, 400));

  // ---- 2. the handover: a solo war's computer side, offered at the same listed row ------------
  A.send({ op: "bot", era: ERA, side: "blue", level: "3" });
  const room = await waitFor(A, (m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  ok(Boolean(room), "A's solo war opened", room && room.room && room.room.id);
  if (!room) return;
  const soloId = room.room.id;

  A.send({ op: "solo_to_two", user: rowB.username });
  const handover = await waitFor(B, (m) => m && m.op === "invite" && m.invite && m.invite.handover);
  ok(Boolean(handover), "Solo to Two-Player reaches the listed, free row", handover && handover.invite);
  const handoverRefusal = await waitFor(A, (m) => m && m.op === "error", 600);
  ok(!handoverRefusal, "the handover was not refused", handoverRefusal);
  if (!handover) return;
  ok(handover.invite.handover.roomId === soloId, "the offer names the solo war it would join", {
    offer: handover.invite.handover.roomId, solo: soloId,
  });

  B.send({ op: "answer", id: handover.invite.id, accept: true });
  const landed = await waitFor(B, (m) => m && (m.op === "room" || m.op === "welcome") && m.room && m.room.mode === "human");
  const landedA = await waitFor(A, (m) => m && (m.op === "room" || m.op === "welcome") && m.room && m.room.mode === "human");
  ok(Boolean(landed) && Boolean(landedA), "both seats land in one two-human room");
  if (landed) {
    const view = landed.room;
    ok(view.id === soloId, "the room is the solo war's own room", { id: view.id, solo: soloId });
    ok(view.blue.kind === "human" && view.red.kind === "human", "both seats are human now", {
      blue: view.blue, red: view.red,
    });
    ok(view.clock === "held", "the clock is held at the handover", view.clock);
  }

  A.close();
  B.close();
  await new Promise((r) => setTimeout(r, 800));

  const after = await boardTotal();
  console.log("BOARD_AFTER " + after);
  ok(before !== null && after !== null && before === after, "the leaderboard did not move (no war finished)", {
    before, after,
  });

  console.log((reds ? "FAIL" : "PASS") + " pb604 two-account leg: " + reds + " red");
  console.log("ACCOUNTS " + JSON.stringify([nameA, nameB]));
}

main()
  .then(() => process.exit(reds ? 1 : 0))
  .catch((err) => { console.error("E_LEG " + (err && err.message ? err.message : err)); process.exit(2); });
