#!/usr/bin/env python3
"""PB-945 mutant battery - GUARD battery for the post-game repair over-gate: pull the one piece
out of the repair door's contract, and the pin must red.

PB-945's subject is the mutation side of the end-of-game contract on the RESIGNED match (Manual
p.32, Options Menu -> War Status: "ask for a cease-fire, or to resign... or the war continues" -
PB-987 erratum, was p.34 = Game Functions/Macros/I-O, Frodo #19436): a resignation ends the war;
that the ended match takes no further orders is the PORT's contract, not a manual sentence (the
manual carries no per-command refusal table); docs/re/ENDGAME.md:
the end shuts the command surface, 0xe296 = 1, 12452-12470). repair() (move.mjs:915) is the sibling
of entrench() (move.mjs:885), which has always carried `if (match.over)`. Until PB-945 repair() had
NO over-gate at all, so a finished war still accepted a repair: the unit's `repairing` state was set
and a repair event was emitted on a dead board. PB-941's verify-first survey (#18775) caught the gap
and reported it to the PM rather than pin a defect on a tests-only card; the PM filed it as PB-945
(kind: fix). This card adds the over-gate; the battery proves the gate is load-bearing.

The pin that grades the seam is web/test/nodes/pb945_repair_over_gate.mjs; the anchor below is a
string the shipped (fixed) code carries, so the mutant mutates the product file and restores it
byte-for-byte (AC3's md5 proof). Unlike the tests-only PB-941/PB-942 batteries, the COMMIT for this
card carries one product line (the over-gate in repair()); the battery mutates THAT line and puts it
back, so the committed fix is byte-identical before and after.

One mutant, and the arm set it must red, as measured on this pin:

  M-1 repair-over-gate   repair()'s `if (match.over)` refuses nothing
                         -> (pb945-repair-over-door): the repair reaches the piece/site checks and,
                            the aimed unit standing on a friendly city, really repairs - the state is
                            set, ok comes back, a repair event is emitted - instead of the match-over
                            line. The arm reds by name.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb945_repair_over_gate_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore. The pin drives the lobby
in-process against a throwaway OPENCHQ_WEB_DATA (the pin points it at its own temp dir before the
server modules are imported - db.mjs resolves it at import); no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb945_repair_over_gate_mutants", env_prefix="PB945")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb945_repair_over_gate.mjs"

# M-1 - the repair door's over-gate (unique: the repair signature is contiguous with it; the
# identical "The match is over." line in entrench and answerCeasefire is NOT matched because this
# anchor starts at repair's export line, and the no-match line that follows it names repair's own
# "There is no match." guard).
REPAIR_ANCHOR = (
    "export function repair(match, side, pieceId) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"There is no match.\" };\n"
    "  if (match.over) return { error: \"The match is over.\" };\n"
)
REPAIR_MUTANT = (
    "export function repair(match, side, pieceId) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"There is no match.\" };\n"
    "  if (false) return { error: \"The match is over.\" }; // PB-945 M-1\n"
)

MUTANTS = [
    ("M-1-repair-over-gate", "web/server/move.mjs", REPAIR_ANCHOR, REPAIR_MUTANT,
     ["pb945-repair-over-door"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb945_repair_over_gate.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb945-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB945_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())