#!/usr/bin/env python3
"""PB-412 mutant battery - skip the capture, and the live combat leg must red.

PB-412's subject is what a 1942 Blue seat reads after a real attack: a combat line naming both
sides, Sevastopol flipping to blue in room().sites (the painter's own input), the capture line
naming the city, and no page errors. The leg that owns those arms is
tests/e2e/pb412-combat-capture-live.mjs.

Two mutants, each owning a different arm:

  M-1 capture-event-skipped   the capture event is never emitted                  -> (d) red,
                              the owner byte still lands, so (b) stays GREEN
  M-2 capture-does-not-flip   the owner byte is never written                     -> (b) red,
                              with (d) green (the event still fires off the holder)

The split matters: (b) is "the city did not change hands", (d) is "the seat was not told".

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the output
carries the arm's own sentence.

Usage:  python3 web/test/mutants/pb412_combat_live_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte. OPENCHQ_DATA (the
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
LOG = os.environ.get("PB412_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB412_WT", ".")).resolve()
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

LEG = "tests/e2e/pb412-combat-capture-live.mjs"

MUTANTS = [
    (
        "M-1-capture-event-skipped", "web/server/economy.mjs",
        '      events.push({ type: "capture", site: site.id, name: site.name, kind, side, from });',
        '      // MUTANT M-1: the capture event is never emitted',
        "(d) the capture Log line names the city",
    ),
    (
        "M-2-capture-does-not-flip", "web/server/economy.mjs",
        "      recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);\n      site.owner = side;",
        "      recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);  // MUTANT M-2: the owner byte is not written",
        "(b) Sevastopol flipped to blue",
    ),
]


def run_leg():
    env = dict(os.environ)
    env.setdefault("PLAYWRIGHT_MODULE", "")
    if not env["PLAYWRIGHT_MODULE"]:
        env.pop("PLAYWRIGHT_MODULE")
    out_dir = tempfile.mkdtemp(prefix="pb412-mut-leg-")
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(ROOT_DIR), env=env,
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
        target = ROOT_DIR / rel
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
        if rc != 0 and found:
            hit = re.search(r"FAIL .*", out)
            verdict = "PASS(red %s)" % arm + (("  <- " + hit.group(0)[:170]) if hit else "")
        else:
            verdict = "FAIL(%s)" % ("green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> leg", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB412_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
