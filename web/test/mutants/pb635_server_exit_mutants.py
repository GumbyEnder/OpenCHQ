#!/usr/bin/env python3
"""PB-635 mutant battery - put the old harness back and the probe must red.

PB-635's subject is the suite runner in web/test/run.mjs. Before it, a child that died after
starting left no cause on the record: the run printed N anonymous "fetch failed" lines and the
stderr only ever surfaced when the server failed to START. The probe
(web/test/probes/pb635_server_exit_probe.mjs) runs the suite with the kill fixture
(OPENCHQ_SUITE_KILL_SERVER_AT=3) and grades four arms: the summary names the exit, the record file
carries exit code + signal + stderr tail, dependent failures are collapsed, the run is red.

  M-1-old-harness     the detection is switched off: no record file, no named line, every
                      dependent test records its own "fetch failed"
                      -> probe reds (a) and (b) and (c).
  M-2-no-record-file  the summary names the exit but nothing is written to the named file
                      -> probe reds (b) only.
  M-3-wrong-name      the line says "the suite server died" instead of the AC's phrase
                      -> probe reds (a) only.

Tests-only ticket: no product row is touched by the clean tree or by a mutant.

Usage:  python3 web/test/mutants/pb635_server_exit_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte. The probe clears
OPENCHQ_DATA / OPENCHQ_EXTRACT / OPENCHQ_CONFIG for its child, so this battery does not need the
reference tree and finishes in well under a minute per arm.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb635_server_exit_mutants", env_prefix="PB635")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PROBE = "web/test/probes/pb635_server_exit_probe.mjs"
RUNNER = "web/test/run.mjs"

ARM_A = "(a) the summary names the suite server's exit and the test it interrupted"
ARM_B = "(b) the exit record file carries exit code, signal and the stderr tail"
ARM_C = "(c) the dependent failures are collapsed (no anonymous fetch-failed lines)"

MUTANTS = [
    (
        "M-1-old-harness", RUNNER,
        "async function noteServerExitIfAny(firstError) {\n"
        "  if (serverFailureRecorded) return true;\n",
        "async function noteServerExitIfAny(firstError) {\n"
        "  return false; // MUTANT M-1: the old harness - no record, every failure stands alone\n"
        "  if (serverFailureRecorded) return true;\n",
        [ARM_A, ARM_B, ARM_C],
    ),
    (
        "M-2-no-record-file", RUNNER,
        "    file = writeServerExitRecord();\n",
        "    file = \"\"; // MUTANT M-2: the exit record is never written\n",
        [ARM_B],
    ),
    (
        "M-3-wrong-name", RUNNER,
        "  recordFail(\"suite server exited mid-run\" + where, new Error(cause));\n",
        "  recordFail(\"the suite server died\" + where, new Error(cause)); // MUTANT M-3\n",
        [ARM_A],
    ),
]


def run_probe():
    proc = subprocess.run(
        ["node", PROBE], cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1500,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(
        ["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The probe's own `FAIL <arm> :: <detail>` lines, arm text only."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_probe()
    clean_ok = rc == 0 and not failed_arms(out) and "PB635_PROBE_OK" in out
    rows.append((PROBE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PROBE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_probe()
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
        rows.append((name + " -> probe", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (rname, code, body) for rname, verdict, code, body in rows))
    for rname, verdict, code, body in rows:
        print("%-46s %s" % (rname, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB635_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
