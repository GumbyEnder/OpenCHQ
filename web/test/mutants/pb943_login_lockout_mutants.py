#!/usr/bin/env python3
"""PB-943 mutant battery - mutation-prove the login brute-force lockout's state machine.

Subject node - pinned here for the first time (PB-943 AC1 verify-first, measured at 98694f2):
  web/test/nodes/pb943_login_lockout_guard.mjs

Why this is an unguarded, un-mutated seam and not a re-pin:
  account_ops            grades the wire-level answer (six wrong passwords -> 429, and the right
                         password refused while the lock is on). It never reaches the counters: it
                         only overshoots the limit to six, so it cannot see the boundary from below,
                         the success reset, the lock's lift after LOCKOUT_MS, the window's decay
                         after WINDOW_MS, or the key's separation of address from name - all of
                         which are real time on the wire. auth.mjs takes an injectable `at`, so the
                         guard grades them exactly.
  pb917_accounts_session grades db.mjs (session + password-change store), not auth.mjs.
  pb931 / pb422 / pb895  the anon password door, the test-token marker, the register handle class.
  the batteries          pb422/pb895/pb917/pb931 mutate db.mjs, results.mjs and main.mjs. NOT ONE
                         of them names web/server/auth.mjs, so no mutant in the tree has ever
                         redded a line of this lockout. Every anchor below is a first mutation.

Rows (each mutant is restored byte-for-byte; md5 of auth.mjs is printed per row):
  clean-pb943                  untouched tree: green, ONE_CTX_OK
  M-1-boundary-never-trips     blocked(): `entry.until && entry.until > at` -> `false`
                               -> the accumulated wait never blocks
                               -> red "the failure at the limit must trip the lock"
  M-2-success-does-not-clear   noteSuccess(): body emptied
                               -> a successful login no longer clears the lock
                               -> red "a success must clear the lock"
  M-3-lockout-never-lifts      blocked(): `entry.until && entry.until > at` -> `entry.until`
                               -> the wait comparison is dropped, the lock never lifts
                               -> red "the lock must lift when its wait is over"
  M-4-window-never-decays      noteFailure(): `!entry || at - entry.first > WINDOW_MS` -> `!entry`
                               -> a late failure compounds instead of starting a fresh count
                               -> red "a failure after the window must start the count again"
  M-5-key-drops-name           attemptKey(): the username half is dropped from the key
                               -> one name is ground down from every address
                               -> red "one name must not lock another name"
  M-6-key-case-blind           attemptKey(): `.trim().toLowerCase()` dropped, name kept
                               -> the key no longer folds case and padding
                               -> red "the key must fold case and padding"

A note on M-1, because the boundary is double-enforced and a careless mutant here is a false green:
`noteFailure` sets `entry.until` once the count reaches ATTEMPTS, AND `blocked` carries a fallback
that sets `until` when the count is at the limit but `until` was never stamped. So deleting EITHER
of those two lines on its own still blocks - the other path catches it. The only single-site mutant
that reddens the boundary is `blocked`'s FIRST branch (`entry.until > at`), because in the normal
flow `noteFailure` has already stamped `until`, which makes the fallback inert; disable the first
branch and nothing is left to block on. That is the load-bearing anchor, and it is what M-1 mutates.

Usage:  python3 web/test/mutants/pb943_login_lockout_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.

Throwaway OPENCHQ_WEB_DATA: every node run gets a fresh temp store dir that is removed after, so
the real account database is never opened. auth.mjs is a pure in-memory limiter, so the node grades
the counters directly (no wire) and no board is scanned; the guard still calls forgetAll() and
drives the clock through `at`, so the run is deterministic however it is launched.
"""
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

BATTERY = "pb943_login_lockout_mutants"
WT, LOG = battery(BATTERY, env_prefix="PB943")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
NODE = "pb943_login_lockout_guard.mjs"
AUTH = "web/server/auth.mjs"

BOUNDARY_OLD = "  if (entry.until && entry.until > at) {"
BOUNDARY_M1 = "  if (false) { // MUTANT M-1: the accumulated wait never blocks"
BOUNDARY_M3 = "  if (entry.until) { // MUTANT M-3: the wait comparison is dropped, the lock never lifts"
SUCCESS_OLD = "export function noteSuccess(key) {\n  failures.delete(key);\n}"
SUCCESS_M2 = ("export function noteSuccess(key) {\n"
              "  // MUTANT M-2: a successful login no longer clears the lock\n}")
WINDOW_OLD = "  if (!entry || at - entry.first > WINDOW_MS) {"
WINDOW_M4 = "  if (!entry || false) { // MUTANT M-4: the window never decays"
KEY_OLD = '  return String(address || "unknown") + "|" + String(username || "").trim().toLowerCase();'
KEY_M5 = '  return String(address || "unknown"); // MUTANT M-5: the name is dropped from the key'
KEY_M6 = ('  return String(address || "unknown") + "|" + String(username || "");'
          ' // MUTANT M-6: the case and padding are no longer folded')

# (name, product file, old anchor, new text, expected red label)
MUTANTS = [
    ("M-1-boundary-never-trips", AUTH, BOUNDARY_OLD, BOUNDARY_M1,
     "the failure at the limit must trip the lock"),
    ("M-2-success-does-not-clear", AUTH, SUCCESS_OLD, SUCCESS_M2,
     "a success must clear the lock"),
    ("M-3-lockout-never-lifts", AUTH, BOUNDARY_OLD, BOUNDARY_M3,
     "the lock must lift when its wait is over"),
    ("M-4-window-never-decays", AUTH, WINDOW_OLD, WINDOW_M4,
     "a failure after the window must start the count again"),
    ("M-5-key-drops-name", AUTH, KEY_OLD, KEY_M5,
     "one name must not lock another name"),
    ("M-6-key-case-blind", AUTH, KEY_OLD, KEY_M6,
     "the key must fold case and padding"),
]


def run_node(node_file):
    """One node run on a throwaway store dir; returns (rc, stdout+stderr)."""
    web_data = tempfile.mkdtemp(prefix="pb943-webdata-")
    try:
        env = dict(os.environ)
        env["OPENCHQ_WEB_DATA"] = web_data
        proc = subprocess.run(
            ["node", RUNNER, str(ROOT_DIR), node_file], cwd=str(ROOT_DIR),
            env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
        )
        return proc.returncode, proc.stdout
    finally:
        shutil.rmtree(web_data, ignore_errors=True)


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    # PB-803: no row may edit the node it grades. Rows carry the PRODUCT file in row[1].
    refuse_self_mutation(BATTERY, [NODE], MUTANTS)

    baseline = dirty_set()
    rows = []

    rc, out = run_node(NODE)
    ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean-" + NODE.split(".")[0], "PASS" if ok else "FAIL(rc=%s)" % rc, out))
    if not ok:
        for name, verdict, body in rows:
            print("%-28s %s" % (name, verdict))
        print("\nPB943_MUTANTS FAIL - a clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, expect in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            rc, out = run_node(NODE)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        verdict_line = "%s md5 before=%s mutated=%s after=%s rc=%s" % (
            rel, before, mutated_md5, after, rc)
        if rc != 0 and expect in out and restored and before == after and not drift:
            verdict = "PASS(red: " + expect + ") | " + verdict_line
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif expect not in out:
                reasons.append("red, but not on the named arm")
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + verdict_line
        rows.append((name, verdict, out))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-28s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB943_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())