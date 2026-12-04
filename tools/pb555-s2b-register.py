#!/usr/bin/env python3
"""Rebuild the PB-555 s2b register rows in config/game.json from a commit (PM 13102).

The PM's 13095 condition on the s2b build was that the two rows the sweep added to
`nukes.deviations` can be rebuilt from a committed tool, not from a script living in
`notes/`. This is that tool: it writes the two rows verbatim.

  row 7  "PB-555 s2 CODEC + RIDERS (PM 13054, 13070)"  - the fixed ENTERS count, the
         seeded attitude that decides how many MOVE, the in-loop bias, the 21-cell disc
         and the d7e[i] & 1 nudge; the draw and the ladder stay UNVERIFIED.
  row 8  "PB-562 (PM 13070)"  - world opinion OPENS SEEDED from the site records, and the
         one witnessed 1986 before-table.

Both rows are replaced in place when an older text with the same prefix is present, and
appended when absent, so a checkout at 2199f6f runs this once and lands the head's rows.
The row text is the source of truth: `--check` exits 1 unless both rows already read
exactly these strings, which is what makes a rebuild testable.

The file is edited textually (each row is one line of the JSON array) so the rest of
config/game.json keeps its exact bytes and formatting; json.dump would rewrite the whole
file. A post-write json load must reproduce the expected deviations list or nothing is
written.

Usage:
    python3 tools/pb555-s2b-register.py [path/to/config/game.json] [--check]
    --check: report whether both rows are present and current, write nothing.
Exit 0 clean (rows current, or written), 1 on a malformed register or a drifted row in
--check, 2 on a failed post-write validation.
"""
import json
import sys

ROW_555_PREFIX = "PB-555 s2 CODEC"
ROW_562_PREFIX = "PB-562 (PM 13070)"

ENTRY_555 = "PB-555 s2 CODEC + RIDERS (PM 13054, 13070) - the count that ENTERS is fixed, the count that MOVES is not, and the draw is unencoded. The exe gates each country on `d7e[i] < local_a` (1eb5:1218-1246; d7e is the 100-byte walk-order permutation, local_a = 0x14 per set bit of local_1c). With no draw the port enters every weight-bearing non-belligerent - a fixed 21 of 36 on the measured 1986 table - and each enters with -weight, halved when the weight is no bigger than the slot's attitude. Since PB-562 that attitude is SEEDED at match start, so the pass read 0 at that run's slot because the last site hit of the 21-cell scan had country byte 0 - NOT because the table is zeroed: a first strike CAN halve, and a weight-1 country halves to nothing whenever the seeded slot attitude is 1 or more. The nudge is `d7e[i] & 1` (12144), never attitude parity: the witness moved weight-0 countries 15/23/32 by -1 on odd d7e while their own attitudes were 0. The bias is read INSIDE the per-country loop (12127), so a slot country that moved earlier biases every later country with its new byte, and the 5x5 scan is a 21-cell disc (d2 < 8; the (2,2) corners are d2 = 8 and are skipped). A caller may supply match.nukes.draw = {perm, ladder} to replay the archive's gate; the report then says draw/ladder supplied and carries drawMoved. UNVERIFIED: the draw and the ladder remain the archive's own, so the fallback count is not a reproduction of the witness."

ENTRY_562 = "PB-562 (PM 13070) - world opinion OPENS SEEDED, so a first strike is not a zero-bias strike. The loader zeroes the 38-byte table at 0x13e4 (decompiled.c 13672) and then walks the 0x54 site records it is about to write (13706-13723): a record speaks when (byte & 0xf) == 4 and at least one of 0xc0 is set, bit 0x40 is the sign (+ when set), bits 0x30 are the magnitude read as 1 when 0, and the contribution is summed into that record's country (0x105a & 0x3f) and clamped to +-0x7f. The byte written back to 0x1102 is masked 0xcf, so the sign and magnitude cannot be recovered from the record afterwards - the port keeps the raw byte beside the masked subtype (tools/bake_eras.mjs, web/data/eras.json) and seeds match.attitude at openMatch (web/server/opinion.mjs). WITNESSED for one 1986 scenario only: countries 0..7 = [13,-7,2,1,-1,-1,1,2] in the DOSBox before-table, reproduced by the node pin from the data files rather than copied from the module. This RETIRES the port's old 'no country has an opinion before any strike' (PB-233): countries whose contributions sum to 0 stay absent, so 'never touched' and 'cancelled' still read the same."

