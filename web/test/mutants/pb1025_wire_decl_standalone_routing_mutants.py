#!/usr/bin/env python3
"""PB-1025 mutant battery - the requiresWire declaration is load-bearing for the standalone route.

Card: Dev Tasks/PB-1025 AC3. Base 3368367ecf2a04502b9ce9aa7094907b57cc05da (batch tip; census
#19953 re-measured at this base, census-base.out). Tip: the commit carrying the 54 EOF declarations
(HEAD= line below names the bytes graded).

What this battery grades is the DECLARATION, not a node's arms. At base, each wire-class pin run
standalone under _only.mjs died on its raw wire error (measured per node, quoted below). The
declaration routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam), where it
grades on the suite's own server-backed ctx. Each mutant removes or falsifies the declaration and
the pin MUST red back to the raw wire error measured at base - the string is the census's, not the
edit's, so the red proves the declaration was carrying the routing:

  M-1-strip-serverwire-decl    pb153_facility.mjs loses its declaration ->
                               "TypeError: Failed to parse URL from undefined/api/board"
  M-2-strip-registry-decl      account_ops.mjs loses its declaration ->
                               "TypeError: ctx.register is not a function"
  M-3-false-flip-registry-decl ws_single_socket.mjs declares requiresWire = false ->
                               the harness reads the export by truthiness (_only.mjs `mod &&
                               mod.requiresWire`), false falls through to the helper ctx ->
                               "TypeError: ctx.register is not a function"
  M-4-revert-skip-seam         _only.mjs loses the wire-route .skip catch (PM #20034: the seam
                               added by ded7412e must be load-bearing too) -> the 4 skip-class
                               pins red back to the base-measured UNCAUGHT SkipError at rc=1
                               (the pre-seam dumps, fragments quoted below), while a
                               representative ONE_OK pin (pb153_facility) is unchanged: the
                               catch only ever intercepted err.skip, and ONE_OK pins never
                               throw it. Same binding discipline; the graded red is again the
                               harness's error string, never a node arm (PB-803 note holds).

Legs:
  standalone: node web/test/nodes/_only.mjs <file>          (the census driver, wire route)
  in-suite:   OPENCHQ_NODES_ONLY=<file> node web/test/run.mjs (the runNodeTests ctx)
The CONTROL (clean tree) must be green on BOTH legs for the three mutant-target nodes, and the
four skip-class pins (pb163_inspect, pb804_order_stamps, render, site_assets) must print their
clean named "SKIP <file>: <node's own reason>" line at rc=0 - the PB-1025 seam in _only.mjs. The
mutants grade the STANDALONE leg only, on purpose: runNodeTests never reads requiresWire (run.mjs
hands every pin the full suite ctx regardless), so the declaration is inert in-suite and a mutant
cannot red that leg - running it per mutant would be theater, and the control's in-suite green
plus the gate-suite at tip carry the in-suite claim. Disclosed here rather than hidden in a row.

PB-803 disclosure: refuse_self_mutation is NOT called. The rule exists because a row editing its
graded node "can green by deleting the assertion it fails" - here the required red is the HARNESS's
raw wire error string measured at base, never a node arm; the node's run() is untouched by every
row; and the card's AC3 explicitly orders the strip-the-declaration mutant. The self-mutation
green-by-deletion shape cannot occur: stripping the export line can only move the verdict toward
the raw wire error. If the gate rules the PB-803 shape absolute, the fallback row set mutates
_only.mjs's routing branch instead - stated in the ship record's honest list.

Usage:  python3 web/test/mutants/pb1025_wire_decl_standalone_routing_mutants.py \
          [--worktree <path>] [--log <path>]
The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the target file's md5 before==after printed on its own line.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1025_wire_decl_standalone_routing_mutants", env_prefix="PB1025")

DECL = "export const requiresWire = true;\n"
CTRL_NODES = ["pb153_facility.mjs", "account_ops.mjs", "ws_single_socket.mjs"]
# Control expected standalone verdicts, measured at the tip (tip-verdicts.out): the sweep's 50
# one_ok include all three targets; the 4 non-one_ok rows are the skip class below.
CTRL_EXPECT = {
    "pb153_facility.mjs": "ONE_OK pb153_facility.mjs",
    "account_ops.mjs": "ONE_OK account_ops.mjs",
    "ws_single_socket.mjs": "ONE_OK ws_single_socket.mjs",
}
# The skip class: declared pins whose precondition is suite-internal state (the board extract)
# skip honestly standalone. Graded here as clean NAMED lines (rc=0, "SKIP <file>: ...") - the
# PB-1025 seam in _only.mjs - not as ONE_OK. Their in-suite green is carried by the gate-suite
# at tip (all four are among the passing 568), not by an in-suite leg here: under NODES_ONLY the
# extract-creating leg does not run, so they skip there too - mode-specific, identical at base.
SKIP_NODES = ["pb163_inspect.mjs", "pb804_order_stamps.mjs", "render.mjs", "site_assets.mjs"]

NODES_REL = "web/test/nodes/"

# The M-4 seam anchor: the exact wire-route .skip catch added by ded7412e, and the pre-seam
# bare call it reverts to. Occurs exactly once in _only.mjs (the anchor check below enforces).
SEAM_OLD = (
    "    try {\n"
    "      await runWireNodeStandalone(file);\n"
    "    } catch (err) {\n"
    "      if (!err || !err.skip) throw err;\n"
    '      skipLine = "SKIP " + file + ": " + (err.message || String(err));\n'
    "    }\n"
)
SEAM_NEW = "    await runWireNodeStandalone(file);\n"

# (name, root-relative target file, old anchor, new text, required raw wire error - the BASE-measured string)
# The target is ROOT-RELATIVE on purpose (house shape): the PB-887 sweeper's rel_of() resolves only
# existing root-relative paths, so bare basenames left these rows dynamic/unclear - 3 unchecked
# anchors at 3d66c21e, sweep UNCHECKED 73->76. The _only.mjs driver takes the basename; derived
# at the use site below, so the graded behaviour is unchanged and the sweep can now COUNT the rows.
MUTANTS = [
    ("M-1-strip-serverwire-decl", NODES_REL + "pb153_facility.mjs", DECL, "",
     "TypeError: Failed to parse URL from undefined/api/board"),
    ("M-2-strip-registry-decl", NODES_REL + "account_ops.mjs", DECL, "",
     "TypeError: ctx.register is not a function"),
    ("M-3-false-flip-registry-decl", NODES_REL + "ws_single_socket.mjs",
     "export const requiresWire = true;", "export const requiresWire = false; // MUTANT M-3",
     "TypeError: ctx.register is not a function"),
    ("M-4-revert-skip-seam", "web/test/nodes/_only.mjs", SEAM_OLD, SEAM_NEW, None),
]

# M-4's red set (PM #20034): the four skip-class pins must red back to the base-measured
# uncaught SkipError at rc=1. The fragments are the messages the pre-seam dumps carried
# (measured 2026-12-28, the four-pin SkipError run) - stable node strings, not edit-derived.
M4_SKIP_PINS = [
    ("pb163_inspect.mjs", "the live purchase and the frame it produces cannot be measured"),
    ("pb804_order_stamps.mjs", "the order pick needs the terrain table"),
    ("render.mjs", "board_paint: no board extract on this host"),
    ("site_assets.mjs", "site_assets: no board extract on this host"),
]
M4_ONEOK_PIN = "pb153_facility.mjs"


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra):
    env = dict(os.environ)
    for k in ("OPENCHQ_DATA", "OPENCHQ_WEB_DATA", "OPENCHQ_CONFIG"):
        env.pop(k, None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                          timeout=900)
    return proc.returncode, proc.stdout


def run_standalone(fname):
    return run_leg(["node", "web/test/nodes/_only.mjs", fname], {})


def run_in_suite(fname):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": fname})


def run_seam_mutant(name, rel, old, new, baseline):
    """The M-4 seam row: revert _only.mjs's wire-route .skip catch, grade the skip-class red
    set (4 pins -> uncaught SkipError at rc=1) plus the ONE_OK invariance (pb153 unchanged),
    restore. Same binding discipline as the pin rows: md5 before==after, drift-checked,
    dirty baseline compare. The graded red is the harness's uncaught SkipError - never a node
    arm - so the PB-803 reasoning holds for this row too."""
    target = WT / rel
    original = target.read_bytes()
    before = hashlib.md5(original).hexdigest()
    text = original.decode("utf-8")
    if text.count(old) != 1:
        return (name, "FAIL(the anchor occurs %d times)" % text.count(old), None, "")
    target.write_bytes(text.replace(old, new).encode("utf-8"))
    mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
    legs = []
    try:
        for pin, frag in M4_SKIP_PINS:
            rc, out = run_standalone(pin)
            ok = rc != 0 and "SkipError" in out and frag in out
            legs.append((pin, ok, "rc=%s uncaught-SkipError+fragment=%s" % (rc, ok)))
        u_rc, u_out = run_standalone(M4_ONEOK_PIN)
        oneok_ok = u_rc == 0 and CTRL_EXPECT[M4_ONEOK_PIN] in u_out
        legs.append((M4_ONEOK_PIN, oneok_ok, "rc=%s ONE_OK-unchanged=%s" % (u_rc, oneok_ok)))
    finally:
        target.write_bytes(original)
        restored = target.read_bytes() == original
        after = hashlib.md5(target.read_bytes()).hexdigest()
        drift = dirty_set() != baseline
    md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
        rel, before, mutated_md5, after, restored)
    detail = "\n".join("  %-28s %s" % (p, d) for p, _, d in legs)
    greens = sum(1 for _, ok, _ in legs if ok)
    if greens == len(legs) and restored and before == after and not drift:
        return (name, "PASS(4 skip pins red back to the uncaught SkipError, ONE_OK unchanged) | "
                + md5_line, None, detail)
    bad = [p for p, ok, _ in legs if not ok]
    reasons = []
    if bad:
        reasons.append("not as graded: %s" % ",".join(bad))
    if not restored or before != after:
        reasons.append("the file was not restored")
    if drift:
        reasons.append("the tree was dirty before or after")
    return (name, "FAIL(" + "; ".join(reasons) + ") | " + md5_line, None, detail)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # CONTROL first: the three mutant-target nodes green on BOTH legs, then the four skip-class
    # pins printing their clean named SKIP line (rc=0) - the AC2 verdict set, graded clean.
    ctrl_ok = True
    for fname in CTRL_NODES:
        s_rc, s_out = run_standalone(fname)
        i_rc, i_out = run_in_suite(fname)
        want = CTRL_EXPECT[fname]
        s_green = s_rc == 0 and want in s_out
        i_green = i_rc == 0 and "0 failed" in i_out and "1 passed" in i_out
        ctrl_ok = ctrl_ok and s_green and i_green
        rows.append(("M0-clean-%s" % fname.replace(".mjs", ""),
                     "PASS" if (s_green and i_green) else "FAIL(GREEN REQUIRED)", s_rc,
                     "standalone rc=%s want=[%s] got-tail=[%s]\nin-suite rc=%s tail=[%s]" % (
                         s_rc, want, s_out.strip().splitlines()[-1] if s_out.strip() else "",
                         i_rc, i_out.strip().splitlines()[-1] if i_out.strip() else "")))
    for fname in SKIP_NODES:
        s_rc, s_out = run_standalone(fname)
        named = [l for l in s_out.splitlines() if l.startswith("SKIP " + fname + ": ")]
        s_green = s_rc == 0 and len(named) == 1
        ctrl_ok = ctrl_ok and s_green
        rows.append(("M0-skipline-%s" % fname.replace(".mjs", ""),
                     "PASS" if s_green else "FAIL(NAMED SKIP LINE REQUIRED)", s_rc,
                     "standalone rc=%s\n%s" % (s_rc, s_out)))
    if not ctrl_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, want_err in MUTANTS:
        if name == "M-4-revert-skip-seam":
            rows.append(run_seam_mutant(name, rel, old, new, baseline))
            continue
        target = WT / rel
        base = pathlib.PurePath(rel).name
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone(base)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        red = s_rc != 0 and want_err in s_out
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if red and restored and before == after and not drift:
            verdict = "PASS(red standalone on the base-measured wire error) | " + md5_line
        else:
            reasons = []
            if not red:
                reasons.append("standalone not red on [%s] (rc=%s tail=[%s])" % (
                    want_err, s_rc, s_out.strip().splitlines()[-1] if s_out.strip() else ""))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc, "standalone rc=%s\n%s" % (s_rc, s_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1025_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-32s %s" % (row_name, verdict.split(" | ")[0]))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())