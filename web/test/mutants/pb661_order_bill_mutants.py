#!/usr/bin/env python3
"""PB-661 mutant battery - put the charge back on the wrong axis and watch the bill red.

Subject: web/test/nodes/pb661_order_bill.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the token the node's first failing line names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-bills-every-cell           orderOut multiplied by each ordered piece's path length, i.e. the
                                 per-cell charge the card removed                   -> PB661-frequency
  M-2-opening-frame-bills        the round-frame gate dropped, so round 0 bills its orders too
                                                                                    -> PB661-opening
  M-3-per-piece-rate             the 2-per-unit standing rate used as the ordered price, i.e. the
                                 15f4:4850 line mistaken for 15f4:4798/4803          -> PB661-price
  M-4-free-era-zeroes-price      the 1918/1942 test put back on the PRICE (the defect frodo
                                 measured at 9b66007, room 14552): a free-era order bills 0
                                                                                    -> PB661-free-era

Why these four: the card's two levers are FREQUENCY (M-1: cells instead of orders) and PRICE
(M-3: the 2 instead of 5 + allowance). M-2 guards the boundary the PB-659 opening pins depend on -
no ordered term exists before round 1. M-4 guards the PLACE the free-era test lives: 4699-4701
rewrites the reserve (0x1446) at the top of the round, it does not delete the Out write that
FUN_15f4_0d7e makes at 0x1452 (4989-4993).

Usage:  python3 web/test/mutants/pb661_order_bill_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb661_order_bill_mutants", env_prefix="PB661")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb661_order_bill.mjs"
RUNNER = "web/test/run-one-node.mjs"
RESOURCES = "web/server/resources.mjs"

ORDER_HEAD = "  const orderOut = ordered.cost;\n"

ORDER_MUTANT = (
    "  const orderOut = Array.isArray(match.pieces) ? match.pieces"
    ".filter((p) => p && p.side === side && Array.isArray(p.path))"
    ".reduce((n, p) => n + p.path.length * orderedPieceCost(match, p.kind), 0) : 0;"
    " // MUTANT M-1: billed per cell again\n"
)

FRAME_HEAD = "  const ordered = roundFrame ? orderedPieces(match, side) : { count: 0, cost: 0 };\n"

FRAME_MUTANT = "  const ordered = orderedPieces(match, side); // MUTANT M-2: round 0 bills its orders\n"

PRICE_HEAD = "    cost += orderedPieceCostFor(match, piece);\n"

PRICE_MUTANT = "    cost += 2; // MUTANT M-3: the standing 2/unit rate is not the ordered price\n"

# PB-670 re-cut: the bill is orderedPieceCostFor (5 + allowance), not the cached per-cell
# orderedPieceCost the old anchor sat in. oilFlow reads orderOut through the former, so the
# mutation has to land THERE or it is a no-op (measured green at 52d7fb8).
FREE_ERA_HEAD = "  return base + (code < 5 ? kindAllowance(code) : 0);\n}\n"

FREE_ERA_MUTANT = (
    "  if (!oilUsesReserve(oilEra(match))) return 0;"
    " // MUTANT M-4: the free era zeroes the price again\n"
    "  return base + (code < 5 ? kindAllowance(code) : 0);\n}\n"
)

MUTANTS = [
    ("M-1-bills-every-cell", RESOURCES, ORDER_HEAD, ORDER_MUTANT, "PB661-frequency"),
    ("M-2-opening-frame-bills", RESOURCES, FRAME_HEAD, FRAME_MUTANT, "PB661-opening"),
    ("M-3-per-piece-rate", RESOURCES, PRICE_HEAD, PRICE_MUTANT, "PB661-price"),
    ("M-4-free-era-zeroes-price", RESOURCES, FREE_ERA_HEAD, FREE_ERA_MUTANT, "PB661-free-era"),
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
    print("\nPB661_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
