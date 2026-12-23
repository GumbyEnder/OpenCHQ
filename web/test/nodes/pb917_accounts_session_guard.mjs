// pb917_accounts_session_guard - the account store's session and password-change rules, graded at
// the store door (web/server/db.mjs), where the wire legs stop and the batch rules begin.
//
// What this grades, and why it is not a re-pin (PB-917 AC1 verify-first, 2026-12-23):
//   account_ops            the wire-level password-change door: a wrong current password is
//                          refused, a short new password is refused, `ended >= 1`, the old
//                          password stops signing in, the new one signs in, an expired session
//                          is refused AND deleted, and the login limit answers 429. It never
//                          checks WHICH sessions the change ends: `ended >= 1` stays true even
//                          when the caller's own session is the one deleted, and the other
//                          session's death is never read back behaviorally.
//   pb422_test_accounts    the test-token door, the is_test marker, "That name is taken.".
//   pb895_accounts_history the handle class (checkUsername's sentences, trimmed and keyed, a
//                          refused handle registers nobody) and the film/prune/leaderboard doors.
//   pb339_signin_inline    the refusal sentence and its code, one producer.
//   auth.mjs               the rate-limit constants; account_ops grades their wire behaviour.
// The six rules below are the ones no existing leg reads: the change's session semantics, the
// same-password refusal, the check ORDER inside the change, the legacy expiry stamp, the session
// prune batch, and the login key's normalization.
//
// The store standing (pb422/pb895's rule): db.mjs resolves OPENCHQ_WEB_DATA at import, so this
// node points it at a throwaway directory BEFORE the (possibly cached) import and asserts the
// resolved root is not the host's real account database. Under the suite the modules are already
// loaded and the switch is inert; under run-one-node it is fresh. Either way every row written
// here carries a pb917- unique name or token, so a shared throwaway store cannot collide.
//
// Port-only standing, stated the way pb895 states it: the 1990 exe had no account system, so no
// disassembly can grade these rules. They are the port's own, graded as the port's rule, and no
// ledger row is minted for them - the same standing the existing account guards carry.
//
// Arms (each label is the deterministic failing assertion the mutant battery cites):
//   (a) a password change ends every OTHER session and keeps the caller's own: exactly one row
//       ends, the kept token still reads as a user, the ended token is gone from the table;
//   (b) changing to the same password is refused with the door's own sentence, the stored salt
//       and hash are untouched, and the session survives;
//   (c) the current password is verified BEFORE the new one's length: a wrong current paired
//       with a short new password answers the current-password refusal, not the length one;
//   (d) a session row with no expiry date (the shape a store has before the column existed) is
//       not refused: it reads as a user and is stamped thirty days from its birth, and the
//       stamped row still reads as a session;
//   (e) the prune batch deletes exactly the expired rows: the expired row goes, the unexpired
//       and the undated rows stay, and the count is the number of deletions;
//   (f) the login key is normalized: the registered handle, a lowercase handle and a padded
//       uppercase handle all sign in, and a wrong password is still refused.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb917_accounts_session_guard";

// The product's own window: SESSION_DAYS = 30 in db.mjs. The stamp arm grades the value.
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

function must(ok, why) {
  if (!ok) throw new Error("node test pb917_accounts_session_guard: " + why);
}

