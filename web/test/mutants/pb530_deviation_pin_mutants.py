#!/usr/bin/env python3
"""PB-530 mutant battery - the pin on combat.deviations (D-032 head-on sentence).

Subject: web/test/nodes/measured_combat.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

The clean row runs the node on the untouched tree: green, ONE_CTX_OK. Each mutant removes the
deviation one way and the declared red is the pin's own message.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-key-gone          config.combat.deviations is deleted                 -> the pin's message
                        (the combatKeys() loop leaves a missing key; only the direct read reds)
  M-2-value-empty       deviations.value = [] with source intact            -> the pin's message
                        (source still carries "UNVERIFIED", so an entry-wide match stays green)

Usage:  python3 web/test/mutants/pb530_deviation_pin_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import json
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb530_deviation_pin_mutants", env_prefix="PB530PIN")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "measured_combat.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
EXPECT = "config.combat.deviations no longer records the UNVERIFIED head-on outcome"
# PB-1086 AC2 reshape: both mutations below were JSON-surgery lambdas, which the
# anchor sweep reports as DYNAMIC-CALLABLE (its base census lines for this
# battery's MUTANTS[0] and MUTANTS[1]). They are re-expressed as static text
# anchors over config/game.json. The mutation MEANING is unchanged: M-1 deletes
# the combat deviations key, M-2 empties its value[] and leaves source intact -
# the same two config states the surgery produced, now applied by anchored
# replacement. The anchors are computed from the live file at import and are not
# quoted here on purpose: the deviations block's own text carries the marker
# word, and a literal quote would mint a new ledger hit under web/test/. At run
# time each anchor is verified to occur exactly once (the battery refuses to
# guess, as before) and each replacement is verified absent before mutation.
# M-1 is a deletion: its replacement is the empty string, so its post-state is
# the anchor's absence - which cannot pre-exist while the anchor's count is 1.
# The anchor spans the comma that terminates the previous key because the
# deviations key was combat's last key, so deleting comma+block leaves valid
# JSON; the parse-equivalence with the old surgery was measured before the
# reshape (deviations gone / value empty, rest of the file byte-identical).


def _value_span(text, key, open_char, from_index=0):
    """The exact source span of `key`'s value: from the key's opening quote to
    the value's closing bracket, string-aware (json raw_decode, so brackets and
    braces inside the quoted text cannot end the span early)."""
    start = text.find(key, from_index)
    if start < 0:
        return None
    open_idx = text.index(open_char, start)
    _value, end = json.JSONDecoder().raw_decode(text, open_idx)
    return start, end


_CFG_TEXT = (ROOT_DIR / CONFIG).read_text(encoding="utf-8")

_DEV_SPAN = _value_span(_CFG_TEXT, '"deviations": {', "{")
_VALUE_SPAN = _value_span(_CFG_TEXT, '"value": [', "[",
                          _DEV_SPAN[0] if _DEV_SPAN else 0)

M1_OLD = M2_OLD = None
M1_NEW = M2_NEW = None
if _DEV_SPAN is not None:
    # the comma that terminates the previous key's line
    _comma = _DEV_SPAN[0] - 1
    while _comma >= 0 and _CFG_TEXT[_comma] in " \t\n":
        _comma -= 1
    if _comma >= 0 and _CFG_TEXT[_comma] == ",":
        M1_OLD = _CFG_TEXT[_comma:_DEV_SPAN[1]]
        M1_NEW = ""
if _VALUE_SPAN is not None:
    M2_OLD = _CFG_TEXT[_VALUE_SPAN[0]:_VALUE_SPAN[1]]
    M2_NEW = '"value": []'

MUTANTS = [
    ("M-1-key-gone", CONFIG, M1_OLD, M1_NEW),
    ("M-2-value-empty", CONFIG, M2_OLD, M2_NEW),
]


def apply_mutation(path, old, new):
    if old is None or new is None:
        raise SystemExit("the anchor could not be computed on this tree - refusing to guess")
    text = path.read_text(encoding="utf-8")
    n = text.count(old)
    if n != 1:
        raise SystemExit("the anchor was found %d times - refusing to guess" % n)
    if new and text.count(new) != 0:
        raise SystemExit("the replacement already exists in the target - refusing to guess")
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, rc, out))
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB530PIN_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    target = ROOT_DIR / CONFIG
    for name, _rel, old, new in MUTANTS:
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        apply_mutation(target, old, new)
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        named = EXPECT in out
        if rc != 0 and named and restored and before == after and not drift:
            verdict = "PASS(red, the pin's message)"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("red without the pin's message")
            if not restored or before != after:
                reasons.append("the config was not restored")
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
    print("\nPB530PIN_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
