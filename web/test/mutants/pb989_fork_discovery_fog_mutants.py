# PB-989 mutant battery: the fork door's discovery-persistence door (pb989_fork_discovery_fog).
#
# The film format records no fog delta (history.packMatch's whitelist has no siteKnown slot;
# appendFrame's frame carries {round, clock, events, strengths, owners}), the start row freezes at
# round 0, and the fork door rebuilds from those - so a forked concealed war carries the generator's
# capital presets and re-announces every discovery the original war made. The room/slot-row door
# (pb472(h)) is the contrast: a save/load does NOT re-announce.
#
# Every mutant mutates a product file and restores it byte-for-byte (the AC3 md5 proof), and the
# restored md5 literal is printed on its own line before the comparison (the #19018 nit shape: a
# match backed by a visible value, not a bare token). The binding #19283/#19284 header block
# (worktree= HEAD=, dirty(before)=N) is the harness's line one plus this file's dirty count.
#
# Four mutants, and the arm sets they must red, as measured on this pin:
#   M-1-fork-strips-the-preset   history.mjs's fork site-map writes known: 0 onto every owned row -
#                                the forked capital loses even the generator's preset ->
#                                {pb989-fork-fog-is-the-opening-fog}
#   M-2-era-gate-dead            discoveries.mjs's era gate contradicts itself and never fires - the
#                                sweep runs on the 1942 fork too -> {pb989-rolled-era-fork-quiet}
#   M-3-any-known-site-reads-as-known  discoveries.mjs's once-only skip fires on ANY known bit - the
#                                forked red capital (preset 0x10) reads as "known" to blue's sweep
#                                and stays silent -> {pb989-forked-war-reannounces}
#   M-4-once-only-skip-dead      discoveries.mjs's skip is dead - the original war re-announces on
#                                re-sweep -> {pb989-original-stays-silent}
# The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
# equal the declared set exactly - a battery that credits a substring signs a mutant that reds every
# arm. The four sets are distinct and single-arm, so no mutant can sign for another's.
#
# The tree must be clean before and after the mutated file is concerned; each mutant is restored
# byte-for-byte and the mutated file's md5 must be identical after restore.
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb989_fork_discovery_fog_mutants", env_prefix="PB989")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb989_fork_discovery_fog.mjs"

# Anchors, each verified count==1 at cut time:
# - history.mjs:307 the fork door's site-map return (the owners overlay on the frozen start row).
# - discoveries.mjs:118 the era gate (concealed era only).
# - discoveries.mjs:129 the once-only skip (the seat's own known bit).
FORK_MAP = """    return { ...site, owner: owners.get(String(site.id)) };"""
FORK_MAP_STRIP = """    return { ...site, owner: owners.get(String(site.id)), known: 0 }; // PB-989 M-1: the fork strips every known bit"""

ERA_GATE = """  if (String(match.era) !== CONCEALED_ERA) return [];"""
ERA_GATE_DEAD = """  if (String(match.era) !== CONCEALED_ERA && String(match.era) === CONCEALED_ERA) return []; // PB-989 M-2: the era gate contradicts itself - dead"""

SKIP = """    if ((known & bit) !== 0) continue;"""
SKIP_EITHER = """    if ((known & (KNOWN_BIT.blue | KNOWN_BIT.red)) !== 0) continue; // PB-989 M-3: any known site reads as known"""
SKIP_DEAD = """    if (false && (known & bit) !== 0) continue; // PB-989 M-4: the once-only skip is dead"""

MUTANTS = [
    ("M-1-fork-strips-the-preset", "web/server/history.mjs", FORK_MAP, FORK_MAP_STRIP,
     ["pb989-fork-fog-is-the-opening-fog"]),
    ("M-2-era-gate-dead", "web/server/discoveries.mjs", ERA_GATE, ERA_GATE_DEAD,
     ["pb989-rolled-era-fork-quiet"]),
    ("M-3-any-known-site-reads-as-known", "web/server/discoveries.mjs", SKIP, SKIP_EITHER,
     ["pb989-forked-war-reannounces"]),
    ("M-4-once-only-skip-dead", "web/server/discoveries.mjs", SKIP, SKIP_DEAD,
     ["pb989-original-stays-silent"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb989_fork_discovery_fog.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb989-[a-z0-9-]+)\)", out)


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
    print("\nPB989_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())