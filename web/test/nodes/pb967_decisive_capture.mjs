// Node test: PB-967 — when one round takes two capitals, the end names the capital whose fall
// completed the set (not whichever the site loop happened to emit first), and the win check runs
// only on a round that actually captured.
//
// Manual p.6 / p.18: "The object of any scenario of Command HQ is to capture all of the Capital
// Cities on the map" — and pb303's cite of p.6 l.114: the game ends when one side holds every
// capital. The win is checked when a capital changes hands, not every round (tick.mjs:311-317:
// "the original calls its check from the capture handler, and only a capture can complete the
// set"), and the reason names the capture that decided it: decisiveCapture (tick.mjs:131-157)
// walks the round's capital captures backwards and names the first restore that leaves the winner
// short — its own comment measures the case it exists for: "A round can take two capitals
// (measured: Paris and Tokyo fell in the same round of the T-010 sweep)". docs/re/ENDGAME.md and
// docs/re/T012_CAPITAL_WIN.md carry the same reading.
//
// Verify-first census (PB-967 AC1, at base 25b6e1f9): the endgame is densely pinned — capital win
// per era (pb403/pb406/pb618/capital_win), delivery (pb303/pb594), the resign door chain
// (pb903/pb199/pb465/pb928), postgame order refusal (pb941), the cease-fire offer/answer surface
// (pb200 node, pb416 e2e battery, pb250 bot answer, pb941's over-door), and the peace state
// (pb245 family, pb386/pb521/pb525/pb507/pb642/pb655/pb924). But the victory-REASON seam is dark
// on both counts the card names: (1) no battery anchors decisiveCapture, winReason, the
// capitalCaptures filter or the capture-driven gate — the anchor scan of every battery under
// web/test/mutants/ against tick.mjs finds only pb403/pb406/pb594/pb741/pb755, and every one of
// them mutates checkWin's own predicate, none touches the naming or the gate; (2) no pin builds a
// same-round double — capital_win, pb303, pb403 and pb594 all capture ONE capital per round,
// where the scan's answer equals the naive last-emitted and a first-emitted regression is
// invisible. The card's p.46 surface (Game Functions: cease-fire, resign) is the dense half of
// the census; the p.6/p.18 victory reason is the un-mutated half this pin takes. Arm E grades the
// gate line pb618 arm c pins at node level — the rule was pinned, the line was never mutated.
//
// What fails if this node is removed:
//   - decisiveCapture names the FIRST capital of the round (a forward scan, or captures[0]): the
//     end screen blames a capital whose fall did not complete the set — the exact blame the
//     backwards walk exists to prevent, and invisible to every single-capture pin;
//   - the win event loses the capital's name: the log line and any event reader say "fell at
//     round 6" with no city;
//   - winReason.from is dropped: the reason no longer says what the capital WAS before it fell;
//   - the capture-driven gate (tick.mjs:323) is dropped: a board that already holds every capital
//     ends the war on the next tick with no capture at all — a win the original's
//     capture-handler check never produces.
//
// Arms (deterministic: one fixture per arm, exactly ONE tickMatch per arm, no sweep, no clock
// left running across arms — pb303's construction; every value derived from the fixture at run
// time, no baked ids, so a rebake that reorders the site list moves the pin with it):
//   (pb967-decisive-is-the-last-capital-of-the-round)  A. 1942, one red capital already blue, the
//          other two red capitals taken in the SAME round: the end names the round's LAST capital
//          capture, not the first
//   (pb967-an-incomplete-double-keeps-the-war-live)    B. the same double with the third red
//          capital left standing: both fall, the war does NOT end
//   (pb967-the-end-is-told-in-the-same-words)          C. the same double win: the win event, the
//          seat result, the end sentence and the losing seat all carry the SAME capital
//   (pb967-the-reason-carries-what-the-capital-was)    D. the reason carries the decisive
//          capital's former owner and the round it fell
//   (pb967-the-check-runs-only-on-a-capture-round)     E. every capital already blue, no capture
//          this round: the war does not end
//
// The guard mints no new open-value marks; the pb743 split is not owed. Every arm reads fields
// and strings the shipped code already produces (pb941's shape).

import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { forSeat, resultOf, resultNote } from "../../server/view.mjs";

export const name = "pb967_decisive_capture";

