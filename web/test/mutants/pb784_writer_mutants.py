#!/usr/bin/env python3
"""PB-784 mutant battery - one mutant per writer, one for the ordering, one for each guard.

web/test/nodes/pb784_writers.mjs grades the two writes PB-782's audit lists and the port did not have:
  `194c:02a7` (+ the class seeds at `194c:0274`/:027f)  the ATTACKER's byte at damage time
  `194c:14a2` (FUN_194c_141c)                            an enemy aircraft inside d^2 < 0x191

Mutants:
  M-1-drop-the-attacker-stamp      the writer deleted                     -> (a1) red
  M-2-surface-attacker-reads-6     one class for every attacker          -> (a2) red
  M-3-write-before-the-lines       the stamp moved above the report gate -> (a3) red
  M-4-aircraft-radius-in-half-cells the exe's 0x191 used as cell d^2      -> (b1) red
  M-5-aircraft-stamps-submarines   the `kind != 7` guard removed          -> (b2) red
  M-6-settle-pair-dropped          the attacker writes the byte only     -> (a5) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb784_writer_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb784_writer_mutants", env_prefix="PB784")

NODE = "pb784_writers.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOG_DASH = "web/server/log.mjs"

MUTANTS = [
    # The writer itself. Deleting it is the 15834 section 6 defect put back: a piece that fires keeps a
    # zero activity counter unless it happens to be a reporting submarine.
    (
        "M-1-drop-the-attacker-stamp", LOG_DASH,
        "      stampActivity(attacker, round, attacker.kind === \"submarine\" ? 6 : 1);",
        "      void attacker; // MUTANT M-1",
        "(a1) the surface attacker kept a zero activity counter",
    ),
    # The class seeds `194c:0274` / `:027f`: 1 for every attacker, 6 only for a submarine.
    (
        "M-2-surface-attacker-reads-6", LOG_DASH,
        "      stampActivity(attacker, round, attacker.kind === \"submarine\" ? 6 : 1);",
        "      stampActivity(attacker, round, 6); // MUTANT M-2",
        "(a1) a surface attacker was stamped class 6, not 1",
    ),
    # The ordering the exe guarantees: the gate reads the byte, the write lands below it (`:7121`
    # sits under the emitter branch). A stamp placed inside logLines silences its own round.
    (
        "M-3-write-before-the-lines", LOG_DASH,
        "  const passShots = (Array.isArray(events) ? events : []).filter(",
        "  for (const _s of (Array.isArray(events) ? events : []).filter((e) => e && e.type === \"shot\")) {\n"
        "    const _p = pieceById.get(String(_s.pieceId));\n"
        "    if (_p) stampActivity(_p, turn, _p.kind === \"submarine\" ? 6 : 1); // MUTANT M-3\n"
        "  }\n"
        "  const passShots = (Array.isArray(events) ? events : []).filter(",
        "(a3) the firing round printed 0 sub lines",
    ),
    # The aircraft radius is `0x191` in the exe's HALF-CELL units: 4 * d^2 < 401 cells.
    (
        "M-4-aircraft-radius-in-half-cells", LOG_DASH,
        "export const AIRCRAFT_OVERFLOW_D2 = 100;",
        "export const AIRCRAFT_OVERFLOW_D2 = 401; // MUTANT M-4",
        "(b1) an enemy aircraft at d^2 = 121 stamped the piece",
    ),
    # `(byte[0x906] & 0xf) != 7` is the exe's own guard: a submarine is never stamped by an aircraft.
    (
        "M-5-aircraft-stamps-submarines", LOG_DASH,
        "    if (piece.kind === \"submarine\") continue; // `(byte[0x906] & 0xf) != 7`",
        "    // MUTANT M-5: the submarine guard removed",
        "(b2) a submarine was stamped by the aircraft overflow",
    ),
    # One byte in the exe, two fields in the port: a writer that plants only the activity byte leaves
    # `reportQuiet` and `settleQuiet` disagreeing (frodo 15834 section 2).
    (
        "M-6-settle-pair-dropped", LOG_DASH,
        "      stampActivity(attacker, round, attacker.kind === \"submarine\" ? 6 : 1);\n"
        "      stampActedUpon(attacker, round);",
        "      stampActivity(attacker, round, attacker.kind === \"submarine\" ? 6 : 1); // MUTANT M-6",
        "(a5) the attacker stamp left reportQuiet at",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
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
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))
    print("\nPB784_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
