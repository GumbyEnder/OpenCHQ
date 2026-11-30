#!/usr/bin/env python3
"""PB-418/PB-420 mutant battery - drop the attempt record, or fabricate it, and the leg must red (a).

PB-418's subject is the record itself: tests/e2e/pb416-ceasefire-live.mjs must write, for every
counted close-order attempt, the frame that crossed the page's socket and the server's answer for
that id (ok, or refused with the server's sentence), and print those records on green runs too.

PB-420's subject is provenance: a frame copied out of the leg's own literal is byte-equal to what
the page writes, so only the wire stamp (at, id) separates a record read off the socket from one
the leg made up. Arm (a) resolves that stamp out of the page's own log at grading time.

Tests-only ticket, so the subject is the leg's own recorder:

  M-1-record-dropped   the recorder still builds the row and returns it, but never pushes it, so the
                       leg keeps counting attempts with no record          -> (a) red only. Nothing
                       else reads the record, so every other arm stays green - which is the point:
                       the battery separates "the record exists" from "the cease-fire rule holds".
  M-2-record-fabricated  sentFrameFor is replaced by the leg's own literal object (count and values
                       still match, nothing read off the wire)             -> (a) red only, on the
                       missing wire stamp: the frame is byte-identical, so no value check can see it.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the leg's FAIL
lines are exactly the set the mutant declares, each matched by its own sentence.

Usage:  python3 web/test/mutants/pb418_attempt_record_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; the mutant is restored byte-for-byte. PLAYWRIGHT_MODULE is
inherited when set. The leg starts its own server with its own throwaway OPENCHQ_WEB_DATA.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB418_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB418_WT", ".")).resolve()
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

LEG = "tests/e2e/pb416-ceasefire-live.mjs"

MUTANTS = [
    (
        "M-1-record-dropped", LEG,
        "    attempts.push(row);\n",
        "    // MUTANT M-1: the record is dropped\n",
        ["(a) every counted order attempt records the frame it sent and the server's answer"],
    ),
    (
        "M-2-record-fabricated", LEG,
        "    const sent = await sentFrameFor(blue, id);\n",
        "    // MUTANT M-2: the record is fabricated from the leg's literal; nothing is read off the wire\n"
        "    const sent = { body: { op: \"order\", piece: blueInf.id, to: { x: 160, y: 29 }, id }, at: null, id };\n",
        ["(a) every counted order attempt records the frame it sent and the server's answer"],
    ),
]


def run_leg():
    env = dict(os.environ)
    out_dir = tempfile.mkdtemp(prefix="pb418-mut-leg-")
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
    """The leg's own `FAIL <arm> :: <detail>` lines, arm text only."""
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
    rows.append((LEG + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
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
    print("\nPB418_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
