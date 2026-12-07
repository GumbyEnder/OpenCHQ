#!/usr/bin/env python3
"""PB-643 mutant battery - reserve the text box again instead of the plate the page paints.

Subject: web/test/nodes/pb641_berlin_label.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows:

  clean                              the untouched tree: green, ONE_CTX_OK
  M-1-reserve-text-box               capitalLabels() stops bleeding its ring/city reservations
                                     (the parent's behaviour) -> the 1942 plate over Moscow's and
                                     Washington's city squares comes back                 -> RED
  M-2-city-square-reservation-dropped  the city squares are not reserved at all (pre-PB-144)

M-1 is literally the parent's code path (render.mjs: occupied.push(...citySquareBoxes(...)) with no
bleed), so this row is also the card's "the parent build fails that new assert", replayed on the
child tree.

Usage:  python3 web/test/mutants/pb643_plate_square_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb643_plate_square_mutants", env_prefix="PB643")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb641_berlin_label.mjs"
RUNNER = "web/test/run-one-node.mjs"
RENDER = "web/public/render.mjs"

RINGS = "  occupied.push(...capitalRingBoxes(list, view).map(plateBox));\n"
CITIES = "  occupied.push(...citySquareBoxes(opts.sites, view, list).map(plateBox));\n"

MUTANTS = [
    ("M-1-reserve-text-box", RENDER,
     RINGS + "  // PB-144: ordinary city squares are reserved too. Before this the capital name pass knew nothing\n"
     "  // about city markers, so a plate sat on a city's square and read as a renamed city.\n" + CITIES,
     "  occupied.push(...capitalRingBoxes(list, view));\n"
     "  // PB-144: ordinary city squares are reserved too. Before this the capital name pass knew nothing\n"
     "  // about city markers, so a plate sat on a city's square and read as a renamed city.\n"
     "  occupied.push(...citySquareBoxes(opts.sites, view, list)); // MUTANT M-1: the text box is reserved, not the plate\n",
     "covers an ordinary city square"),
    ("M-2-city-square-reservation-dropped", RENDER,
     CITIES,
     "  // MUTANT M-2: ordinary city squares are not reserved at all (the pre-PB-144 placer)\n",
     "covers an ordinary city square"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, want_text in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        if not re.search(re.escape(want_text), old) and not re.search(re.escape(want_text), new):
            pass
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        red_line = want_text in out
        if rc != 0 and red_line and restored and not drift:
            verdict = "PASS(red: " + want_text + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not red_line:
                reasons.append("the failure line does not carry the city-square text")
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB643_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
