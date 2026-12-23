#!/usr/bin/env python3
"""PB-412 mutant battery - skip the capture, and the live combat leg must red.

PB-412's subject is what a 1942 Blue seat reads after a real attack: a combat line naming both
sides, Sevastopol flipping to blue in room().sites (the painter's own input), the capture line
naming the city, and no page errors. The leg that owns those arms is
tests/e2e/pb412-combat-capture-live.mjs.

Two mutants, and the arms each one must red, as measured on this leg:

  M-1 capture-event-skipped   the capture event is never emitted   -> (d) red only: the owner byte
                              still lands, so (b) and (c) stay GREEN.
  M-2 capture-does-not-flip   the owner byte is never written      -> (b) AND (c) red: (c) reads the
                              same served owner byte through the painter's input, so a mutant on the
                              byte cannot separate them. (d) stays GREEN - the event still fires off
                              the holder.

The split matters: (b)+(c) is "the city did not change hands" (the served record and the map both
stay red), (d) is "the seat was not told". M-2's second red is structural and is declared per mutant
instead of being left out of the claim: a mutant's verdict is the exact set of arms it reds, so an
unexpected third red still fails the row.

PB-918 re-anchor: M-2's anchor trailed `site.owner = side;`, which PB-712 replaced with
`setOwner(match, site, side);` (owners.mjs is the ONE writer of the owner byte). The anchor now
trailes the setOwner line, count=1 on the capture block. The mutant's meaning is unchanged: setOwner
IS the owner-byte write in the capture flow, so dropping it still reds (b)+(c) and leaves (d) green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the leg's FAIL
lines are exactly the set the mutant declares, each matched by its own sentence - not a token found
anywhere in the output, because a battery that credits a substring signs a mutant that reds every arm.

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

from _harness import battery

WT, LOG = battery("pb412_combat_live_mutants", env_prefix="PB412")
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
        ["(d) the capture Log line names the city"],
    ),
    (
        "M-2-capture-does-not-flip", "web/server/economy.mjs",
        "      recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);\n      setOwner(match, site, side);",
        "      recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);  // MUTANT M-2: the owner byte is not written",
        ["(b) Sevastopol flipped to blue in room().sites", "(c) the map carries the flip"],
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


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The leg's own `FAIL <arm>` lines, arm text only (its summary starts with PB412_E2E)."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_leg()
    clean_ok = rc == 0 and not failed_arms(out)
    rows.append((LEG + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % LEG)

    for name, rel, old, new, arms_wanted in MUTANTS:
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
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no FAIL line")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no FAIL line for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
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
