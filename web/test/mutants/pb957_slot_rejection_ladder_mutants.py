#!/usr/bin/env python3
"""PB-957 mutant battery - the slot refusal ladder, one rung at a time.

Subject: web/test/nodes/pb957_slot_rejection_ladder.mjs, driven through web/test/run-one-node.mjs
in the worktree under test. The pin is disk-backed (throwaway OPENCHQ_WEB_DATA, pb872/pb915
pattern); no HTTP, no RNG asserted.

The clean row runs the pin on the untouched tree (must be green). Each mutant kills one rung of
slotFor's ladder (slots.mjs:295-307), reorders ownership below readability, kills the resume
door's propagation (lobby.mjs:1689) or kills the parse (:132), and the declared arm set is the
exact set the pin's collected failures name - a mutant that reds an undeclared arm fails too
("also red"), and one that misses a declared arm fails ("no arm for").

Rows:
  clean                                the untouched tree: green
  M-1 gone-rung-dead                   slotFor loses "!row"                     -> (pb957-gone)
                                       (the hazard: an unknown id reaches row.username - a crash
                                       where a sentence belongs)
  M-2 unreadable-rung-dead             slotFor loses "!state || !state.match"   -> (pb957-corrupt-json) +
                                       (pb957-corrupt-shape)
                                       (a corrupt state reaches the resume door instead of a sentence)
  M-3 choose-rung-dead                 slotFor loses "!id"                      -> (pb957-choose)
                                       (an empty pick reads as a vanished slot)
  M-4 readability-before-ownership     slotFor answers parse/readability before ownership
                                                                         -> (pb957-order)
                                       (a foreign probe of a corrupt slot reads the slot's damage)
  M-5 resume-door-dead                 resumeSlotOp stops returning the error found
                                       (lobby.mjs:1689)                        -> (pb957-gone) +
                                       (pb957-corrupt-json) + (pb957-corrupt-shape) + (pb957-choose)
                                       (every refusal crashes past the door; the healthy slot and
                                       the slotFor-only order arm stay green - the set is graded)
  M-6 parse-never-answers              parseState always returns null          -> (pb957-healthy)
                                       (every slot, healthy included, becomes "cannot be read";
                                       the refusal arms still get their sentence)

GROUND (the fact these rows grade): the ladder is the port's own slot contract - slots.mjs's
header and Manual p.16 / p.36-37 l.1142-1150 as that header cites them. The refusal WORDS are
port prose; the original's handling of a missing or corrupt save is not in the RE corpus and no
row claims anything about it. The pin carries no marker mark of either kind (the ledger scanner
counts the two uppercase spellings, and a markless pin must not emit them), like pb205,
pb872, pb915 and pb910 (every slot guard on the tree).

Usage:  python3 web/test/mutants/pb957_slot_rejection_ladder_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The runner owns a pid-scoped OPENCHQ_WEB_DATA when
the caller sets none (run-one-node.mjs, PB-908); the pin binds its own throwaway root.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb957_slot_rejection_ladder_mutants", env_prefix="PB957")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb957_slot_rejection_ladder.mjs"
PIN_FILE = "pb957_slot_rejection_ladder.mjs"  # run-one-node.mjs takes the bare name under web/test/nodes/
SLOTS = "web/server/slots.mjs"
LOBBY = "web/server/lobby.mjs"

# The four rungs and the parse (slots.mjs) and the resume door's propagation (lobby.mjs) - each
# anchor occurs exactly once in its file (verified at f4269a4e).
ID_ANCHOR = '  if (!id) return { error: "Choose a saved war." };'
GONE_ANCHOR = '  if (!row) return { error: "That saved war is gone." };'
READ_ANCHOR = '  if (!state || !state.match) return { error: "That saved war cannot be read." };'
ORDER_ANCHOR = ('  if (String(row.username) !== String(username)) return { error: "That saved war belongs to another player." };\n'
                '  const state = parseState(row.state);\n'
                '  if (!state || !state.match) return { error: "That saved war cannot be read." };')
PARSE_ANCHOR = '    return state && typeof state === "object" ? state : null;'
RESUME_ANCHOR = ('    const found = slotFor(username, id);\n'
                 '    if (found.error) return found;\n'
                 '    const { row, state } = found;')

MUTANTS = [
    ("M-1 gone-rung-dead", SLOTS, GONE_ANCHOR,
     '  // PB-957 M-1: the gone rung is dead',
     ["pb957-gone"]),
    ("M-2 unreadable-rung-dead", SLOTS, READ_ANCHOR,
     '  // PB-957 M-2: the unreadable rung is dead',
     ["pb957-corrupt-json", "pb957-corrupt-shape"]),
    ("M-3 choose-rung-dead", SLOTS, ID_ANCHOR,
     '  // PB-957 M-3: the choose rung is dead',
     ["pb957-choose"]),
    ("M-4 readability-before-ownership", SLOTS, ORDER_ANCHOR,
     '  const state = parseState(row.state); // PB-957 M-4: readability answers first\n'
     '  if (!state || !state.match) return { error: "That saved war cannot be read." };\n'
     '  if (String(row.username) !== String(username)) return { error: "That saved war belongs to another player." };',
     ["pb957-order"]),
    ("M-5 resume-door-dead", LOBBY, RESUME_ANCHOR,
     '    const found = slotFor(username, id);\n'
     '    // PB-957 M-5: the resume door forgets the ladder\n'
     '    const { row, state } = found;',
     ["pb957-gone", "pb957-corrupt-json", "pb957-corrupt-shape", "pb957-choose"]),
    ("M-6 parse-never-answers", SLOTS, PARSE_ANCHOR,
     '    return null; // PB-957 M-6: the parse never answers',
     ["pb957-healthy"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", str(ROOT_DIR), PIN_FILE],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb957-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_pin()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((PIN + " -clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)
        for name, verdict, code, body in rows:
            print("%-46s %s" % (name, verdict))
        return 1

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
    print("\nPB957_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())