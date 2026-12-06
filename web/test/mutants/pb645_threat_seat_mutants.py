#!/usr/bin/env python3
"""PB-645 mutant battery - the seat is what prices the 0x19 radius, not the site's kind.

PB-645 threads the acting seat through threatRadius/siteThreat. The original holds the seat in
0xdb02 and its home site in 0xe47e (0x146a blue / 0x146c red) and prices local_28 = 0x19 only for
that flagged site (decompiled.c 1358-1359). `pb645_threat_seat` grades it; this battery takes the
rule away in the three shapes the card has to refuse:

  M-1-every-capital        the defect restored: kind === "capital" takes the 25 with no seat
                           -> "blue's pass at its own home reads the 25 radius"
  M-2-side-less-default    a call with no seat borrows blue's home, so a side-less scorer still
                           answers 25 at a capital -> "a side-less call takes no 25 at a seat's home"
  M-3-capital-is-not-city  a non-home capital falls through to the other-site 15 instead of a
                           city-of-its-class 20 -> "a non-home capital still scores at the class
                           radius 20"

Usage:  python3 web/test/mutants/pb645_threat_seat_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb645_threat_seat_mutants", env_prefix="PB645")

BOT = WT / "web/server/bot.mjs"

HOME_KEY = (
    "  const home = homeSeat(match, side);\n"
    "  if (home && Number(site.x) === home.x && Number(site.y) === home.y) return DEFEND_RADIUS_CAPITAL;\n"
    "  if (site.kind === \"capital\" || site.kind === \"city\" || site.kind === \"base\") return DEFEND_RADIUS_OWN_CITY;"
)
EVERY_CAPITAL = (
    "  // MUTANT M-1: every kind === \"capital\" site takes the home radius, for either seat\n"
    "  if (site.kind === \"capital\") return DEFEND_RADIUS_CAPITAL;\n"
    "  if (site.kind === \"city\" || site.kind === \"base\") return DEFEND_RADIUS_OWN_CITY;"
)

SEAT_PICK = "  const seat = match && side && match.capitals ? match.capitals[side] : null;"
SIDE_LESS = (
    "  // MUTANT M-2: a side-less call borrows blue's home, so the 25 survives without a seat\n"
    "  const seat = match && match.capitals ? match.capitals[side || \"blue\"] : null;"
)

CLASS_LINE = "  if (site.kind === \"capital\" || site.kind === \"city\" || site.kind === \"base\") return DEFEND_RADIUS_OWN_CITY;"
NOT_CITY = (
    "  // MUTANT M-3: a non-home capital is not a city of its class\n"
    "  if (site.kind === \"city\" || site.kind === \"base\") return DEFEND_RADIUS_OWN_CITY;"
)

MUTANTS = [
    ("M-1-every-capital", HOME_KEY, EVERY_CAPITAL,
     "blue's pass at its own home reads the 25 radius"),
    ("M-2-side-less-default", SEAT_PICK, SIDE_LESS,
     "a side-less call takes no 25 at a seat's home"),
    ("M-3-capital-is-not-city", CLASS_LINE, NOT_CITY,
     "a non-home capital still scores at the class radius 20"),
]

NODE = "pb645_threat_seat.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, old, new, needle in MUTANTS:
        original = BOT.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        BOT.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            BOT.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
