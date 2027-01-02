#!/usr/bin/env python3
"""PB-1100 mutant battery - the resumed-save slot round characterization guard.

PB-1100's subject is what a named save slot holds after it is resumed and played on. At base
fa807c4 the `saves` row is written by exactly one function - slots.mjs saveSlot() (INSERT for a
new name, UPDATE for an explicit overwrite), whose only caller is lobby.mjs saveSlotOp behind
POST /api/slots. Resume reads the row read-only (slotFor -> roomFromSlot builds a NEW room and
writes the `rooms` store, never `saves`), the round tick writes only the `rooms` store, and Quit
deletes the room row. pb1100_resume_slot.mjs pins that measured behavior over the served
HTTP/WS surface - save at round N, Quit, resume, play to N+k, Quit, re-open the list, resume
again, play on, re-save - grading arms A-G (see the pin header). This battery injects the two
slot writes the card names and grades the exact arm set each mutation reddens. The committed
diff stays tests-only: the product file is mutated at runtime and restored byte-for-byte, with
its md5 printed before/mutated/after on every row.

Card of record: /mnt/nas/Obsidian Vaults/Main Vault/01_Projects/OpenCHQ/Dev Tasks/
PB-1100 Resumed-save slot round characterization guard.md (PM #21270), AC3: "at least one
mutant (e.g. a slot write on resume or on round tick) goes red by name; removed returns green."

Rows (standalone AND in-suite red on the declared set - the pin is served, so both legs run the
same HTTP/WS flow against the mutated tree):
  M-1-slot-write-on-round-tick
      lobby.mjs tick loop, right after `const result = tickMatch(room.match);
      room.match = result.match;` - a resumed room (room.resumedFrom set) re-saves its slot
      under the slot's own name on every round tick.
      -> RED on exactly {C, E, F} (measured): the slot row moves during play (C: the row is no
         longer identical after reaching N+k), the Resume list then shows the played-on moment
         (E: round N+k, not N), and the resume-again restores the played-on moment (F: the
         served and stored rounds are N+k, not N). Arms A/B/D/G hold: the save baseline is
         written before any resumed-room tick, resume itself writes nothing (the tick write
         happens after the pin has already read P2), Quit writes nothing (the row is stable
         between the two reads that bracket it), and the overwrite still moves the row to the
         current round.
  M-2-slot-write-on-resume
      lobby.mjs openSlotRoom, right after `saveRoom(room);` - the resumed room re-saves its
      slot under the slot's own name with the overwrite flag.
      -> RED on exactly {B} (measured): the row's saved_at and war_id move at resume (the slot
         is re-seated under the NEW room's war identity), so the row is no longer byte-identical
         after Quit+resume. Arms A/C/D/E/F/G hold: the rewrite carries the SAME round, purse and
         piece count (the resumed room is the saved moment), the tick writes nothing afterwards
         (C/D bracket the post-resume row), the list summary and the restored room still show
         the saved moment (E/F), and the overwrite still works (G).

Both anchors occur exactly once at base fa807c4 (verified before writing these rows:
`const result = tickMatch(room.match);` x1 at lobby.mjs:2980; `function openSlotRoom(row, state) {`
x1 at lobby.mjs:1670). The mutated lines use only names lobby.mjs already imports
(humanSeatsOf, saveSlot, slotFor), so a mutant compiles and the leg grades the slot write
itself, not a crash.

Pins:   pb1100_resume_slot.mjs
  standalone: node web/test/nodes/_only.mjs pb1100_resume_slot.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb1100_resume_slot.mjs node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1100_resume_slot_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the edited file's md5 before==after printed on its own line.
The legs clear OPENCHQ_DATA/OPENCHQ_EXTRACT (pb1012 shape): the pin grades the served flow on
the bundled world grid, which agrees with the extract on every structural fact the pin reads
(round N, purse, piece count are RELATIVE equalities, never absolute world values), and the
real account database is never opened. The gate-suite leg (AC4) runs the same pin with the
extract present and must stay green there too.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1100_resume_slot_mutants", env_prefix="PB1100")

PINS = ["pb1100_resume_slot.mjs"]
SUBJECT_REL = "web/server/lobby.mjs"

TICK_ANCHOR = """      const result = tickMatch(room.match);
      room.match = result.match;"""

TICK_MUTANT = TICK_ANCHOR + """
      // PB-1100 M-1 mutant: a slot write on the round tick of a resumed room.
      if (room.resumedFrom) {
        const humans = humanSeatsOf(room.seats);
        if (humans.length) {
          const mine = humans[0];
          const found = slotFor(mine.username, room.resumedFrom);
          if (found && found.row) saveSlot({ username: mine.username, name: found.row.name, room, side: mine.side, overwrite: true });
        }
      }"""

RESUME_ANCHOR = """  function openSlotRoom(row, state) {
    const room = roomFromSlot(row, state);
    stampSeats(room);
    if (!room.match.over) openFilm(room);
    rooms.set(room.id, room);
    saveRoom(room);"""

RESUME_MUTANT = RESUME_ANCHOR + """
    // PB-1100 M-2 mutant: a slot write on resume.
    {
      const humans = humanSeatsOf(room.seats);
      if (humans.length) {
        const mine = humans[0];
        saveSlot({ username: mine.username, name: row.name, room, side: mine.side, overwrite: true });
      }
    }"""

# (name, file, old anchor, new text, standalone red arms, in-suite red arms)
MUTANTS = [
    ("M-1-slot-write-on-round-tick", SUBJECT_REL, TICK_ANCHOR, TICK_MUTANT,
     ["C", "E", "F"], ["C", "E", "F"]),
    ("M-2-slot-write-on-resume", SUBJECT_REL, RESUME_ANCHOR, RESUME_MUTANT,
     ["B"], ["B"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA/OPENCHQ_EXTRACT are cleared so the pin grades
    on the bundled world grid and the real account database is never opened. The caller
    controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_EXTRACT", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {}, timeout=300)


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message. The pin joins its red marks with ' | '
    and each mark reads 'A: ...' / 'B: ...' ... 'G: ...'; a guard fail reads 'S0: ...'.
    The driver may prefix the throw with 'node test <name>: ' - strip it, then read each arm
    off its mark label."""
    msg = re.sub(r"^node test [A-Za-z0-9_]+: ", "", msg)
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-G]|S0)\d*:", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    """The arm set of one standalone leg. The pin collects every red mark and throws ONCE with
    them joined, so the first `Error:` line carries the whole set."""
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line
    (em dash). NON-GREEDY: the pin's own marks carry em dashes, so a greedy .* would eat the
    message to the LAST em dash and capture nothing arm-shaped."""
    for m in re.finditer(r"^failed: .*? \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def grade_leg(rc, arms, wanted):
    """True when the leg matches its declared expectation: green (wanted == []) or red on
    exactly the declared arm set."""
    if wanted == []:
        return rc == 0 and not arms
    return rc != 0 and arms == sorted(set(wanted))


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT lobby file,
    # never the pin; refuse_self_mutation confirms the split.
    refuse_self_mutation("pb1100_resume_slot_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    m0_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, s_wanted, i_wanted in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone(PINS[0])
            i_rc, i_out = run_in_suite(PINS[0])
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        s_ok = grade_leg(s_rc, s_arms, s_wanted)
        i_ok = grade_leg(i_rc, i_arms, i_wanted)
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        want_s = " + ".join(s_wanted) if s_wanted else "green"
        want_i = " + ".join(i_wanted) if i_wanted else "green"
        if s_ok and i_ok and restored and before == after and not drift:
            verdict = ("PASS(red %s standalone | in-suite %s) | %s" % (want_s, want_i, md5_line))
        else:
            reasons = []
            if not s_ok:
                reasons.append("standalone not on its arm set (rc=%s arms=%s, wanted %s)"
                               % (s_rc, s_arms, want_s))
            if not i_ok:
                reasons.append("in-suite not on its expectation (rc=%s arms=%s, wanted %s)"
                               % (i_rc, i_arms, want_i))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1100_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-38s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())