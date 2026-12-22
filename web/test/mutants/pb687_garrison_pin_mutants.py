#!/usr/bin/env python3
"""PB-687 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb687_garrison_pin.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                      untouched tree: green, ONE_CTX_OK
  M-1-pin-gone               no candidate is ever marked (the pass is a no-op)
                                                                    -> PB687-holds
  M-2-free-pin               the pin does not spend its action (`local_c = local_c + 1`, 107e:1194)
                                                                    -> PB687-verbs
  M-3-march-not-skipped      the march ignores 3bd0's has-acted gate (107e:3710-3714)
                                                                    -> PB687-holds
  M-4-strength-off           the `0x4f <` strength test dropped (107e:1808)  -> PB687-control
  M-5-ownsite-off            the site-owner test dropped (107e:1806)         -> PB687-neutralsite
  M-6-order-on-file-off      the `0xc46 & 0x40` order-on-file test dropped (107e:1800)
                                                                    -> PB687-notarrived
  M-7-tank-off               the kind-2 refusal dropped (107e:1809-1810)     -> PB687-tank

Usage:  python3 web/test/mutants/pb687_garrison_pin_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb687_garrison_pin_mutants", env_prefix="PB687")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb687_garrison_pin.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

PIN_GONE_HEAD = "  let left = Math.floor(Number(allow)) || 0;\n"
PIN_GONE_MUTANT = "  let left = 0; // MUTANT M-1: no candidate is ever marked\n"

# PB-891 re-anchor: the old M-2 dropped `actions.actions += 1` INSIDE garrisonPin (the port's
# "iVar4 != 0" return), which also killed the caller's claimed/pinned registration - so the march
# stopped skipping the pinned piece and PB687-holds fired first ("the pinned piece still filed a
# bot_order"), aborting before the named arm PB687-verbs ever graded (measured at base 25c90b20:
# battery 6/7). The exe couples these differently: FUN_107e_1ace sets the 0xcae bit INSIDE itself
# (1816) and the counter increments at the CALL SITE (1194: `if ((local_c < 3) && (iVar4 =
# FUN_107e_1ace(), iVar4 != 0)) local_c = local_c + 1;`). The faithful fault model is therefore the
# call-site increment: the function still returns 1 (bit set, march still skips the pinned piece,
# holds stays green) and `spent` never grows, so the march is handed the freed slot. The fixture
# gained a fourth marchable piece (blue:4) so the freed action has a candidate to spend itself on -
# without it the free pass files the same two orders as the clean pass and nothing grades red.
FREE_PIN_HEAD = ("    if (!(garrison.actions > 0)) break;\n"
                 "    spent += garrison.actions;\n")
FREE_PIN_MUTANT = ("    if (!(garrison.actions > 0)) break;\n"
                   "    // MUTANT M-2: the pin does not spend one of the three actions - 1194's\n"
                   "    // local_c increment is dropped; the 0xcae bit is still set, so the march\n"
                   "    // still skips the pinned piece and only the counter lies.\n")

# PB-887 re-anchor: the live march double-enforces the pin - claimed.has (:2859) and pinned.has
# (:2867) - so dropping either single line leaves the pinned piece skipped by the other (measured:
# both single drops stay green). The mutation drops both guards together, keeping the PB-695
# order-word execution between them. Intent ("the march ignores 3bd0's has-acted gate") and named
# arm unchanged; measured red at PB687-holds ("the pinned piece still filed a bot_order").
MARCH_HEAD = (
    "    if (claimed.has(piece.id)) continue;\n"
    "    // PB-695: the order word is executed before any new dispatch (ai_command_process, 3683-3868) -\n"
    "    // moving-arrival collapses it, a dead chase partner clears it, and an answered site is\n"
    "    // re-targeted. None of those is a new dispatch, so none spends a verb (\u00a76); a collapsed word\n"
    "    // leaves the piece free for the march below, which is the exe's own fall-through.\n"
    "    aiCommandProcess(match, side, piece, events);\n"
    "    // 3bd0's has-acted gate: a pinned piece takes no new destination, no re-path, no combat paths\n"
    "    // and no site search this pass (3710-3714, 3739-3755, 3757, 3765, 3785-3812).\n"
    "    if (pinned.has(piece.id)) continue;\n"
)
MARCH_MUTANT = (
    "    // MUTANT M-3: the march ignores the has-acted gate and the pin\n"
    "    aiCommandProcess(match, side, piece, events);\n"
)

STRENGTH_HEAD = "    if (!(Number(piece.strength) > GARRISON_STRENGTH)) continue;   // 1808\n"
STRENGTH_MUTANT = "    // MUTANT M-4: the 0x4f strength test is dropped\n"

OWNER_HEAD = "    if (!site || site.owner !== side) continue;                    // 1804-1806: an own site under it\n"
OWNER_MUTANT = "    if (!site) continue; // MUTANT M-5: the site-owner test is dropped\n"

ORDER_HEAD = ("    const order = piece.orderCell;\n"
              "    if (!order || Number(order.x) !== Number(piece.x) || Number(order.y) !== Number(piece.y)) {\n"
              "      continue;                                                    "
              "// 1800 + 1802-1803: arrived where it was sent\n"
              "    }\n")
ORDER_MUTANT = "    // MUTANT M-6: the order-on-file / arrival test is dropped\n"

TANK_HEAD = "    if (kindByteOf(piece) === GARRISON_TANK_KIND && piece.transport !== true) continue; // 1809-1810\n"
TANK_MUTANT = "    // MUTANT M-7: the kind-2 refusal is dropped\n"

MUTANTS = [
    ("M-1-pin-gone", BOT, PIN_GONE_HEAD, PIN_GONE_MUTANT, "PB687-holds"),
    ("M-2-free-pin", BOT, FREE_PIN_HEAD, FREE_PIN_MUTANT, "PB687-verbs"),
    ("M-3-march-not-skipped", BOT, MARCH_HEAD, MARCH_MUTANT, "PB687-holds"),
    ("M-4-strength-off", BOT, STRENGTH_HEAD, STRENGTH_MUTANT, "PB687-control"),
    ("M-5-ownsite-off", BOT, OWNER_HEAD, OWNER_MUTANT, "PB687-neutralsite"),
    ("M-6-order-on-file-off", BOT, ORDER_HEAD, ORDER_MUTANT, "PB687-notarrived"),
    ("M-7-tank-off", BOT, TANK_HEAD, TANK_MUTANT, "PB687-tank"),
]


def run_node(worktree, node_file, log_path=None):
    cmd = ["node", RUNNER, str(worktree), node_file]
    proc = subprocess.run(cmd, cwd=str(worktree), text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, timeout=300)
    return proc.returncode, proc.stdout


def main():
    lines = []
    lines.append("worktree=%s HEAD=%s" % (WT, subprocess.run(
        ["git", "-C", str(WT), "rev-parse", "HEAD"], text=True,
        stdout=subprocess.PIPE).stdout.strip()))
    rc, out = run_node(WT, NODE_FILE)
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    lines.append("pb687_garrison_pin.mjs-clean         " + ("PASS" if clean_ok else "FAIL"))
    if not clean_ok:
        lines.append(out)
        print("\n".join(lines))
        print("\nPB687_MUTANTS FAIL - the clean tree is not green")
        sys.exit(1)

    passed = 0
    for name, rel, head, mutant, token in MUTANTS:
        path = WT / rel
        original = path.read_text()
        if head not in original:
            lines.append("%-40s ANCHOR-MISSING" % name)
            print("\n".join(lines))
            print("\nPB687_MUTANTS FAIL - the mutant anchor was not found in " + rel)
            sys.exit(1)
        try:
            path.write_text(original.replace(head, mutant, 1))
            rc, out = run_node(WT, NODE_FILE)
            red = rc != 0 and token in out
            lines.append("%-40s %s" % (name, ("PASS(red " + token + ")") if red else
                                       ("FAIL(no red on " + token + ", rc=%d)" % rc)))
            if red:
                passed += 1
            else:
                lines.append(out)
        finally:
            path.write_text(original)

    print("\n".join(lines))
    if passed == len(MUTANTS):
        print("\nPB687_MUTANTS OK - %d/%d rows as required" % (passed, len(MUTANTS)))
    else:
        print("\nPB687_MUTANTS FAIL - %d/%d rows as required" % (passed, len(MUTANTS)))
        sys.exit(1)


if __name__ == "__main__":
    main()
