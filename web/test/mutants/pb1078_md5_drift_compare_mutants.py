#!/usr/bin/env python3
"""PB-1078 mutant battery - grade the md5 drift compare both ways.

The probe (web/test/probes/pb1078_md5_drift_compare.py) compares md5sum lines by
column 1 only. The PB-1066 chains compared the WHOLE line, so the filename column
("-" from `git show ... | md5sum` vs a repo path from `md5sum <path>`) made them
print "MD5 DRIFT" on evidence whose md5s were equal (both 1072c348...; see
/mnt/nas/host-ops/openchq/pb1066/chain.stdout:49 and chain2.stdout:45).

The rows grade the probe's semantics on synthetic inputs under a scratch dir; no
tree file is edited and the tree stays read-only (the probe's md5 is printed
before==after on the verdict line):

  M-0-control-identical       identical md5, identical name column    -> NO-DRIFT
                              (legacy whole-line compare also says identical)
  M-1-pb1066-name-column      identical md5, name "-" vs repo path    -> NO-DRIFT
                              (the PB-1066 false-positive shape: the legacy
                              whole-line compare re-run here on the same pair
                              says DRIFT, so the row proves the fix and not a
                              vacuous green)
  M-2-right-md5-byte-flip     one byte of the RIGHT md5 flipped       -> DRIFT
  M-3-left-md5-byte-flip      one byte of the LEFT md5 flipped        -> DRIFT
                              (a real one-byte md5 change must still red; the
                              flip is the last byte, printed per row)

M-0/M-1 exercise the probe's file mode; M-2/M-3 its literal-line mode.

Usage:  python3 web/test/mutants/pb1078_md5_drift_compare_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb1078_md5_drift_compare_mutants", env_prefix="PB1078")

PROBE_REL = "web/test/probes/pb1078_md5_drift_compare.py"
PROBE = WT / PROBE_REL
HASH = "1072c3488993717bfb431da6c9eb2586"  # the PB-1066 evidence hash, both sides
NAME_STDIN = "-"
NAME_REPO = "web/test/mutants/pb419_realpath_mutants.py"

OK_VERDICT = "PB1078_MD5_COMPARE OK 1/1 lines (column 1 only)"
DRIFT_VERDICT = "PB1078_MD5_COMPARE DRIFT 1/1 lines (column 1 only)"


def flip_last_byte(h):
    """One byte changed at the last byte position; returns (flipped, position)."""
    flipped = h[:30] + ("00" if h[30:32] != "00" else "01")
    return flipped, 15


MUTANTS = [
    ("M-0-control-identical", "NO-DRIFT",
     "%s  %s" % (HASH, NAME_REPO), "%s  %s" % (HASH, NAME_REPO), True),
    ("M-1-pb1066-name-column", "NO-DRIFT",
     "%s  %s" % (HASH, NAME_STDIN), "%s  %s" % (HASH, NAME_REPO), False),
    ("M-2-right-md5-byte-flip", "DRIFT",
     "%s  %s" % (HASH, NAME_STDIN), None, False),
    ("M-3-left-md5-byte-flip", "DRIFT",
     None, "%s  %s" % (HASH, NAME_REPO), False),
]


def legacy_whole_line(left, right, tmpdir):
    """The PB-1066 chain compare verbatim: diff of the two whole md5sum lines.

    Returns True when the legacy compare finds the lines identical (the shape at
    bin/pb1066-chain.sh:119 / bin/pb1066-chain2.sh:111 before PB-1078).
    """
    f = pathlib.Path(tmpdir) / "legacy-md5.txt"
    f.write_text(left + "\n" + right + "\n", encoding="utf-8")
    proc = subprocess.run(
        ["bash", "-c", 'diff <(head -1 "%s") <(tail -1 "%s") >/dev/null' % (f, f)],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=30)
    return proc.returncode == 0


def run_probe(left, right, tmpdir, mode):
    if mode == "file":
        lf = pathlib.Path(tmpdir) / "left.md5"
        rf = pathlib.Path(tmpdir) / "right.md5"
        lf.write_text(left + "\n", encoding="utf-8")
        rf.write_text(right + "\n", encoding="utf-8")
        args = [str(lf), str(rf)]
    else:
        args = [left, right]
    proc = subprocess.run([sys.executable, str(PROBE)] + args,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, timeout=60)
    return proc


def main():
    if not PROBE.is_file():
        print("FAIL pb1078_md5_drift_compare_mutants :: missing probe: %s" % PROBE)
        return 1
    probe_md5_before = hashlib.md5(PROBE.read_bytes()).hexdigest()
    out_lines = []
    bad = 0
    tmpdir = tempfile.mkdtemp(prefix="pb1078-battery-")
    try:
        for i, (name, want, left, right, legacy_same) in enumerate(MUTANTS):
            if left is None:
                flipped, pos = flip_last_byte(HASH)
                left = "%s  %s" % (flipped, NAME_STDIN)
                detail_flip = "left byte %d flipped %s->%s" % (pos, HASH[30:32], flipped[30:32])
            elif right is None:
                flipped, pos = flip_last_byte(HASH)
                right = "%s  %s" % (flipped, NAME_REPO)
                detail_flip = "right byte %d flipped %s->%s" % (pos, HASH[30:32], flipped[30:32])
            else:
                detail_flip = "no flip"
            mode = "file" if i < 2 else "line"
            proc = run_probe(left, right, tmpdir, mode)
            stdout = proc.stdout
            want_rc = 0 if want == "NO-DRIFT" else 1
            want_verdict = OK_VERDICT if want == "NO-DRIFT" else DRIFT_VERDICT
            probe_ok = proc.returncode == want_rc and want_verdict in stdout
            legacy = legacy_whole_line(left, right, tmpdir)
            legacy_ok = legacy == legacy_same
            ok = probe_ok and legacy_ok
            if not ok:
                bad += 1
            line = ("%s %s | probe=%s rc=%d (want rc=%d, %s) legacy-whole-line=%s (want %s) "
                    "| %s | mode=%s | left=%r right=%r"
                    % ("PASS" if ok else "FAIL", name,
                       "OK" if proc.returncode == 0 else ("DRIFT" if proc.returncode == 1 else "rc%d" % proc.returncode),
                       proc.returncode, want_rc, want_verdict,
                       "identical" if legacy else "DRIFT",
                       "identical" if legacy_same else "DRIFT",
                       detail_flip, mode, left, right))
            out_lines.append(line)
            print(line)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    probe_md5_after = hashlib.md5(PROBE.read_bytes()).hexdigest()
    verdict = "PB1078_MUTANTS %s - %d/%d rows as required" % (
        "FAIL" if bad else "OK", len(MUTANTS) - bad, len(MUTANTS))
    md5_line = "%s md5 before=%s after=%s restored=%s" % (
        PROBE_REL, probe_md5_before, probe_md5_after,
        probe_md5_before == probe_md5_after)
    if probe_md5_before != probe_md5_after:
        verdict = "PB1078_MUTANTS FAIL - probe md5 not restored (rows %d/%d)" % (
            len(MUTANTS) - bad, len(MUTANTS))
    out_lines.append(md5_line)
    out_lines.append(verdict)
    print(md5_line)
    print(verdict)
    if LOG:
        pathlib.Path(LOG).write_text("\n".join(out_lines) + "\n", encoding="utf-8")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())