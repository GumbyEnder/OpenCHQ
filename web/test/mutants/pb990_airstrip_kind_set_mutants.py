# PB-990 mutant battery: the airstrip KIND SET and its three readers (pb990_airstrip_kind_set).
#
# AIRSTRIP_KINDS (air.mjs:104) = {city, capital, base, facility}; isAirStrip (:106-107) is the one
# predicate baseFor's strip filter (:242 - briefing base/canFly AND sendMission's no-base door :909)
# and transferPlane's siteOk (:458 - the berth acceptance/refusal) share. pb975_air_berth_doors's
# census recorded the base+facility entries as "measured census ground for a future card" - the
# membership of "facility" (PB-153's type-5 oil field) vs the type-0 "oilfield" sketch row is dark
# on both remotes, and this battery reds exactly that.
#
# Every mutant mutates a product file and restores it byte-for-byte (the AC3 md5 proof), and the
# restored md5 literal is printed on its own line before the comparison (the #19018 nit shape: a
# match backed by a visible value, not a bare token). The binding #19283/#19284 header block
# (worktree= HEAD=, dirty(before)=N) is the harness's line one plus this file's dirty count.
#
# Four mutants, and the arm sets they must red, as measured on this pin:
#   M-1-facility-entry-gone       air.mjs's set drops "facility" - the original's oil field stops
#                                 being an airstrip at all three readers ->
#                                 {pb990-facility-cell-is-the-base,
#                                  pb990-facility-cell-is-a-berth,
#                                  pb990-mission-launches-from-facility}
#   M-2-kind-set-always-true      isAirStrip returns true for every kind - the type-0 sketch well
#                                 becomes a berth AND a base -> {pb990-sketch-well-is-no-berth,
#                                 pb990-sketch-well-is-no-base}
#   M-3-transfer-kind-door-gone   transferPlane's siteOk drops the kind test (owner only) ->
#                                 {pb990-sketch-well-is-no-berth}
#   M-4-base-door-kind-check-gone baseFor's strip filter drops the kind test (owner only) ->
#                                 {pb990-sketch-well-is-no-base}
# The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
# equal the declared set exactly - a battery that credits a substring signs a mutant that reds every
# arm. The four sets are distinct, so no mutant can sign for another's.
#
# The tree must be clean before and after the mutated file is concerned; each mutant is restored
# byte-for-byte and the mutated file's md5 must be identical after restore.
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb990_airstrip_kind_set_mutants", env_prefix="PB990")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb990_airstrip_kind_set.mjs"

# Anchors, each verified count==1 at cut time (all in air.mjs):
# - :104 the kind set itself.
# - :107 the one predicate every reader calls.
# - :242 baseFor's strip filter (briefing + the no-base door).
# - :458 transferPlane's berth acceptance.
KIND_SET = """export const AIRSTRIP_KINDS = new Set(["city", "capital", "base", "facility"]);"""
KIND_SET_NO_FACILITY = """export const AIRSTRIP_KINDS = new Set(["city", "capital", "base"]); // PB-990 M-1: the facility entry is gone"""

PREDICATE = """  return AIRSTRIP_KINDS.has(String(kind));"""
PREDICATE_ALWAYS = """  return true; // PB-990 M-2: the kind set is dead - every kind is an airstrip"""

STRIPS_FILTER = """  const strips = (match.sites || []).filter((site) => site && site.owner === side && isAirStrip(site.kind));"""
STRIPS_NO_KIND = """  const strips = (match.sites || []).filter((site) => site && site.owner === side); // PB-990 M-4: the base door's kind check is gone"""

SITE_OK = """  const siteOk = Boolean(site) && site.owner === side && isAirStrip(site.kind);"""
SITE_OK_NO_KIND = """  const siteOk = Boolean(site) && site.owner === side; // PB-990 M-3: the transfer door's kind check is gone"""

MUTANTS = [
    ("M-1-facility-entry-gone", "web/server/air.mjs", KIND_SET, KIND_SET_NO_FACILITY,
     ["pb990-facility-cell-is-the-base", "pb990-facility-cell-is-a-berth",
      "pb990-mission-launches-from-facility"]),
    ("M-2-kind-set-always-true", "web/server/air.mjs", PREDICATE, PREDICATE_ALWAYS,
     ["pb990-sketch-well-is-no-berth", "pb990-sketch-well-is-no-base"]),
    ("M-3-transfer-kind-door-gone", "web/server/air.mjs", SITE_OK, SITE_OK_NO_KIND,
     ["pb990-sketch-well-is-no-berth"]),
    ("M-4-base-door-kind-check-gone", "web/server/air.mjs", STRIPS_FILTER, STRIPS_NO_KIND,
     ["pb990-sketch-well-is-no-base"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb990_airstrip_kind_set.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb990-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5_hex))
            restored_md5 = restored_md5_hex == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB990_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())