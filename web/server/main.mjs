import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { changePassword, closeSession, db, login, openSession, pruneSessions, register, TEST_TOKEN_ENV, testTokenAccepted, userForToken } from "./db.mjs";
import { ensureHistorySchema, ensureIncrementalAutoVacuum, historyBudget, incrementalVacuum, logPrune, pruneHistory } from "./history.mjs";
// T-031 step 2: the film readers. They take a username, never an id a caller supplies.
import { filmFor, framesFor, listFor } from "./history.mjs";
// T-031 step 4: the leaderboard read. Aggregates only; one call, per era and overall.
import { leaderboard } from "./results.mjs";
// T-034 step 5: the rated table, the versus-the-computer table and the public profile. They read the
// stores steps 1-4 write and leave PB-421's board alone, so the in-game panel did not move.
import { botTable, playerProfile, rankedTable } from "./ranking.mjs";
import { errorPage, leaderboardPage, missingPlayerPage, playerPage } from "./pages.mjs";
// T-034 step 2: the boot reconcile - the finish hook's repair half (card §4).
import { reconcileRatings } from "./ratingfinish.mjs";
import { attemptKey, blocked, noteFailure, noteSuccess } from "./auth.mjs";
import { boardPayload, fontPayload } from "./board.mjs";
import { territoryGeometry } from "./territory.mjs";
import {
  defaultOpponentLevel,
  handicapSpec,
  noOpponentSpec,
  opponentLevels,
  opponents,
  roundSeconds,
  spareActionBudget,
  startPool,
} from "./rules.mjs";
// PB-804: ORDER_STAMPS and orderStampArrival are the order-op measurement, flag-off by default.
import { createLobby, ORDER_STAMPS, orderStampArrival } from "./lobby.mjs";
import { acceptWebSocket, refuseUpgrade } from "./ws.mjs";
import { localName } from "./names.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, "..", "public");
const port = Number(process.env.PORT || process.env.OPENCHQ_WEB_PORT || 8094);
const host = process.env.OPENCHQ_WEB_HOST || "127.0.0.1";
const lobby = createLobby();

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};

// The caller's address, for the login limit. A proxy header is only trusted when the socket came
// from loopback or a private address, which is the case behind Railway's edge.
function addressOf(req) {
  const raw = String(req.socket && req.socket.remoteAddress || "");
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const local = /^(127\.|::1$|::ffff:127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(raw);
  return (local && forwarded) || raw || "unknown";
}

function tokenFrom(req) {
  const header = String(req.headers.cookie ?? "");
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "openchq_session") return rest.join("=");
  }
  return "";
}

function send(res, status, body, extra = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": raw.length,
    "cache-control": "no-store",
    ...extra,
  });
  res.end(raw);
}

// T-034 step 5: the two public pages are server-rendered documents, not the canvas app.
function sendHtml(res, status, html) {
  const raw = Buffer.from(html, "utf8");
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "content-length": raw.length,
    "cache-control": "no-store",
  });
  res.end(raw);
}

// PB-422: does this registration come from a live leg? Three answers, and only one of them writes a
// marker: no header at all is an ordinary player; a header that matches the host's secret is a test
// account; a header on a host with no secret, or a header that does not match, is a refusal. The
// refusal is the point - a leg that lost its token must not fall through to "ranked anyway".
const TEST_ACCOUNT_HEADER = "x-openchq-test-account";

function testAccountRequested(req) {
  const given = req.headers[TEST_ACCOUNT_HEADER];
  if (given === undefined) return { test: false };
  if (!String(process.env[TEST_TOKEN_ENV] || "")) {
    return { refusal: "This host has no test-account secret; refusing a test registration.", status: 400 };
  }
  if (!testTokenAccepted(String(given))) {
    return { refusal: "That is not this host's test-account token.", status: 403 };
  }
  return { test: true };
}

