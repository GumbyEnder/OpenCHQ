#!/usr/bin/env python3
"""PB-1078: the md5 drift compare, column 1 only.

The PB-1066 chains proved a battery file was restored byte-for-byte by md5-ing the
committed blob and the working file and diffing the two md5sum lines:

    bin/pb1066-chain.sh:117-120    bin/pb1066-chain2.sh:109-112
      git show "HEAD:$CARD" | md5sum > "$EV/...-md5"      # line 1: "<md5>  -"
      md5sum "$CARD"             >> "$EV/...-md5"      # line 2: "<md5>  <repo path>"
      diff <(head -1 "$EV/...-md5") <(tail -1 "$EV/...-md5")   # whole-line compare

An md5sum line is "<32 hex>  <name>" (two spaces in text mode, " *name" in binary
mode). Column 1 is the md5; column 2+ is the name the hash was taken from. The
whole-line diff also compared the name column - "-" for the stdin side, a repo path
for the file side - so it printed "MD5 DRIFT" on evidence whose md5s were equal:
both hashes in the PB-1066 evidence are 1072c3488993717bfb431da6c9eb2586
(/mnt/nas/host-ops/openchq/pb1066/chain.stdout:49 and chain2.stdout:45, PM ruling
#20531 item 4, explained and deferred by #20601).

This probe is the fixed compare: it pairs the lines by index and grades COLUMN 1
ONLY. The filename column is printed for the record and never graded, so identical
md5s with different names are no drift, and a one-byte change in either md5 is.

Usage:
  python3 web/test/probes/pb1078_md5_drift_compare.py LEFT RIGHT
    LEFT/RIGHT: a file of md5sum lines, or one literal md5sum line. A first field
    of exactly 32 hex chars makes the argument a line; an existing path is a file.
    Anything else is malformed and exits 2. Lines pair by index; a line-count
    mismatch exits 2.

Exit: 0 = no drift, 1 = drift, 2 = malformed input.
Final verdict line (what the batteries and the chains grep):
  PB1078_MD5_COMPARE OK n/n lines (column 1 only)
  PB1078_MD5_COMPARE DRIFT k/n lines (column 1 only)
"""
import os
import re
import sys

MD5_RE = re.compile(r"^[0-9a-fA-F]{32}$")


def die(msg):
    sys.stderr.write("PB1078_MD5_COMPARE MALFORMED - %s\n" % msg)
    sys.exit(2)


def split_line(raw, where):
    """(md5, name) from one md5sum line; column 1 must be exactly 32 hex chars."""
    line = raw.rstrip("\n")
    if not line.strip():
        die("%s: empty line" % where)
    parts = line.split(None, 1)
    digest = parts[0]
    if not MD5_RE.match(digest):
        die("%s: column 1 is not a 32-hex md5: %r" % (where, digest))
    name = parts[1] if len(parts) > 1 else ""
    if name.startswith("*") or name.startswith(" "):
        name = name.lstrip(" *")
    return digest.lower(), name


def load(arg, where):
    """LEFT/RIGHT as a list of (md5, name): a file of lines, or one literal line."""
    if os.path.isfile(arg):
        with open(arg, "r", encoding="utf-8", errors="replace") as fh:
            lines = fh.read().splitlines()
        lines = [l for l in lines if l.strip()]
        if not lines:
            die("%s: file %s has no md5sum lines" % (where, arg))
        return [split_line(l, "%s:%s line %d" % (where, arg, i + 1)) for i, l in enumerate(lines)]
    if MD5_RE.match(arg.split(None, 1)[0] if arg.split() else ""):
        return [split_line(arg, where)]
    die("%s: neither a 32-hex md5sum line nor an existing file: %r" % (where, arg[:120]))


def main(argv):
    if len(argv) != 2:
        die("usage: pb1078_md5_drift_compare.py LEFT RIGHT (files or literal md5sum lines)")
    left = load(argv[0], "LEFT")
    right = load(argv[1], "RIGHT")
    if len(left) != len(right):
        die("line-count mismatch: LEFT %d vs RIGHT %d" % (len(left), len(right)))
    drift = 0
    for i, ((lh, ln), (rh, rn)) in enumerate(zip(left, right), start=1):
        if lh == rh:
            print("pb1078-compare line %d: OK   %s == %s (filename column ignored: %r vs %r)"
                  % (i, lh, rh, ln, rn))
        else:
            drift += 1
            print("pb1078-compare line %d: DRIFT %s != %s (filename column ignored: %r vs %r)"
                  % (i, lh, rh, ln, rn))
    total = len(left)
    if drift:
        print("PB1078_MD5_COMPARE DRIFT %d/%d lines (column 1 only)" % (drift, total))
        sys.exit(1)
    print("PB1078_MD5_COMPARE OK %d/%d lines (column 1 only)" % (total, total))
    sys.exit(0)


if __name__ == "__main__":
    main(sys.argv[1:])