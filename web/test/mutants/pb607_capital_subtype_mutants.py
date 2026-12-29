#!/usr/bin/env python3
"""PB-607 mutant battery - the rolled capital's subtype must be able to FAIL.

The clean tree runs green first. Then five mutations, each undoing one half of the card or one half
of the correction frodo measured (rooms 13552/13554/13561, PM 13562):

  M-1-no-write        seedOwners stops calling the subtype write, so 2023 opens with no
                      subtype-1/2 site at all                          -> "blue's drawn site is subtype 1"
  M-2-always-blue     the write stores 1 for every row, so red is never a capital
                                                                       -> "red's drawn site is subtype 2"
  M-3-stale-draw      the write runs on the capital set openMatch built on the UNSEEDED board
                      (before the re-draw). The premature write stamps subtype 1/2 on that old
                      pair, so PB-753's board readback in capitalSet() finds the room's marks
                      before it rolls: the re-draw comes back source "board" carrying two sites
                      nobody drew, instead of a fresh rolled pair. Arm A's source line reds.
                      Pre-PB-753 the re-draw rolled again and the drawn capitals kept subtype 4
                      ("blue's drawn site is subtype 1"); the board readback moved the first true
                      assertion, and the expectation moves with it.
                                                                       -> 'A seed 1 source: expected "rolled", got "board"'
  M-4-no-pool-filter  holdable() goes back to the asset list's `kind`, which admits subtype-3
                      bases; pinned TRIGGER SEED 1, where the unfiltered draw hands red site 0
                      (182,13, subtype 3)                              -> "red drew a subtype-4 site"
  M-5-index-write     the write keys on the row's index instead of `drawnBy`; a one-row fixture
                      then takes subtype 1 whatever side it belongs to  -> "one-row RED set takes subtype 2"

Every mutation is restored byte-for-byte in a finally. The node runs with OPENCHQ_DATA already in
the environment; no server and no account database are touched.

Usage: python3 web/test/mutants/pb607_capital_subtype_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb607_capital_subtype_mutants", env_prefix="PB607")

NODE = "pb607_capital_subtype.mjs"
RUNNER = "web/test/run-one-node.mjs"
CAPITALS = "web/server/capitals.mjs"
ECONOMY = "web/server/economy.mjs"


def run_node():
    assert WT is not None
    proc = subprocess.run(
        ["node", RUNNER, ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def arm_named(out, phrase):
    return ("ONE_CTX_FAIL" in out) and (phrase in out)


def mutate(path, old, new, source):
    assert source.count(old) == 1, "the anchor moved; battery refuses to guess: " + old.strip()
    path.write_text(source.replace(old, new))


WRITE_TYPE = '    const type = row.drawnBy === "blue" ? 1 : row.drawnBy === "red" ? 2 : 0;\n'
POOL_LINE = "  return siteTypeOf(site) === 4;\n"
CALL_LINE = "    applyCapitalSubtypes(match);\n"
DRAW_LINE = "    match.capitalSet = capitalSetFor(match.era, match.sites, seed);\n"


def main():
    rows = []
    rc, out = run_node()
    rows.append(("clean", "PASS", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
        print(out[-4000:])
        raise SystemExit(1)

    capitals = WT / CAPITALS
    economy = WT / ECONOMY
    capitals_src = capitals.read_text()
    economy_src = economy.read_text()
    try:
        # M-1: no write at all.
        mutate(economy, CALL_LINE, "    // applyCapitalSubtypes(match);\n", economy_src)
        rc, out = run_node()
        rows.append(("M-1-no-write", "blue's drawn site is subtype 1", rc, out))
    finally:
        economy.write_text(economy_src)

    try:
        # M-2: every row takes subtype 1.
        mutate(capitals, WRITE_TYPE, "    const type = 1;\n", capitals_src)
        rc, out = run_node()
        rows.append(("M-2-always-blue", "red's drawn site is subtype 2", rc, out))
    finally:
        capitals.write_text(capitals_src)

    try:
        # M-3: write before the re-draw, so the write lands on the unseeded board's pair.
        assert economy_src.count(CALL_LINE) == 1 and economy_src.count(DRAW_LINE) == 1
        economy.write_text(economy_src.replace(CALL_LINE, "").replace(DRAW_LINE, CALL_LINE + DRAW_LINE))
        rc, out = run_node()
        rows.append(("M-3-stale-draw", 'A seed 1 source: expected "rolled", got "board"', rc, out))
    finally:
        economy.write_text(economy_src)

    try:
        # M-4: the pool goes back to `kind`, which admits a subtype-3 base.
        mutate(capitals, POOL_LINE,
               '  const kind = String(site.kind || "");\n'
               '  return kind === "city" || kind === "capital" || kind === "base";\n',
               capitals_src)
        rc, out = run_node()
        rows.append(("M-4-no-pool-filter", "red drew a subtype-4 site", rc, out))
    finally:
        capitals.write_text(capitals_src)

    try:
        # M-5: key the write on the row's index, not on drawnBy.
        mutate(capitals, WRITE_TYPE, "    const type = written.length === 0 ? 1 : 2;\n", capitals_src)
        rc, out = run_node()
        rows.append(("M-5-index-write", "one-row RED set takes subtype 2", rc, out))
    finally:
        capitals.write_text(capitals_src)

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
