#!/usr/bin/env python3
"""PB-733 mutant battery - the ledger node is only teeth if each broken ruling REDs it by name.

Subject: web/test/nodes/pb733_ledger_rows.mjs, run through the standalone runner (ctx = {}, no HTTP).

Every mutation is applied to the GENERATOR (tools/pb719-ledger.py), the ledger is regenerated, and the
node grades the regenerated artifact - so the mutant models the real failure (someone edits the ruling
in the source of truth), not a hand-patched ledger that the next regeneration would erase.

Rows:
  clean          untouched tree: green
  M-1-strip-r11-ruling      R-11's verdict VERIFIED -> UNVERIFIED, i.e. the row reopens
  M-2-phantom-function      R-13 cites FUN_7fff_dead, which the archive does not define
  M-3-span-outside-function R-16's charge span runs past the end of FUN_15f4_0d7e's body
  M-4-drop-out-of-bank      START_MONEY's ???? start-money hit is no longer named out of bank
  M-5-strip-experiment      R-15 loses its speed from the DOSBox experiment (no longer exact)
  G-1-reword-prose          a prose reword that keeps every cite: must stay GREEN

Snapshot and restore use shutil.copy2 (cp semantics). This script never shells out to the git client
at all: the only writes are the generator, the regenerated ledger, and their copies.

Usage:  python3 web/test/mutants/pb733_ledger_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb733_ledger_mutants", env_prefix="PB733")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

GENERATOR = "tools/pb719-ledger.py"
LEDGER = "docs/re/UNVERIFIED_LEDGER.md"
NODE = "web/test/nodes/pb733_ledger_rows.mjs"
RUNNER_CANDIDATES = [
    pathlib.Path("/mnt/nas/host-ops/openchq/pb731/run-node.mjs"),
    ROOT_DIR / "web" / "test" / "run-one-node.mjs",
]
RUNNER = next((p for p in RUNNER_CANDIDATES if p.is_file()), None)
if RUNNER is None:
    print("no standalone node runner found - refusing to guess")
    sys.exit(64)

GREEN = "pb733_ledger_rows ok"

# (label, anchor, replacement, marker the RED must name, must this one be red?)
MUTANTS = [
    ("M-1-strip-r11-ruling", GENERATOR,
     '"PB-609 / PB-733", "DISASSEMBLY", "VERIFIED",',
     '"PB-609 / PB-733", "DISASSEMBLY", "UNVERIFIED",',
     "R-11 must read", True),
    ("M-2-phantom-function", GENERATOR,
     "FUN_1ac5_0dbe repeats the identical pair (:8735-8743)",
     "FUN_7fff_dead :8735-8743 repeats the identical pair",
     "does not define", True),
    ("M-3-span-outside-function", GENERATOR,
     "FUN_15f4_0d7e :4997-5015",
     "FUN_15f4_0d7e :4997-5099",
     "outside that function's body", True),
    ("M-4-drop-out-of-bank", GENERATOR,
     '("docs/re/START_MONEY.md", r"0x148e",',
     '("docs/re/START_MONEY.md", r"0x148e-NEVER",',
     "no longer counts the 1 out-of-bank hit", True),
    ("M-5-strip-experiment", GENERATOR,
     "side Blue, speed 1, ",
     "side Blue, ",
     "does not name the speed", True),
    ("G-1-reword-prose", GENERATOR,
     "FUN_1ac5_0dbe repeats the identical pair (:8735-8743)",
     "FUN_1ac5_0dbe repeats the same pair of tests (:8735-8743)",
     GREEN, False),
]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(argv, cwd=ROOT_DIR, timeout=600):
    proc = subprocess.run(argv, cwd=str(cwd), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def generate():
    return run([sys.executable if sys.executable else "python3", GENERATOR])


def grade():
    return run(["node", str(RUNNER), NODE])


def main():
    gen_path = ROOT_DIR / GENERATOR
    ledger_path = ROOT_DIR / LEDGER
    # Regenerate first: the baseline must be what THIS generator writes, or a stale ledger would make
    # every mutant look like an unrestored tree.
    boot_rc, boot_out = generate()
    if boot_rc != 0:
        print(boot_out)
        print("the generator does not run clean - nothing to grade")
        return 1
    baseline_gen = digest(gen_path)
    baseline_ledger = digest(ledger_path)

    snapshot_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb733-mutants-"))
    snapshot = snapshot_dir / "pb719-ledger.py"

    rows = []
    clean_rc, clean_out = grade()
    clean = clean_rc == 0 and GREEN in clean_out
    rows.append(("clean", "PASS" if clean else "FAIL(GREEN REQUIRED: rc=%d)" % clean_rc, clean_out))
    if not clean:
        print(clean_out)
        print("the clean tree is already red - the mutants prove nothing")
        return 1

    for label, target, anchor, replacement, marker, want_red in MUTANTS:
        # PB-1086 AC2: the entry's second element names the mutated file, so the sweep
        # resolves each anchor positionally instead of content-testing it across both the
        # generator and the generated ledger (the base census's four AMBIGUOUS-TARGET
        # lines). The battery still mutates the generator only; the declaration is
        # checked, not decorative.
        if target != GENERATOR:
            print("FAIL %s :: the battery mutates the generator only, got %s" % (label, target))
            return 1
        shutil.copy2(gen_path, snapshot)
        text = gen_path.read_text()
        if text.count(anchor) != 1:
            print("FAIL %s :: the anchor was found %d times in %s - refusing to guess"
                  % (label, text.count(anchor), GENERATOR))
            return 1
        gen_path.write_text(text.replace(anchor, replacement))
        try:
            gen_rc, gen_out = generate()
            if gen_rc != 0:
                rows.append((label, "FAIL(the generator refused: rc=%d)" % gen_rc, gen_out))
                continue
            rc, out = grade()
        finally:
            shutil.copy2(snapshot, gen_path)
            regen_rc, regen_out = generate()
        restored = digest(gen_path) == baseline_gen and digest(ledger_path) == baseline_ledger
        if not restored:
            rows.append((label, "FAIL(the tree was not restored: generator=%s ledger=%s)"
                         % (digest(gen_path) == baseline_gen, digest(ledger_path) == baseline_ledger),
                         regen_out))
            continue
        if want_red:
            if rc != 0 and marker in out:
                verdict = "PASS(red: %s)" % marker
            elif rc == 0:
                verdict = "FAIL(stayed green: %s)" % marker
            else:
                verdict = "FAIL(red, but not by %s)" % marker
        else:
            if rc == 0 and GREEN in out:
                verdict = "PASS(still green)"
            else:
                verdict = "FAIL(a cited-but-reworded row went red: rc=%d)" % rc
        rows.append((label, verdict, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s" % (name, body) for name, _verdict, body in rows))
    for name, verdict, _body in rows:
        print("%-28s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB733_MUTANTS " + ("OK" if not wrong else "FAIL") + " - "
          + str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    shutil.rmtree(snapshot_dir, ignore_errors=True)
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
