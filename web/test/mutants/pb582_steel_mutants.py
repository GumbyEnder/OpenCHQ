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

PB-1086 reshaped both mutations into static module-scope anchors (the MUTANTS list below);
each mutation's EFFECT is unchanged.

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

# PB-1086 AC2 reshape: this battery had no MUT* attribute, so the sweep reported
# NO-MUTANT-LIST-FOUND (its base census line). M-2's anchor was function-local
# (invisible to a module-attribute scan) and M-1 was a structural JSON write
# with no anchor string. Both are now static text anchors in a module-scope
# MUTANTS list; the mutation MEANING is unchanged: M-1 puts the retired kind
# back in the config - the insertion lands after the resources key's opening
# brace, so the parsed config carries the same steel row the JSON write added
# (key order is not load-bearing) - and M-2 re-adds the buy gate on the retired
# in-memory field. Both anchors were measured count==1 before the reshape; both
# replacements are verified absent before mutation at run time.

_STEEL = {
    "reserve": 40,
    "burn": 1,
    "blocksMovement": False,
    "eras": ["1942", "1986"],
}
_STEEL_BODY = json.dumps(_STEEL, indent=2, ensure_ascii=False)
M1_OLD = '"resources": {\n'
M1_NEW = M1_OLD + "\n".join(
    (('    "steel": ' + ln) if i == 0 else ("    " + ln))
    for i, ln in enumerate(_STEEL_BODY.split("\n"))
) + ",\n"

M2_OLD = (
    "  const seat = seatOf(match, side);\n"
    "  if (!seat) return { error: `Unknown side: ${side}.` };\n"
    '  if (match.over) return { error: "The match is over." };\n'
)
M2_NEW = M2_OLD + (
    "  if (seat.resources && seat.resources.steel"
    " && Number(seat.resources.steel.held) <= 0)"
    ' return { error: "Not enough steel." };\n'
)

# (name, target, anchor, replacement, the RED the arm must name)
MUTANTS = [
    ("M-1-config-row", CONFIG, M1_OLD, M1_NEW, "config carries a kind besides oil"),
    ("M-2-buy-gate", ECONOMY, M2_OLD, M2_NEW, "an in-memory empty field refused a cash-covered buy"),
]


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

    # PB-1086 AC2: both mutants are anchored text replacements now (see MUTANTS
    # above). Each anchor must occur exactly once and each replacement must be
    # absent before mutation - the battery refuses to guess either way.
    for name, rel, old, new, phrase in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        assert text.count(old) == 1, "the %s anchor moved; the battery refuses to guess" % name
        assert not new or new not in text, "the %s replacement already exists; refusing to guess" % name
        try:
            path.write_text(text.replace(old, new, 1), encoding="utf-8")
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        rows.append((name, phrase, rc, out))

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