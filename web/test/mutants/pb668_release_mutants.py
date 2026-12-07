#!/usr/bin/env python3
"""PB-668 mutant battery - a link cannot outlive its cargo.

Subject: web/test/nodes/pb668_escort_release.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no browser.

Rows:

  clean                       the untouched tree: green, ONE_CTX_OK
  M-668-silent-clear          releaseEscort clears the link but emits nothing - the shape PB-668
                              exists to remove (the hull went quiet) -> arm a reds
                              ("arm a: exactly one release: 0 !== 1")
  M-668-one-half              the transport keeps escortedBy while the ship drops escorting - one
                              half only -> arm b reds
                              ("arm b: the transport's half is cleared")
  M-668-dead-station          the station path is kept, so a hull walks to where its dead cargo was
                              -> arm a reds ("the dead cargo's station is not kept")

Every mutant is applied to one file, run, and restored byte-identically; the worktree's dirty set
must not move.

Usage:  python3 web/test/mutants/pb668_release_mutants.py [--worktree PATH] [--log PATH]
"""
import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[3]
NODE_FILE = "pb668_escort_release.mjs"
RUNNER = "web/test/run-one-node.mjs"
ESCORT = "web/server/escort.mjs"

SILENT = "      events.push(releaseEscort(match, ship, transport));\n"
SILENT_MUT = ("      // MUTANT M-668 (PB-668): the release is silent - the hull simply stops\n"
              "      releaseEscort(match, ship, transport);\n")

ONE_HALF = "  if (transport && String(transport.escortedBy) === String(ship.id)) delete transport.escortedBy;\n"
ONE_HALF_MUT = ("  // MUTANT M-668b (PB-668): only the ship's half is cleared\n"
                "  if (false && transport && String(transport.escortedBy) === String(ship.id)) delete transport.escortedBy;\n")

DEAD_STATION = "  ship.path = [];\n  return {\n    type: \"escort_released\","
DEAD_STATION_MUT = ("  // MUTANT M-668c (PB-668): the dead cargo's station is kept\n"
                    "  return {\n    type: \"escort_released\",")

MUTANTS = [
    ("M-668-silent-clear", ESCORT, SILENT, SILENT_MUT, "arm a: exactly one release: 0 !== 1"),
    ("M-668-one-half", ESCORT, ONE_HALF, ONE_HALF_MUT, "arm b: the transport's half is cleared"),
    ("M-668-dead-station", ESCORT, DEAD_STATION, DEAD_STATION_MUT, "the dead cargo's station is not kept"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env={**os.environ, "OPENCHQ_DEBUG": ""},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    global ROOT_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", default=str(ROOT_DIR))
    ap.add_argument("--log", default="")
    args = ap.parse_args()
    ROOT_DIR = Path(args.worktree).resolve()
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        sys.exit(64)

    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, want in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(ANCHOR: %d matches)" % text.count(old), None, ""))
            continue
        try:
            target.write_text(text.replace(old, new, 1), encoding="utf-8")
            rc, out = run_node()
            restored = target.read_bytes() == original
            if not restored:
                target.write_bytes(original)
            red = rc != 0 and want in out
            rows.append((name, ("PASS(red: %s)" % want) if red else "FAIL(%s)" % ("green" if rc == 0 else "red, wrong text"), rc, out))
        finally:
            target.write_bytes(original)

    moved = dirty_set() != baseline
    print("worktree=%s HEAD=%s" % (ROOT_DIR, subprocess.run(["git", "rev-parse", "HEAD"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE, text=True).stdout.strip()))
    for name, verdict, rc, out in rows:
        print("%-34s %s" % (name, verdict))
    if moved:
        print("DIRTY SET MOVED - a mutant was not restored")
    if args.log:
        Path(args.log).parent.mkdir(parents=True, exist_ok=True)
        with open(args.log, "w", encoding="utf-8") as handle:
            for name, verdict, rc, out in rows:
                handle.write("%s %s rc=%s\n%s\n" % (name, verdict, rc, out))
    ok = len(rows) == len(MUTANTS) + 1 and all("PASS" in r[1] for r in rows) and not moved
    print("\nPB668_MUTANTS %s - %d/%d rows as required" % ("OK" if ok else "FAIL", sum(1 for r in rows if r[1].startswith("PASS")), len(MUTANTS) + 1))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
