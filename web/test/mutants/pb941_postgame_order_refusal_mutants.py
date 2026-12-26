#!/usr/bin/env python3
"""PB-941 mutant battery - GUARD battery (tests-only, ZERO committed product bytes): pull one piece
out of the post-game order-refusal contract, and the pin must red.

PB-941's subject is the mutation side of the end-of-game contract on the RESIGNED match (Manual
p.32, Options Menu -> War Status: "ask for a cease-fire, or to resign... or the war continues" -
PB-987 erratum, was p.34 = Game Functions/Macros/I-O, Frodo #19436): a resignation ends the war;
that the ended match takes no further orders is the PORT's contract, not a manual sentence (the
manual carries no per-command refusal table); the card's seam (c) -
"once ended, subsequent buy/move/combat orders are refused and the match state stays frozen"),
measured unguarded at 5ccdc67: the three doors that refuse a finished war - transferPiece's
over-gate (move.mjs:665), entrench's (move.mjs:885) and answerCeasefire's (late.mjs:618) - had no
pin and no mutant. No node in web/test/ asserts "This match is over." / "The match is over." from
transferPiece or entrench (the only node citing either string is pb928, and it grades the buy and
aid doors), and no battery mutates any of the three lines - pb928's own battery records that it
deliberately does NOT match answerCeasefire's over-line. Two doors the survey found but did not
grade: setStartingDestination's over-gate (move.mjs:782) is redundant with planOrder's
(move.mjs:455, graded by pb414), and repair() (move.mjs:915) has NO over-gate at all - a product
gap reported to the PM, not pinable here. The pin that grades the seam is
web/test/nodes/pb941_postgame_order_refusal.mjs; every anchor below is a string the shipped code
carries, so the mutants mutate product files and restore them byte-for-byte (AC3's md5 proof) - the
COMMIT carries zero product bytes.

Three mutants, and the arm set each one must red, as measured on this pin:

  M-1 transfer-over-gate       transferPiece's `if (match.over)` refuses nothing
                             -> (pb941-transfer-over-door): the transfer reaches the same-cell
                                refusal instead of the match-over line; entrench and the cease-fire
                                answer are untouched.
  M-2 entrench-over-gate       entrench's `if (match.over)` refuses nothing
                             -> (pb941-entrench-over-door): the entrench reaches the kind/terrain
                                checks (or digs) instead of the match-over line; the other two
                                doors are untouched.
  M-3 ceasefire-answer-over-gate answerCeasefire's `if (match.over)` refuses nothing
                             -> (pb941-ceasefire-answer-over-door): the answer reaches the
                                pending-offer read and returns "no cease fire on the table" instead
                                of the match-over line; the two move doors are untouched.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb941_postgame_order_refusal_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The pin drives the lobby in-process against a
throwaway OPENCHQ_WEB_DATA (the pin points it at its own temp dir before the server modules are
imported - db.mjs resolves it at import); no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb941_postgame_order_refusal_mutants", env_prefix="PB941")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb941_postgame_order_refusal.mjs"

# M-1 - the transfer door's over-gate (unique: the transferPiece signature is contiguous with it;
# the identical "This match is over." line in planOrder and setStartingDestination is NOT matched
# because this anchor starts at transferPiece's export line).
TRANSFER_ANCHOR = (
    "export function transferPiece(match, side, pieceId, toX, toY) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"No match is running.\" };\n"
    "  if (match.over) return { error: \"This match is over.\" };\n"
)
TRANSFER_MUTANT = (
    "export function transferPiece(match, side, pieceId, toX, toY) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"No match is running.\" };\n"
    "  if (false) return { error: \"This match is over.\" }; // PB-941 M-1\n"
)

# M-2 - the entrench door's over-gate (unique: the entrench signature is contiguous with it; the
# identical "The match is over." line in answerCeasefire is NOT matched because this anchor starts
# at entrench's export line).
ENTRENCH_ANCHOR = (
    "export function entrench(match, side, pieceId) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"There is no match.\" };\n"
    "  if (match.over) return { error: \"The match is over.\" };\n"
)
ENTRENCH_MUTANT = (
    "export function entrench(match, side, pieceId) {\n"
    "  if (!match || !Array.isArray(match.pieces)) return { error: \"There is no match.\" };\n"
    "  if (false) return { error: \"The match is over.\" }; // PB-941 M-2\n"
)

# M-3 - the cease-fire-answer door's over-gate (unique: the answerCeasefire signature is contiguous
# with it; pb928's TOOL_ANCHOR starts at useTool's export, so this line was declined there).
CEASEFIRE_ANCHOR = (
    "export function answerCeasefire(match, side, accept) {\n"
    "  if (!match) return { error: \"There is no match.\" };\n"
    "  if (![\"blue\", \"red\"].includes(side)) return { error: \"Unknown side: \" + side + \".\" };\n"
    "  if (match.over) return { error: \"The match is over.\" };\n"
)
CEASEFIRE_MUTANT = (
    "export function answerCeasefire(match, side, accept) {\n"
    "  if (!match) return { error: \"There is no match.\" };\n"
    "  if (![\"blue\", \"red\"].includes(side)) return { error: \"Unknown side: \" + side + \".\" };\n"
    "  if (false) return { error: \"The match is over.\" }; // PB-941 M-3\n"
)

MUTANTS = [
    ("M-1-transfer-over-gate", "web/server/move.mjs", TRANSFER_ANCHOR, TRANSFER_MUTANT,
     ["pb941-transfer-over-door"]),
    ("M-2-entrench-over-gate", "web/server/move.mjs", ENTRENCH_ANCHOR, ENTRENCH_MUTANT,
     ["pb941-entrench-over-door"]),
    ("M-3-ceasefire-answer-over-gate", "web/server/late.mjs", CEASEFIRE_ANCHOR, CEASEFIRE_MUTANT,
     ["pb941-ceasefire-answer-over-door"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb941_postgame_order_refusal.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb941-[a-z0-9-]+)\)", out)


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
    print("\nPB941_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())