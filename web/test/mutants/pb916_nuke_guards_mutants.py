#!/usr/bin/env python3
"""PB-916 mutant battery - mutation-prove the early nuke guards (pb156 + pb230).

Subject nodes - both pinned here for the first time (PB-916 AC1 verify-first: no existing
battery pins either node, and no existing battery mutates a line this battery mutates):
  web/test/nodes/pb156_nuke.mjs         three-nuke lead, warning threshold
  web/test/nodes/pb230_nuke_strike.mjs  refusal sentences, kill-zone geometry, wasteland, attrition

Existing batteries on the same product files grade OTHER pins on OTHER anchors:
  pb376  site leveling / attrition floor / c-switch / page overlay   (pin _only.mjs)
  pb514  shieldedCapital metric                                      (pin pb514_missile_shield.mjs)
  pb516  refusal ORDER home-before-shield-before-lead                (pin pb516_refusal_order.mjs)
  pb534  peace interaction around the strike call                    (pin pb534_peacetime_nuke.mjs)
  pb537  inDisc predicate / cosmetic flash                           (pin pb537_nuke_disc / _flash)
  pb564  income 5n gate boundaries                                   (pin pb564 witness driver)
pb537 grades the disc PREDICATE inside blast.mjs; M-6 below grades pb230's own call-site shape
plumbing in nukestrike.mjs - a different file, a different line, a different pin. No overlap.

Rows (each mutant is restored byte-for-byte; md5 of the product file is printed per row):
  clean-pb156 / clean-pb230   untouched tree: green, ONE_CTX_OK
  M-1-lead-gate-loose    late.mjs nukeStatus: `edge >= lead` -> `edge >= lead + 1`
                         -> pb156 red "a fourth launch went out with the other side on zero"
  M-2-warning-late       late.mjs: `detonated >= warnFrom()` -> `warnFrom() + 1`
                         -> pb156 red "the fifth detonation raised no warning"
  M-3-radius-guess       nukestrike.mjs killRadius: a lost key answers null -> guesses 3
                         -> pb230 red "a missing nuke radius answers null"
  M-4-wasteland-silent   nukestrike.mjs nukeStrike paints no wasteland at all
                         -> pb230 red "the threshold-10 blast painted out to 3 rows"
                         (the overlay arm is the first reader of match.wasteland)
  M-5-attrition-blind    nukestrike.mjs wastelandTerrain's set lookup stops answering
                         -> pb230 red "the attrition lookup reads the painted cell as wasteland"
                         (the extracted 1986 board carries zero natural wasteland cells, so the
                          board-terrain fallback can never read "wasteland" - deterministic)
  M-6-geometry-square    nukestrike.mjs blastHits call: shape "disc" -> "square" radius 2
                         -> pb230 red "a threshold-10 blast kills d^2 9 and spares d^2 10"

Usage:  python3 web/test/mutants/pb916_nuke_guards_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.

OPENCHQ_DATA must name the real extract: pb230 scans the 1986 board and SKIPS without it, and a
skipped node is not a green control - the battery fails loudly when the extract is missing.
Throwaway OPENCHQ_WEB_DATA: every node run gets a fresh temp store dir that is removed after, so
the real account database is never opened. (The nodes build their matches in memory; openMatch
touches no database - this is belt and braces, per the PB-908 runner convention.)
"""
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

BATTERY = "pb916_nuke_guards_mutants"
WT, LOG = battery(BATTERY, env_prefix="PB916")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
NODE_156 = "pb156_nuke.mjs"
NODE_230 = "pb230_nuke_strike.mjs"
LATE = "web/server/late.mjs"
STRIKE = "web/server/nukestrike.mjs"

# The extract the gate suite grades against; the battery refuses to guess silently.
DATA_DEFAULT = "/mnt/nas/projects/Command HQ/modern/extracted"

LEAD_OLD = "  if (edge >= lead) {"
LEAD_NEW = "  if (edge >= lead + 1) { // MUTANT M-1: the lead gate lets a fourth launch through"
WARN_OLD = "    if (detonated >= warnFrom()) {"
WARN_NEW = "    if (detonated >= warnFrom() + 1) { // MUTANT M-2: the warning waits one detonation longer"
RADIUS_OLD = ("  const value = Number((rules().nukes || {}).killRadius);\n"
              "  return Number.isInteger(value) && value >= 1 ? value : null;")
