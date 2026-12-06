#!/usr/bin/env python3
"""PB-646 mutant battery - the 1918/1942/1986 seats are the exe's DS:0x1bbe table.

PB-646 replaces the port's "lowest owned capital row" rule with the original's compiled-in 6-byte
seat table (blue [17, 62, 62], red [11, 11, 63], indexed by era number). `pb646_seat_table` grades
it; this battery takes the rule away in the three shapes the card has to refuse:

  M-1-lowest-owned-row     the old rule restored: the seat is the side's first owned capital row,
                           so 1918 blue starts on London 10 -> "1918 blue's seat is the table's"
  M-2-era-ignored          the table read without the era number (always era 0), so 1942 blue
                           borrows 1918's Paris -> "1942 blue's seat is the table's"
  M-3-capitals-not-seats   eraSeats is right but openMatch still hands the archive pair to the
                           match and the page -> "match.capitals carries both seats"

Usage:  python3 web/test/mutants/pb646_seat_table_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb646_seat_table_mutants", env_prefix="PB646")

MATCH = WT / "web/server/match.mjs"

SEAT_PICK = "    const siteId = seatSiteId(side, eraNumber);"
LOWEST_OWNED = (
    "    // MUTANT M-1: the old rule - the side's lowest owned capital row\n"
    "    const siteId = ((capitalRows(year).rows.filter((row) => row.owner === side && byId.has(String(row.id)))[0] || {}).id);"
)
ERA_IGNORED = (
    "    // MUTANT M-2: the table indexed without the era number\n"
    "    const siteId = seatSiteId(side, 0);"
)

CAPITALS = (
    "    capitals: {\n"
    "      blue: { x: seats.blue.x, y: seats.blue.y },\n"
    "      red: { x: seats.red.x, y: seats.red.y },\n"
    "    },"
)
ARCHIVE_CAPITALS = (
    "    // MUTANT M-3: the seats are right but the match still hands the archive pair to the view\n"
    "    capitals: {\n"
    "      blue: { x: SEATS.blue.x, y: SEATS.blue.y },\n"
    "      red: { x: SEATS.red.x, y: SEATS.red.y },\n"
    "    },"
)

MUTANTS = [
    ("M-1-lowest-owned-row", SEAT_PICK, LOWEST_OWNED,
     "1918 blue's seat is the table's own site"),
    ("M-2-era-ignored", SEAT_PICK, ERA_IGNORED,
     "1942 blue's seat is the table's own site"),
    ("M-3-capitals-not-seats", CAPITALS, ARCHIVE_CAPITALS,
     "match.capitals carries both seats"),
]

NODE = "pb646_seat_table.mjs"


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
        original = MATCH.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        MATCH.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            MATCH.write_bytes(original)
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
