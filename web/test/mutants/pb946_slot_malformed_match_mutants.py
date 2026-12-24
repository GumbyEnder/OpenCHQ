#!/usr/bin/env python3
"""PB-946 mutant battery - GUARD battery for the save door's malformed-`match` refusal: pull one gate
out of readableSaveState() and the pin must red.

PB-946's subject (Manual p.33-34, the save/resume doors; docs/re/SAVE_FORMAT.md absent at this SHA,
pb915/pb942 documented the same absence): a planted or half-written `saves` row must land on the
store's existing corruption door - "That saved war cannot be read." - instead of crashing the resume
request or resuming a hollow room. At 98694f2 the door only tested `match` for truthiness, so
`match: "garbage"` threw "Cannot read properties of null (reading 'over')" inside openSlotRoom
(lobby.mjs:1674) and `match: []` / `{}` resumed SUCCESSFULLY as an 84-site room with no pieces and no
sides. Those two shapes were measured by pb942, reported to the PM, and deliberately NOT pinned by
that tests-only card. PB-946 fixes them and this battery proves the gates are load-bearing.

The pin that grades the seam is web/test/nodes/pb946_slot_malformed_match.mjs. Unlike a tests-only
card, the COMMIT carries product lines (slots.mjs: readableSaveState + its two call sites), so each
mutant mutates the shipped file and restores it byte-for-byte (the md5 proof).

Three mutants, one per gate this card adds:

  M-1 pre-fix door     readableSaveState() = Boolean(state.match) - the door as it was
                       -> every malformed shape walks past it again: the crash and the hollow room
                          both return.
  M-2 no board gate    the pieces check removed: a body with no board (or a non-array pieces) is
                       accepted, so [] / {} resume hollow again while the truthy non-objects are
                       still refused by the shape test.
  M-3 no sides gate    the sides check removed: a body with no seats is accepted, while the shape
                       and board gates still refuse the rest.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a substring found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb946_slot_malformed_match_mutants.py [--worktree <path>] [--log <path>]
The pin drives the lobby in-process against a throwaway OPENCHQ_WEB_DATA (it points the env at its own
temp dir before the server modules are imported); no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb946_slot_malformed_match_mutants", env_prefix="PB946")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb946_slot_malformed_match.mjs"

# The gate, as shipped, is the anchor region: the shape test, the board test and the sides test all
# sit between `const packed = state.match;` and the final `return true;`.
GATE_BODY = (
    '  if (!packed || typeof packed !== "object" || Array.isArray(packed)) return false;\n'
    "  if (!Array.isArray(packed.pieces) || packed.pieces.length === 0) return false;\n"
    "  const sides = packed.sides;\n"
    '  if (!sides || typeof sides !== "object" || Array.isArray(sides)) return false;\n'
    "  if (!sides.blue || !sides.red) return false;\n"
    "  return true;\n"
)

MUTANTS = [
    # M-1 - the door as it was before this card: truthiness only.
    ("M-1-prefix-door", "web/server/slots.mjs", GATE_BODY,
     "  return Boolean(packed); // PB-946 M-1\n",
     ["pb946-truthy-non-object", "pb946-empty-collection", "pb946-no-board", "pb946-no-sides",
      "pb946-resume-refuses-no-room", "pb946-menu-drops-unreadable", "pb946-gate-shape"]),
    # M-2 - the board gate pulled: a payload with no pieces array is accepted.
    ("M-2-no-board-gate", "web/server/slots.mjs",
     '  if (!Array.isArray(packed.pieces) || packed.pieces.length === 0) return false;\n',
     "",
     ["pb946-no-board", "pb946-resume-refuses-no-room", "pb946-menu-drops-unreadable"]),
    # M-3 - the sides gate pulled: a payload with no seats is accepted.
    ("M-3-no-sides-gate", "web/server/slots.mjs",
     "  const sides = packed.sides;\n"
     '  if (!sides || typeof sides !== "object" || Array.isArray(sides)) return false;\n'
     "  if (!sides.blue || !sides.red) return false;\n",
     "",
     ["pb946-no-sides", "pb946-resume-refuses-no-room", "pb946-menu-drops-unreadable"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", PIN.split("/")[-1]],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb946-[a-z0-9-]+)\)", out)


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
    print("\nPB946_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
