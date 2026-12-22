#!/usr/bin/env python3
"""PB-904 mutant battery - one mutant per difficulty-tier entry contract, four arms, four defects.

Each mutant restores a defect in ONE link of the level-entry chain and the pin's own arm must
notice it (web/test/nodes/pb904_difficulty_tier_entry_guards.mjs):

  M-1-normalize-accept   opponentLevelOf accepts any integer, so 0 and 6 stop normalising away
  M-2-no-fallback        botLevel stops falling back: a null level stays null, not the default
  M-3-default-drift      the declared default drifts to level 1, the practice opponent that never acts
  M-4-no-coercion        opponentLevelOf stops coercing strings, so a "4" row reads as the default

Usage:  python3 pb904_difficulty_tier_entry_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb904_difficulty_tier_entry_mutants", env_prefix="PB904")
RULES = WT / "web/server/rules.mjs"
BOT = WT / "web/server/bot.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-normalize-accept", RULES,
     "  return Number.isInteger(level) && opponentLevels().includes(level) ? level : null;",
     "  return Number.isInteger(level) ? level : null; // MUTANT M-1: any integer passes the door",
     "p904-level-table"),
    ("M-2-no-fallback", BOT,
     "  return level === null ? defaultOpponentLevel() : level;",
     "  return level; // MUTANT M-2: a null level no longer falls back to the declared default",
     "p904-default-fallback"),
    ("M-3-default-drift", RULES,
     "  return Number.isInteger(value) && levels.includes(value) ? value : (levels[2] ?? 3);",
     "  return levels[0] ?? 1; // MUTANT M-3: the declared default drifts to level 1, the practice opponent that never acts",
     "p904-garbage-acts"),
    ("M-4-no-coercion", RULES,
     'export function opponentLevelOf(value) {\n  const level = Number(value);',
     'export function opponentLevelOf(value) {\n  const level = typeof value === "number" ? value : NaN; // MUTANT M-4: strings no longer coerce',
     "p904-string-level"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb904-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb904_difficulty_tier_entry_guards.mjs"], cwd=str(WT), env=env,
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
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        found = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-22s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())