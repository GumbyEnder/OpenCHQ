#!/usr/bin/env python3
"""PB-699 mutant battery - each mutation must red the berth arm of the served cold-war node.

Subject: web/test/nodes/pb611_coldwar_setup_buy.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

The card is tests-only: the flake was the NODE's berth pick, not the product. So the mutants
mutate the node's berth rule back to each wrong pick and demand the server's own refusal
sentence ("that ground is neutral...") in the failing output.

Rows:
  clean                  untouched tree: green, ONE_CTX_OK
  M-1-old-pick           berth = first owned city (the pre-PB-699 pick). On the pinned seed that
                         city (Birmingham) sits in neutral ink, so the buy reds with the exact sentence
  M-2-capitals-map       berth = room.capitals[side], the fixed per-era map point. Seed 57's blue
                         point is site 62 (unowned, neutral ink) and the buy reds the same way

Usage:  python3 web/test/mutants/pb699_berth_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb699_berth_mutants", env_prefix="PB699")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb611_coldwar_setup_buy.mjs"
RUNNER = "web/test/run-one-node.mjs"
NODE_REL = "web/test/nodes/" + NODE_FILE

HEAD = (
    "  const entry = (room.capitalList || []).find((row) => row && row.owner === side);\n"
    "  const site = entry ? (room.sites || []).find((place) => String(place.id) === String(entry.siteId)) : null;\n"
    "  if (site && site.owner === side) return site;\n"
)
OLD_PICK = (
    "  return (room.sites || []).filter((place) => place && place.owner === side)\n"
    "    .find((place) => String(place.kind) === \"city\") || null; // MUTANT M-1: the pre-PB-699 pick\n"
)
CAPITALS_MAP = (
    "  const point = room.capitals && room.capitals[side]; // MUTANT M-2: the fixed map point\n"
    "  return point ? ((room.sites || []).find((place) => place.x === point.x && place.y === point.y) || null) : null;\n"
)

MUTANTS = [
    ("M-1-old-pick", HEAD, OLD_PICK, "that ground is neutral"),
    ("M-2-capitals-map", HEAD, CAPITALS_MAP, "that ground is neutral"),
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

    for name, old, new, marker in MUTANTS:
        target = ROOT_DIR / NODE_REL
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), NODE_REL))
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
    print("\nPB699_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
