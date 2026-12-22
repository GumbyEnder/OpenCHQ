#!/usr/bin/env python3
"""PB-815 mutant battery - the -1 latch arm is dead on the bytes, and the pin must say so.

Subject: web/test/nodes/pb815_site_latch.mjs, driven through web/test/run-one-node.mjs. No HTTP, no
lobby, no board - the node grades FUN_107e_0fa4's return value (siteThreat) and the list 0bd6 reads
(threatenedSites) on hand-built matches.

Rows:
  clean                      untouched tree: green, ONE_CTX_OK
  M-1-dead-limb-live         the 0fa4 1385-1388 FIRST limb is restored as if 13aa were a byte test:
                             an own site under class 3 with no own piece standing on it scores -1.
                             On the original this limb cannot fire - 13aa compares the ZERO-EXTENDED
                             WHOLE 0x1102 byte with 3 and 13a1 has already required
                             (byte & 0xc0) == 0xe942, so the byte is >= 0x40 - which is why PB-815
                             read and pinned it instead of porting it.
                                                                    -> PB815-calm-capital
  M-2-calm-board-lists       threatenedSites() admits a score of 0, so a calm board lists every own
                             site and 0bd6's loop would have a candidate the original cannot have
                             (the gate is `0xea6e < 0`, decompiled.c 1178/1190)
                                                                    -> PB815-quiet-board

Usage:  python3 web/test/mutants/pb815_site_latch_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb815_site_latch_mutants", env_prefix="PB815")

NODE_FILE = "pb815_site_latch.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

# PB-887 re-anchor: siteThreat was rewritten (siteShortlist/pairSum/SCORE_CLAMP), so the old
# limit/score head is gone. The dead limb is re-inserted at the top of the live function, before
# the shortlist - the same position the old mutant used. Intent and named arm unchanged; measured
# red at PB815-calm-capital ("an own capital with nothing near it scored -1, not 0").
SCORE_HEAD = """export function siteThreat(match, site, side) {
  const rows = siteShortlist(match, site, side);
"""
SCORE_WITH_LIMB = """export function siteThreat(match, site, side) {
  // MUTANT M-1: the 0fa4 1385 FIRST limb, restored as if 13aa were a byte test
  if (site.owner === side && Number(site.type) < 3 && !(match.pieces || []).some((piece) => piece
    && piece.side === side && Number(piece.x) === Number(site.x) && Number(piece.y) === Number(site.y))) {
    return -1;
  }
  const rows = siteShortlist(match, site, side);
"""

THREAT_HEAD = """    const threat = siteThreat(match, site, side);
    if (threat < 0) out.push({ site, threat });"""
THREAT_CALM = """    const threat = siteThreat(match, site, side);
    if (threat <= 0) out.push({ site, threat }); // MUTANT M-2: a calm board lists every own site"""

MUTANTS = [
    ("M-1-dead-limb-live", BOT, SCORE_HEAD, SCORE_WITH_LIMB, "PB815-calm-capital"),
    ("M-2-calm-board-lists", BOT, THREAT_HEAD, THREAT_CALM, "PB815-quiet-board"),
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


def main():
    refuse_self_mutation("pb815_site_latch_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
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
    restore_ok = after == baseline
    rows.append(("restore", "PASS(tree byte-identical)" if restore_ok else "FAIL(tree dirty: %s)" % after, 0, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join("=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows))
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
