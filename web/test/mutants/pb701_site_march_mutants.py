#!/usr/bin/env python3
"""PB-701 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb701_site_march.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                        untouched tree: green, ONE_CTX_OK
  M-1-admit1474-off            1474's site comparison dropped, so any mover is divertible
                                                                -> PB701-admit1474
  M-2-divert-cap-off           1701's `0x31 < strength` widened to `>=` (49 admitted)
                                                                -> PB701-admit49
  M-3-march-stamp-off          2514's march site word dropped     -> PB701-march-site
  M-4-idle-dropped             the widening REPLACES the idle set instead of extending it
                                                                -> PB701-idle

Usage:  python3 web/test/mutants/pb701_site_march_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb701_site_march_mutants", env_prefix="PB701")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb701_site_march.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

ADMIT_HEAD = ('  if (order && (order.mode & ORDER_MARCH) !== 0 &&\n'
              '      (!standing || Number(standing.id) !== Number(site.id))) {')
ADMIT_MUTANT = ('  if (false && order && (order.mode & ORDER_MARCH) !== 0 &&\n'
                '      (!standing || Number(standing.id) !== Number(site.id))) { // MUTANT M-1: 1474 clause dropped')

DIVERT_HEAD = "  return Number(piece.strength) > DIVERT_STRENGTH;"
DIVERT_MUTANT = "  return Number(piece.strength) >= DIVERT_STRENGTH; // MUTANT M-2: 49 admitted"

STAMP_HEAD = "      stampOrder(piece, ORDER_MARCH | ORDER_MOVING, marchSite.id);"
STAMP_MUTANT = "      void 0; // MUTANT M-3: the 2514 march site word is dropped"

IDLE_HEAD = "  if (!moving) return { ok: true };"
IDLE_MUTANT = "  if (!moving) return { ok: false, reason: \"MUTANT M-4: idle dropped\" };"

MUTANTS = [
    ("M-1-admit1474-off", BOT, ADMIT_HEAD, ADMIT_MUTANT, "PB701-admit1474"),
    ("M-2-divert-cap-off", BOT, DIVERT_HEAD, DIVERT_MUTANT, "PB701-admit49"),
    ("M-3-march-stamp-off", BOT, STAMP_HEAD, STAMP_MUTANT, "PB701-march-site"),
    ("M-4-idle-dropped", BOT, IDLE_HEAD, IDLE_MUTANT, "PB701-idle"),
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

    for name, rel, old, new, marker in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB701_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print("FAIL pb701_site_march_mutants :: %s: %s" % (type(exc).__name__, exc))
        sys.exit(1)
