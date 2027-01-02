#!/usr/bin/env python3
"""PB-1099 mutant battery - the peacetime placement-legality characterization guard.

PB-1099's subject is the peace-vs-war branch of the placement rule: the mask's peacetime arm
(placement.mjs:543 at base 18a2b3d, the peaceGroundCells union) versus the wartime site loop
below it, with canPlace's peace refusal (:673) reading the same peaceActive flag. pb1099_
peace_placement.mjs pins the served buy path at base - 1986 cold-war peace and 1942 war, tank
placement on (a) own city, (b) own base (a SYNTHETIC base-kind site: the shipped world has no
base-kind site in any era), (c) open land inside a friendly country, (d) open land outside -
recording accept/refuse, cash charged, the mask byte the client highlight draws, and the
refusal text family per row. This battery flips the branch gate itself - one row per mutant
the card names - and grades the exact arm set each mutation reddens. The committed diff stays
tests-only: the product file is mutated at runtime and restored byte-for-byte, with its md5
printed before/mutated/after on every row.

Card of record: /mnt/nas/host-ops/openchq/pb1099/pb1099_card.md (PM #21232 item 3), AC3:
"a mutant forcing the war-time rule in peace changes at least row (c); md5 restored,
dirty 0/0".

Rows (standalone AND in-suite red on the declared set - the pin is pure, so a product
mutation reddens both legs identically):
  M-1-force-war-rule-in-peace
      placement.mjs:543  if (peaceActive(match) && domain === "land" && layer === "ground") {
                      ->  if (false && peaceActive(...)) {   (the war mask at peace too)
      -> leg RED on exactly {V, C, H, T} (measured): 1986 row (c) - open land inside a
         friendly country - flips accepted -> refused, so its verdict (V), its cash charge
         (C, -20000 -> 0), the 1986 mask record (H: count 4825 -> 223, rule
         sentence, row-c byte 1 -> 0) and the row (c) refusal family (T: none ->
         peace-neutral: canPlace's own peace refusal still reads the true peaceActive
         flag, so the neutral sentence + the p.31 sentence remain) all move. Row (d) and
         every 1942 row hold: the war side of the branch is untouched. The card's
         "changes at least row (c)" is row (c)'s V mark.
  M-2-force-peace-rule-in-war
      placement.mjs:543  same anchor -> if (true && domain === "land" && layer === "ground") {
                     (the peace mask at war too)
      -> leg RED on exactly {V, C, H, T} (measured): the mirror image - 1942 row (c) flips
         refused -> accepted (V), the 1942 mask record moves (H: count 253 -> 12707, peace
         flag false -> true), row (c)'s cash charge moves 0 -> -20000 (C) and its family
         moves war-site -> none (T). 1986 and rows (a)/(b)/(d) hold: the city and
         synthetic-base cells are legal under both masks, and row (d)'s neutral cell stays
         outside the peace ground union.

Every anchor occurs exactly once at base 18a2b3d (verified before writing these rows:
`if (peaceActive(match) && domain === "land" && layer === "ground") {` x1 at :543; the
canPlace peace refusal at :673 is a `const peaceLand = ...` line and is NOT the anchor -
mutating the mask branch alone is the card's mutant, and the refusal branch keeps reading
the true flag, which is what the measured red sets record).

Pins:   pb1099_peace_placement.mjs
  standalone: node web/test/nodes/_only.mjs pb1099_peace_placement.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb1099_peace_placement.mjs node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1099_peace_placement_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the edited file's md5 before==after printed on its own line.
The legs clear OPENCHQ_DATA (pb1012 shape): the pin grades on the bundled world.json grid,
which agrees with the extract on every cell the pin reads (measured, ac1-census.md), and the
real account database is never opened. The gate-suite leg (AC4) runs the same pin with the
extract present and must stay green there too.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1099_peace_placement_mutants", env_prefix="PB1099")

PINS = ["pb1099_peace_placement.mjs"]
SUBJECT_REL = "web/server/placement.mjs"

PEACE_BRANCH_ANCHOR = '  if (peaceActive(match) && domain === "land" && layer === "ground") {'

# (name, file, old anchor, new text, standalone red arms, in-suite red arms)
MUTANTS = [
    ("M-1-force-war-rule-in-peace", SUBJECT_REL,
     PEACE_BRANCH_ANCHOR,
     '  if (false && peaceActive(match) && domain === "land" && layer === "ground") {'
     ' // PB-1099 M-1: the war rule at peace',
     ["V", "C", "H", "T"], ["V", "C", "H", "T"]),
    ("M-2-force-peace-rule-in-war", SUBJECT_REL,
     PEACE_BRANCH_ANCHOR,
     '  if (true && domain === "land" && layer === "ground") {'
     ' // PB-1099 M-2: the peace rule at war',
     ["V", "C", "H", "T"], ["V", "C", "H", "T"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the pin grades on the bundled
    world grid and the real account database is never opened. The caller controls
    OPENCHQ_NODES_ONLY per leg."""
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
    """The arm prefixes of one joined failure message. The pin joins its red marks with ' | '
    and each mark reads 'V: ...' / 'C: ...' / 'H: ...' / 'T: ...'; a guard fail reads
    'S0: ...'. The driver may prefix the throw with 'node test <name>: ' - strip it, then read
    each arm off its mark label."""
    msg = re.sub(r"^node test [A-Za-z0-9_]+: ", "", msg)
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([VCHTS])\d*:", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    """The arm set of one standalone leg. The pin collects every red mark and throws ONCE with
    them joined, so the first `Error:` line carries the whole set."""
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line
    (em dash). NON-GREEDY: the pin's own marks carry em dashes, so a greedy .* would eat the
    message to the LAST em dash and capture nothing arm-shaped."""
    for m in re.finditer(r"^failed: .*? \u2014 (.+)$", out, re.M):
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
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT placement file,
    # never the pin; refuse_self_mutation confirms the split.
    refuse_self_mutation("pb1099_peace_placement_mutants", PINS, MUTANTS)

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
    print("PB1099_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-38s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())