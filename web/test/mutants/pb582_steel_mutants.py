#!/usr/bin/env python3
"""PB-582 mutant battery - the steel-removal pin must be able to FAIL.

The clean tree must run green first. Then two mutations, each restoring a different half of
what the card removed:

  M-1-config-row   put the retired kind back in config/game.json  -> "config carries a kind
                                                                      besides oil"
  M-2-buy-gate     make economy.buy refuse on the old empty field  -> "an in-memory empty field
                                                                      refused a cash-covered buy"

M-2 is the AC's own mutant: it is a gate on the field the card deleted, and it is red even
though the loader strips the field, because the pin's last arm puts the field back IN MEMORY.
M-1 proves the config removal is load-bearing on its own.

Every mutation is restored byte-for-byte in a finally. The node runs with the OPENCHQ_DATA
already in the environment; no server and no account database are touched.

Usage: python3 web/test/mutants/pb582_steel_mutants.py [--worktree PATH] [--log PATH]
"""
import json
import os
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb582_steel_mutants", env_prefix="PB582")

NODE = "pb582_steel_removed.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
ECONOMY = "web/server/economy.mjs"


def run_node():
    assert WT is not None
    proc = subprocess.run(
        ["node", RUNNER, ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def arm_named(out, phrase):
    return ("ONE_CTX_FAIL" in out) and (phrase in out)


def main():
    rows = []
    rc, out = run_node()
    rows.append(("clean", "PASS", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
        print(out[-4000:])
        raise SystemExit(1)

    # M-1: a config row for the retired kind.
    config_path = WT / CONFIG
    original = config_path.read_text()
    try:
        data = json.loads(original)
        data["resources"]["steel"] = {
            "reserve": 40,
            "burn": 1,
            "blocksMovement": False,
            "eras": ["1942", "1986"],
        }
        config_path.write_text(json.dumps(data, indent=2) + "\n")
        rc, out = run_node()
        rows.append(("M-1-config-row", "config carries a kind besides oil", rc, out))
    finally:
        config_path.write_text(original)

    # M-2: a buy gate on the retired field.
    economy_path = WT / ECONOMY
    original = economy_path.read_text()
    anchor = (
        "  const seat = seatOf(match, side);\n"
        "  if (!seat) return { error: `Unknown side: ${side}.` };\n"
        '  if (match.over) return { error: "The match is over." };\n'
    )
    assert original.count(anchor) == 1, "the buy anchor moved; batter refuses to guess"
    try:
        economy_path.write_text(
            original.replace(
                anchor,
                anchor + (
                    "  if (seat.resources && seat.resources.steel"
                    " && Number(seat.resources.steel.held) <= 0)"
                    ' return { error: "Not enough steel." };\n'
                ),
            )
        )
        rc, out = run_node()
        rows.append(("M-2-buy-gate", "an in-memory empty field refused a cash-covered buy", rc, out))
    finally:
        economy_path.write_text(original)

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
        lines.append("%-18s %-16s rc=%s  %s" % (name, verdict, rc, phrase))
    text = "\n".join(lines)
    print(text)
    if LOG:
        pathlib.Path(LOG).write_text(text + "\n\n" + "\n\n".join(
            "%s rc=%s\n%s" % (r[0], r[2], r[3][-4000:]) for r in rows))
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
