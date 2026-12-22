#!/usr/bin/env python3
"""PB-381 mutant battery - one mutant per arm of "ownership is seeded once per match".

The claim is narrow: for every arm pb381_seed_once pins, there is a code defect that restores the
old behaviour and the pin notices it. A mutant that stays green means the arm it targets does not
exist.

  M-1  (s2-resume)      seedOwners forgets the marker on the match and trusts only the WeakSet
  M-2  (s1-once)        the once-per-match guard is removed outright
  M-3  (s3-row-vintage) unpackMatch stops marking a loaded row as seeded

Usage:  python3 pb381_seed_once_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb381_seed_once_mutants", env_prefix="PB381")
ECONOMY = WT / "web/server/economy.mjs"
ROOMS = WT / "web/server/rooms.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-flag-ignored", ECONOMY,
     '  if (match.ownersSeeded === true || seeded.has(match)) return;',
     '  if (seeded.has(match)) return; // MUTANT M-1: the marker on the match is ignored',
     "(s2-resume)"),
    ("M-2-guard-removed", ECONOMY,
     '  if (match.ownersSeeded === true || seeded.has(match)) return;\n  seeded.add(match);',
     '  seeded.add(match); // MUTANT M-2: the once-per-match guard is gone',
     "(s1-once)"),
    ("M-3-load-mark-gone", ROOMS,
     '  if (match && typeof match === "object" && decided !== false) match.ownersSeeded = true;',
     '  // MUTANT M-3: a loaded row is not marked as seeded',
     "(s3-row-vintage)"),
    # PM 10920's condition: the loader marks a loaded row, so a row that SAYS it was never seeded
    # must not be marked. This mutant ignores the row's own flag, which is the unconditional mark the
    # PM asked about, and the pre-seed arm notices.
    ("M-4-preseed-marked", ROOMS,
     '  return dropRetiredResources(seededOnLoad(withCapitalSet(match), packed.ownersSeeded));',
     '  return dropRetiredResources(seededOnLoad(withCapitalSet(match))); // MUTANT M-4: the row\'s own "never seeded" is ignored',
     "(s4-preseed)"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb381-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb381_seed_once.mjs"], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        reds = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        hit = bool(reds) and reds.group(1) == arm.strip("()")
        verdict = "PASS(red %s)" % arm if (rc != 0 and hit) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB381_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-20s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