ROWS = (
    (ROW_555_PREFIX, ENTRY_555),
    (ROW_562_PREFIX, ENTRY_562),
)


def locate(path):
    """Return (lines, open_i, close_i) 0-based indices of nukes.deviations.

    The close is the first line whose stripped text is `],`. Entries are one-line JSON
    strings, so a nested array cannot masquerade as it; the post-write json load is the
    backstop if that ever changes.
    """
    lines = open(path, "r", encoding="utf-8", newline="").read().split("\n")
    nukes = None
    for i, line in enumerate(lines):
        if line.strip() == '"nukes": {':
            nukes = i
            break
    if nukes is None:
        raise SystemExit("config: no \"nukes\" object")
    open_i = None
    for i in range(nukes, len(lines)):
        if lines[i].strip() == '"deviations": [':
            open_i = i
            break
        if lines[i].strip() == "}," and i > nukes + 2:
            break
    if open_i is None:
        raise SystemExit("config: nukes has no deviations array")
    for i in range(open_i + 1, len(lines)):
        if lines[i].strip() == "],":
            return lines, open_i, i
    raise SystemExit("config: deviations array never closes")


def main(argv):
    path = "config/game.json"
    check = "--check" in argv
    args = [a for a in argv[1:] if not a.startswith("--")]
    if args:
        path = args[0]

    doc = json.load(open(path, "r", encoding="utf-8"))
    devs = doc["nukes"]["deviations"]
    state = {}
    for prefix, text in ROWS:
        present = [d for d in devs if d.startswith(prefix)]
        if len(present) > 1:
            print("REFUSING: %d rows start with %r" % (len(present), prefix))
            return 1
        state[prefix] = present[0] if present else None
    print("nukes.deviations: %d entries; %s" % (
        len(devs),
        "; ".join("%s row %s" % (prefix.split(" (")[0],
                                 "absent" if state[prefix] is None
                                 else ("current" if state[prefix] == text else "DRIFTED"))
                  for prefix, text in ROWS)))
    if check:
        return 0 if all(state[prefix] == text for prefix, text in ROWS) else 1

    expected = []
    for d in devs:
        keep = d
        for prefix, text in ROWS:
            if d.startswith(prefix):
                keep = text
        expected.append(keep)
    for prefix, text in ROWS:
        if state[prefix] is None:
            expected.append(text)
    if expected == devs:
        print("nothing to do: both rows are present and current")
        return 0

    lines, open_i, close_i = locate(path)
    body = lines[open_i + 1: close_i]
    placed = set()
    out_body = []
    for line in body:
        hit = None
        for prefix, text in ROWS:
            if line.strip().startswith('"' + prefix):
                hit = (prefix, text)
        if hit is None:
            out_body.append(line)
            continue
        prefix, text = hit
        indent = line[: len(line) - len(line.lstrip())]
        out_body.append(indent + json.dumps(text, ensure_ascii=True) + ",")
        placed.add(prefix)
    indent = "      "
    for line in reversed(out_body):
        if line.strip():
            indent = line[: len(line) - len(line.lstrip())]
            break
    for prefix, text in ROWS:
        if prefix in placed:
            continue
        while out_body and out_body[-1].strip() == "":
            out_body.pop()
        if out_body:
            last = out_body[-1].rstrip()
            if not last.endswith(","):
                out_body[-1] = last + ","
        out_body.append(indent + json.dumps(text, ensure_ascii=True) + ",")

    # JSON has no trailing comma: every entry line but the last carries one, the last must not.
    filled = [i for i, line in enumerate(out_body) if line.strip()]
    for i in filled[:-1]:
        if not out_body[i].rstrip().endswith(","):
            out_body[i] = out_body[i].rstrip() + ","
    if filled:
        last_i = filled[-1]
        if out_body[last_i].rstrip().endswith(","):
            out_body[last_i] = out_body[last_i].rstrip()[:-1]

    text = "\n".join(lines[: open_i + 1] + out_body + lines[close_i:])
    try:
        newdoc = json.loads(text)
    except Exception as exc:  # noqa: BLE001 - report, never write a broken register
        print("REFUSING: edited text is not valid json: %s" % exc)
        return 2
    got = newdoc["nukes"]["deviations"]
    if got != expected:
        print("REFUSING: the edited register does not read back as the expected rows")
        return 2
    with open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(text)
    print("wrote %s: nukes.deviations %d -> %d entries" % (path, len(devs), len(got)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
