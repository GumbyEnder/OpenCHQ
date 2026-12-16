#!/usr/bin/env python3
"""PB-823 mutant battery - a tick slowed about 2x must RED the load leg, by name.

Subject: web/test/nodes/load_test.mjs, driven through web/test/run-one-node.mjs with the argv shape
the runner takes (`<repo-root> <node-file>`). The row runs the REAL 1000-room bench, because the
claim under test is the timing verdict and a fixture cannot show that a slower tick still bites.

Rows:
  clean            the untouched tree. On this host the clean verdict is ONE_CTX_SKIP (rc 2) - the
                   10x floor sits on the box's ceiling, which is what PB-823 exists for - so the row
                   requires "not a FAIL": a clean tree that REDs would mean the band is not doing its
                   job, and a clean tree that passes 10x is also accepted (a quieter box).
  M-1-tick-spin-2x tickMatch gains a second pass over every piece: 200 multiply-add steps per piece,
                   state untouched, measured at tick 4.9x / round 5.0x against a 10.2-10.4x clean
                   reading on cores 2,3 (28.4 ms vs ~14 ms per round). That is inside the measured
                   "about 2x" and BELOW the host-ceiling band's 6.0x edge, so the row must fail on
                   the load leg's own sentence - "code regression" - and must not be a skip.

Usage:  python3 web/test/mutants/pb823_tick_slow_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte (sha256 compared).
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery, head_line, install_fail_line

install_fail_line("pb823_tick_slow_mutants")
WT, LOG = battery("pb823_tick_slow_mutants", env_prefix="PB823")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "load_test.mjs"
RUNNER = "web/test/run-one-node.mjs"
TICK = "web/server/tick.mjs"

ANCHOR = "  const events = [];\n"
MUTANT = """  const events = [];
  // MUTANT (PB-823 M-1-tick-spin-2x): a second pass over every piece, state untouched, sized to
  // double the tick's measured cost. Only the timing arm can see it - which is the point.
  {
    let sink = 0;
    for (const piece of match.pieces || []) {
      let acc = (Number(piece.x) || 0) + (Number(piece.y) || 0);
      for (let i = 0; i < 200; i++) acc = (acc * 1.0000001 + i) % 9973;
      sink += acc;
    }
    if (sink === -1) events.push({ type: "mutant" });
  }
"""


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(argv):
    proc = subprocess.run(
        argv, cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1800,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    print(head_line(ROOT_DIR))
    baseline = dirty_set()
    argv = ["node", RUNNER, str(ROOT_DIR), NODE_FILE]
    rows = []

    rc, out = run(argv)
    # rc 0 = green, rc 2 = the host-ceiling skip; both are "the clean tree is not a regression".
    clean_ok = (rc == 0 and "ONE_CTX_OK" in out) or (rc == 2 and "ONE_CTX_SKIP" in out and "host ceiling" in out)
    rows.append(("clean", "PASS(rc=" + str(rc) + ")" if clean_ok else
                 "FAIL(clean tree red: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red - the mutant proves nothing")

    target = ROOT_DIR / TICK
    original = target.read_bytes()
    before = sha(target)
    text = original.decode("utf-8")
    if text.count(ANCHOR) != 1:
        print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(ANCHOR), TICK))
        return 1
    target.write_bytes(text.replace(ANCHOR, MUTANT).encode("utf-8"))
    try:
        rc, out = run(argv)
    finally:
        target.write_bytes(original)
    restored = sha(target) == before
    drift = dirty_set() != baseline
    named = "code regression" in out and "host-ceiling band" in out
    red = "ONE_CTX_FAIL" in out
    if rc != 0 and red and named and restored and not drift:
        verdict = "PASS(red code regression)"
    else:
        reasons = []
        if rc == 0:
            reasons.append("green")
        if not red:
            reasons.append("not ONE_CTX_FAIL (a skip or a crash)")
        elif not named:
            reasons.append("the failure does not name the band / code regression")
        if not restored:
            reasons.append("the file was not restored")
        if drift:
            reasons.append("the worktree's dirty set moved")
        verdict = "FAIL(" + "; ".join(reasons) + ")"
    rows.append(("M-1-tick-spin-2x", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-24s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB823_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
