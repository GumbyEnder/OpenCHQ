#!/usr/bin/env python3
"""PB-409 mutant battery - make the sighting sentence ignore the door, and the live leg must red.

PB-409's subject is what a 1986 Blue seat READS on a served build: the bar reveals a red more than
13 cells from every blue unit, and the Crisis strip, the Log row and the sighting line say
"revealed by Intel", never "in sight". The leg that owns those arms is
tests/e2e/pb409-reveal-live.mjs.

The mutant breaks the one producer both surfaces read:

  M-1  web/server/log.mjs   the sighting line is composed with no `source` at all (the pre-PB-404b
                            shape) -> the leg's "the bar revealed a paid-only enemy" arm reds, and
                            with it every "revealed by Intel" arm.

The clean tree is graded first (must be green) and again under the mutation, so a red that was
already there cannot be credited to the mutant. "red as required" means rc != 0 AND the output
carries the arm's own sentence.

Usage:  python3 web/test/mutants/pb409_reveal_live_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; the mutant is restored byte-for-byte. OPENCHQ_DATA (the
extracted board) and PLAYWRIGHT_MODULE are inherited. The leg starts its own server with its own
throwaway OPENCHQ_WEB_DATA, so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB409_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB409_WT", ".")).resolve()

LEG = "tests/e2e/pb409-reveal-live.mjs"

MUTANTS = [
    (
        "M-1-crisis-ignores-the-door", "web/server/log.mjs",
        "      text: sightText(match, side, cell, group),",
        "      text: sightText(match, side, cell, group.map((unit) => ({ ...unit, source: null }))),  // MUTANT M-1: the sentence ignores the door",
        "the bar revealed a paid-only enemy",
    ),
]


def run_leg():
    assert WT is not None
    env = dict(os.environ)
    env.setdefault("PLAYWRIGHT_MODULE", "")
    if not env["PLAYWRIGHT_MODULE"]:
        env.pop("PLAYWRIGHT_MODULE")
    out_dir = tempfile.mkdtemp(prefix="pb409-mut-leg-")
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_leg()
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % LEG)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> leg", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"FAIL .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-34s %s%s" % (name, verdict, tail))
    mutated = [row for row in rows if not row[0].endswith("-clean")]
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB409_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