// PB-440 (room 11663 AC; PM 11679 ruling): OPENCHQ_DEBUG was the ONLY gate on the two debug
// routes, so anyone who could reach the host could read the raw room and the live socket census.
// The flag now ANDs with a test credential: the host's own test secret in the header the register
// path already uses, or a session cookie whose account carries users.is_test.
//
// A header that is PRESENT but does not match the host's set, non-empty secret authorizes nothing
// and is refused before the cookie is read. That short-circuit is the ruling, not an accident: a
// wrong secret can never ride a marked cookie in, and it is not silently ignored either. A caller
// that sends NO header falls through to the session check, where only a marked account passes, so
// an ordinary player's session is refused like no session at all. A host with an unset or empty
// secret refuses every header, including an empty one.
const DEBUG_REFUSAL = "These dumps read a live host: send its test secret in " + TEST_ACCOUNT_HEADER +
  ", or sign in as a test account.";

function debugCaller(req) {
  const given = req.headers[TEST_ACCOUNT_HEADER];
  if (given !== undefined) {
    if (testTokenAccepted(String(given))) return { ok: true, via: "test-secret" };
    return { ok: false, status: 403, error: DEBUG_REFUSAL };
  }
  const token = tokenFrom(req);
  const user = token ? userForToken(token) : null;
  if (user && user.test === true) return { ok: true, via: "session", user };
  return { ok: false, status: 403, error: DEBUG_REFUSAL };
}

function isSecure(req) {
  const flag = process.env.OPENCHQ_SECURE_COOKIE;
  if (flag === "1") return true;
  if (flag === "0") return false;
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  return proto === "https";
}

