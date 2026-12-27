#!/usr/bin/env python3
"""PB-1011 mutant battery - the census-ctx discrimination pin grades the ROUTING contract.

PB-1011's subject is the harness seam, not the product: _only.mjs must hand a PURE pin (one
that declares neither requiresWire nor requiresCtx) the bare {} census ctx, and must never
route a pure pin through runWireNodeStandalone. pb1011_census_ctx_discrimination.mjs is pure
and grades both halves from the caller's synchronous stack frame:

  A  census-direct call: the ctx must be bare {} - no base/register/socket, no keys at all
  B  the pin was called via runWireNodeStandalone without declaring requiresWire (blanket
     delegation - the PB-1008 blast-radius class; frodo #19785 s5 showed a ctx-only assertion
     can never redden the wire ctx, so the detection reads the caller)

The battery mutates the HARNESS (web/test/nodes/_only.mjs - a web/test/ file like every byte
this card may touch), never the graded pin (PB-803 refuse_self_mutation covers that).

Per-leg expectations, per frodo #19792 s3's driver ruling: _only.mjs belongs to the standalone
leg ONLY; the in-suite leg is driven by run.mjs and never loads _only.mjs, so a harness mutant
reddens the standalone leg and CANNOT reach the in-suite leg. Each row therefore declares its
standalone red-arm set AND its in-suite expectation (green = no arms); "exact 1:1 arm sets"
means each leg's red arms equal its declared set, not that both legs red.

  M-1 census-pure-ctx-wire-members: the pure-pin branch of _only.mjs enriches the census ctx
      with wire members (base/port/register/socket). Standalone: red arm A exactly. In-suite:
      green (run.mjs drives, _only.mjs is not loaded).

The blanket delegation itself stays a PROBE, not a committed row (#19809 / frodo #19781):
it is graded on the two-direction flip table over the whole census (pb1011_census.py) and on
the pin-level detection probe (pb1011_blanket_pin_probe.py, arm B), both on the NAS evidence.

Every anchor occurs exactly once at base 0ea2de1 (verified before writing this row).

Pins:   pb1011_census_ctx_discrimination.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1011_census_ctx_discrimination_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the edited file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on the server's bundled board and the real
account database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1011_census_ctx_discrimination_mutants", env_prefix="PB1011")

PINS = ["pb1011_census_ctx_discrimination.mjs"]
ONLY_REL = "web/test/nodes/_only.mjs"

# The pure-pin else-branch of _only.mjs. Occurs exactly once at base 0ea2de1:
# the requiresCtx branch calls mod.run(makeContext(...)), not mod.run({}).
PURE_OLD = "    await mod.run({});"
PURE_NEW = ('    await mod.run({ base: "", port: 0, register: null, socket: null });'
            ' // MUTANT M-1: the census ctx of a pure pin, enriched with wire members')

# (name, file, old anchor, new text, standalone red arms, in-suite red arms ([] = green required))
MUTANTS = [
    ("M-1-census-pure-ctx-wire-members", ONLY_REL, PURE_OLD, PURE_NEW, ["A"], []),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {}, timeout=300)


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message: 'A: ... | A: ...' -> ['A']."""
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([AB]):", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    """The arm set of one standalone leg. The pin collects every red arm and throws ONCE with
    them joined, so the first `Error:` line carries the whole set."""
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line (em dash);
    the `node test failed:` line repeats the same msg and the tally line carries no arm."""
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def grade_leg(rc, arms, wanted):
    """True when the leg matches its declared expectation: green (wanted == []) or red on
    exactly the declared arm set."""
    if wanted == []:
        return rc == 0 and not arms
    return rc != 0 and arms == sorted(set(wanted))


def main():
    # PB-803: no row may edit a node it grades. Every row carries the HARNESS file, never the pin.
    refuse_self_mutation("pb1011_census_ctx_discrimination_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    m0_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, s_wanted, i_wanted in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone(PINS[0])
            i_rc, i_out = run_in_suite(PINS[0])
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        s_ok = grade_leg(s_rc, s_arms, s_wanted)
        i_ok = grade_leg(i_rc, i_arms, i_wanted)
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        want_s = " + ".join(s_wanted) if s_wanted else "green"
        want_i = " + ".join(i_wanted) if i_wanted else "green"
        if s_ok and i_ok and restored and before == after and not drift:
            verdict = ("PASS(red %s standalone | in-suite %s) | %s" % (want_s, want_i, md5_line))
        else:
            reasons = []
            if not s_ok:
                reasons.append("standalone not on its arm set (rc=%s arms=%s, wanted %s)"
                               % (s_rc, s_arms, want_s))
            if not i_ok:
                reasons.append("in-suite not on its expectation (rc=%s arms=%s, wanted %s)"
                               % (i_rc, i_arms, want_i))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1011_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-38s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())