const capitalsOf = (match) => (match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : []);
const siteOf = (match, capital) => (match.sites || []).find((site) => Number(site.id) === Number(capital.siteId));

function board(era) {
  const match = warMatch(era, matchSites(era));
  seedOwners(match);
  match.pieces = [];
  match.round = 5;
  match.clock = "running";
  if (!capitalsOf(match).length) throw new Error("pb967: " + era + " carries no capital set");
  return match;
}

function foot(side, x, y, tag) {
  return {
    id: side + ":inf:" + tag, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
  };
}

// The double fixture: 1942, the FIRST red capital is already blue, the LAST two red capitals each
// get a blue infantry standing on their cell. `keepThirdRed` leaves the already-blue capital red
// instead, so the round's double falls into an incomplete set (arm B).
function doubleFixture(keepThirdRed) {
  const match = board("1942");
  const capitals = capitalsOf(match);
  const reds = capitals.filter((capital) => siteOf(match, capital).owner === "red");
  if (reds.length < 3) {
    throw new Error("pb967: the fixture needs three red capitals in 1942, the era carries " + reds.length);
  }
  const taken = reds[0];
  const pair = reds.slice(-2);
  if (!keepThirdRed) siteOf(match, taken).owner = "blue";
  match.pieces = pair.map((capital) => {
    const site = siteOf(match, capital);
    return foot("blue", site.x, site.y, String(site.id));
  });
  return { match, pair };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. the round that takes two capitals names the one that completed the set --------------
  {
    const arm = "pb967-decisive-is-the-last-capital-of-the-round";
    const { match, pair } = doubleFixture(false);
    const pairIds = new Set(pair.map((capital) => Number(capital.siteId)));
    const beforeRound = match.round;
    const { events } = tickMatch(match);
    want(match.round === beforeRound + 1, arm,
      "one tick must move the round exactly once, " + beforeRound + " -> " + match.round);
    const captured = events.filter((event) => event && event.type === "capture" && pairIds.has(Number(event.site)));
    want(captured.length === 2, arm,
      "both capitals must fall in the SAME round, got " + JSON.stringify(captured.map((event) => event.site)));
    want(match.over === true && match.winner === "blue", arm,
      "the double must end the war for blue, got over " + JSON.stringify(match.over)
        + " winner " + JSON.stringify(match.winner));
    const reason = match.winReason || {};
    const last = captured.length === 2 ? captured[captured.length - 1] : null;
    const first = captured.length === 2 ? captured[0] : null;
    want(Boolean(last) && Number(reason.siteId) === Number(last.site) && String(reason.name) === String(last.name),
      arm, "the end must name the round's LAST capital capture ("
        + (last ? last.site + " " + last.name : "?") + "), got " + JSON.stringify(reason));
    want(Boolean(first) && Boolean(last) && Number(reason.siteId) !== Number(first.site),
      arm, "the end must NOT name the round's first capital capture ("
        + (first ? first.site + " " + first.name : "?") + ")");
  }

  // ---- B. the same double over an incomplete set keeps the war live ---------------------------
  {
    const arm = "pb967-an-incomplete-double-keeps-the-war-live";
    const { match, pair } = doubleFixture(true);
    const pairIds = new Set(pair.map((capital) => Number(capital.siteId)));
    const beforeRound = match.round;
    const { events } = tickMatch(match);
    want(match.round === beforeRound + 1, arm,
      "the round must still run, " + beforeRound + " -> " + match.round);
    const captured = events.filter((event) => event && event.type === "capture" && pairIds.has(Number(event.site)));
    want(captured.length === 2, arm,
      "both capitals must still fall, got " + JSON.stringify(captured.map((event) => event.site)));
    want(match.over !== true, arm,
      "a set one capital short must NOT end the war, got over " + JSON.stringify(match.over));
    want(!match.winner, arm,
      "a set one capital short must name no winner, got " + JSON.stringify(match.winner));
    want(!match.winReason, arm,
      "a set one capital short must write no win reason, got " + JSON.stringify(match.winReason));
    want(!events.some((event) => event && event.type === "win"), arm,
      "a set one capital short must emit no win event");
  }

  // ---- C. the end is told in the same words: event, result, sentence, losing seat -------------
  {
    const arm = "pb967-the-end-is-told-in-the-same-words";
    const { match } = doubleFixture(false);
    const { events } = tickMatch(match);
    const reason = match.winReason || {};
    const win = events.find((event) => event && event.type === "win");
    want(Boolean(win), arm,
      "the ending round must emit a win event, got " + JSON.stringify(events.map((event) => event && event.type)));
    want(Boolean(win) && win.side === "blue", arm,
      "the win event must carry the winner, got " + JSON.stringify(win && win.side));
    want(Boolean(win) && Number(win.site) === Number(reason.siteId), arm,
      "the win event must name the same site as the reason, got " + JSON.stringify(win && win.site)
        + " vs " + JSON.stringify(reason.siteId));
    want(Boolean(win) && String(win.name) === String(reason.name), arm,
      "the win event must name the same capital as the reason, got " + JSON.stringify(win && win.name)
        + " vs " + JSON.stringify(reason.name));
    want(Boolean(win) && win.from === reason.from, arm,
      "the win event must carry the reason's from, got " + JSON.stringify(win && win.from)
        + " vs " + JSON.stringify(reason.from));
    want(Boolean(win) && Number(win.round) === Number(reason.round), arm,
      "the win event must be dated with the reason's round, got " + JSON.stringify(win && win.round)
        + " vs " + JSON.stringify(reason.round));
    const result = resultOf(match);
    want(Boolean(result) && result.reason === "capitals" && result.winner === "blue", arm,
      "the seat's result must be the capital win, got "
        + JSON.stringify(result && { reason: result.reason, winner: result.winner }));
    want(Boolean(result) && Boolean(result.lastCapital)
      && String(result.lastCapital.name) === String(reason.name), arm,
      "the seat's result must name the reason's capital, got " + JSON.stringify(result && result.lastCapital));
    const note = resultNote(match);
    want(String(note).includes("wins: " + reason.name + " fell at round " + reason.round), arm,
      "the end sentence must carry the reason's capital and round, got \"" + note + "\"");
    const loser = forSeat(match, "red");
    want(Boolean(loser) && loser.over === true && loser.winner === "blue", arm,
      "the losing seat must read the end, got "
        + JSON.stringify(loser && { over: loser.over, winner: loser.winner }));
    want(Boolean(loser) && Boolean(loser.result) && Boolean(loser.result.lastCapital)
      && String(loser.result.lastCapital.name) === String(reason.name), arm,
      "the losing seat must be told the same capital, got " + JSON.stringify(loser && loser.result));
  }

  // ---- D. the reason carries what the capital was and when it fell ----------------------------
  {
    const arm = "pb967-the-reason-carries-what-the-capital-was";
    const { match } = doubleFixture(false);
    tickMatch(match);
    const reason = match.winReason || {};
    want(String(reason.kind) === "capitals", arm,
      "the reason must be the capital kind, got " + JSON.stringify(reason.kind));
    want(reason.side === "blue", arm,
      "the reason must carry the winner, got " + JSON.stringify(reason.side));
    want(reason.from === "red", arm,
      "the decisive capital was red's before it fell, got " + JSON.stringify(reason.from));
    want(Number(reason.round) === Number(match.round), arm,
      "the reason must be dated the round it ended, got " + JSON.stringify(reason.round)
        + " vs " + match.round);
  }

  // ---- E. the check runs only on a capture round ----------------------------------------------
  {
    const arm = "pb967-the-check-runs-only-on-a-capture-round";
    const match = board("1942");
    for (const capital of capitalsOf(match)) siteOf(match, capital).owner = "blue";
    const beforeRound = match.round;
    const { events } = tickMatch(match);
    want(match.round === beforeRound + 1, arm,
      "the tick must still run its round, " + beforeRound + " -> " + match.round);
    want(match.over !== true, arm,
      "a full board with no capture must NOT end the war, got over " + JSON.stringify(match.over));
    want(!match.winner, arm,
      "a full board with no capture must name no winner, got " + JSON.stringify(match.winner));
    want(!match.winReason, arm,
      "a full board with no capture must write no win reason, got " + JSON.stringify(match.winReason));
    want(!events.some((event) => event && event.type === "win"), arm,
      "a full board with no capture must emit no win event");
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb967 ok: the round that takes two capitals names the one that completed the set "
    + "(not the first emitted), the incomplete double keeps the war live, the end is told in the "
    + "same words to both seats, the reason carries the capital's former owner and round, and the "
    + "check runs only on a capture round");
}