function cookie(req, token, maxAge) {
  const secure = isSecure(req) ? "; Secure" : "";
  return `openchq_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 4096) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("bad json"));
      }
    });
    req.on("error", reject);
  });
}

async function serveFile(res, urlPath) {
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const full = path.resolve(publicDir, rel);
  if (full !== publicDir && !full.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const data = await readFile(full);
    res.writeHead(200, {
      "content-type": types[path.extname(full)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

// The commit the page is actually running. Precedence, strongest first:
//   OPENCHQ_COMMIT        explicit override for a host or a hand-built bundle
//   RAILWAY_GIT_COMMIT_SHA  what Railway itself built, on a repo-connected service
//   web/data/build.json   the stamp tools/fire.sh writes before a `railway up` upload
//   git rev-parse HEAD    a dev machine with a real checkout
// The build.json stamp is a committed file, so on a git-triggered deploy it describes the
// last upload, not this build — checking Railway first is what keeps the footer honest.
//
// PB-431: a loopback server used to answer that committed stamp ahead of git, so every gate log
// against a local build carried a stale sha (the tree holds e2e5292 from pb363-ship). Outside
// Railway the tree's own HEAD is the build the process is running, so git is asked first; the
// stamp still ships with the answer, in its own `stamp` field, because a reader of the log needs
// to know the tree carries a stamp that disagrees with the code around it.
let versionCache = null;
function buildStamp() {
  const buildFile = path.resolve(publicDir, "..", "data", "build.json");
  if (!existsSync(buildFile)) return null;
  try {
    const baked = JSON.parse(readFileSync(buildFile, "utf8"));
    const commit = String(baked.commit || "").trim();
    if (!commit) return null;
    return {
      commit,
      short: String(baked.short || commit.slice(0, 7)),
      stamped: baked.stamped ? String(baked.stamped) : null,
    };
  } catch {
    /* a corrupt build stamp is not a reason to fail a page load */
    return null;
  }
}
function versionInfo() {
  if (versionCache) return versionCache;
  let commit = String(process.env.OPENCHQ_COMMIT || "").trim();
  let source = commit ? "env" : "";
  if (!commit) {
    commit = String(process.env.RAILWAY_GIT_COMMIT_SHA || "").trim();
    source = commit ? "railway" : "";
  }
  if (!commit) {
    const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: publicDir, encoding: "utf8" });
    if (git.status === 0) {
      commit = String(git.stdout || "").trim();
      source = commit ? "git" : "";
    }
  }
  const stamp = buildStamp();
  if (!commit && stamp) {
    commit = stamp.commit;
    source = "build.json";
  }
  versionCache = {
    commit: commit || "unknown",
    short: commit ? commit.slice(0, 7) : "unknown",
    source: source || "none",
  };
  // Only the git answer needs the stale stamp beside it: a Railway deploy already names the pushed
  // commit, and the env override is the operator's own word. PB-431 AC2 is that shape, unchanged.
  if (source === "git" && stamp && stamp.commit !== commit) versionCache.stamp = stamp;
  return versionCache;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "GET" && url.pathname === "/api/health") {
    // T-031 condition 4: the cap and its usage are visible here, not only in a log. `fileBytes` is
    // the REAL /data triple (sqlite + wal + shm), never Railway's allocation counter, and `alarm`
    // is the 80% line so a reader hears about it at a decision point rather than from a 500.
    let history = null;
    try {
      history = historyBudget();
    } catch (err) {
      history = { error: err && err.message ? err.message : String(err) };
    }
    send(res, 200, { ok: true, history });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/version") {
    send(res, 200, versionInfo());
    return;
  }
  // PB-804: the order stamps' reader. Measurement only, and the route does not exist with the flag
  // off - the same 404 an unknown path gets, so a public host advertises nothing it does not hold.
  if (req.method === "GET" && url.pathname === "/api/order-stamps") {
    if (!ORDER_STAMPS) {
      send(res, 404, { error: "order stamps are off; start the server with OPENCHQ_ORDER_STAMPS=1" });
      return;
    }
    send(res, 200, { on: true, commit: versionInfo().commit, rows: lobby.orderStamps() || [] });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/me") {
    const user = userForToken(tokenFrom(req));
    // The page shows a display name, never the handle it signed in with: a handle may be an email
    // address (T-007 AC1). The account row keeps the real one.
    const shown = user ? { id: user.id, username: localName(user.username) } : null;
    // A returning page keeps its session; refresh the cookie's clock so a long-lived tab does
    // not fall off the end of Max-Age mid-match. The value never changes.
    const extra = user ? { "set-cookie": cookie(req, tokenFrom(req), 60 * 60 * 24 * 14) } : {};
    send(res, 200, { user: shown }, extra);
    return;
  }
  // T-031 step 4 (PM 11373 §4b): the leaderboard. Aggregate counters per account only - wins,
  // losses, resigns, played, per era and overall - never a match id, a seat, a board or a film. A
  // signed-in caller also gets its own row back; an unknown `era` falls back to the overall table
  // rather than 500ing, because a stale bookmark is not a server fault. PB-421 adds `opponent`, the
  // same whitelist over the stored opponent kind: `human`, `computer`, or one bot level (`bot:N`).
  //
  // T-034 step 5 adds two SIBLINGS to that payload, never a change to it: `rated` (rank, player,
  // rating, rated, W, L - the ratings ledger joined to the accounts) and `vsBot` (one row per player,
  // a column per level `bot_results` actually holds). PB-421's `rows`/`overall`/`byEra` stay the six
  // keys they were, so the in-game panel and t031_leaderboard read the same board as before.
  if (req.method === "GET" && url.pathname === "/api/leaderboard") {
    const user = userForToken(tokenFrom(req));
    const you = user ? String(user.username).trim().toLowerCase() : null;
    try {
      const payload = leaderboard({
        era: url.searchParams.get("era"),
        opponent: url.searchParams.get("opponent"),
        you,
      });
      payload.rated = rankedTable({ era: url.searchParams.get("era"), you }, db);
      payload.vsBot = botTable({ era: url.searchParams.get("era"), you }, db);
      send(res, 200, payload);
    } catch (err) {
      console.warn(`[results] leaderboard read failed: ${err && err.message ? err.message : err}`);
      send(res, 500, { error: "The leaderboard could not be read." });
    }
    return;
  }
  // T-034 step 5: the public page over the same read, and one account's profile. No session is
  // required; the viewer's own name is only used to highlight a row and to decide whether a film
  // link can open for them, never to read anything they could not already see.
  if (req.method === "GET" && url.pathname === "/leaderboard") {
    try {
      const era = url.searchParams.get("era");
      const rated = rankedTable({ era }, db);
      const bot = botTable({ era }, db);
      sendHtml(res, 200, leaderboardPage({ rated, bot }));
    } catch (err) {
      console.warn(`[results] leaderboard page failed: ${err && err.message ? err.message : err}`);
      sendHtml(res, 500, errorPage("The leaderboard could not be read."));
    }
    return;
  }
  const profileMatch = url.pathname.match(/^\/player\/([^/]{1,64})$/);
  if (req.method === "GET" && profileMatch) {
    let name = profileMatch[1];
    try {
      name = decodeURIComponent(name);
    } catch {
      // A malformed escape names no account; it falls through to the 404 page below.
      name = "";
    }
    const user = userForToken(tokenFrom(req));
    try {
      const profile = name ? playerProfile(name, db) : null;
      if (!profile) {
        sendHtml(res, 404, missingPlayerPage());
        return;
      }
      sendHtml(res, 200, playerPage(profile, { viewer: user ? localName(user.username) : null }));
    } catch (err) {
      console.warn(`[results] profile page failed: ${err && err.message ? err.message : err}`);
      sendHtml(res, 500, errorPage("The profile could not be read."));
    }
    return;
  }
  // The font atlas is the original's art, so it follows the board's rule: served where the
  // extract exists, source "missing" where it does not.
  if (req.method === "GET" && url.pathname === "/api/fonts") {
    try {
      send(res, 200, fontPayload());
    } catch (err) {
      send(res, 500, { error: String(err && err.message ? err.message : err) });
    }
    return;
  }
  // The setup numbers the lobby needs and the report quotes: each era's opening pool and the
  // opponent's starting-money spinner (Manual p.17). Served rather than typed into the page, so
  // the lobby default, the test and the server's own validation read one source.
  if (req.method === "GET" && url.pathname === "/api/setup") {
    const spec = handicapSpec();
    const eras = ["1918", "1942", "1986", "2023", "9999"];
    const pool = {};
    for (const era of eras) pool[era] = startPool(era);
    send(res, 200, {
      eras,
      startPool: pool,
      handicap: { unit: spec.unit, min: spec.min, max: spec.max, step: spec.step, defaults: spec.defaults },
      // T-032 B1: the five computer opponents in the order the original's setup printed them,
      // plus ANOTHER HUMAN (level 0) as the two-human entry. Served so the lobby page types none
      // of the names and cannot drift from the server's own validation.
      bot: {
        opponents: opponents(),
        levels: opponentLevels(),
        defaultLevel: defaultOpponentLevel(),
        // PB-312: the manual's "no opponent" is its own entry, served from config/game.json so the
        // lobby offers the same word the server validates. Null when the config carries none, and
        // then the lobby offers no such choice and a request naming it is refused as unknown.
        none: noOpponentSpec(),
        spareActions: Object.fromEntries(opponentLevels().map((level) => [level, spareActionBudget(level)])),
      },
      note: "Handicap is the OPPONENT'S starting money (Manual p.17); every era carries the spinner, 2023 included.",
    });
    return;
  }
  // T-031 step 2: War Films. The account's own finished matches, one film's header, and a window of
  // its frames. Condition 1 (room 7683): a LIVE match is not a film, so it is never listed and never
  // readable here - the four view toggles exist only for a war that is over. Condition 2: per account,
  // by the handle the session belongs to; someone else's film answers 404, the same as a missing one.
  if (req.method === "GET" && url.pathname === "/api/matches") {
    const user = userForToken(tokenFrom(req));
    if (!user) {
      send(res, 401, { error: "Sign in to see your films." });
      return;
    }
    const limit = Number(url.searchParams.get("limit")) || 50;
    send(res, 200, { matches: listFor(user.username, undefined, limit) });
    return;
  }
  const filmMatch = url.pathname.match(/^\/api\/matches\/([A-Za-z0-9_-]{1,64})(\/rounds)?$/);
  if (req.method === "GET" && filmMatch) {
    const user = userForToken(tokenFrom(req));
    if (!user) {
      send(res, 401, { error: "Sign in to see your films." });
      return;
    }
    const id = filmMatch[1];
    if (!filmMatch[2]) {
      const film = filmFor(user.username, id);
      if (!film) {
        send(res, 404, { error: "No such film." });
        return;
      }
      send(res, 200, { film });
      return;
    }
    const from = Number(url.searchParams.get("from")) || 0;
    const to = url.searchParams.has("to") ? Number(url.searchParams.get("to")) : Number.POSITIVE_INFINITY;
    const frames = framesFor(user.username, id, undefined, from, to);
    if (!frames) {
      send(res, 404, { error: "No such film." });
      return;
    }
    const film = filmFor(user.username, id);
    send(res, 200, { id, rounds: film.rounds, finalDigest: film.final_digest, frames });
    return;
  }
  // PB-305: Film to Game (manual p.38 l.1170). The frame on screen becomes a solo game against the
  // computer. The body names the round the page is showing; the server reads the film per account,
  // forks the room and seats the caller, and the page asks for its own frame with `sync`.
  const forkFilmMatch = url.pathname.match(/^\/api\/matches\/([A-Za-z0-9_-]{1,64})\/to-game$/);
  if (req.method === "POST" && forkFilmMatch) {
    const user = userForToken(tokenFrom(req));
    if (!user) {
      send(res, 401, { error: "Sign in to play a film." });
      return;
    }
    let body;
    try {
      body = await readBody(req);
    } catch {
      send(res, 400, { error: "Send a JSON body." });
      return;
    }
    const result = lobby.forkFilmOp(user.username, forkFilmMatch[1], body && (body.round ?? body.at));
    const status = result && result.notFound ? 404 : result && result.error ? 400 : 200;
    send(res, status, result);
    return;
  }
  // PB-205: named Save Game slots and Resume Saved War (manual p.16 l.416, p.36-37 l.1142-1150).
  // Listed per account; only an account that held a seat in the saved war is listed one or may
  // resume it (a slot belongs to seats, not to a room id). The slot body is the room store's own
  // packMatch output - /api/slots never serializes a match a second way.
  if (url.pathname === "/api/slots" || url.pathname === "/api/slots/resume" || url.pathname === "/api/slots/pending") {
    const user = userForToken(tokenFrom(req));
    if (!user) {
      send(res, 401, { error: "Sign in to see your saved wars." });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/slots") {
      send(res, 200, lobby.listSlotOp(user.username));
      return;
    }
    // A two-human resume waits for the second seat (manual p.37 l.1146-1150). This read says what
    // the waiting page is waiting for; the DELETE abandons the claim and creates nothing.
    if (req.method === "GET" && url.pathname === "/api/slots/pending") {
      send(res, 200, lobby.pendingSlotOp(user.username));
      return;
    }
    if (req.method === "DELETE" && url.pathname === "/api/slots/pending") {
      send(res, 200, lobby.cancelSlotOp(user.username));
      return;
    }
    if (req.method === "POST" && (url.pathname === "/api/slots" || url.pathname === "/api/slots/resume")) {
      let body;
      try {
        body = await readBody(req);
      } catch {
        send(res, 400, { error: "Send a JSON body." });
        return;
      }
      const result = url.pathname === "/api/slots/resume"
        ? lobby.resumeSlotOp(user.username, body && (body.id ?? body.slot))
        : lobby.saveSlotOp(user.username, body);
      send(res, result && result.error ? 400 : 200, result);
      return;
    }
  }
  // PB-304: saved layouts (manual p.37 l.1160-1161). Listed per account; the body is the layout
  // store's own piece set plus the purse, never a match serialization - a setup is not a war.
  if (url.pathname === "/api/layouts") {
    const user = userForToken(tokenFrom(req));
    if (!user) {
      send(res, 401, { error: "Sign in to see your saved layouts." });
      return;
    }
    if (req.method === "GET") {
      send(res, 200, lobby.listLayoutOp(user.username));
      return;
    }
    if (req.method === "POST") {
      let body;
      try {
        body = await readBody(req);
      } catch {
        send(res, 400, { error: "Send a JSON body." });
        return;
      }
      const result = lobby.saveLayoutOp(user.username, body);
      send(res, result && result.error ? 400 : 200, result);
      return;
    }
  }
  if (req.method === "GET" && url.pathname === "/api/board") {
    try {
      const payload = boardPayload();
      // The territory geometry rides with the board: one fetch, and the page can draw Show
      // Ownership without a second round trip (T-018).
      send(res, 200, { ...payload, territory: territoryGeometry() });
    } catch (err) {
      send(res, 500, { error: String(err && err.message ? err.message : err) });
    }
    return;
  }
  // OPENCHQ_DEBUG=1 only: the raw room the tick is running, for a harness that has to explain a
  // stall. Absent from every deployed host unless the operator sets the flag, and read-only.
  if (req.method === "GET" && url.pathname === "/api/debug/room") {
    if (String(process.env.OPENCHQ_DEBUG || "") !== "1") {
      send(res, 404, { error: "debug is off; start the server with OPENCHQ_DEBUG=1" });
      return;
    }
    const who = debugCaller(req);
    if (!who.ok) {
      send(res, who.status, { error: who.error });
      return;
    }
    try {
      const room = lobby.debugRoom(String(url.searchParams.get("id") || ""));
      send(res, room ? 200 : 404, room || { error: "no such room" });
    } catch (err) {
      send(res, 500, { error: String(err && err.message ? err.message : err) });
    }
    return;
  }
  // PB-437: the same flag, the same read-only shape: which accounts the lobby still holds open.
  // A leg reads this after it closes its page, so "my socket is gone" is measured, not asserted.
  if (req.method === "GET" && url.pathname === "/api/debug/presence") {
    if (String(process.env.OPENCHQ_DEBUG || "") !== "1") {
      send(res, 404, { error: "debug is off; start the server with OPENCHQ_DEBUG=1" });
      return;
    }
    const who = debugCaller(req);
    if (!who.ok) {
      send(res, who.status, { error: who.error });
      return;
    }
    try {
      send(res, 200, { online: lobby.debugPresence() });
    } catch (err) {
      send(res, 500, { error: String(err && err.message ? err.message : err) });
    }
    return;
  }
  if (req.method === "POST" && (url.pathname === "/api/register" || url.pathname === "/api/login")) {
    let body;
    try {
      body = await readBody(req);
    } catch {
      send(res, 400, { error: "Send a JSON body." });
      return;
    }
    // An open login route is a password-guessing machine. A caller that keeps failing is told to
    // wait, keyed on the address and the name so neither one noisy address nor one name is enough.
    const key = attemptKey(addressOf(req), body.username);
    const gate = blocked(key);
    if (gate.blocked) {
      send(res, 429, { error: "Too many attempts. Try again in " + gate.retryAfter + " s." });
      return;
    }
    // PB-422: a live leg says so. The token is checked against the secret THIS host holds before
    // anything is written; a host with no secret refuses the token rather than quietly ranking the
    // leg's throwaway account. Nothing in the body can set the marker.
    let test = false;
    if (url.pathname === "/api/register") {
      const verdict = testAccountRequested(req);
      if (verdict.refusal) {
        send(res, verdict.status, { error: verdict.refusal });
        return;
      }
      test = verdict.test;
    }
    const result = url.pathname === "/api/register"
      ? register(body.username, body.password, { test })
      : login(body.username, body.password);
    if (result.error) {
      noteFailure(key);
      // PB-339: a refusal that has an identity says so (`code`), so the page can name the failure
      // from its own copy of the sentence instead of echoing this body. Additive: bodies without a
      // code keep the shape every earlier leg reads.
      send(res, 400, result.code ? { error: result.error, code: result.code } : { error: result.error });
      return;
    }
    noteSuccess(key);
    const token = openSession(result.user.id);
    // PB-422: a registering leg is told whether its account was marked, so a misconfigured leg fails at
    // registration instead of finding out from a board it polluted. Additive: `user` is unchanged.
    const payload = url.pathname === "/api/register" ? { user: result.user, test: result.test === true } : { user: result.user };
    send(res, 200, payload, { "set-cookie": cookie(req, token, 60 * 60 * 24 * 14) });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/password") {
    const token = tokenFrom(req);
    const user = userForToken(token);
    if (!user) {
      send(res, 401, { error: "Sign in first." });
      return;
    }
    let body;
    try {
      body = await readBody(req);
    } catch {
      send(res, 400, { error: "Send a JSON body." });
      return;
    }
    const changed = changePassword(user.username, body.current, body.next, token);
    if (changed.error) {
      send(res, 400, { error: changed.error });
      return;
    }
    // Every other session is gone; the one that asked keeps working.
    send(res, 200, { ok: true, ended: changed.ended });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/logout") {
    closeSession(tokenFrom(req));
    send(res, 200, { ok: true }, { "set-cookie": cookie(req, "", 0) });
    return;
  }
  if (req.method === "GET") {
    await serveFile(res, url.pathname);
    return;
  }
  send(res, 404, { error: "Not found" });
});

server.on("upgrade", (req, socket) => {
  // PB-605: every refusal path owns its socket (see refuseUpgrade in ws.mjs). An unsigned upgrade
  // that resets after the 401 used to take the whole process down with it.
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname !== "/ws") {
    refuseUpgrade(socket, "404 Not Found");
    return;
  }
  const user = userForToken(tokenFrom(req));
  if (!user) {
    refuseUpgrade(socket, "401 Unauthorized");
    return;
  }
  acceptWebSocket(req, socket, (peer) => {
    // PB-437: the marker travels with the session, so the lobby can keep a test account off every
    // other account's People list. Callers that join without the option are ordinary accounts.
    lobby.join(user.username, peer, { test: user.test === true });
    peer.ontext = (text) => {
      let message;
      try {
        message = JSON.parse(text);
      } catch {
        peer.send({ op: "error", error: "Send JSON." });
        return;
      }
      // PB-804: the arrival stamp is taken here, in the reader, before the lobby parses anything -
      // and only for the order op. With OPENCHQ_ORDER_STAMPS unset it is null and nothing changes.
      const arrivedAt = message && message.op === "order" ? orderStampArrival() : null;
      const result = lobby.handle(user.username, message, arrivedAt);
      // PB-172: a duplicate order was already answered by the lobby from its memory of the first
      // reply. Sending anything else here would put a second answer on the wire for one order.
      const answered = Boolean(result && result.answered);
      if (answered) {
        // nothing more to send for this frame
      } else if (result && result.error) {
        peer.send({
          op: "error", id: message.id ?? null, error: result.error,
          // PB-242: a refusal that says only "did not resolve" cannot tell a lake from the open sea,
          // which is now the difference between a legal aim and a refused one.
          reason: result.reason ?? null, terrain: result.terrain ?? null,
        });
      } else if (result && message.op === "mission" && message.id !== undefined && message.id !== null) {
        // PB-172: the mission ack names the order it answers. The page settles an order BY ID, and a
        // mission ack without one left the mission in the page's queue until the next socket open
        // replayed it as a refusal. A mission with no events still gets its ack, because the id is
        // the answer's whole job here.
        peer.send({ op: "ack", id: message.id, events: Array.isArray(result.events) ? result.events : [] });
      } else if (result && Array.isArray(result.events) && result.events.length) {
        // A tool that changes the board but says nothing is a decision with no feedback: the
        // player pressed a button and has to guess what happened.
        peer.send({ op: "ack", events: result.events });
      }
    };
  });
});

server.on("error", (err) => {
  console.error(err.message);
  process.exit(1);
});

// T-031 step 3 (frodo 9117 §6, PM 9131 §2): the auto_vacuum pragma flip and its ONE full VACUUM
// run at boot, BEFORE the listener opens. `auto_vacuum` cannot be enabled on an existing file
// without a full VACUUM, and a full VACUUM inside a request (or on the beat) is the stall condition
// 3 forbids. Doing it here also means the first film a player records is stored in a file that can
// return pages to /data at all.
ensureHistorySchema(db);
ensureIncrementalAutoVacuum(db);

// T-034 step 2 (card §4): the boot reconcile, and it must run HERE - after `createLobby()` above has
// restored the stored rooms (which writes the result rows of a war that finished before the restart)
// and before the listener opens. The crash window it closes is between T-031 committing the finished
// war and the rating hook running: the stored rows are there, the ledger row is not. The second boot
// finds nothing pending, so a restart moves no rating twice. A failure is logged and the server still
// serves - one old war that cannot be rated must not keep the game down.
try {
  const reconciled = reconcileRatings(db);
  if (reconciled.scanned) {
    console.log(
      `[rating] boot reconcile: ${reconciled.scanned} pending, ${reconciled.applied} applied, ` +
      `${reconciled.refused} left unrated, ${reconciled.failed} failed`
    );
  }
} catch (err) {
  console.error("[rating] boot reconcile failed:", err && err.message ? err.message : err);
}

server.listen(port, host, () => {
  console.log(`OpenCHQ web shell http://${host}:${port}`);
});

