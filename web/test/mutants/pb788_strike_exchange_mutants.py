#!/usr/bin/env python3
"""PB-788 mutant battery - each mutation must red the named token of the strike-exchange leg.

Subject: web/test/nodes/pb788_strike_exchange.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

The leg grades the blue tank's whole ladder on a served 1942 room: two red air strikes (each
`(floor(strength) >> 1) + 1`, decompiled.c 8795-8814) and then the matrix's tank->tank cell. Every
mutation below moves ONE of those three steps, so a green run after any of them means the leg is
not actually grading the ladder it claims.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-halving-off          the strike deals nothing, so the tank never loses 51 or 25
                                                                    -> PB788-strike-ladder
  M-2-halving-round-up     the strike rounds a half UP (ceil) instead of the exe's floor+1
                                                                    -> PB788-strike-ladder
  M-3-strike-from-matrix   the strike bills the tank->tank matrix cell (20) instead of halving -
                           the card's first model, made executable                -> PB788-strike-ladder

Usage:  python3 web/test/mutants/pb788_strike_exchange_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb788_strike_exchange_mutants", env_prefix="PB788STRIKE")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb788_strike_exchange.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

DEAL_HEAD = "        const dealt = (Math.floor(before) >> 1) + 1;\n"
DEAL_OFF = "        const dealt = 0; // MUTANT M-1: the strike deals nothing\n"
DEAL_UP = "        const dealt = Math.ceil(before / 2); // MUTANT M-2: rounds the half up\n"
DEAL_MATRIX = "        const dealt = 20; // MUTANT M-3: bills the matrix's tank->tank cell\n"

MUTANTS = [
    ("M-1-halving-off", AIR, DEAL_HEAD, DEAL_OFF, "PB788-strike-ladder"),
    ("M-2-halving-round-up", AIR, DEAL_HEAD, DEAL_UP, "PB788-strike-ladder"),
    ("M-3-strike-from-matrix", AIR, DEAL_HEAD, DEAL_MATRIX, "PB788-strike-ladder"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1200,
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
    print("\nPB788_STRIKE_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
