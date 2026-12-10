#!/usr/bin/env python3
"""PB-705 mutant battery - two mutations, each must red its named token.

Subject: web/test/nodes/pb705_actor_needed.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-null-return          the actor guard goes back to `if (!match || !site || !actor) return null;`
                           so a call with no acting piece answers "no holder" instead of failing
                           loudly - the silent dedupe bypass the card is about
                                                                     -> PB705-loud
  M-2-callsite-null        dispatchGates stops passing the acting piece (the one call site), so the
                           duplicate scan throws where it used to refuse
                                                                     -> PB705-callsite

Usage:  python3 web/test/mutants/pb705_actor_loud_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb705_actor_loud_mutants", env_prefix="PB705")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb705_actor_needed.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

GUARD_HEAD = (
    "  if (!actor) {\n"
    "    throw new Error(\"PB705-actor: siteOrderHolder needs the acting piece; without its band the \" +\n"
    "      \"duplicate scan has no distance test and a second unit would be dispatched silently\");\n"
    "  }\n"
    "  if (!match || !site) return null;\n"
)
GUARD_OFF = "  // MUTANT M-1: a missing actor answers \"no holder\" again\n  if (!match || !site || !actor) return null;\n"

CALLSITE_HEAD = "    const holder = siteOrderHolder(match, side, site, options.exceptId ?? piece.id, piece);\n"
CALLSITE_OFF = "    // MUTANT M-2: the call site drops the acting piece\n    const holder = siteOrderHolder(match, side, site, options.exceptId ?? piece.id);\n"

MUTANTS = [
    ("M-1-null-return", BOT, GUARD_HEAD, GUARD_OFF, "PB705-loud"),
    ("M-2-callsite-null", BOT, CALLSITE_HEAD, CALLSITE_OFF, "PB705-callsite"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, marker in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB705_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
