// pb943_login_lockout_guard - the login brute-force lockout's STATE MACHINE, graded at the module
// door (web/server/auth.mjs), where the wire legs stop and the counters begin.
//
// What this grades, and why it is not a re-pin (PB-943 AC1 verify-first, 2026-12-24, at 98694f2):
//   account_ops            the wire-level login limit: six wrong passwords answer 429 "try again",
//                          and the right password is refused while the lock is on. It grades the
//                          ROUTE's answer, never the counters behind it - it cannot reach the
//                          ATTEMPTS boundary from below (it only ever overshoots to six), the
//                          success reset, the lock's LIFT after LOCKOUT_MS, the window DECAY after
//                          WINDOW_MS, or the key's separation of address from name. Those are real
//                          time on the wire; auth.mjs takes an injectable `at`, so here they are exact.
//   pb917_accounts_session the store-level session and password-change semantics of db.mjs -
//                          changePassword's ended-session set, the same-password refusal, the
//                          check order, the legacy stamp, the prune batch, the login key's case.
//                          All of it db.mjs; none of it auth.mjs.
//   pb931_anon_password    the unauthenticated password-change door (401 "Sign in first.").
//   pb422 / pb895          the test-token door and the register handle class.
//   the batteries          pb422/pb895/pb917/pb931 mutate db.mjs, results.mjs and main.mjs. NOT ONE
//                          of them names auth.mjs, so no mutant in the tree has ever redded a line
//                          of this lockout. This is the un-mutated seam.
// The five rules below are the ones no existing leg reads and no battery mutates: the boundary from
// below, the success reset, the lock's lift, the window's decay, and the key's separation.
//
// The module standing: auth.mjs is a pure in-memory rate limiter - no database, no import-time
// store resolution, counters that a restart forgets by design. There is no data root to point at a
// throwaway directory; the battery still hands the runner a fresh OPENCHQ_WEB_DATA, and every arm
// calls forgetAll() first and drives the clock through the `at` argument, so the run is deterministic
// and cannot touch a real attempt table however it was launched.
//
// Port-only standing, stated the way pb917 and pb895 state it: the 1990 exe had no account system,
// so no disassembly can grade these rules. They are the port's own, graded as the port's rule, and
// no ledger row is minted for them - the same standing the existing account guards carry.
//
// Arms (each label is the deterministic failing assertion the mutant battery cites):
//   (a) boundary: one failure short of ATTEMPTS is NOT blocked, and the failure AT the limit trips
//       the lock - the threshold is exact, not off by one in either direction;
//   (b) success reset: a successful login clears the lock outright and the next failure starts the
//       count at one, so a player who mistyped and then succeeded is not carried;
//   (c) lift: once LOCKOUT_MS has passed the lock lifts on its own - blocked answers false again
//       without anybody forgetting the counter;
//   (d) decay: a failure arriving more than WINDOW_MS after the first starts a fresh count of one,
//       so a slow trickle of mistakes never compounds into a lock;
//   (e) separation: the key folds address AND name, so one noisy address does not lock a stranger
//       and one name is not ground down from many addresses, and the key folds case and padding.

export const name = "pb943_login_lockout_guard";

function must(ok, why) {
  if (!ok) throw new Error("node test " + name + ": " + why);
}

export async function run() {
  const auth = await import("../../server/auth.mjs");
  const { attemptKey, blocked, noteFailure, noteSuccess, forgetAll, ATTEMPTS, WINDOW_MS, LOCKOUT_MS } = auth;

  // A fixed epoch for every arm: the clock is an argument, never Date.now(), so the whole state
  // machine is graded exactly and the run is repeatable to the millisecond.
  const T0 = 1700000000000;

  // ---- (a) the boundary is exact: ATTEMPTS-1 is free, the ATTEMPTS-th trips ---------------------
  {
    forgetAll();
    const key = attemptKey("10.943.0.1", "alice");
    for (let i = 0; i < ATTEMPTS - 1; i++) noteFailure(key, T0);
    const under = blocked(key, T0);
    must(under.blocked === false,
      "(pb943-lockout-boundary) one failure short of the limit must not be blocked, got " + JSON.stringify(under));
    noteFailure(key, T0);
    const atLimit = blocked(key, T0);
    must(atLimit.blocked === true,
      "(pb943-lockout-boundary) the failure at the limit must trip the lock, got " + JSON.stringify(atLimit));
  }

  // ---- (b) a success clears the lock, and the count starts again --------------------------------
  {
    forgetAll();
    const key = attemptKey("10.943.0.2", "bob");
    for (let i = 0; i < ATTEMPTS; i++) noteFailure(key, T0);
    const locked = blocked(key, T0);
    must(locked.blocked === true,
      "(pb943-lockout-success-resets) the precondition must lock the caller, got " + JSON.stringify(locked));
    noteSuccess(key);
    const cleared = blocked(key, T0);
    must(cleared.blocked === false,
      "(pb943-lockout-success-resets) a success must clear the lock, got " + JSON.stringify(cleared));
    const restarted = noteFailure(key, T0);
    must(restarted.count === 1,
      "(pb943-lockout-success-resets) the count must start again after a success, got " + restarted.count);
  }

  // ---- (c) the lock lifts itself once the wait is over ------------------------------------------
  {
    forgetAll();
    const key = attemptKey("10.943.0.3", "carol");
    for (let i = 0; i < ATTEMPTS; i++) noteFailure(key, T0);
    const locked = blocked(key, T0);
    must(locked.blocked === true,
      "(pb943-lockout-expires) the precondition must lock the caller, got " + JSON.stringify(locked));
    const afterWait = blocked(key, T0 + LOCKOUT_MS + 1);
    must(afterWait.blocked === false,
      "(pb943-lockout-expires) the lock must lift when its wait is over, got " + JSON.stringify(afterWait));
  }

  // ---- (d) a failure past the window starts the count again -------------------------------------
  {
    forgetAll();
    const key = attemptKey("10.943.0.4", "dave");
    noteFailure(key, T0);
    const later = noteFailure(key, T0 + WINDOW_MS + 1);
    must(later.count === 1,
      "(pb943-lockout-window-decays) a failure after the window must start the count again, got " + later.count);
  }

  // ---- (e) the key separates address from name, and folds case and padding ----------------------
  {
    forgetAll();
    const alice = attemptKey("10.943.0.5", "alice");
    const otherAddr = attemptKey("10.943.0.6", "alice");
    const otherName = attemptKey("10.943.0.5", "bob");
    for (let i = 0; i < ATTEMPTS; i++) noteFailure(alice, T0);
    const triedLocked = blocked(alice, T0);
    must(triedLocked.blocked === true,
      "(pb943-lockout-key-separation) the precondition must lock the tried name, got " + JSON.stringify(triedLocked));
    const strangerAddr = blocked(otherAddr, T0);
    must(strangerAddr.blocked === false,
      "(pb943-lockout-key-separation) one address must not lock another address, got " + JSON.stringify(strangerAddr));
    const strangerName = blocked(otherName, T0);
    must(strangerName.blocked === false,
      "(pb943-lockout-key-separation) one name must not lock another name, got " + JSON.stringify(strangerName));
    must(attemptKey("10.943.0.9", "  ALIce  ") === attemptKey("10.943.0.9", "alice"),
      "(pb943-lockout-key-separation) the key must fold case and padding");
  }

  console.log("PB943_OK the login lockout's mechanics are pinned (boundary, success-reset, lift, window-decay, key-separation)");
}