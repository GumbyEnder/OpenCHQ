#!/usr/bin/env python3
"""PB-510 / PB-515 mutant battery - the noun fold on both site surfaces.

Subject: web/test/nodes/pb515_inspect_noun.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. The clean row also runs web/test/nodes/pb510_hover_noun.mjs, because PB-515's
fix reuses PB-510's predicate and the two cards now share one helper.

Rows (the declared red set is the arm label the node's first failing line names):

  clean                 the untouched tree: both nodes green, ONE_CTX_OK
  M-1-inspect-no-fold   siteInspectText always pastes the kind                  -> a
                        (the line PB-515 removed: "An oilfield in S Africa - oil field, unheld.")
  M-2-hover-no-fold     siteHoverLine always pushes the kind tag                -> e
                        (PB-510 comes back: the hover says the noun twice)
  M-3-exact-only        labelSaysKind narrowed to `said === want`               -> a
                        (the shared predicate, not the call site: the fold stops tolerating the
                        article and the missing space, so both surfaces regress together)
  M-4-hint-ring         NUKE_PICK_HINT says "a capital's ring" again            -> g
                        (the retired 2-cell box in a player-visible sentence; the pin reads the
                        page source, so the hint cannot drift back without a red)

Each mutant is one textual edit, restored from the bytes read before the run and md5-checked after.

Usage:  python3 web/test/mutants/pb510_515_noun_fold_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb510_515_noun_fold_mutants", env_prefix="PB515NOUNFOLD")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb515_inspect_noun.mjs"
HOVER_FILE = "pb510_hover_noun.mjs"
RUNNER = "web/test/run-one-node.mjs"
COMMAND = "web/public/command.mjs"

MUTANTS = [
    (
        "M-1-inspect-no-fold", COMMAND,
        '  const head = name + (labelSaysKind(name, kind) ? "" : " — " + kind) + ", " + siteOwnerLabel(site) + ".";',
        '  const head = name + " — " + kind + ", " + siteOwnerLabel(site) + "."; // MUTANT M-1: the inspect fold is dropped',
        ["a"],
    ),
    (
        "M-2-hover-no-fold", COMMAND,
        "  if (!labelSaysKind(label, kind)) parts.push(kind);",
        "  if (true) parts.push(kind); // MUTANT M-2: the hover fold is dropped",
        ["e"],
    ),
    (
        "M-3-exact-only", COMMAND,
        '  return said === want || said.startsWith(want) || said.startsWith("a" + want) || said.startsWith("an" + want);',
        "  return said === want; // MUTANT M-3: the predicate is narrowed to an exact match",
        ["a"],
    ),
    (
        "M-4-hint-ring", "web/public/app.js",
        'const NUKE_PICK_HINT = "Nuke: pick the ground you want to hit. The price leaves your pool only when the launch is accepted; a capital\'s ABM shield, your own home country and the three-launch lead are refused. Escape cancels.";',
        'const NUKE_PICK_HINT = "Nuke: pick the ground you want to hit. The price leaves your pool only when the launch is accepted; a capital\'s ring, your own home country and the three-launch lead are refused. Escape cancels."; // MUTANT M-4: the ring is back',
        ["g"],
    ),
]


def run_node(node_file):
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), node_file], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb515:\s+\(([^)]+)\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    import hashlib

    baseline = dirty_set()
    rows = []

    # The clean tree is green for BOTH surfaces before any mutant is believed.
    rc, out = run_node(NODE_FILE)
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)
    rc_h, out_h = run_node(HOVER_FILE)
    hover_ok = rc_h == 0 and "ONE_CTX_OK" in out_h
    rows.append((HOVER_FILE + "-clean", "PASS" if hover_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc_h) + ")", rc_h, out_h))
    if clean_ok and not hover_ok:
        print("the hover node is already red on the clean tree")

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(NODE_FILE)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB515NOUNFOLD_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
