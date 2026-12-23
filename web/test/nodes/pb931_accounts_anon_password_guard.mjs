// pb931_accounts_anon_password_guard - the password-change door an unauthenticated caller must not
// be able to open: no session, a dead session, or a never-issued token all answer 401 "Sign in
// first." and leave the account's password exactly as it was.
//
// Verify-first (PB-931 AC1, surveyed at base 8a0dd7e): the card's three seams are pinned at the
// wire door except one. account_ops pins (a) a wrong current password (400 + "not the current
// password"), the short-new-password refusal, the successful change, and (b) the old password
// stopping and the new one signing in after it; pb917_accounts_session_guard pins the store-level
// session semantics, the same-password refusal, the check order, the legacy stamp, the prune batch
// and the login key's case; session_reload pins that a logout ends the session. What NO node guard
// reads is seam (c)'s first half: the refusal of a password change made by a caller who is not
// signed in. account_ops always presents a session; pb314's page leg grades the disclosure's
// geometry, not the wire's 401. The door's sentence "Sign in first." (main.mjs) is asserted by
// nothing. This node grades that door, and only that door.
//
// Port-only standing, stated the way pb917 states it: the 1990 exe had no account system, so no
// disassembly can grade these rules. They are the port's own, graded as the port's rule, and no
// ledger row is minted for them - the same standing the existing account guards carry.
//
// Wire node: run({ fail, base }) against the runner's server. Under the suite that is run.mjs's
// server; under the mutant battery it is a server the battery starts on its own throwaway
// OPENCHQ_WEB_DATA (as run.mjs's is throwaway too), so the host's real account store is never
// opened either way. Every victim carries a pb931- unique name, so a shared store cannot collide.
//
// Arms (each label is the deterministic failing assertion the mutant battery cites):
//   (a) no cookie at all: POST /api/password answers 401 "Sign in first.", and the victim's old
//       password still signs in afterwards - the refusal changed nothing;
//   (b) a dead token (the victim signed out): the same refusal even when the current password is
//       the real one, and the victim's password is untouched - a logged-out session is not a key;
//   (c) a never-issued token: the same refusal, and the victim's password is untouched.

export const name = "pb931_accounts_anon_password_guard";

const REFUSAL = "Sign in first.";

async function call(base, path, body, token) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { cookie: "openchq_session=" + token } : {}),
    },
    body: JSON.stringify(body || {}),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  const cookie = (res.headers.getSetCookie() || [])[0] || "";
  const fresh = /openchq_session=([^;]*)/.exec(cookie);
  return { status: res.status, data, token: fresh ? fresh[1] : "" };
}

export async function run({ fail, base }) {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  async function victim(tag) {
    const username = "pb931" + tag + suffix;
    const oldPass = "pb931-old-" + suffix;
    const reg = await call(base, "/api/register", { username, password: oldPass });
    if (reg.status !== 200 || !reg.token) {
      fail("(setup): the victim account must register: " + reg.status + " " + JSON.stringify(reg.data));
      return null;
    }
    return { username, oldPass, token: reg.token };
  }

  // ---- (a) no cookie at all --------------------------------------------------------------------
  {
    const v = await victim("AnonA");
    if (v) {
      const refused = await call(base, "/api/password", { current: "anything-at-all", next: "pb931-new-" + suffix }, null);
      if (refused.status !== 401) {
        fail("(a): an anonymous password change must be refused with 401, got " + refused.status + " " + JSON.stringify(refused.data));
      }
      if (refused.data.error !== REFUSAL) {
        fail("(a): the refusal must name the door, got " + JSON.stringify(refused.data.error));
      }
      const back = await call(base, "/api/login", { username: v.username, password: v.oldPass });
      if (back.status !== 200) {
        fail("(a): a refused anonymous change must leave the password alone: the old one still signs in, got " + back.status + " " + JSON.stringify(back.data));
      }
    }
  }

  // ---- (b) a dead token: the victim signed out, and the real current password changes nothing ----
  {
    const v = await victim("AnonB");
    if (v) {
      const out = await call(base, "/api/logout", {}, v.token);
      if (out.status !== 200) {
        fail("(b): the victim must be able to sign out, got " + out.status);
      }
      const refused = await call(base, "/api/password", { current: v.oldPass, next: "pb931-new-" + suffix }, v.token);
      if (refused.status !== 401) {
        fail("(b): a logged-out session must not open the password door, got " + refused.status + " " + JSON.stringify(refused.data));
      }
      if (refused.data.error !== REFUSAL) {
        fail("(b): the refusal must name the door, got " + JSON.stringify(refused.data.error));
      }
      const back = await call(base, "/api/login", { username: v.username, password: v.oldPass });
      if (back.status !== 200) {
        fail("(b): a refused dead-token change must leave the password alone: the old one still signs in, got " + back.status + " " + JSON.stringify(back.data));
      }
    }
  }

  // ---- (c) a never-issued token ------------------------------------------------------------------
  {
    const v = await victim("AnonC");
    if (v) {
      const refused = await call(base, "/api/password", { current: v.oldPass, next: "pb931-new-" + suffix }, "pb931-never-issued-" + suffix);
      if (refused.status !== 401) {
        fail("(c): a never-issued token must not open the password door, got " + refused.status + " " + JSON.stringify(refused.data));
      }
      if (refused.data.error !== REFUSAL) {
        fail("(c): the refusal must name the door, got " + JSON.stringify(refused.data.error));
      }
      const back = await call(base, "/api/login", { username: v.username, password: v.oldPass });
      if (back.status !== 200) {
        fail("(c): a refused never-issued-token change must leave the password alone: the old one still signs in, got " + back.status + " " + JSON.stringify(back.data));
      }
    }
  }
}