export async function run() {
  const saved = process.env.OPENCHQ_WEB_DATA;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb917-"));
  process.env.OPENCHQ_WEB_DATA = dir;
  let store;
  try {
    store = await import("../../server/db.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { db, dataRoot, register, login, changePassword, openSession, userForToken, pruneSessions } = store;

  // The throwaway rule: the store under test must never be the host's real account database,
  // however this node was launched.
  must(typeof dataRoot === "string" && dataRoot.length > 0 && !dataRoot.includes(".local/share/openchq"),
    "the store under test must not be the real account database, got " + JSON.stringify(dataRoot));

  const sessions = (token) => db.prepare("SELECT token, expires_at FROM sessions WHERE token = ?").get(token);
  const passRow = (id) => db.prepare("SELECT pass_salt, pass_hash FROM users WHERE id = ?").get(id);

  // ---- (a) a password change ends every OTHER session and keeps the caller's own --------------
  {
    const reg = register("pb917Keep", "original-pass-1", {});
    must(reg && reg.user, "the probe account must register: " + JSON.stringify(reg));
    const tokenA = openSession(reg.user.id);
    const tokenB = openSession(reg.user.id);
    must(tokenA && tokenB && tokenA !== tokenB, "two sessions must open");
    const changed = changePassword("pb917Keep", "original-pass-1", "changed-pass-1", tokenA);
    must(changed && changed.ok === true && changed.ended === 1,
      "exactly the other session must end, got " + JSON.stringify(changed));
    const keep = userForToken(tokenA);
    must(keep && keep.username === "pb917Keep",
      "the caller's own session must survive the change: " + JSON.stringify(keep));
    must(userForToken(tokenB) === null, "the other session must be gone");
    must(sessions(tokenB) === undefined, "the ended session's row must be deleted, not merely refused");
  }

  // ---- (b) changing to the same password is refused, and the refusal changes nothing ----------
  {
    const reg = register("pb917Same", "same-pass-1", {});
    must(reg && reg.user, "the same-password probe must register: " + JSON.stringify(reg));
    const token = openSession(reg.user.id);
    const before = passRow(reg.user.id);
    const refused = changePassword("pb917Same", "same-pass-1", "same-pass-1", token);
    must(refused && refused.error === "That is the same password.",
      "changing to the same password must be refused, got " + JSON.stringify(refused));
    const after = passRow(reg.user.id);
    must(after.pass_salt === before.pass_salt && after.pass_hash === before.pass_hash,
      "a refused change must not touch the stored password");
    must(userForToken(token) !== null, "a refused change must not end the session");
  }

  // ---- (c) the current password is verified before the new one's length -----------------------
  {
    const reg = register("pb917Order", "order-pass-1", {});
    must(reg && reg.user, "the order probe must register: " + JSON.stringify(reg));
    const token = openSession(reg.user.id);
    const refused = changePassword("pb917Order", "wrong-current-1", "short", token);
    must(refused && refused.error === "That is not the current password.",
      "the current password must be checked before the new one's length, got " + JSON.stringify(refused));
  }

  // ---- (d) an undated session row is stamped from its birth, not refused ----------------------
  {
    const reg = register("pb917Legacy", "legacy-pass-1", {});
    must(reg && reg.user, "the legacy probe must register: " + JSON.stringify(reg));
    const token = "pb917-legacy-token";
    const born = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, NULL)")
      .run(token, reg.user.id, born);
    const user = userForToken(token);
    must(user && user.username === "pb917Legacy",
      "a session with no expiry date must not be refused: " + JSON.stringify(user));
    const stamped = sessions(token);
    const expected = new Date(Date.parse(born) + SESSION_MS).toISOString();
    must(stamped && stamped.expires_at === expected,
      "the legacy session must be stamped thirty days from its birth, got " +
      JSON.stringify(stamped && stamped.expires_at) + ", want " + expected);
    must(userForToken(token) !== null, "the stamped session must still be a session");
  }

  // ---- (e) the prune batch deletes exactly the expired rows -----------------------------------
  {
    const reg = register("pb917Prune", "prune-pass-1", {});
    must(reg && reg.user, "the prune probe must register: " + JSON.stringify(reg));
    const put = (token, expires) => db.prepare(
      "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(token, reg.user.id, "2026-01-01T00:00:00.000Z", expires);
    put("pb917-expired", "2000-01-01T00:00:00.000Z");
    put("pb917-future", "2999-01-01T00:00:00.000Z");
    db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, NULL)")
      .run("pb917-undated", reg.user.id, "2026-01-01T00:00:00.000Z");
    const gone = pruneSessions(Date.now());
    must(sessions("pb917-expired") === undefined, "prune must delete the expired row");
    must(sessions("pb917-future") !== undefined, "prune must keep the unexpired row");
    must(sessions("pb917-undated") !== undefined, "prune must keep the undated row");
    must(gone === 1, "prune must count exactly the deleted rows, got " + gone);
  }

  // ---- (f) the login key is normalized, and a wrong password is still refused -----------------
  {
    const reg = register("pb917Case", "case-pass-1", {});
    must(reg && reg.user, "the case probe must register: " + JSON.stringify(reg));
    must(login("pb917Case", "case-pass-1").user, "the registered handle must sign in with its own case");
    must(login("pb917case", "case-pass-1").user, "a lowercase handle must sign in");
    must(login("PB917CASE  ", "case-pass-1").user, "a padded uppercase handle must sign in");
    must(login("pb917Case", "wrong-pass-9").error, "a wrong password must still be refused");
  }
}