// The one clock. Each room carries its own speed (T-004, Manual p.34-35): the ticker beats at a
// fixed base interval and lobby.tickRooms(now) advances only the rooms whose own round length has
// elapsed. A room at speed 0 is never advanced, and its orders still land.
// Expired sessions are not worth the row. One sweep at boot, one an hour.
pruneSessions();
setInterval(() => {
  try {
    pruneSessions();
  } catch (err) {
    console.error("session prune failed:", err && err.message ? err.message : err);
  }
}, 60 * 60 * 1000).unref();

// T-031 step 3: the two history timers, both OFF the 50 ms beat and both unref'd so a test that
// imports this process is not held open by maintenance it never asked for.
//   - a bounded prune pass (50 headers) every 5 minutes: a multi-hundred-row DELETE on the beat is
//     the stall condition 3 forbids, moved from the request to the tick;
//   - `incremental_vacuum` with a 256-page budget every 10 minutes. It asserts freelist pages and
//     stored_bytes, never that the file shrank - a normal sqlite file only returns pages this way.
const PRUNE_EVERY_MS = Number(process.env.OPENCHQ_HISTORY_PRUNE_MS) || 5 * 60 * 1000;
const VACUUM_EVERY_MS = Number(process.env.OPENCHQ_HISTORY_VACUUM_MS) || 10 * 60 * 1000;
setInterval(() => {
  try {
    logPrune(pruneHistory(db));
  } catch (err) {
    console.error("[history] prune pass failed:", err && err.message ? err.message : err);
  }
}, PRUNE_EVERY_MS).unref();
setInterval(() => {
  try {
    incrementalVacuum(db);
  } catch (err) {
    console.error("[history] incremental vacuum failed:", err && err.message ? err.message : err);
  }
}, VACUUM_EVERY_MS).unref();

