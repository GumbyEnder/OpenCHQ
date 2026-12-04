#!/usr/bin/env python3
"""PB-562 mutant battery - take away one of the three seam guarantees, and pb244 must red.

PM 13095 §2 / frodo 13098 §4 put three conditions on the read-only seam the live leg reads:

  (i)   window.__chq.events() hands back a COPY, never the live buffer
  (ii)  the page never renders encode.statement (in fact it never names either field)
  (iii) no developer text reaches the DOM

`web/test/nodes/pb244_plain_text.mjs` holds all three. A guard nothing can red is a comment, so
each mutant below removes exactly one guarantee from web/public/app.js and the node must fail with
the arm that owns it:

  M-1-the-getter-is-the-buffer   events: () => ackEvents.slice()  ->  events: () => ackEvents
                                 -> "(events) window.__chq.events() is gone, or no longer hands back a copy"
  M-2-a-line-renders-the-event   append ackEvents.forEach((e) => say(e.encode.statement))
                                 -> "(events) the ack-event buffer is used for more than a read-only export"
  M-3-a-dev-tag-reaches-the-page append say("UNVERIFIED")
                                 -> "public/app.js line ~N shows a developer tag to a player: UNVERIFIED"

frodo 13115 P-1/P-2 showed the serialization bypass: a plant that renders the whole event, or
the whole buffer, names neither `encode`/`statement` nor an `ackEvents` line, so the three arms
above stay green. The pb244 arm now freezes the ack handler's render surface, and these two
mutants are exactly those plants:

  M-4-P-1-serializes-the-event  append say(JSON.stringify(event))
                                 -> "(events) the ack handler grew a renderer"
  M-5-P-2-reads-the-page-hook   append say(JSON.stringify(window.__chq.events()))
                                 -> "(events) the page reads its own window.__chq hook: 2 references"

The served bytes matter: web/server/main.mjs serveFile() readFile()s the same web/public/app.js
this battery plants in, with no transform, so a mutant here is a mutant on the wire.

Usage:  python3 web/test/mutants/pb562_seam_mutants.py [--worktree <path>] [--log <path>]
The dirty set is snapshotted before the first plant and must be identical after every restore, and
no MUTANT marker may survive.
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb562_seam_mutants", env_prefix="PB562")

NODE = "web/test/nodes/_only.mjs"
ARM = "pb244_plain_text.mjs"  # _only.mjs imports "./" + argv[2]
PAGE = "web/public/app.js"

PUSH = "        ackEvents.push(event);\n"
GETTER = "  events: () => ackEvents.slice(),\n"

MUTANTS = [
    ("M-1-the-getter-is-the-buffer", GETTER, "  events: () => ackEvents,\n",
     "(events) window.__chq.events() is gone, or no longer hands back a copy"),
    ("M-2-a-line-renders-the-event", PUSH,
     PUSH + "        ackEvents.forEach((e) => say(e.encode.statement)); // MUTANT M-2\n",
     "(events) the ack-event buffer is used for more than a read-only export"),
    ("M-3-a-dev-tag-reaches-the-page", PUSH,
     PUSH + "        say(\"UNVERIFIED\"); // MUTANT M-3\n",
     "shows a developer tag to a player: UNVERIFIED"),
    # frodo 13115 P-1/P-2, the two plants the three arms above could not see. The first renders the
    # whole event; the second renders the whole buffer through the page's own getter. Both name the
    # two production sentences' fields nowhere, so only the frozen-ack arm and the __chq census red.
    ("M-4-P-1-serializes-the-event", PUSH,
     PUSH + "        say(JSON.stringify(event)); // MUTANT M-4\n",
     "(events) the ack handler grew a renderer"),
    ("M-5-P-2-reads-the-page-hook", PUSH,
     PUSH + "        say(JSON.stringify(window.__chq.events())); // MUTANT M-5\n",
     "(events) the page reads its own window.__chq hook: 2 references"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3", "MUTANT M-4", "MUTANT M-5")


def git(*args):
    return subprocess.run(["git"] + list(args), cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)


def dirty_set():
    return sorted(line for line in git("status", "--porcelain").stdout.splitlines() if line.strip())


def run_arm():
    proc = subprocess.run(["node", NODE, ARM], cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_arm()
    clean_ok = rc == 0 and "ONE_OK pb244_plain_text.mjs" in out
    rows.append((ARM + "-clean", clean_ok, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the battery proves nothing" % ARM)

    target = WT / PAGE
    original = target.read_bytes()

    for name, old, new, expected in MUTANTS:
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess"
                  % (text.count(old), PAGE))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_arm()
        finally:
            target.write_bytes(original)
        restored = target.read_bytes() == original
        drift = dirty_set() != baseline
        red_ok = rc != 0 and expected in out
        rows.append((name, red_ok and restored and not drift, rc, out))
        print("%-36s %s" % (name, "PASS(red: %s)" % expected if red_ok and restored and not drift
                            else "FAIL(rc=%s restored=%s drift=%s)" % (rc, restored, drift)))
        if not (red_ok and restored):
            print("    expected: " + expected)
            for line in out.splitlines():
                if "Error:" in line:
                    print("    saw: " + line[:240])

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, ok, code, body in rows))

    wrong = [row for row in rows if not row[1]]
    print("\nPB562_SEAM_MUTANTS " + ("OK" if not wrong else "FAIL") + " - "
          + str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    if dirty_set() != baseline:
        print("the worktree is not back where it started: " + str(dirty_set()))
        return 1
    leftover = [marker for marker in MARKERS if marker in target.read_text()]
    if leftover:
        print("a MUTANT marker survived in %s: %s" % (PAGE, ", ".join(leftover)))
        return 1
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
