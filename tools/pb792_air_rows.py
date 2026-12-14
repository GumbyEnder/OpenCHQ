#!/usr/bin/env python3
"""PB-792: put the original's starting AIRCRAFT into web/data/dispositions.json.

The army rows came from the layout files in PB-633; the same files carry a second, smaller section
the loader reads right after the army (FUN_20b1_2688, decompiled.c 14411-14505) - a count at 0x1f,
then 3-byte records the loader hands to `FUN_1eb5_000c(5, 5, x hi, x lo, y)`, i.e. kind 5 =
aircraft. `tools/pb633_layout.py` decodes it and grades every cell against the board's berths.

This script is the only writer of those rows: it drops any existing `aircraft` rows per side and
appends the decoded ones in file order, then records where they came from in `_meta.source.<era>.air`
(counts, file md5, and the berth tally). Row shape matches a PURCHASED plane exactly - kind
`aircraft`, domain `land` - because the match's piece shape names land and sea only and a plane is
air by its kind (`placement.layerOf`); economy's own DOMAIN_BY_KIND says the same thing.

Usage:
  python3 tools/pb792_air_rows.py                 # report what would change, touch nothing
  python3 tools/pb792_air_rows.py --apply         # rewrite web/data/dispositions.json
  python3 tools/pb792_air_rows.py --dir <COMMAND> # point at the licensed layout files
"""
import argparse
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pb633_layout as layout  # noqa: E402  (same directory, one reader, not a second copy)

TABLE = HERE.parent / "web" / "data" / "dispositions.json"
DEFAULT_DIR = "/mnt/nas/projects/Command HQ/COMMAND"

WHAT = ("Round-0 opening pieces per era and side, as the original places them. Loaded by "
        "server/dispositions.mjs and spawned by match.openingPieces. A year with no entry is "
        "UNMEASURED and keeps the four-piece opening.")
AIR_WHAT = ("The `aircraft` rows are PB-792's static read of the same layout file's air section "
            "(HQLAYOUT.<era><side>, count at 0x1f, 3-byte [x hi][x lo][y] records created as "
            "kind 5 by FUN_20b1_2688, decompiled.c 14411-14505). They are placed like a bought "
            "plane: kind `aircraft`, domain `land`, air by layerOf. Every cell is graded against "
            "the board: that side's own carrier on the cell, or a site whose painted 3x3 footprint "
            "covers it (22 record cells, 3 one cell off, 3 carriers). "
            "Aircraft records carry NO entrench bit and no strength; the port opens them at the "
            "config's maximum.")
AIR_MANUAL = ("Manual p.10 (tutorial, Air Power): the enemy has an air unit at Bombay that dies "
              "when the city is taken, and 'the air strip is the most certain way of destroying "
              "enemy air units'. That is context for the section existing at all, NOT a count: the "
              "tutorial is a hand-built scenario with no layout file identified, so the 1942/1986 "
              "campaign numbers below are the static read and stay UNVERIFIED against a live DOSBox "
              "dump until PB-792's DOSBox leg is run.")


def build(directory):
    """Pure function: the rows and the provenance block, straight off the files."""
    sources = {}
    rows = {}
    for era in layout.FILES:
        rows[era] = {}
        sources[era] = {"method": ("static read of the layout file's air section; FUN_20b1_2688 "
                                   "(decompiled.c 14411-14505): count at 0x1f, then per record "
                                   "3 bytes [x hi][x lo][y], created as kind 5"),
                        "date": "2026-12-14"}
        for side in ("blue", "red"):
            name = layout.FILES[era][0 if side == "blue" else 1]
            parsed = layout.read_layout(pathlib.Path(directory) / name)
            graded = layout.air_for(str(pathlib.Path(directory)))[era][side]
            counts = {"recordCell": 0, "footprint": 0, "carrier": 0}
            for rec in graded["rows"]:
                counts["carrier" if rec["berth"] == "carrier"
                       else "recordCell" if rec["distance"] == 0 else "footprint"] += 1
            rows[era][side] = [{"kind": layout.AIR_KIND, "domain": "land", "x": r["x"], "y": r["y"]}
                               for r in parsed["air"]]
            sources[era][side] = {"file": name, "count": parsed["airCount"],
                                  "md5": parsed["md5"], "berths": counts,
                                  "tailRecords": len(parsed["trail"])}
    return rows, sources


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=DEFAULT_DIR)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--table", default=str(TABLE))
    args = ap.parse_args()

    air_rows, air_sources = build(args.dir)
    table_path = pathlib.Path(args.table)
    table = json.loads(table_path.read_text())

    changed = []
    for era, sides in air_rows.items():
        for side, rows in sides.items():
            current = [r for r in table[era][side] if r.get("kind") != layout.AIR_KIND]
            want = current + rows
            if want != table[era][side]:
                changed.append("%s %-4s %d aircraft row(s)" % (era, side, len(rows)))
            table[era][side] = want
        meta = table["_meta"]["source"][era]
        if meta.get("air") != air_sources[era]:
            meta["air"] = air_sources[era]
            changed.append("%s air provenance" % era)
    if table["_meta"].get("what") != WHAT:
        table["_meta"]["what"] = WHAT
        changed.append("_meta.what")
    if table["_meta"].get("air") != {"what": AIR_WHAT, "manual": AIR_MANUAL}:
        table["_meta"]["air"] = {"what": AIR_WHAT, "manual": AIR_MANUAL}
        changed.append("_meta.air")

    print(json.dumps({era: {side: len(list_) for side, list_ in sides.items()}
                      for era, sides in air_rows.items()}, sort_keys=True))
    if not changed:
        print("dispositions.json already carries these air rows")
        return 0
    for line in changed:
        print("would set " + line)
    if not args.apply:
        print("dry run - pass --apply to write " + str(table_path))
        return 0
    table_path.write_text(json.dumps(table, indent=1) + "\n")
    print("wrote " + str(table_path))
    return 0


if __name__ == "__main__":
    sys.exit(main())
