#!/usr/bin/env python3
"""PB-895 mutant battery - one mutant per arm of the accounts/history/leaderboard guard.

The claim is narrow: for every arm PB-895 pins, there is a code defect that puts one of the four
doors back to a state the card does not describe, and the pin notices it. A mutant that stays green
means the arm it targets does not exist.

Verify-first (the card's rule): the login limit, sessions and password change are account_ops';
the test token and the taken-name sentence are pb422's; the film recorder and the prune's DELETION
behaviour are t031_history's and t031_prune's; the handover's happy-path rename is pb591's; the
era filter's behaviour and the table shapes are t034's. This battery's rows therefore edit only the
DOORS PB-895 grades - the film header's rename refusals, the prune batch's env door and the
caller's clamp, the served era whitelist's composition, and the register door's handle class - and
cite the nodes above instead of re-pinning them.

  M-1  (p895-film-header-seats)  a partial seat table renames anyway, blanking the far column
  M-2  (p895-prune-batch-door)   the env batch loses its cap, so a typo deletes without bound
  M-3  (p895-prune-batch-door)   the caller's batch passes through unclamped
  M-4  (p895-era-whitelist)      the served whitelist drops the manual's scenarios
  M-5  (p895-handle-door)        the stray-punctuation rule is gone, so "ada.." registers

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb895_accounts_history_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb895_accounts_history_mutants", env_prefix="PB895")
HISTORY = WT / "web/server/history.mjs"
RANKING = WT / "web/server/ranking.mjs"
DB = WT / "web/server/db.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb895_accounts_history_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-film-partial-rename", HISTORY,
     "  if (!blue || !red) return 0;",
     "  // MUTANT M-1: the partial-seat-table guard is gone - a partial table blanks the far column",
     "(p895-film-header-seats)",
     "a partial seat table is not a rename"),
    ("M-2-prune-env-no-cap", HISTORY,
     "  return Number.isFinite(batch) && batch > 0 ? Math.min(500, Math.floor(batch)) : PRUNE_BATCH_DEFAULT;",
     "  return Number.isFinite(batch) && batch > 0 ? Math.floor(batch) : PRUNE_BATCH_DEFAULT; // MUTANT M-2: the env batch has no cap",
     "(p895-prune-batch-door)",
     "a batch above the cap is capped at 500"),
    ("M-3-prune-caller-passes-through", HISTORY,
     "  const batch = Number.isFinite(opts.batch) ? Math.max(1, Math.min(500, Math.floor(opts.batch))) : historyPruneBatch(env);",
     "  const batch = Number.isFinite(opts.batch) ? opts.batch : historyPruneBatch(env); // MUTANT M-3: the caller's batch passes through unclamped",
     "(p895-prune-batch-door)",
     "the caller's batch is clamped, not passed through"),
    ("M-4-era-whitelist-no-scenarios", RANKING,
     "  const eras = ERAS.slice();",
     "  const eras = []; // MUTANT M-4: the served whitelist drops the manual's scenarios",
     "(p895-era-whitelist)",
     "the served whitelist opens with the manual's scenarios"),
    ("M-5-handle-stray-punctuation", DB,
     '  if (name.includes("..") || /[.@_-]$/.test(name) || name.includes("@.")) {',
     '  if (name === "__pb895_m5__") { // MUTANT M-5: the stray-punctuation rule is gone',
     "(p895-handle-door)",
     "a handle with a double dot is refused by the door's own sentence"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def main():
    refuse_self_mutation("pb895_accounts_history_mutants", GRADED, MUTANTS)
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out, "", "", "", ""))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm, label in MUTANTS:
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        # Condition-3 discipline (PB-880, frodo 17983): the red must carry the expected assertion
        # LABEL, not merely the arm token - red for the wrong reason proves nothing about this arm.
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label))

    log = LOG or os.environ.get("PB895_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # The card's table: mutant - edit - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next(
            (m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())