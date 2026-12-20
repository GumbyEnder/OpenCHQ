#!/usr/bin/env python3
"""PB-865 mutant battery - the sea-movement guard reds by name on each of its four cuts.

Subject: web/test/nodes/pb865_sea_movement_transport_guard.mjs, driven through
web/test/run-one-node.mjs. No HTTP, no lobby: the node drives the real advance()/resolve()
engine on the decoded board and reads the real config table.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-transport-pace-flat   the transport row stops being its own row in rules.cellsPerRound,
                            so a boarded land unit sails at the warship rate.
                                                          -> PB865-pace-rows
  M-2-carrier-row-drop      the sea-domain branch of rules.cellsPerRound is dropped, so the
                            carrier - the sea unit with no row of its own - falls to the
                            infantry fallback instead of the warship row.
                                                          -> PB865-pace-rows
  M-3-transport-flag-frozen syncTransport stops writing the flag, so the lifecycle freezes:
                            no embarked, no landed, the piece never becomes or ceases cargo.
                                                          -> PB865-lifecycle
  M-4-pin-the-sea           pinnedByBeat loses its sea/cargo exclusion, so the contact pin
                            takes the hulls too - Manual p.24's "sea units are never pinned".
                                                          -> PB865-sea-pin

Usage:  python3 web/test/mutants/pb865_sea_movement_transport_guard_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb865_sea_movement_transport_guard_mutants", env_prefix="PB865")

NODE_FILE = "pb865_sea_movement_transport_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
RULES = "web/server/rules.mjs"
MOVE = "web/server/move.mjs"
COMBAT = "web/server/combat.mjs"
PRODUCTION_FILES = (RULES, MOVE, COMBAT)

TRANSPORT_KEY = "  if (piece && piece.transport === true) key = \"transport\";"
TRANSPORT_FLAT = "  if (piece && piece.transport === true) key = \"warship\"; // MUTANT M-1"

SEA_BRANCH = "  else if (piece && piece.domain === \"sea\") key = \"warship\";"
SEA_DROP = "  else if (false) key = \"warship\"; // MUTANT M-2: the carrier loses its row"

FLAG_WRITE = "  piece.transport = cargo;"
FLAG_FROZEN = "  piece.transport = had; // MUTANT M-3: the flag never changes"

PIN_BEAT = "const pinnedByBeat = (piece) => Boolean(piece) && piece.domain !== \"sea\" && piece.transport !== true;"
PIN_ALL = "const pinnedByBeat = (piece) => Boolean(piece); // MUTANT M-4: the sea exclusion is gone"

MUTANTS = [
    ("M-1-transport-pace-flat", RULES, TRANSPORT_KEY, TRANSPORT_FLAT, "PB865-pace-rows"),
    ("M-2-carrier-row-drop", RULES, SEA_BRANCH, SEA_DROP, "PB865-pace-rows"),
    ("M-3-transport-flag-frozen", MOVE, FLAG_WRITE, FLAG_FROZEN, "PB865-lifecycle"),
    ("M-4-pin-the-sea", COMBAT, PIN_BEAT, PIN_ALL, "PB865-sea-pin"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE_FILE], cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def md5_set():
    out = {}
    for rel in PRODUCTION_FILES:
        digest = hashlib.md5((WT / rel).read_bytes()).hexdigest()
        out[rel] = digest
    return out


def main():
    refuse_self_mutation("pb865_sea_movement_transport_guard_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    md5_before = md5_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arm in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), rel), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        hit = re.search(r"ONE_CTX_FAIL [^:]+: ([A-Za-z0-9-]+)", out) or re.search(r"Error: ([A-Za-z0-9-]+)", out)
        saw = hit.group(1) if hit else "no arm tag"
        ok = rc != 0 and saw == arm
        rows.append((name, "PASS(red %s)" % arm if ok else "FAIL(%s)" % ("green" if rc == 0 else "red on %s" % saw), rc, out))

    after = dirty_set()
    md5_after = md5_set()
    restore_ok = after == baseline and md5_after == md5_before
    detail = "byte-identical" if restore_ok else "tree dirty: %s; md5 drift: %s" % (after, {k: (md5_before[k], md5_after[k]) for k in md5_before if md5_before[k] != md5_after[k]})
    rows.append(("restore", "PASS(tree %s)" % detail if restore_ok else "FAIL(%s)" % detail, 0, ""))

    if LOG:
        lines = ["md5 before: %s" % md5_before, "md5 after:  %s" % md5_after]
        lines += ["=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows]
        pathlib.Path(LOG).write_text("\n\n".join(lines))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    red_ok = len([row for row in rows if row[1].startswith("PASS(red")])
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), red_ok, len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())