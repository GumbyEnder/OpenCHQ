#!/usr/bin/env python3
"""PB-374 mutant battery - one mutant per manual rule, each of which must RED pb374_aid_rules.

The claim this table makes is narrow: for every rule (a)-(f) of manual p.30-31 that PB-374 pins,
there is a code defect that puts the rule back and the pin notices it. A mutant that stays green
means the arm it targets does not exist, whatever the arm is called.

  M-a  (a) the gift count stops following the nation's size (constant per step)
  M-b  (b) a city inside the opponent's home country accepts aid
  M-c  (c) the other side's gift no longer cancels a banked one
  M-d  (d) every nation announces its gift, not only a large one
  M-e  (e) the first threshold jumps a hostile nation straight to allied
  M-f1 (f) the price break is not applied (the broken nation still costs its city count)
  M-f2 (f) the price break is applied to the CAPTURER too, not only to the side it was taken from

Usage:  python3 pb374_aid_rules_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

args = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(args[0] if args else os.environ.get("PB374_WT", ".")).resolve()
LATE = WT / "web/server/late.mjs"
ECON = WT / "web/server/economy.mjs"
LOG = WT / "web/server/log.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-a-gifts-ignore-size", LATE,
     "  return Math.max(1, nation.cities.length) * giftsPerCity();",
     "  return giftsPerCity(); // MUTANT M-a: the nation's size stops pricing the step",
     "(a)"),
    ("M-b-home-country-open", LATE,
     "    return { error: AID_HOME_COUNTRY };",
     "    // MUTANT M-b: the home country is no longer closed\n    void AID_HOME_COUNTRY;",
     "(b)"),
    ("M-c-counter-aid-off", LATE,
     "  return cfg.counterAid !== false;",
     "  return false; // MUTANT M-c: the other side's gift cancels nothing",
     "(c)"),
    ("M-d-announce-everyone", LOG,
     "  const cut = announceFromCities();",
     "  const cut = 1; // MUTANT M-d: every nation announces",
     "(d)"),
    ("M-e-skip-the-neutral-step", LATE,
     '      turned = standing === "hostile" ? "neutral" : "allied";',
     '      turned = "allied"; // MUTANT M-e: hostile jumps straight to allied',
     "(e)"),
    ("M-f1-no-sway-discount", LATE,
     "    const sway = nationSway(match, nation, side);\n    const needed = sway ? swayGifts() : giftsNeeded(nation);",
     "    const sway = null; // MUTANT M-f1: the broken neutrality buys nothing\n    const needed = giftsNeeded(nation);",
     "(f)"),
    ("M-f2-discount-to-the-capturer", LATE,
     "  return record.by === side ? null : record;",
     "  return record; // MUTANT M-f2: the capturer gets the price break too",
     "(f)"),
]

def run_pin():
    proc = subprocess.run(
        ["node", PIN, "pb374_aid_rules.mjs"], cwd=str(WT),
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
        reds = re.search(r"Error: (\([a-f]\))", out)
        hit = bool(reds) and reds.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and hit) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB374_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-32s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
