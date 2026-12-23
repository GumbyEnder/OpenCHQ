#!/usr/bin/env python3
"""PB-928 mutant battery - GUARD battery (tests-only, ZERO committed product bytes): pull one
piece out of the end-of-game terminal lock, and the pin must red.

PB-928's subject is the mutation side of the end-of-game contract (Manual p.30: a resignation sets
winner, disables further actions, and persists across a reload), measured unguarded at a14a5b0:
the product doors that refuse a mutation once `winner` is set - economy.buy's over-gate
(economy.mjs:328) and useTool's over-gate (late.mjs:647, the single door every tool passes) - had
no pin and no mutant in the FALSE-ACCEPT direction (pb582 M-2 grades the opposite defect: a gate
that refuses a LIVE match), and no pin graded the ROOM row's reload persistence of the terminal
fields (PB-248 pinned the FILM packer's three end fields; the room row's `...rest` spread that
carries them was ungraded). The pin that grades the seam is
web/test/nodes/pb928_resign_terminal_lock_reload.mjs; every anchor below is a string the shipped
code carries, so the mutants mutate product files and restore them byte-for-byte (AC3's md5
proof) - the COMMIT carries zero product bytes.

Four mutants, and the arm set each one must red, as measured on this pin:

  M-1 buy-over-gate          economy.buy's `if (match.over)` refuses nothing
                             -> (pb928-buy-over-door) + (pb928-reload-refusals): the wire door and
                                the reloaded module door both accept; the tool door is untouched.
  M-2 tool-over-gate         useTool's `if (match.over)` refuses nothing
                             -> (pb928-aid-over-door) + (pb928-reload-refusals): aid reaches the
                                tool's body; the buy door is untouched.
  M-3 pack-drop-over         rooms.packMatch drops `over` from the saved row
                             -> (pb928-reload-terminal) + (pb928-reload-refusals): the reloaded
                                match comes back not-over; the live doors are untouched.
  M-4 pack-drop-winner       rooms.packMatch drops `winner` from the saved row
                             -> (pb928-reload-terminal) only: the field is gone but every door
                                still reads over=true, so the refusals hold.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb928_resign_terminal_lock_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb928_resign_terminal_lock_mutants", env_prefix="PB928")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb928_resign_terminal_lock_reload.mjs"

# M-1 - the purchase door's over-gate, stated exactly as economy.mjs carries it (unique: the
# seat lines above are contiguous with it; pb582's proven anchor, same three lines).
BUY_ANCHOR = (
    "  const seat = seatOf(match, side);\n"
    "  if (!seat) return { error: `Unknown side: ${side}.` };\n"
    "  if (match.over) return { error: \"The match is over.\" };\n"
)
BUY_MUTANT = (
    "  const seat = seatOf(match, side);\n"
    "  if (!seat) return { error: `Unknown side: ${side}.` };\n"
    "  if (false) return { error: \"The match is over.\" }; // PB-928 M-1\n"
)

# M-2 - the tool door's over-gate (unique: the useTool signature above is contiguous with it;
# the identical over-line in answerCeasefire is NOT matched because this anchor starts at the
# export line).
TOOL_ANCHOR = (
    "export function useTool(match, side, tool, target) {\n"
    "  if (!match) return { error: \"There is no match.\" };\n"
    "  if (match.over) return { error: \"The match is over.\" };\n"
)
TOOL_MUTANT = (
    "export function useTool(match, side, tool, target) {\n"
    "  if (!match) return { error: \"There is no match.\" };\n"
    "  if (false) return { error: \"The match is over.\" }; // PB-928 M-2\n"
)

# M-3 / M-4 - the room row's terminal fields (unique: packMatch's spread is the only
# `return { ...rest, siteIds` block in rooms.mjs; unpackMatch's rebuild does not match).
PACK_ANCHOR = "  return {\n    ...rest,\n    siteIds,\n"
PACK_DROP_OVER = "  delete rest.over; // PB-928 M-3\n  return {\n    ...rest,\n    siteIds,\n"
PACK_DROP_WINNER = "  delete rest.winner; // PB-928 M-4\n  return {\n    ...rest,\n    siteIds,\n"

MUTANTS = [
    ("M-1-buy-over-gate", "web/server/economy.mjs", BUY_ANCHOR, BUY_MUTANT,
     ["pb928-buy-over-door", "pb928-reload-refusals"]),
    ("M-2-tool-over-gate", "web/server/late.mjs", TOOL_ANCHOR, TOOL_MUTANT,
     ["pb928-aid-over-door", "pb928-reload-refusals"]),
    ("M-3-pack-drop-over", "web/server/rooms.mjs", PACK_ANCHOR, PACK_DROP_OVER,
     ["pb928-reload-terminal", "pb928-reload-refusals"]),
    ("M-4-pack-drop-winner", "web/server/rooms.mjs", PACK_ANCHOR, PACK_DROP_WINNER,
     ["pb928-reload-terminal"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb928_resign_terminal_lock_reload.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb928-[a-z0-9-]+)\)", out)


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
    print("\nPB928_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())