RADIUS_NEW = ("  const value = Number((rules().nukes || {}).killRadius);\n"
              "  return Number.isInteger(value) && value >= 1 ? value : 3; // MUTANT M-3: a lost key guesses the manual's count")
PAINT_OLD = "  const painted = addWasteland(match, wastelandCells(match, at, dist2));"
PAINT_NEW = "  const painted = addWasteland(match, []); // MUTANT M-4: the blast leaves no ground behind"
LOOKUP_OLD = ('  return (piece) => (set.has(wrapX(piece.x) + "," + Number(piece.y))\n'
              '    ? "wasteland"\n'
              '    : terrainName(piece.x, piece.y));')
LOOKUP_NEW = ('  return (piece) => (false && set.has(wrapX(piece.x) + "," + Number(piece.y)) // MUTANT M-5: the lookup stops reading the paint\n'
              '    ? "wasteland"\n'
              '    : terrainName(piece.x, piece.y));')
HITS_OLD = '  const hits = blastHits(match.pieces, at, { shape: "disc", dist2 });'
HITS_NEW = '  const hits = blastHits(match.pieces, at, { shape: "square", radius: 2 }); // MUTANT M-6: the old square is back'

# (name, product file, old anchor, new text, expected red label, pinned node)
MUTANTS = [
    ("M-1-lead-gate-loose", LATE, LEAD_OLD, LEAD_NEW,
     "a fourth launch went out with the other side on zero", NODE_156),
    ("M-2-warning-late", LATE, WARN_OLD, WARN_NEW,
     "the fifth detonation raised no warning", NODE_156),
    ("M-3-radius-guess", STRIKE, RADIUS_OLD, RADIUS_NEW,
     "a missing nuke radius answers null", NODE_230),
    ("M-4-wasteland-silent", STRIKE, PAINT_OLD, PAINT_NEW,
     "the threshold-10 blast painted out to 3 rows", NODE_230),
    ("M-5-attrition-blind", STRIKE, LOOKUP_OLD, LOOKUP_NEW,
     "the attrition lookup reads the painted cell as wasteland", NODE_230),
    ("M-6-geometry-square", STRIKE, HITS_OLD, HITS_NEW,
     "a threshold-10 blast kills d^2 9 and spares d^2 10", NODE_230),
]


def run_node(node_file):
    """One node run on a throwaway store dir; returns (rc, stdout+stderr)."""
    web_data = tempfile.mkdtemp(prefix="pb916-webdata-")
    try:
        env = dict(os.environ)
        env["OPENCHQ_WEB_DATA"] = web_data
        proc = subprocess.run(
            ["node", RUNNER, str(ROOT_DIR), node_file], cwd=str(ROOT_DIR),
            env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
        )
        return proc.returncode, proc.stdout
    finally:
        shutil.rmtree(web_data, ignore_errors=True)


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    data = os.environ.get("OPENCHQ_DATA") or DATA_DEFAULT
    if not pathlib.Path(data, "exe").exists():
        print("OPENCHQ_DATA=%s does not name the extract; pb230 would skip and the control "
              "row is not a real green." % data)
        return 1
    os.environ.setdefault("OPENCHQ_DATA", data)
    print("OPENCHQ_DATA=%s" % data)

    # PB-803: no row may edit the node it grades. Rows carry the PRODUCT file in row[1].
    refuse_self_mutation(BATTERY, [NODE_156, NODE_230], MUTANTS)

    baseline = dirty_set()
    rows = []

    for node in (NODE_156, NODE_230):
        rc, out = run_node(node)
        ok = rc == 0 and "ONE_CTX_OK" in out
        rows.append(("clean-" + node.split(".")[0], "PASS" if ok else "FAIL(rc=%s)" % rc, out))
    if any(not verdict.startswith("PASS") for _, verdict, _ in rows):
        for name, verdict, body in rows:
            print("%-24s %s" % (name, verdict))
        print("\nPB916_MUTANTS FAIL - a clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, expect, node in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            rc, out = run_node(node)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        verdict_line = "%s md5 before=%s mutated=%s after=%s rc=%s" % (
            rel, before, mutated_md5, after, rc)
        if rc != 0 and expect in out and restored and before == after and not drift:
            verdict = "PASS(red: " + expect + ") | " + verdict_line
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif expect not in out:
                reasons.append("red, but not on the named arm")
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + verdict_line
        rows.append((name, verdict, out))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-24s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB916_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())