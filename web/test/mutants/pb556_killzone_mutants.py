#!/usr/bin/env python3
"""PB-556 mutant battery - the kill zone must FAIL when it grows a side filter or a terrain clause.

PB-556 is a TESTS-ONLY card: the behaviour at e2c8fd0 is already the manual's (p.30: "A nuclear strike
destroys all units ... within three spaces of ground zero" - the sentence names no owner, so the
firer's own units inside the disc die too). The pin is web/test/nodes/pb556_killzone.mjs, and this
battery is what makes it a pin rather than a green line:

  M-1 side-filter      the nuke's blastHits call passes `sides: [side]`  -> (a) friendly fire vanishes
  M-2 terrain-clause   blastHits's disc test skips sea pieces            -> (a) own submarine lives
                                                                          + (c) the call/body shape test

"red as required" means rc != 0, a ONE_CTX_FAIL line, and the arm's own phrase in the output - a
skip, a throw, or a stray crash does not count. Clean rows must be green before either mutation.

Usage:  python3 web/test/mutants/pb556_killzone_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb556_killzone_mutants", env_prefix="PB556")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
PIN = "pb556_killzone.mjs"

# (label, file, old, new, phrase the pin must print when the mutation is in place)
ROWS = [
    (
        "M-1-side-filter",
        "web/server/nukestrike.mjs",
        'const hits = blastHits(match.pieces, at, { shape: "disc", dist2 });',
        'const hits = blastHits(match.pieces, at, { shape: "disc", dist2, sides: [side] });',
        "the firer's own units inside d^2 < 8 must die in its own blast",
    ),
    (
        "M-2-terrain-clause",
        "web/server/blast.mjs",
        "  const caught = (piece) => (shape === \"disc\"\n"
        "    ? inDisc(cell, piece, dist2)\n"
        "    : inSquare(cell, piece, radius));\n",
        "  const caught = (piece) => (shape === \"disc\"\n"
        "    ? inDisc(cell, piece, dist2) && piece.domain !== \"sea\"\n"
        "    : inSquare(cell, piece, radius));\n",
        "the firer's own units inside d^2 < 8 must die in its own blast",
    ),
]

CLEAN_PINS = [PIN]


def run_node(pin):
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), pin], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def patch_file(rel, old, new):
    path = ROOT_DIR / rel
    raw = path.read_bytes()
    before = raw.decode("utf-8")
    if before.count(old) != 1:
        raise RuntimeError("%s: expected exactly one %r, found %d" % (rel, old, before.count(old)))
    path.write_bytes(before.replace(old, new, 1).encode("utf-8"))
    return hashlib.md5(raw).hexdigest()


def restore_file(rel, raw_md5):
    subprocess.run(["git", "-C", str(ROOT_DIR), "checkout", "--", rel], check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    now = hashlib.md5((ROOT_DIR / rel).read_bytes()).hexdigest()
    if now != raw_md5:
        raise RuntimeError("%s did not restore: %s != %s" % (rel, now, raw_md5))


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    print("worktree=%s" % ROOT_DIR)
    rows = []
    baseline = dirty_set()
    if baseline:
        print("FAIL pb556_killzone_mutants :: tree is dirty before the battery: %s" % "; ".join(baseline))
        return 1

    try:
        for pin in CLEAN_PINS:
            rc, out = run_node(pin)
            ok = rc == 0 and "ONE_CTX_OK" in out
            rows.append(("clean-" + pin, ok, "rc=%d %s" % (rc, out.strip().splitlines()[-1] if out.strip() else "")))

        for label, rel, old, new, phrase in ROWS:
            raw_md5 = patch_file(rel, old, new)
            try:
                rc, out = run_node(PIN)
                red = rc != 0 and "ONE_CTX_FAIL" in out and phrase in out
                tail = [ln for ln in out.strip().splitlines() if "ONE_CTX_" in ln]
                rows.append((label + "-" + PIN, red, "rc=%d %s" % (rc, tail[-1] if tail else "")))
            finally:
                restore_file(rel, raw_md5)
    except Exception as exc:  # noqa: BLE001 - a battery that cannot run says so in its own words
        print("FAIL pb556_killzone_mutants :: %s: %s" % (type(exc).__name__, exc))
        return 1

    after = dirty_set()
    if after != baseline:
        print("FAIL pb556_killzone_mutants :: tree changed after the battery: %s" % "; ".join(after))
        return 1

    failed = [r for r in rows if not r[1]]
    for name, ok, detail in rows:
        print("%s %s :: %s" % ("PASS" if ok else "FAIL", name, detail))
    if failed:
        print("FAIL pb556_killzone_mutants :: %d/%d rows" % (len(failed), len(rows)))
        return 1
    print("PB556_KILLZONE_MUTANTS OK %d/%d" % (len(rows), len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
