#!/usr/bin/env python3
"""PB-488 mutant battery - the mission draws stand on two seams and one read path.

web/test/nodes/pb488_mission_redact.mjs grades:
  (a) the acting seat keeps roll/roll2 on launch, strike_hit and air_mission_failed, and the shared
      event list (the queue / the film frame) still carries them after the other seat's copy is built;
  (b) the other seat's copy carries NO roll/roll2 and KEEPS localE/localA/nibble, the branch and the
      sentence, on all three shapes;
  (c) the film is read per seat: each participant sees its own draws and not the other's, the stored
      round stays verbatim, the digest does not move, and a non-participant reads nothing;
  (d) the redaction is FIELD-level: the projected list still prints the defender's and the attacker's
      sentences, line-for-line what the unprojected list prints.

Six mutants:
  M-1 helper-is-identity    missionEventsForSeat returns the events untouched        -> (b) AND (c)
  M-2 drop-the-event        the other seat loses the whole event, not just the draws -> (b)+(c)+(d)
  M-3 redact-the-actor      the actor's own payload is redacted as well              -> (a) AND (c)
  M-4 drop-the-odds         the derived odds go with the draws                       -> (b) AND (c)
  M-5 film-unprojected      framesFor hands back the stored frame untouched          -> (c)
  M-6 redact-in-place       the shared record is rewritten instead of copied         -> (a)

M-2 is what (d) exists for: an event-level redaction takes the defender's repelled sentence with it,
and the log beat would go silent rather than say less. M-6 is the queue trap the card names - the
pendingEvents list and the film frame are ONE record for the whole match, so a redaction that edits
it steals the draws from the seat that flew the mission.

"red as required" means rc != 0 AND the output carries EVERY arm listed for that mutant. The clean
tree is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb488_mission_redact_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb488_mission_redact_mutants", env_prefix="PB488")

NODE = "pb488_mission_redact.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"
HISTORY = "web/server/history.mjs"

MUTANTS = [
    (
        "M-1-helper-is-identity", AIR,
        "export function missionEventsForSeat(events, seat) {",
        "export function missionEventsForSeat(events, seat) {\n"
        "  return events || [];  // MUTANT M-1: the redaction never runs",
        ("pb488: (b)", "pb488: (c)"),
    ),
    (
        "M-2-drop-the-event", AIR,
        "  return events.map((event) => {",
        "  return events.filter((event) => !event || event.side === reader"
        " || !MISSION_DRAWS.some((field) => event[field] !== undefined))"
        ".map((event) => {  // MUTANT M-2: the whole event goes, not just the draws",
        ("pb488: (b)", "pb488: (c)", "pb488: (d)"),
    ),
    (
        "M-3-redact-the-actor", AIR,
        "    if (actor === reader) return event;",
        "    if (false && actor === reader) return event;  // MUTANT M-3: the actor is redacted too",
        ("pb488: (a)", "pb488: (c)"),
    ),
    (
        "M-4-drop-the-odds", AIR,
        "    for (const field of MISSION_DRAWS) delete copy[field];",
        "    for (const field of MISSION_DRAWS.concat([\"localE\", \"localA\", \"nibble\"]))"
        " delete copy[field];  // MUTANT M-4: the derived odds go too",
        ("pb488: (b)", "pb488: (c)"),
    ),
    (
        "M-5-film-unprojected", HISTORY,
        "  return framesOf(roomId, handle, lo, capped).map((row) => {",
        "  if (lo >= 0) return framesOf(roomId, handle, lo, capped);  // MUTANT M-5: the stored frame as-is\n"
        "  return framesOf(roomId, handle, lo, capped).map((row) => {",
        ("pb488: (c)",),
    ),
    (
        "M-6-redact-in-place", AIR,
        "    const copy = { ...event };",
        "    const copy = event;  // MUTANT M-6: the shared record is rewritten, not copied",
        ("pb488: (a)",),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
        logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arms in MUTANTS:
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
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB488_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
