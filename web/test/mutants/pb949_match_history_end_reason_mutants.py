#!/usr/bin/env python3
"""PB-949 mutant battery - GUARD battery for the match-history recording's stored end_reason:
mutate the one function that writes the word, and the pin's named arm must red.

PB-949's subject is the recording side of the end-of-war contract (Manual p.38: the board records
the war and how it ended; T-034 step 2: results.mjs:137-141 - "why the war ended, in one normalised
word"). The VERIFY-FIRST survey (pin header, measured at f4269a4) found the War Films side densely
pinned and one uncovered seam on the match-history side: the stored `match_results.end_reason`
column of the DERIVED ends. t031_leaderboard reads SELECT * but never names the column; t034_absence
pins the marker ends through the LEDGER, which reads the column through ratingfinish's fallback
(:53, :60 - stored || resign ? "resign" : "decided"); nuclear winter is never rated, so its stored
reason is asserted nowhere; and the marker-over-kind precedence (results.mjs:145) had no explicit
conflicting fixture. The pin pb949_match_history_end_reason.mjs grades the stored column itself;
this battery mutates endReasonOf (results.mjs:142), the only writer of the word.

The pin drives recordResults over an in-memory store (the pin points OPENCHQ_WEB_DATA at its own
temp dir before the server modules are imported - db.mjs resolves it at import); no server, no real
store. The mutated file is restored byte-for-byte after every mutant and its md5 must be identical
after restore (AC3's proof); the worktree's dirty set must not move.

Three mutants, and the arm set each must red, as measured on this pin:

  M-1 resign-word          the resignation keeps the engine's kind instead of the record's word
                           (`return kind === "resignation" ? "resign" : kind` -> `return kind`)
                           -> (pb949-end-reason-resign): the stored column reads 'resignation'
                              where the recording owes 'resign'. The arm reds by name; the derived
                              kinds and the marker are untouched (the marker path returns first).

  M-2 marker-precedence    the explicit endReason marker stops winning
                           (`if (marked) return marked` -> `if (false) ...`)
                           -> (pb949-end-reason-marker-wins): the disconnect recorded over a stale
                              winReason re-derives the kind 'capitals'. The arm reds by name; the
                              derived arms carry no marker and are untouched.

  M-3 derived-null         the derived-kind return is dropped entirely
                           (`return kind === "resignation" ? "resign" : kind` -> `return null`)
                           -> (pb949-end-reason-capital) + (pb949-end-reason-resign) +
                              (pb949-end-reason-winter): every derived end stores NULL, so the
                              ledger's fallback would mint "decided" for all of them. The marker
                              arm is untouched (the marker path returns before the dropped line).

M-1 and M-3 share one anchor line and are two different replacements of it; the battery applies one
mutant at a time, so the anchor's single occurrence is checked per row.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb949_match_history_end_reason_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb949_match_history_end_reason_mutants", env_prefix="PB949")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb949_match_history_end_reason.mjs"
GRADED = PIN

# The two anchors, both measured unique in web/server/results.mjs at f4269a4 (:149 and :145).
RESIGN_ANCHOR = 'return kind === "resignation" ? "resign" : kind;'
MARKER_ANCHOR = "if (marked) return marked;"

MUTANTS = [
    ("M-1-resign-word", "web/server/results.mjs",
     RESIGN_ANCHOR,
     'return kind; // PB-949 M-1',
     ["pb949-end-reason-resign"]),
    ("M-2-marker-precedence", "web/server/results.mjs",
     MARKER_ANCHOR,
     "if (false) return marked; // PB-949 M-2",
     ["pb949-end-reason-marker-wins"]),
    ("M-3-derived-null", "web/server/results.mjs",
     RESIGN_ANCHOR,
     'return null; // PB-949 M-3',
     ["pb949-end-reason-capital", "pb949-end-reason-resign", "pb949-end-reason-winter"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb949_match_history_end_reason.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb949-[a-z0-9-]+)\)", out)


def main():
    refuse_self_mutation("pb949_match_history_end_reason_mutants", GRADED, MUTANTS)
    baseline = dirty_set()
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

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
    print("\nPB949_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())