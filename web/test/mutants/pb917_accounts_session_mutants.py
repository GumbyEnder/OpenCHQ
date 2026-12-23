#!/usr/bin/env python3
"""PB-917 mutant battery - mutation-prove the accounts/session/password-change guard.

Subject node - pinned here for the first time (PB-917 AC1 verify-first: account_ops grades the
wire-level password-change door but never reads WHICH sessions the change ends (`ended >= 1`
stays true when the caller's own session is the one deleted), and no existing test or battery
reads the same-password refusal, the check order, the legacy expiry stamp, the prune batch, or
the login key's normalization - and no existing battery mutates a line this battery mutates):
  web/test/nodes/pb917_accounts_session_guard.mjs

Existing batteries on the same product file grade OTHER pins on OTHER anchors:
  pb422  the test-token marker write            (anchor: the register INSERT's `is_test` arg)
  pb895  the handle class's stray-punctuation   (anchor: checkUsername's second refusal)
  pb908  the runner's web-data isolation        (mutates run-one-node.mjs, not db.mjs)
No overlap: every anchor below is a line no other battery touches.

Rows (each mutant is restored byte-for-byte; md5 of the product file is printed per row):
  clean-pb917                untouched tree: green, ONE_CTX_OK
  M-1-keep-inverted    db.mjs changePassword: `token <> ?` -> `token = ?`
                         -> the caller's own session is the one deleted
                         -> red "the caller's own session must survive the change"
  M-2-keep-none        db.mjs changePassword: the DELETE matches nothing (`AND ? = 0`, and a
                         hex token never equals 0)
                         -> the change ends no session at all
                         -> red "exactly the other session must end"
  M-3-same-allowed     db.mjs changePassword: the same-password refusal never fires
                         -> red "changing to the same password must be refused"
  M-4-length-first     db.mjs changePassword: the new password's length is checked before the
                         current one is verified
                         -> red "the current password must be checked before the new one's length"
  M-5-legacy-stamp-skip db.mjs userForToken: the undated-row stamp branch never runs
                         -> red "the legacy session must be stamped thirty days from its birth"
  M-6-prune-inverted   db.mjs pruneSessions: `expires_at < ?` -> `expires_at > ?`
                         -> the unexpired rows are deleted instead of the expired ones
                         -> red "prune must delete the expired row"
  M-7-case-blind       db.mjs login: the key keeps `.trim()` but loses `.toLowerCase()`
                         -> a handle signs in only in its exact stored case
                         -> red "the registered handle must sign in with its own case"

Usage:  python3 web/test/mutants/pb917_accounts_session_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.

Throwaway OPENCHQ_WEB_DATA: every node run gets a fresh temp store dir that is removed after, so
the real account database is never opened. The node grades the store functions directly (no wire),
so no extract is needed and no board is scanned.
"""
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

BATTERY = "pb917_accounts_session_mutants"
WT, LOG = battery(BATTERY, env_prefix="PB917")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
NODE = "pb917_accounts_session_guard.mjs"
DB = "web/server/db.mjs"

END_LINE = ('  const ended = db.prepare("DELETE FROM sessions WHERE user_id = ? AND token <> ?")'
            '.run(row.id, String(keepToken ?? ""));')
END_M1 = ('  const ended = db.prepare("DELETE FROM sessions WHERE user_id = ? AND token = ?")'
          '.run(row.id, String(keepToken ?? "")); // MUTANT M-1: the exclusion is inverted')
END_M2 = ('  const ended = db.prepare("DELETE FROM sessions WHERE user_id = ? AND ? = 0")'
          '.run(row.id, String(keepToken ?? "")); // MUTANT M-2: the change ends no session')
SAME_OLD = '  if (String(next) === String(current)) return { error: "That is the same password." };'
SAME_NEW = '  if (false) return { error: "That is the same password." }; // MUTANT M-3: the refusal never fires'
ORDER_OLD = ('  if (got.length !== expect.length || !timingSafeEqual(got, expect)) {\n'
             '    return { error: "That is not the current password." };\n'
             '  }')
ORDER_NEW = ('  if (String(next ?? "").length < 8) return { error: "Use at least 8 characters." }; // MUTANT M-4: length first\n'
             '  if (got.length !== expect.length || !timingSafeEqual(got, expect)) {\n'
             '    return { error: "That is not the current password." };\n'
             '  }')
STAMP_OLD = "  if (!row.expires_at) {"
STAMP_NEW = "  if (false) { // MUTANT M-5: the legacy stamp is skipped"
PRUNE_OLD = '  const gone = db.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?").run(iso);'
PRUNE_NEW = '  const gone = db.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at > ?").run(iso); // MUTANT M-6: inverted'
KEY_OLD = ('  const key = String(username ?? "").trim().toLowerCase();\n'
           '  const row = db.prepare("SELECT id, username, pass_salt, pass_hash FROM users WHERE username_key = ?").get(key);')
KEY_NEW = ('  const key = String(username ?? "").trim(); // MUTANT M-7: the case is no longer normalized\n'
           '  const row = db.prepare("SELECT id, username, pass_salt, pass_hash FROM users WHERE username_key = ?").get(key);')

# (name, product file, old anchor, new text, expected red label)
MUTANTS = [
    ("M-1-keep-inverted", DB, END_LINE, END_M1,
     "the caller's own session must survive the change"),
    ("M-2-keep-none", DB, END_LINE, END_M2,
     "exactly the other session must end"),
    ("M-3-same-allowed", DB, SAME_OLD, SAME_NEW,
     "changing to the same password must be refused"),
    ("M-4-length-first", DB, ORDER_OLD, ORDER_NEW,
     "the current password must be checked before the new one's length"),
    ("M-5-legacy-stamp-skip", DB, STAMP_OLD, STAMP_NEW,
     "the legacy session must be stamped thirty days from its birth"),
    ("M-6-prune-inverted", DB, PRUNE_OLD, PRUNE_NEW,
     "prune must delete the expired row"),
    ("M-7-case-blind", DB, KEY_OLD, KEY_NEW,
     "the registered handle must sign in with its own case"),
]


def run_node(node_file):
    """One node run on a throwaway store dir; returns (rc, stdout+stderr)."""
    web_data = tempfile.mkdtemp(prefix="pb917-webdata-")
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
            print("%-24s %s" % (name, verdict))
        print("\nPB917_MUTANTS FAIL - a clean row is red, no mutant is meaningful")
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
        print("%-24s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB917_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())