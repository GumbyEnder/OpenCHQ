#!/usr/bin/env python3
"""PB-872 mutant battery - the save/resume guard's five rules, one removed at a time.

pb872_save_resume_guard.mjs grades the save and resume rules of Manual p.36/p.16 against the
port's slot row format: the round trip (round, era/mode, speed, holds, seats, purses, the piece
list and site ownership across a save), the slot rules (a new save leaves others byte-identical,
the menu lists, overwrite replaces under its id), the resume continuing play, and a hand-written
fixture ground for the fields the card names. This battery takes each rule away and requires the
arm that owns it to go red, on the node runner the suite uses (web/test/run-one-node.mjs - a
single node file run directly is a no-op).

  M-1-drop-orders-on-save          rooms.mjs packMatch: the packed piece list carries every
                                   piece with an EMPTY path, so the saved order's route is
                                   dropped at the save (the ticket's own example)
                                   -> "A7 the saved order's path did not survive"
  M-2-drop-strength                rooms.mjs packMatch: the packed piece list drops each piece's
                                   strength, so damage does not survive the save (the ticket's
                                   own example)
                                   -> "A8 a piece's strength did not survive"
  M-3-resume-restores-the-round-before slots.mjs roomFromSlot: the restored match is the round
                                   before the saved one (the ticket's own example)
                                   -> "A1 the resumed round is not the saved round"
  M-4-resume-drops-the-speed       slots.mjs roomFromSlot: the restored room ignores the saved
                                   speed and comes back at speed 1
                                   -> "A3 the resumed war changed speed"
  M-5-resume-restores-the-wrong-era slots.mjs roomFromSlot: the restored room comes back as 1986
                                   whatever the slot recorded (p.16: the same parameters)
                                   -> "A2 the resumed war changed era"

The clean tree is graded first (M0, must be green). Every mutant's restore is proven by md5: the
touched files' digests before the edit and after the restore must match, no MUTANT marker may
survive, and the worktree must come back clean.

Usage:  python3 web/test/mutants/pb872_save_resume_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb872_save_resume_mutants", env_prefix="PB872")

ROOMS_MJS = WT / "web/server/rooms.mjs"
SLOTS_MJS = WT / "web/server/slots.mjs"
TOUCHED = (ROOMS_MJS, SLOTS_MJS)


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


# web/server/rooms.mjs anchor (unique): the site/piece split at the top of packMatch. Both
# M-1 and M-2 rewrite the packed piece list here - the save boundary the card names.
PACK_OLD = "  const { sites, ...rest } = match;"
PACK_PATH_NEW = ("  const { sites, ...rest } = match;\n"
                 "  rest.pieces = (rest.pieces || []).map((piece) => ({ ...piece, path: [] }));"
                 " // MUTANT M-1: the saved order's path is dropped")
PACK_STRENGTH_NEW = ("  const { sites, ...rest } = match;\n"
                     "  rest.pieces = (rest.pieces || []).map((piece) => {"
                     " const copy = { ...piece }; delete copy.strength; return copy; });"
                     " // MUTANT M-2: a piece's strength is dropped")

# web/server/slots.mjs anchors (each unique).
ROUND_OLD = "  const match = unpackMatch(state.match);"
ROUND_NEW = ("  const match = unpackMatch(state.match);\n"
             "  if (match && Number(match.round) > 0) match.round = Number(match.round) - 1;"
             " // MUTANT M-3: the resume restores the round before")
SPEED_OLD = "    speed: Number.isInteger(state.speed) ? Math.min(6, Math.max(0, state.speed)) : 1,"
SPEED_NEW = "    speed: 1, // MUTANT M-4: the resume drops the saved speed"
ERA_OLD = '    mode: String(row.mode || "bot"),\n    era: String(row.era),'
ERA_NEW = '    mode: String(row.mode || "bot"),\n    era: "1986", // MUTANT M-5: the resume restores the wrong era'

MUTANTS = [
    ("M-1-drop-orders-on-save", [(ROOMS_MJS, PACK_OLD, PACK_PATH_NEW)],
     "A7 the saved order's path did not survive"),
    ("M-2-drop-strength", [(ROOMS_MJS, PACK_OLD, PACK_STRENGTH_NEW)],
     "A8 a piece's strength did not survive"),
    ("M-3-resume-restores-the-round-before", [(SLOTS_MJS, ROUND_OLD, ROUND_NEW)],
     "A1 the resumed round is not the saved round"),
    ("M-4-resume-drops-the-speed", [(SLOTS_MJS, SPEED_OLD, SPEED_NEW)],
     "A3 the resumed war changed speed"),
    ("M-5-resume-restores-the-wrong-era", [(SLOTS_MJS, ERA_OLD, ERA_NEW)],
     "A2 the resumed war changed era"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3", "MUTANT M-4", "MUTANT M-5")

NODE = "pb872_save_resume_guard.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    digests = {path: md5(path) for path in TOUCHED}

    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")

    for name, edits, needle in MUTANTS:
        originals = {}
        texts = {}
        missing = None
        for path, old, new in edits:
            if path not in originals:
                originals[path] = path.read_bytes()
                texts[path] = originals[path].decode("utf-8")
            if texts[path].count(old) != 1:
                missing = (old, texts[path].count(old))
                break
            texts[path] = texts[path].replace(old, new)
        if missing:
            rows.append((name, "FAIL(NOT FOUND x%d: %s)" % (missing[1], missing[0][:40]), None, ""))
            continue
        for path in originals:
            path.write_bytes(texts[path].encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        restored = all(md5(path) == digests[path] for path in originals)
        ok = rc != 0 and needle in out and restored
        verdict = "PASS(red: %s; md5 restored)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else
            "restore not byte-identical" if not restored else
            "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for path in TOUCHED:
        text = path.read_text(encoding="utf-8", errors="replace")
        for marker in MARKERS:
            if marker in text:
                rows.append((path.name + ":markers", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    for path in TOUCHED:
        if md5(path) != digests[path]:
            rows.append(("M-final-md5", "FAIL(%s drifted: %s -> %s)" % (path.name, digests[path], md5(path)), None, ""))
    status = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                            stdout=subprocess.PIPE, text=True, timeout=30).stdout.strip()
    if status:
        rows.append(("M-clean-worktree", "FAIL(dirty: %s)" % status.splitlines()[0], None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL.*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    for path in TOUCHED:
        print("md5 %-12s %s" % (path.name, digests[path]))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())