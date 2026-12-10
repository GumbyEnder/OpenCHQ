import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
// PB-339: the refusal's sentence is produced once, here and on the page, from public/signincopy.mjs.
import { CREDENTIALS_REFUSED, CREDENTIALS_REFUSED_CODE } from "../public/signincopy.mjs";

const root = process.env.OPENCHQ_WEB_DATA || path.join(homedir(), ".local", "share", "openchq");
mkdirSync(root, { recursive: true });

export const dataRoot = root;
export const db = new DatabaseSync(path.join(root, "openchq.sqlite"));
// One writer, many readers. WAL keeps a login from blocking a lobby read, and the busy
// timeout turns a rare lock into a short wait instead of an error. The volume is a local
// mount on the host, so WAL is safe here (it is not safe on a network share).
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA wal_autocheckpoint = 0;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL,
    username_key TEXT UNIQUE NOT NULL,
    pass_salt TEXT NOT NULL,
    pass_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    -- PB-422: an account a live leg registered. The column, not the handle, is what the leaderboard
    -- filters on: a test account is a real account (it can sign in, play and read its own row), it is
    -- just not ranked. Written only by the registration path, and only for a caller that proves it
    -- holds OPENCHQ_TEST_TOKEN (see testTokenAccepted below).
    is_test INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT
  );
