#!/usr/bin/env python3
"""PB-1007 mutant battery - the pb205 save-slots pin must still grade after the standalone fix.

PB-1003 honest-list item 2: pb205_save_slots crashed standalone under _only.mjs, because a bare {}
census ctx cannot grade a pin whose arms are all HTTP/WS. PB-1007 hands a pin that declares
`requiresWire` the suite's own server lifecycle (run.mjs runWireNodeStandalone), so the pin now runs
standalone AND in-suite. This battery proves the fix did not hollow the pin: each mutant restores a
plausible defect in the save-slot seam (web/server/slots.mjs) and pb205 must go red naming that
defect - through BOTH the standalone census driver and the in-suite runNodeTests ctx, with the SAME
arm in both legs.

  M-1 (dup-refusal-gone)    saveSlot no longer refuses a duplicate name; the second save overwrites
  M-2 (name-clean-gone)     cleanSlotName stops collapsing whitespace; "Front Line" saves run-on
  M-3 (ownership-refusal)   slotFor stops naming the foreign owner; the refusal no longer says "not theirs"

Pin:    web/test/nodes/pb205_save_slots.mjs
  standalone: node web/test/nodes/_only.mjs pb205_save_slots.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb205_save_slots.mjs node web/test/run.mjs
              (no extract on this leg -> the runNodeTests-only branch, the same ctx the suite passes)
Usage:  python3 web/test/mutants/pb1007_save_slots_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is restored
byte-for-byte with the slots.mjs md5 before==after printed on its own line; neither leg sets
OPENCHQ_DATA, so pb205 grades on the server's bundled board and the real account database is never
opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1007_save_slots_mutants", env_prefix="PB1007")

NODE_FILE = "pb205_save_slots.mjs"
SLOTS_REL = "web/server/slots.mjs"

# Each anchor occurs exactly once in slots.mjs at base 25b6e1f9 (verified before writing this row).
DUP_OLD = '  if (existing && !overwrite) {'
DUP_NEW = '  if (existing && !overwrite && false) { // MUTANT M-1: a duplicate name is no longer refused'
NAME_OLD = '    .replace(/\\s+/g, " ")'
NAME_NEW = '    .replace(/\\s+/g, "") // MUTANT M-2: whitespace is no longer collapsed'
OWN_OLD = '  if (String(row.username) !== String(username)) return { error: "That saved war belongs to another player." };'
OWN_NEW = '  if (false) return { error: "That saved war belongs to another player." }; // MUTANT M-3: the foreign owner is no longer named'

# (name, product file, old anchor, new text, expected red arm - the pin's own message)
MUTANTS = [
    ("M-1-dup-refusal-gone", SLOTS_REL, DUP_OLD, DUP_NEW,
     "pb205 AC1: a duplicate name was accepted"),
    ("M-2-name-clean-gone", SLOTS_REL, NAME_OLD, NAME_NEW,
     "pb205 AC1: the name was not cleaned"),
    ("M-3-ownership-refusal", SLOTS_REL, OWN_OLD, OWN_NEW,
     "pb205 AC3: the refusal does not say the slot is not theirs"),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def run_standalone():
    return run_leg(["node", "web/test/nodes/_only.mjs", NODE_FILE], {})


def run_in_suite():
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": NODE_FILE})


def failed_arms(out):
    """The pb205 arm labels present in one leg's output. Standalone the arm rides an uncaught
    `Error: pb205 AC1: ...` on stderr (merged here); in-suite it rides the summary's
    `failed: pb205_save_slots — pb205 AC1: ...` line. The label stops at the colon before the
    JSON detail, so both legs yield the identical string."""
    return sorted(set(a.strip() for a in re.findall(r"pb205 AC\d+: [^:{]+", out)))


def main():
    # PB-803: no row may edit the node it grades. Every row carries the PRODUCT file (slots.mjs).
    refuse_self_mutation("pb1007_save_slots_mutants", [NODE_FILE], MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    s_rc, s_out = run_standalone()
    i_rc, i_out = run_in_suite()
    clean_ok = s_rc == 0 and i_rc == 0 and not failed_arms(s_out) and not failed_arms(i_out)
    rows.append(("M0-clean-tree", "PASS" if clean_ok else "FAIL(GREEN REQUIRED)", s_rc,
                 "standalone rc=%s\nin-suite rc=%s\n%s\n%s" % (s_rc, i_rc, s_out, i_out)))
    if not clean_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, want_arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone()
            i_rc, i_out = run_in_suite()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = failed_arms(s_out), failed_arms(i_out)
        standalone_red = s_rc != 0 and s_arms == [want_arm]
        insuite_red = i_rc != 0 and i_arms == [want_arm]
        same_arm = s_arms == i_arms
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if standalone_red and insuite_red and same_arm and restored and before == after and not drift:
            verdict = "PASS(red both legs) | " + md5_line
        else:
            reasons = []
            if not standalone_red:
                reasons.append("standalone not red on the arm (rc=%s arms=%s)" % (s_rc, s_arms))
            if not insuite_red:
                reasons.append("in-suite not red on the arm (rc=%s arms=%s)" % (i_rc, i_arms))
            if not same_arm:
                reasons.append("arm sets differ: standalone=%s in-suite=%s" % (s_arms, i_arms))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc, "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1007_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-26s %s" % (row_name, verdict.split(" | ")[0]))
        print("    " + verdict.split(" | ", 1)[1] if " | " in verdict else "")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())