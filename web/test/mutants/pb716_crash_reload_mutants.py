#!/usr/bin/env python3
"""PB-732 mutant battery - the crash/reload node grades the round the STORE persisted.

web/test/nodes/pb716_crash_reload.mjs used to assert `newest stored round === last printed round`
and flaked once in 452 suite legs: the child had flushed round 31 and the SIGKILL landed before the
progress line for 31 reached the file, so the store was one round ahead of the log and the node
called that a lost round. The kill window is the point of the node, so the rule is now one-sided:

    newest stored round >= last announced round          (nothing announced is missing)
    newest stored round <= last announced round + 2      (the store holds no round the writer
                                                          never committed; one flush plus one cut
                                                          progress line is the whole allowance)

Mutants (a mutant is only proof if it reds on the arm the card names):

  M-0 announce-lag-widened   the child sleeps 5 ms between the flush and its progress line, which
                             opens the exact window that produced the flake. MUST STAY GREEN, and
                             at least one of six runs must show drift >= 1 - that is the fix.
  M-1 round-persisted-behind flushRooms() writes the room at round-1 -> the store is BEHIND the
                             last announced round                                     -> arm (a)
  M-2 one-room-stops-flushing  room crash-0 is never re-saved -> a row lags outside the window
                                                                                    -> arm (d)

"red as required" means rc != 0 AND the output carries every arm listed for that mutant.

Usage:  python3 web/test/mutants/pb716_crash_reload_mutants.py [--worktree PATH] [--log PATH]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb716_crash_reload_mutants", env_prefix="PB732")

NODE = "pb716_crash_reload.mjs"
RUNNER = "web/test/run-one-node.mjs"
ROOMS = "web/server/rooms.mjs"
CHILD = "web/test/probes/pb716_flush_child.mjs"

ARMS = {
    "a": "BEHIND the last announced round",
    "b": "after committing round",
    "d": "outside the 15-round window",
}

SAVE_BLOCK = "      saveRoom(room);\n      room.dirty = false;"
ANNOUNCE = ('  appendFileSync(progress, JSON.stringify({ round, written: res.written, clean }) + "\\n");')

MUTANTS = [
    # name, file, old, new, arms that must appear in the output
    (
        "M-1-round-persisted-behind", ROOMS,
        SAVE_BLOCK,
        "      room.match = { ...room.match, round: Math.max(0, Number(room.match.round) - 1) };"
        " // MUTANT M-1\n" + SAVE_BLOCK,
        [ARMS["a"]],
    ),
    (
        "M-2-one-room-stops-flushing", ROOMS,
        SAVE_BLOCK,
        '      if (room.id !== "crash-0" || Number(room.match.round) <= 1) saveRoom(room);'
        " // MUTANT M-2\n      room.dirty = false;",
        [ARMS["d"]],
    ),
]

GREEN_MUTANT = (
    "M-0-announce-lag-widened", CHILD,
    ANNOUNCE,
    "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); // MUTANT M-0\n" + ANNOUNCE,
)


def run_node(times=1):
    outs = []
    rc = 0
    for _ in range(times):
        proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600)
        outs.append(proc.stdout)
        rc = rc or proc.returncode
    return rc, "\n".join(outs)


def main():
    rows = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    print("clean: " + (out.strip().splitlines()[-1] if out.strip() else "(no output)"))

    # ---- M-0: the fix. Widened window, must stay green, and must actually see the window. -------
    name, rel, old, new = GREEN_MUTANT
    target = WT / rel
    original = target.read_bytes()
    text = original.decode("utf-8")
    if text.count(old) != 1:
        print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
        return 1
    target.write_bytes(text.replace(old, new).encode("utf-8"))
    try:
        rc, out = run_node(times=6)
    finally:
        target.write_bytes(original)
    drifts = [line for line in out.splitlines() if "drift 1" in line or "drift 2" in line]
    verdict = "PASS" if rc == 0 and drifts else "FAIL(" + ("red" if rc else "never saw drift>=1") + ")"
    rows.append((name, verdict, rc))
    print("%s :: %s over 6 runs, %d showed drift>=1 :: %s" % (
        name, verdict, len(drifts), (drifts[0].strip()[:140] if drifts else "no drifted run")))

    # ---- M-1 / M-2: reds on the arm the card names ---------------------------------------------
    worst = 0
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
        verdict = "PASS" if rc != 0 and not missing else "FAIL(" + (
            "green" if rc == 0 else "missing arm: " + "; ".join(missing)) + ")"
        if verdict != "PASS":
            worst = 1
        rows.append((name, verdict, rc))
        first = [line.strip() for line in out.splitlines() if "pb716_crash_reload:" in line]
        print("%s :: %s (rc=%d) %s" % (name, verdict, rc, (first[0][:170] if first else "")))

    # Restore anything the battery touched, then prove the tree is green again.
    rc, out = run_node()
    rows.append((NODE + "-restored", "PASS" if rc == 0 else "FAIL", rc))
    print("restored: rc=%d :: %s" % (rc, out.strip().splitlines()[-1][:130] if out.strip() else ""))

    bad = [row for row in rows if row[1] != "PASS"]
    for name, verdict, rc in rows:
        print("  %-32s %-10s rc=%d" % (name, verdict, rc))
    if bad or worst or rc != 0:
        print("PB732 MUTANTS FAIL")
        return 1
    print("PB732 MUTANTS OK - 1 green arm (the fix), 2 red arms (the card's), tree restored green")
    return 0


if __name__ == "__main__":
    sys.exit(main())