// The base beat has to divide the shortest round length so a fast room is not visibly late. At the
// shipped speeds the shortest round is 0.6 s; 50 ms gives it twelve chances a round.
const beat = 50;
const ticker = setInterval(() => {
  try {
    lobby.tickRooms(Date.now());
  } catch (err) {
    console.error("tick failed:", err && err.message ? err.message : err);
  }
}, beat);
ticker.unref();
console.log(`round length ${roundSeconds()} s at speed 1; base beat ${beat} ms; speeds 0-6`);

// A deploy sends SIGTERM and the process used to die mid-round with live sockets. Now it stops
// the clock, tells the seats, writes every room and leaves: the rooms that were running with a
// human in them come back running, because that interruption was ours and not the player's.
let draining = false;
function drain(signal) {
  if (draining) return;
  draining = true;
  clearInterval(ticker);
  try {
    const marked = lobby.beginDrain();
    const told = lobby.broadcast({
      op: "bye",
      reason: "The server is restarting. Your match is saved; this page reconnects by itself.",
    });
    const written = lobby.flushAll();
    console.log(`${signal}: drained ${written} rooms, ${marked.length} will resume, ${told} seats told`);
  } catch (err) {
    console.error("drain failed:", err && err.message ? err.message : err);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", () => drain("SIGTERM"));
process.on("SIGINT", () => drain("SIGINT"));