`);

// A session that never expires is a password that never has to be typed again. Rows written
// before this column existed get stamped on first read.
try {
  const cols = db.prepare("PRAGMA table_info(sessions)").all().map((col) => col.name);
  if (!cols.includes("expires_at")) db.exec("ALTER TABLE sessions ADD COLUMN expires_at TEXT");
} catch {
  // A read-only or missing table is not a reason to refuse to boot; userForToken copes.
}

// PB-422: an account store that predates the marker gets the column, never a guess about which
// existing rows are test rows. Which rows are flagged is the reviewed data step's decision.
try {
  const cols = db.prepare("PRAGMA table_info(users)").all().map((col) => col.name);
  if (cols.length && !cols.includes("is_test")) db.exec("ALTER TABLE users ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0");
} catch {
  // Same rule as above: a host without a users table has nothing to rank yet.
}

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

// A handle may be a plain name or an email-shaped one, because that is how players will sign
// up. It must still start with a letter, so a handle can never look like a number or a route.
const NAME = /^[A-Za-z][A-Za-z0-9_.@-]{2,39}$/;

export function checkUsername(username) {
  const name = String(username ?? "").trim();
  if (!NAME.test(name)) {
    return { error: "Use 3 to 40 letters, numbers, dots, dashes, @ or _, starting with a letter." };
  }
  // Reject handles that only pass the character class: no double dots, no trailing punctuation.
  if (name.includes("..") || /[.@_-]$/.test(name) || name.includes("@.")) {
    return { error: "That handle has a stray dot, dash or @ at the wrong place." };
  }
  return { name, key: name.toLowerCase() };
}

// ---- PB-422: telling a live leg's account from a player's ------------------------------------
//
// A live leg registers an account the same way a player does, so the server is the only side that
// can tell them apart. The leg presents a token in the register request; the server compares it with
// the secret it holds and writes `is_test`. Two rules make that a marker rather than a claim:
//
//   * the secret lives on the server (OPENCHQ_TEST_TOKEN), and a host that has none refuses the
//     token instead of accepting it - a misconfigured deploy must fail loudly, not quietly rank the
//     leg's throwaway accounts;
//   * a short secret is not a secret, so anything under 16 characters is refused.
//
// The comparison is constant-time over digests, so a wrong token cannot be ground down by timing.
export const TEST_TOKEN_ENV = "OPENCHQ_TEST_TOKEN";
export const TEST_TOKEN_MIN = 16;

export function testTokenAccepted(given, secret = process.env[TEST_TOKEN_ENV]) {
  if (typeof given !== "string" || !given) return false;
  if (typeof secret !== "string" || secret.length < TEST_TOKEN_MIN) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

export function register(username, password, options = {}, handle = db) {
  const checked = checkUsername(username);
  if (checked.error) return { error: checked.error };
  if (String(password ?? "").length < 8) return { error: "Use at least 8 characters." };
  const taken = handle.prepare("SELECT id FROM users WHERE username_key = ?").get(checked.key);
  if (taken) return { error: "That name is taken." };
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 32);
  const created = new Date().toISOString();
  // `test` is decided by main.mjs from the verified token; nothing a caller puts in the body can set
  // it. A test account is otherwise a normal account.
  handle.prepare(
    "INSERT INTO users (username, username_key, pass_salt, pass_hash, created_at, is_test) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(checked.name, checked.key, salt.toString("hex"), hash.toString("hex"), created, options.test === true ? 1 : 0);
  const row = handle.prepare("SELECT id, username, is_test FROM users WHERE username_key = ?").get(checked.key);
  return { user: { id: row.id, username: row.username }, test: Number(row.is_test) === 1 };
}

export function login(username, password) {
  const key = String(username ?? "").trim().toLowerCase();
  const row = db.prepare("SELECT id, username, pass_salt, pass_hash FROM users WHERE username_key = ?").get(key);
  if (!row) return { error: CREDENTIALS_REFUSED, code: CREDENTIALS_REFUSED_CODE };
  const got = scryptSync(String(password ?? ""), Buffer.from(row.pass_salt, "hex"), 32);
  const expect = Buffer.from(row.pass_hash, "hex");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) {
    return { error: CREDENTIALS_REFUSED, code: CREDENTIALS_REFUSED_CODE };
  }
  return { user: { id: row.id, username: row.username } };
}

export function openSession(userId) {
  const token = randomBytes(24).toString("hex");
  const at = Date.now();
  db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    token,
    userId,
    new Date(at).toISOString(),
    new Date(at + SESSION_MS).toISOString()
  );
  return token;
}

// Sessions nobody has used in a month are not worth the row, and a row that is past its date is
// not a session.
export function pruneSessions(at = Date.now()) {
  const iso = new Date(at).toISOString();
  const gone = db.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?").run(iso);
  return Number(gone.changes || 0);
}

export function userForToken(token) {
  if (!token) return null;
  const row = db.prepare(
    `SELECT sessions.expires_at AS expires_at, sessions.created_at AS created_at,
            users.id AS id, users.username AS username, users.is_test AS is_test
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token = ?`
  ).get(token);
  if (!row) return null;
  // A session with no date predates the column: stamp it from its creation instead of logging
  // an existing player out for no reason.
  if (!row.expires_at) {
    const born = Date.parse(row.created_at) || Date.now();
    db.prepare("UPDATE sessions SET expires_at = ? WHERE token = ?").run(
      new Date(born + SESSION_MS).toISOString(),
      token
    );
  } else if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  // PB-437: the lobby needs the same marker the board reads. A session knows which account it
  // speaks for, so this is the one place the socket can learn `is_test` without trusting a frame.
  return { id: row.id, username: row.username, test: Number(row.is_test) === 1 };
}

// Changing a password ends every other session: if someone else had the old one, they lose it.
export function changePassword(username, current, next, keepToken) {
  const key = String(username ?? "").trim().toLowerCase();
  const row = db.prepare("SELECT id, pass_salt, pass_hash FROM users WHERE username_key = ?").get(key);
  if (!row) return { error: CREDENTIALS_REFUSED };
  const got = scryptSync(String(current ?? ""), Buffer.from(row.pass_salt, "hex"), 32);
  const expect = Buffer.from(row.pass_hash, "hex");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) {
    return { error: "That is not the current password." };
  }
  if (String(next ?? "").length < 8) return { error: "Use at least 8 characters." };
  if (String(next) === String(current)) return { error: "That is the same password." };
  const salt = randomBytes(16);
  const hash = scryptSync(String(next), salt, 32);
  db.prepare("UPDATE users SET pass_salt = ?, pass_hash = ? WHERE id = ?").run(
    salt.toString("hex"),
    hash.toString("hex"),
    row.id
  );
  const ended = db.prepare("DELETE FROM sessions WHERE user_id = ? AND token <> ?").run(row.id, String(keepToken ?? ""));
  return { ok: true, ended: Number(ended.changes || 0) };
}

export function closeSession(token) {
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}
