#!/usr/bin/env python3
"""PB-908 mutant battery - run-one-node.mjs's pid-scoped OPENCHQ_WEB_DATA isolation.

The claim is narrow: every arm PB-908 pins has a defect in web/test/run-one-node.mjs's store
isolation that lets a door-level node die on its own leftover, write the real dev store
(~/.local/share/openchq), or leak its throwaway dir, and the pin notices. A mutant that stays
green means the arm it targets does not exist.

Verify-first (the card's AC1/AC3): the defect is measured, not assumed - on wt-pb908 at 86b8f61
before the fix, run 1 of pb903_endgame_resign_door_guards.mjs via run-one-node exited 0 and moved
the real store's rooms table 10 -> 13; run 2 died on its own leftover ("The match is already
over."). The battery grades web/test/run-one-node.mjs through the pin
web/test/nodes/pb908_run_one_node_web_data_isolation.mjs, run via _only.mjs so the graded node is
never the edited file.

  M-1  (p908-second-run-ok)        the export drops its pid-scope - both runs share one
                                   fixed dir, so run 2 of the persisting node dies on the
                                   leftover from run 1
  M-2  (p908-throwaway-torn-down)  the teardown is neutered - the pid-scoped dir outlives the run
  M-3  (p908-caller-dir-respected) the export goes unconditional - a caller-set OPENCHQ_WEB_DATA
                                   is clobbered and its rows never land in the caller's dir

Three rows against the card's floor of two. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical, and the tree must be clean at the end (AC3/AC4).

Store state (PB-1071 re-cut): no row writes to the real dev store any more. PB-1013 (69e00d7)
gave the pb903 pin its own throwaway OPENCHQ_WEB_DATA door before the lobby import, so the
runner's export stopped being the only isolation - measured at base 77a1fe8: with the export
removed the pin stayed GREEN (rc=0, PB908_OK), the real store's rooms held at 3 (all pb788air
vehicles, zero p903 rows) across the pin and a direct double-run, and both runs printed
ONE_CTX_OK. The export's contract is now graded through its pid-scope: M-1 drops it, both runs
share one fixed dir, and run 2 dies on the leftover from run 1 there - the consecutive-run arm,
the export clause's own door (M-2 keys on torn-down, M-3 on caller-dir; the three keys stay
disjoint). M-1's leaked fixed dir matches the openchq-one-node-* glob and is swept with the
other throwaways after the row. The per-row pb903-vehicle reset and the final cleanup pass stay
as hygiene and as the AC3 delta proof's baseline. PB-913: the reset is rooms-AND-children.
matches.id and match_rounds.match_id are the room id (web/server/history.mjs startFilm/
appendFrame), so a rooms-only reset orphans the film rows the vehicle's rooms carry (frodo
#18353/#18356: matches 92->95, match_rounds 5555->5557 after one battery run). The reset
therefore deletes match_rounds and matches keyed by the p903 room ids BEFORE deleting the
rooms. Only pb903-vehicle rows are ever deleted; the battery never touches other rows -
pre-existing orphan rows belonging to other vehicles are left exactly as they are.

Usage:  python3 pb908_run_one_node_web_data_isolation_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb908_run_one_node_web_data_isolation_mutants", env_prefix="PB908")
RES = WT / "web" / "test" / "run-one-node.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb908_run_one_node_web_data_isolation.mjs"
REAL_DB = os.path.expanduser("~/.local/share/openchq/openchq.sqlite")

# Each old string occurs exactly once in web/test/run-one-node.mjs at 86b8f61 + the PB-908 fix;
# keep them verbatim or the row dies with NOT FOUND (the PB-836 lesson).
EXPORT = "if (ownsWebData) process.env.OPENCHQ_WEB_DATA = webDataDir;"
TEARDOWN = "  if (ownsWebData) rmSync(webDataDir, { recursive: true, force: true });"

MUTANTS = [
    ("M-1-pid-scope-dropped", RES, EXPORT,
     'if (ownsWebData) process.env.OPENCHQ_WEB_DATA = path.join(tmpdir(), "openchq-one-node-fixed"); // MUTANT M-1: pid-scope dropped - both runs share one fixed dir and run 2 dies on the leftover from run 1',
     "(p908-second-run-ok)",
     "(p908-second-run-ok) run 2 of pb903_endgame_resign_door_guards.mjs via run-one-node must exit 0 with ONE_CTX_OK - a persisting node must not die on its own leftover, got rc="),
    ("M-2-teardown-neutered", RES, TEARDOWN,
     '  if (ownsWebData && webDataDir === "/nonexistent-pb908-m2") rmSync(webDataDir, { recursive: true, force: true }); // MUTANT M-2: teardown neutered',
     "(p908-throwaway-torn-down)",
     "(p908-throwaway-torn-down) the runner must delete the pid-scoped OPENCHQ_WEB_DATA dir it owns when run 1 exits, leftover: "),
    ("M-3-export-unconditional", RES, EXPORT,
     "process.env.OPENCHQ_WEB_DATA = webDataDir; // MUTANT M-3: clobbers a caller-set OPENCHQ_WEB_DATA",
     "(p908-caller-dir-respected)",
     "(p908-caller-dir-respected) the runner must use the caller's OPENCHQ_WEB_DATA dir, not clobber it: "),
]


def md5(p):
    return hashlib.md5(pathlib.Path(p).read_bytes()).hexdigest()


def clean_p903_rows():
    """Delete only the rows the pb903 vehicle creates, and nothing else.

    PB-913 (frodo #18353/#18356): the old reset deleted `rooms` only. The vehicle's
    rooms carry film children - matches.id and match_rounds.match_id ARE the room id
    (web/server/history.mjs startFilm/appendFrame) - so every M-1/M-2 run left orphan
    match/round rows in the real dev store (measured: matches 92->95, match_rounds
    5555->5557 after one battery run). The reset now collects the vehicle's room ids
    FIRST, deletes their match_rounds and matches, then the rooms; a username sweep
    catches film rows whose room an older rooms-only reset already deleted. Rows of
    other vehicles (soakmxb, pb788air, perfmx, ...) are never touched, so a battery
    run leaves the store's row counts exactly as it found them (AC3)."""
    if not os.path.exists(REAL_DB):
        return "no-store"
    con = sqlite3.connect(REAL_DB)
    try:
        room_ids = [r[0] for r in con.execute(
            "SELECT id FROM rooms WHERE state LIKE ? ESCAPE '\\'", ('%"p903\\_%',))]
        deleted_rooms = deleted_matches = deleted_rounds = 0
        if room_ids:
            marks = ",".join("?" * len(room_ids))
            deleted_rounds = con.execute(
                "DELETE FROM match_rounds WHERE match_id IN (%s)" % marks, room_ids).rowcount
            deleted_matches = con.execute(
                "DELETE FROM matches WHERE id IN (%s)" % marks, room_ids).rowcount
        deleted_rooms = con.execute(
            "DELETE FROM rooms WHERE state LIKE ? ESCAPE '\\'", ('%"p903\\_%',)).rowcount
        # Historical-residue sweep: film rows whose room an older rooms-only reset
        # already deleted can no longer be found by room id; find them by the
        # vehicle's usernames instead.
        cur = con.execute(
            "DELETE FROM match_rounds WHERE match_id IN ("
            "SELECT id FROM matches WHERE blue_user LIKE ? ESCAPE '\\' "
            "OR red_user LIKE ? ESCAPE '\\')", ("p903\\_%", "p903\\_%"))
        deleted_rounds += cur.rowcount
        cur = con.execute(
            "DELETE FROM matches WHERE blue_user LIKE ? ESCAPE '\\' "
            "OR red_user LIKE ? ESCAPE '\\'", ("p903\\_%", "p903\\_%"))
        deleted_matches += cur.rowcount
        con.commit()
        return "del rooms=%d matches=%d rounds=%d" % (
            deleted_rooms, deleted_matches, deleted_rounds)
    finally:
        con.close()


def store_counts():
    """Row counts AND id-set digests of the three tables PB-913 guards, read-only.

    AC3 proof shape per frodo #18400: before/after delta = 0 on counts AND id sets -
    counts alone cannot see a delete-and-add swap. rooms/matches key on id,
    match_rounds keys on (match_id, round); the digests are sha256 over the sorted
    key lists, so the comparison is exact without shipping 5.5k rows over stdout."""
    if not os.path.exists(REAL_DB):
        return None
    con = sqlite3.connect("file:%s?mode=ro" % REAL_DB, uri=True)
    try:
        counts = tuple(con.execute("SELECT COUNT(*) FROM %s" % t).fetchone()[0]
                       for t in ("rooms", "matches", "match_rounds"))
        def digest(query, params=()):
            rows = sorted(str(r[0]) for r in con.execute(query, params))
            return hashlib.sha256("\n".join(rows).encode("utf-8")).hexdigest()[:16]
        ids = (
            digest("SELECT id FROM rooms"),
            digest("SELECT id FROM matches"),
            digest("SELECT match_id || ':' || round FROM match_rounds"),
        )
        return counts, ids
    finally:
        con.close()


def p903_residue():
    """Rows the pb903 vehicle could still own after a cleanup pass - must be zero,
    otherwise the battery itself is leaving the residue PB-913 exists to remove."""
    if not os.path.exists(REAL_DB):
        return 0
    con = sqlite3.connect("file:%s?mode=ro" % REAL_DB, uri=True)
    try:
        n = con.execute("SELECT COUNT(*) FROM rooms WHERE state LIKE ? ESCAPE '\\'",
                        ('%"p903\\_%',)).fetchone()[0]
        n += con.execute("SELECT COUNT(*) FROM matches WHERE blue_user LIKE ? ESCAPE '\\' "
                         "OR red_user LIKE ? ESCAPE '\\'",
                         ("p903\\_%", "p903\\_%")).fetchone()[0]
        n += con.execute("SELECT COUNT(*) FROM match_rounds WHERE match_id IN ("
                         "SELECT id FROM matches WHERE blue_user LIKE ? ESCAPE '\\' "
                         "OR red_user LIKE ? ESCAPE '\\')",
                         ("p903\\_%", "p903\\_%")).fetchone()[0]
        return n
    finally:
        con.close()


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def tmp_dirs():
    base = pathlib.Path(tempfile.gettempdir())
    return {p.name for p in base.glob("openchq-one-node-*") if p.is_dir()}


def sweep_leaked(seen):
    """Remove throwaway dirs a mutant row leaked (M-2's neutered teardown leaves one per run).
    Only dirs that did not exist before the row are touched."""
    swept = sorted(tmp_dirs() - seen)
    for name in swept:
        shutil.rmtree(tempfile.gettempdir() + "/" + name, ignore_errors=True)
    return len(swept)


def main():
    refuse_self_mutation("pb908_run_one_node_web_data_isolation_mutants", GRADED, MUTANTS)
    rows = []
    snap_before = store_counts()
    cleaned = clean_p903_rows()
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out,
                 "", "", "", "", cleaned))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing (%s)" % cleaned)
    for name, path, old, new, arm, label in MUTANTS:
        cleaned = clean_p903_rows()
        seen = tmp_dirs()
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", "", cleaned))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
            swept = sweep_leaked(seen)
            cleaned += " swept=%d" % swept
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label, cleaned))

    # PB-913: the battery owns the store it wrote into - one final cleanup pass after the
    # last row, then the AC3 proof: rooms/matches/match_rounds counts AND id sets identical
    # to the pre-run snapshot (frodo #18400: delta=0, not absolute zero) and zero p903 rows
    # left behind.
    cleaned = clean_p903_rows()
    snap_after = store_counts()
    residue = p903_residue()
    counts_before = snap_before[0] if snap_before else None
    counts_after = snap_after[0] if snap_after else None
    ids_before = snap_before[1] if snap_before else None
    ids_after = snap_after[1] if snap_after else None
    ac3 = ("AC3 store delta rooms/matches/match_rounds counts before=%s after=%s identical=%s; "
           "id-set digests before=%s after=%s identical=%s; p903 residue=%d; final cleanup: %s"
           % (counts_before, counts_after,
              "yes" if counts_before == counts_after else "NO",
              ids_before, ids_after,
              "yes" if ids_before == ids_after else "NO",
              residue, cleaned))
    print(ac3)

    proc = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                          stdout=subprocess.PIPE, text=True)
    tree_clean = "CLEAN" if proc.stdout.strip() == "" else "DIRTY: " + proc.stdout.strip()[:200]

    print("%-64s %-9s %-4s %-16s %-16s %-14s %s" % ("row", "verdict", "rc", "md5 before", "md5 after", "restore", "store"))
    for name, verdict, rc, out, before, after, restored, label, cleaned in rows:
        print("%-64s %-9s %-4s %-16s %-16s %-14s %s" % (
            name, verdict.split("(")[0].strip() or verdict[:9], rc, before[:16] or "-",
            after[:16] or "-", restored or "-", cleaned))
    print()
    for name, verdict, rc, out, before, after, restored, label, cleaned in rows:
        print("=== %s rc=%s\n%s" % (name, rc, out))
    print("\ntree: %s" % tree_clean)
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    if tree_clean != "CLEAN":
        bad.append(("tree", tree_clean, None, "", "", "", "", "", ""))
    if counts_before != counts_after or ids_before != ids_after or residue:
        bad.append(("ac3-store", ac3, None, "", "", "", "", "", ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())