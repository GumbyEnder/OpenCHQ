#!/usr/bin/env python3
"""PB-955 mutant battery - the oil tool door's era set, moved one member at a time.

Subject: web/test/nodes/pb955_oil_tool_era_gate.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no disk, no RNG - the pin's fixture is a literal match.

The clean row runs the pin on the untouched tree (must be green). Each mutant moves one member of
OIL_ERAS (late.mjs:192) or kills the oil branch of eraHas (:205), and the declared arm set is the
exact set the pin's collected failures name - a mutant that reds an undeclared arm fails too
("also red"), and one that misses a declared arm fails ("no arm for").

Rows:
  clean                        the untouched tree: green
  M-1 oil-era-added-1942       OIL_ERAS gains "1942"                -> (pb955-oil-bar-1942) + (pb955-oil-door-1942)
                               (the hazard: the 1942 bar grows an oil button the module cannot run)
  M-2 oil-era-dropped-2023     OIL_ERAS loses "2023"                -> (pb955-oil-bar-2023) + (pb955-oil-door-2023)
                               (p.27 puts oil in 1986 AND later; 2023 losing it is the same defect)
  M-3 oil-era-dropped-1986     OIL_ERAS loses "1986"                -> (pb955-oil-bar-1986) + (pb955-oil-door-1986)
  M-4 oil-gate-dead            eraHas's oil branch returns false    -> all four 1986/2023 arms
                               (the gate refuses oil in EVERY era; 1942 is already refused, so its
                               arms stay green - the set is what is graded)

PORT DECISION (the fact these rows grade): the command bar's "oil" tool is a port surface - the
archive prints an oil status readout; the port carries it as a wire tool with no server-side use
branch (useTool falls through to "oil is not a tool this module runs."). The era split itself is
Manual p.27: oil becomes a major consideration in 1986 and later.

Usage:  python3 web/test/mutants/pb955_oil_tool_era_gate_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The runner owns a pid-scoped OPENCHQ_WEB_DATA when the
caller sets none (run-one-node.mjs, PB-908); the pin itself touches no store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb955_oil_tool_era_gate_mutants", env_prefix="PB955")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb955_oil_tool_era_gate.mjs"
PIN_FILE = "pb955_oil_tool_era_gate.mjs"  # run-one-node.mjs takes the bare name under web/test/nodes/
LATE = "web/server/late.mjs"

# The set literal (late.mjs:192) and the oil branch of eraHas (:205) - each occurs exactly once.
SET_ANCHOR = 'const OIL_ERAS = new Set(["1986", "2023", "9999"]);'
GATE_ANCHOR = '  if (tool === "oil") return OIL_ERAS.has(String(era));'

MUTANTS = [
    ("M-1 oil-era-added-1942", LATE,
     SET_ANCHOR,
     'const OIL_ERAS = new Set(["1942", "1986", "2023", "9999"]); // PB-955 M-1',
     ["pb955-oil-bar-1942", "pb955-oil-door-1942"]),
    ("M-2 oil-era-dropped-2023", LATE,
     SET_ANCHOR,
     'const OIL_ERAS = new Set(["1986", "9999"]); // PB-955 M-2',
     ["pb955-oil-bar-2023", "pb955-oil-door-2023"]),
    ("M-3 oil-era-dropped-1986", LATE,
     SET_ANCHOR,
     'const OIL_ERAS = new Set(["2023", "9999"]); // PB-955 M-3',
     ["pb955-oil-bar-1986", "pb955-oil-door-1986"]),
    ("M-4 oil-gate-dead", LATE,
     GATE_ANCHOR,
     '  if (tool === "oil") return false; // PB-955 M-4: the oil gate is dead',
     ["pb955-oil-bar-1986", "pb955-oil-door-1986",
      "pb955-oil-bar-2023", "pb955-oil-door-2023"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", str(ROOT_DIR), PIN_FILE],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb955-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_pin()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((PIN + " -clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)
        for name, verdict, code, body in rows:
            print("%-46s %s" % (name, verdict))
        return 1

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB955_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())