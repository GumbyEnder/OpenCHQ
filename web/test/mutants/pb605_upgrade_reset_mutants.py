#!/usr/bin/env python3
"""PB-605 mutant battery - the refusal path must be able to lose its socket handler.

web/test/nodes/pb605_upgrade_reset.mjs grades, over a real server:
  (b) an unsigned upgrade a client reads is answered 401;
  (c) an unsigned upgrade written and then RESET in the same tick aborts mid-refusal;
  (d) the pid that owns the listening socket after the reset is the pid that owned it before
      (a restarted server answers every liveness probe, so "alive" is not the claim);
  (e) a signed upgrade on the SAME server still upgrades and gets a welcome frame;
  (f) an ordinary request still answers;
  (g)/(h) a SIGNED but malformed upgrade aborts on acceptWebSocket's 400 refusal, and the same pid
          is still serving the port afterwards.

The pin runs main.mjs under a 250 ms respawner, so a killed server really does come back with a new
pid: on the un-fixed tree (d) reds with "pid X -> Y" while the port, the supervisor and every
liveness probe are fine. These two mutants are what that arm grades.

M-1 no-handler-401     refuseUpgrade's error handler is gone -> the 401 abort reds (d)
M-2 bare-400           acceptWebSocket's 400 path ends its own socket -> (h)

"red as required" means rc != 0 AND the output carries the arm's own FAIL line.
The clean tree must be green first, or the mutant proves nothing.

Usage:  python3 web/test/mutants/pb605_upgrade_reset_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb605_upgrade_reset_mutants", env_prefix="PB605")

LEG = "web/test/nodes/pb605_upgrade_reset.mjs"
NODE = "pb605_upgrade_reset.mjs"
WS = "web/server/ws.mjs"

MUTANTS = [
    (
        "M-1-no-handler-401", WS,
        '  socket.on("error", () => { try { socket.destroy(); } catch { /* already gone */ } });',
        '  // MUTANT M-1: the refusal socket has no error handler',
        "(d)",
    ),
    (
        "M-2-bare-400", WS,
        '    refuseUpgrade(socket, "400 Bad Request");',
        '    socket.end("HTTP/1.1 400 Bad Request\\r\\nConnection: close\\r\\n\\r\\n"); // MUTANT M-2',
        "(h)",
    ),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb605-" + tag + "-"))
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_leg("clean")
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess"
                  % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg(name)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = ("PASS(red %s)" % arm) if (rc != 0 and found) else ("FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm))
        rows.append((name + " -> " + LEG, verdict, rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-56s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB605_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
