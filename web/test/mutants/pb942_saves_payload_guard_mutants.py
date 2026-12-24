#!/usr/bin/env python3
"""PB-942 mutant battery - GUARD battery (tests-only, ZERO committed product bytes): pull one piece
out of the save door's payload-integrity contract, and the pin must red.

PB-942's subject is the mutation side of seam (c) - "malformed/corrupt or version-mismatched save
payload refusal" - measured unguarded at bacf7815: NO test in web/test/ plants a row into the
`saves` table (no INSERT/UPDATE INTO saves exists anywhere under web/test/), no node cites
"That saved war cannot be read.", and no battery mutates migrate.mjs at all (pb748 grades the SAME
migration contract at the film door only). The two payload shapes the product does NOT refuse
cleanly (a truthy non-object match crashes openSlotRoom; [] / {} match resumes as a hollow room)
are product gaps reported to the PM with the card - the repair()-no-over-gate precedent of PB-941 -
not mutated here. The pin that grades the seam is
web/test/nodes/pb942_saves_payload_guard.mjs; every anchor below is a string the shipped code
carries, so the mutants mutate product files and restore them byte-for-byte (AC3's md5 proof) - the
COMMIT carries zero product bytes.

Seven mutants, and the arm set each one must red, as measured on this pin:

  M-1 slotfor-payload-guard     slotFor's `!state || !state.match` refuses nothing
                             -> (pb942-slotfor-corrupt-refusal) the unreadable row throws at the
                                seat read instead of being refused;
                                (pb942-slotfor-matchless-refusal) the matchless row is handed back
                                as a readable slot;
                                (pb942-resume-corrupt-refuses-no-room) the resume door throws
                                instead of surfacing the refusal.
  M-2 list-unreadable-skip      listSlots stops skipping unreadable rows
                             -> (pb942-list-skips-unreadable-row) the menu read throws on the
                                unreadable row instead of listing around it.
  M-3 warof-corrupt-copy-branch warOf stops treating an unreadable copy as a waiting seat
                             -> (pb942-two-human-corrupt-copy-waits) the two-human war answers
                                "not the same moment" instead of waiting on the seat.
  M-4 migration-scale-off       migrateMatch stops scaling markerless purses
                             -> (pb942-legacy-cash-scales-once) the legacy purse resumes unscaled.
  M-5 migration-ship-map-off    migrateMatch stops mapping ship -> cruiser
                             -> (pb942-legacy-ship-becomes-cruiser) the saved ship resumes a ship.
  M-6 migration-scale-always    migrateMatch scales every row on every pass, marked or not
                             -> (pb942-legacy-cash-scales-once) the markerless purse reads back
                                double-scaled (resume scales it, the next store read scales it
                                again - the marker check is what makes the load path idempotent);
                                (pb942-marked-never-rescaled) the marked purse resumes rescaled
                                1000x - the pb748 bug's save-door twin.
  M-7 same-moment-always-true   warOf's same-moment comparison always says true
                             -> (pb942-two-human-corrupt-copy-waits) the waiting-seat refusal is
                                replaced by the first-claim-wait handshake;
                                (pb942-two-human-matchless-copy-differs) the different-moment
                                refusal is replaced by the first-claim-wait handshake.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb942_saves_payload_guard_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb942_saves_payload_guard_mutants", env_prefix="PB942")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb942_saves_payload_guard.mjs"

SLOTS = "web/server/slots.mjs"
MIGRATE = "web/server/migrate.mjs"

# M-1 - slotFor's payload guard (unique: the "cannot be read" line exists once; listSlots'
# parseState line differs in indentation and in its `continue` body).
# PB-946 (re-anchored, test-visible only): the truthiness guard this mutant pulled out of slotFor was
# replaced by readableSaveState(state). The mutant's INTENT is unchanged - slotFor stops refusing a row
# it cannot read - so it now pulls the new call out instead of the old sentence.
SLOTFOR_ANCHOR = (
    "  const state = parseState(row.state);\n"
    "  if (!readableSaveState(state)) return { error: \"That saved war cannot be read.\" };\n"
)
SLOTFOR_MUTANT = (
    "  const state = parseState(row.state);\n"
    "  if (false) return { error: \"That saved war cannot be read.\" }; // PB-942 M-1\n"
)

# M-2 - listSlots' unreadable-row skip (unique: 4-space indent, `continue` body; slotFor's
# parseState line is 2-space and carries the cannot-be-read guard).
# PB-946 (re-anchored, test-visible only): listSlots' skip is now the same readableSaveState gate the
# resume door uses, so the mutant pulls THAT skip (its intent: the menu stops dropping unreadable rows).
LIST_ANCHOR = (
    "    const state = parseState(row.state);\n"
    "    if (!readableSaveState(state)) continue;\n"
)
LIST_MUTANT = (
    "    const state = parseState(row.state);\n"
    "    if (false) continue; // PB-942 M-2\n"
)

# M-3 - warOf's unreadable-copy branch (unique: the waiting-seat push exists once).
WAROF_ANCHOR = (
    "    const copyState = copy ? parseState(copy.state) : null;\n"
    "    if (!copyState) {\n"
    "      waitingOn.push(localName(seat.username));\n"
    "      continue;\n"
    "    }\n"
)
WAROF_MUTANT = (
    "    const copyState = copy ? parseState(copy.state) : null;\n"
    "    if (false) { // PB-942 M-3\n"
    "      waitingOn.push(localName(seat.username));\n"
    "      continue;\n"
    "    }\n"
)

# M-4 - the money migration's marker check, off (unique line in migrate.mjs).
SCALE_ANCHOR = "  if (match.moneyUnit !== \"millions\") {\n"
SCALE_OFF_MUTANT = "  if (false) { // PB-942 M-4\n"
# M-6 - the money migration's marker check, always (the pb748 bug's shape at the save door).
SCALE_ALWAYS_MUTANT = "  if (true) { // PB-942 M-6\n"

# M-5 - the ship -> cruiser mapping (unique: the piece line; compatUnitKind's return is another
# file's line and a different string).
SHIP_ANCHOR = "    if (piece && piece.kind === \"ship\") piece.kind = \"cruiser\";\n"
SHIP_MUTANT = "    if (false) piece.kind = \"cruiser\"; // PB-942 M-5\n"

# M-7 - the same-moment comparison (unique line in warOf).
SAME_ANCHOR = "  const sameMoment = keys.length === seats.length && keys.every((key) => key === keys[0]);\n"
SAME_MUTANT = "  const sameMoment = true; // PB-942 M-7\n"

MUTANTS = [
    ("M-1-slotfor-payload-guard", SLOTS, SLOTFOR_ANCHOR, SLOTFOR_MUTANT,
     ["pb942-slotfor-corrupt-refusal", "pb942-slotfor-matchless-refusal",
      "pb942-resume-corrupt-refuses-no-room"]),
    ("M-2-list-unreadable-skip", SLOTS, LIST_ANCHOR, LIST_MUTANT,
     ["pb942-list-skips-unreadable-row"]),
    ("M-3-warof-corrupt-copy-branch", SLOTS, WAROF_ANCHOR, WAROF_MUTANT,
     ["pb942-two-human-corrupt-copy-waits"]),
    ("M-4-migration-scale-off", MIGRATE, SCALE_ANCHOR, SCALE_OFF_MUTANT,
     ["pb942-legacy-cash-scales-once"]),
    ("M-5-migration-ship-map-off", MIGRATE, SHIP_ANCHOR, SHIP_MUTANT,
     ["pb942-legacy-ship-becomes-cruiser"]),
    ("M-6-migration-scale-always", MIGRATE, SCALE_ANCHOR, SCALE_ALWAYS_MUTANT,
     ["pb942-legacy-cash-scales-once", "pb942-marked-never-rescaled"]),
    ("M-7-same-moment-always-true", SLOTS, SAME_ANCHOR, SAME_MUTANT,
     ["pb942-two-human-corrupt-copy-waits", "pb942-two-human-matchless-copy-differs"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb942_saves_payload_guard.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb942-[a-z0-9-]+)\)", out)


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
    print("\nPB942_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())