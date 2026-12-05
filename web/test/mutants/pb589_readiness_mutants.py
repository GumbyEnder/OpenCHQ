#!/usr/bin/env python3
"""PB-589 mutant battery - the exe's readiness arithmetic must be able to FAIL.

The clean tree runs green first. Then three mutations, each undoing one half of the card:

  M-1-sum-double-count   the pooled sum walks the duplicated list again (the build site's
                         remaining timer counted twice)                      -> "A: exe 175 over 4"
  M-2-capital-divisor    caps drops the owned capitals (base 1 only)        -> "A: caps = 1 + Cap"
  M-3-exempt-skips-write the concealed era skips a capital's write instead
                         of clearing it to 0                                 -> "C: the capital's 25"

Every mutation is restored byte-for-byte in a finally. The node runs with OPENCHQ_DATA already in
the environment; no server and no account database are touched.

Usage: python3 web/test/mutants/pb589_readiness_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb589_readiness_mutants", env_prefix="PB589")

NODE = "pb589_readiness_exe.mjs"
RUNNER = "web/test/run-one-node.mjs"
READINESS = "web/server/readiness.mjs"


def run_node():
    assert WT is not None
    proc = subprocess.run(
        ["node", RUNNER, ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def arm_named(out, phrase):
    return ("ONE_CTX_FAIL" in out) and (phrase in out)


SUM_LINE = "  for (const entry of unique) total += Math.max(0, readyRoundOf(entry) - round);\n"
DIVISOR_LINE = "  return Math.max(1, capitalBase + capitals);\n"
WRITE_LINE = "    entry.readyRound = exempt && CAPITAL_TYPES.has(Number(entry.type)) ? 0 : readyAt;\n"


def mutate(path, old, new, source):
    assert source.count(old) == 1, "the anchor moved; battery refuses to guess: " + old.strip()
    path.write_text(source.replace(old, new))


def main():
    rows = []
    rc, out = run_node()
    rows.append(("clean", "PASS", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
        print(out[-4000:])
        raise SystemExit(1)

    readiness = WT / READINESS
    original = readiness.read_text()
    try:
        # M-1: sum the duplicated list, so the build site's timer lands twice in the pool.
        mutate(readiness, SUM_LINE,
               "  for (const entry of listed) total += Math.max(0, readyRoundOf(entry) - round);\n",
               original)
        rc, out = run_node()
        rows.append(("M-1-sum-double-count", "A: exe 175 over 4", rc, out))
    finally:
        readiness.write_text(original)

    try:
        # M-2: drop the owned capitals from the divisor.
        mutate(readiness, DIVISOR_LINE, "  return Math.max(1, capitalBase);\n", original)
        rc, out = run_node()
        rows.append(("M-2-capital-divisor", "A: caps = 1 + Cap", rc, out))
    finally:
        readiness.write_text(original)

    try:
        # M-3: the concealed era leaves a capital's old timer instead of clearing it.
        mutate(readiness, WRITE_LINE,
               "    if (exempt && CAPITAL_TYPES.has(Number(entry.type))) continue;\n"
               "    entry.readyRound = readyAt;\n",
               original)
        rc, out = run_node()
        rows.append(("M-3-exempt-skips-write", "C: the capital's 25", rc, out))
    finally:
        readiness.write_text(original)

    lines = []
    failed = 0
    for name, phrase, rc, out in rows:
        if name == "clean":
            ok = rc == 0
            verdict = "PASS" if ok else "FAIL(GREEN REQUIRED)"
        else:
            ok = rc != 0 and arm_named(out, phrase)
            verdict = "RED-AS-REQUIRED" if ok else "SURVIVED"
        if not ok:
            failed += 1
        lines.append("%-24s %-16s rc=%s  %s" % (name, verdict, rc, phrase))
    text = "\n".join(lines)
    print(text)
    if LOG:
        pathlib.Path(LOG).write_text(text + "\n\n" + "\n\n".join(
            "%s rc=%s\n%s" % (r[0], r[2], r[3][-4000:]) for r in rows))
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
