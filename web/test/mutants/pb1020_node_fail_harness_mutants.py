#!/usr/bin/env python3
"""PB-1020 mutant battery - the node standalone fail() harness wart.

PB-1020's subject is the HARNESS, not a product rule: a pure node that does
`const { fail } = ctx` and is run standalone under web/test/nodes/_only.mjs receives the bare
census ctx `{}`, so `fail` is undefined and the first refusal crashes with
"TypeError: fail is not a function" instead of the node's own assertion message (frodo #19877
honest item 3 / #19903; the t033_oil reporter crashed the same way, game #19879).

The fix is harness-side and sits in ONE place, not node-by-node: _only.mjs now hands pure pins
run.mjs's makeHelperCtx() - the suite's OWN `fail`, the module-level function makeContext passes
every pin verbatim - instead of the bare {} this driver used to hand. A pure pin that binds
`const { fail } = ctx` and refuses now prints its own assertion message standalone instead of
crashing "TypeError: fail is not a function", so the 192-node fail census is fixed at the harness
and no node file is edited for the fail class. skip is deliberately NOT handed: the census's
conditional-skip guards (pb555_loyalty_sweep:295, pb792_starting_air:257, pb799_layout_coverage:142)
probe `typeof ctx.skip === "function"` to decide whether to skip honestly when their precondition is
absent; handing skip would flip those pins' standalone verdict and redden the batteries that grade
them. A pin that needs a data dir (resources) or the wire opts in per-pin with
requiresCtx/requiresWire - the harness cannot reach those without standing up a server - and
wire-class pins are out of PB-1020's scope (census-listed, left for requiresWire). run-one-node.mjs
already hands the full makeContext (PB-417), so it never had this gap.

This battery grades the named fail-wart pins by mutating the PRODUCT config they read (the
committed diff stays tests-only: config/game.json is mutated at runtime and restored byte-for-byte,
md5 printed before/mutated/after on every row). No row edits a graded node, so
refuse_self_mutation() passes. air.mjs and t033_oil.mjs are PURE pins reached through the new
helper ctx; resources.mjs is the requiresCtx opt-in - its tin arm writes ctx.dataDir, which the
helper ctx deliberately does not carry - graded here to prove that opt-in also refuses on its own
message rather than the wart.

  M-1  strike-rounds-plus-one   air.mjs        config strikeRounds 8 -> 9
                                -> "a strike must cost 8 rounds, the booklet count: 9"
  M-2  fuel-reserve-plus-one    t033_oil.mjs   config fuel.reserve 3000 -> 3001
                                -> "setup reserve (...): expected 3000, got 3001"
  M-3  second-resource-kind     resources.mjs  config resources += a second kind (uranium)
                                -> "the shipped table carries more than oil"

Each mutant is graded on BOTH legs and required to print the node's OWN message and NEVER
"fail is not a function":
  standalone: node web/test/nodes/_only.mjs <node>          (the leg that used to hand pure pins the bare {})
  in-suite:   OPENCHQ_NODES_ONLY=<node> node web/test/run.mjs (makeContext leg - fail was always real)

Pins:   air.mjs, t033_oil.mjs, resources.mjs
Usage:  python3 web/test/mutants/pb1020_node_fail_harness_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean of product/config drift before and after (the harness fix - makeHelperCtx +
_only.mjs wiring + resources requiresCtx + this battery - is the branch's own committed diff, not
dirty); every mutant is restored byte-for-byte with the edited file's md5 before==after printed on
its own line.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1020_node_fail_harness_mutants", env_prefix="PB1020")

# The graded nodes. The battery requires each GREEN clean and RED-under-mutant with its own message.
GRADED = ["air.mjs", "t033_oil.mjs", "resources.mjs"]

# (name, edited_file, old_anchor, new_text, graded_node, own_message_substring)
# edited_file is config/game.json for every row, so no row mutates a graded node (PB-803).
MUTANTS = [
    ("M-1-strike-rounds-plus-one", "config/game.json",
     '"strikeRounds": 8',
     '"strikeRounds": 9',
     "air.mjs",
     "a strike must cost 8 rounds"),
    ("M-2-fuel-reserve-plus-one", "config/game.json",
     '"reserve": 3000',
     '"reserve": 3001',
     "t033_oil.mjs",
     "setup reserve"),
    ("M-3-second-resource-kind", "config/game.json",
     '  "resources": {\n    "fuel": {',
     '  "resources": {\n    "uranium": { "reserve": 5, "burn": 1, "eras": ["1986"] },\n    "fuel": {',
     "resources.mjs",
     "the shipped table carries more than oil"),
]

WART = "fail is not a function"


def md5(rel):
    return hashlib.md5((WT / rel).read_bytes()).hexdigest()


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(node):
    return run_leg(["node", "web/test/nodes/_only.mjs", node], {}, timeout=300)


def run_in_suite(node):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": node})


def fail(msg):
    sys.stderr.write("FAIL pb1020_node_fail_harness_mutants :: %s\n" % msg)
    sys.exit(1)


# PB-803: refuse if any row edits a node this battery grades (rows edit config, so this passes).
refuse_self_mutation("pb1020_node_fail_harness_mutants", GRADED,
                     [(m[0], m[1]) for m in MUTANTS])

before = dirty_set()
# The branch's own committed diff (the harness fix + the resources requiresCtx opt-in + this
# battery) is already committed, so the tree must be clean; nothing else may be dirty.
if before:
    fail("tree not clean before the battery: %s" % before)

# ---- control: every graded node GREEN clean (no mutation) ------------------------------
for node in GRADED:
    rc, out = run_standalone(node)
    if rc != 0 or "ONE_OK %s" % node not in out:
        fail("control standalone %s not green: rc=%d tail=%s" % (node, rc, out.strip().splitlines()[-1:]))
    rc, out = run_in_suite(node)
    if rc != 0:
        fail("control in-suite %s not green: rc=%d tail=%s" % (node, rc, out.strip().splitlines()[-1:]))
    print("CONTROL_OK %s standalone ONE_OK rc=0 + in-suite rc=0" % node, flush=True)

# ---- per-node mutant: RED with the node's own message on both legs, never the wart -----
for (name, rel, old, new, node, msg) in MUTANTS:
    text = (WT / rel).read_text()
    if text.count(old) != 1:
        fail("%s: anchor %r occurs %d times in %s, need exactly 1" % (name, old, text.count(old), rel))
    pre = md5(rel)
    (WT / rel).write_text(text.replace(old, new))
    mutated = md5(rel)
    print("BINDING %s :: %s %s %s md5 pre=%s mutated=%s" % (name, rel, old, new, pre, mutated), flush=True)
    try:
        for leg, runner in (("standalone", run_standalone), ("in-suite", run_in_suite)):
            rc, out = runner(node)
            if rc == 0:
                fail("%s %s leg: %s stayed GREEN under mutation (rc=0), expected red" % (name, leg, node))
            if msg not in out:
                fail("%s %s leg: %s red but own message %r absent; tail=%s"
                     % (name, leg, node, msg, out.strip().splitlines()[-1:]))
            if WART in out:
                fail("%s %s leg: %s still crashes with %r instead of its own message" % (name, leg, node, WART))
            print("MUTANT_RED %s %s leg: %s rc=%d own-message=%r wart-absent=True"
                  % (name, leg, node, rc, msg), flush=True)
    finally:
        (WT / rel).write_text(text)
    post = md5(rel)
    if post != pre:
        fail("%s: %s md5 pre=%s restored=%s, restore failed" % (name, rel, pre, post))
    print("RESTORED %s md5 pre==restored=%s" % (rel, post), flush=True)

after = dirty_set()
if after:
    fail("tree not clean after the battery: %s" % after)
print("PB1020_BATTERY_OK control green x%d + mutant red x%d both legs, own message, md5 pre==restored, dirty=0"
      % (len(GRADED), len(MUTANTS)), flush=True)