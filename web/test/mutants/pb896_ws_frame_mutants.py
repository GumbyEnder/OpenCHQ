#!/usr/bin/env python3
"""PB-896 mutant battery - one mutant per guard of the ws.mjs wire-continuity cluster.

The claim is narrow: for every arm PB-896 pins, there is a code defect that puts one of the wire
guards back to a state the card does not describe, and the pin notices it. A mutant that stays
green means the arm it targets does not exist.

Verify-first (the card's rule): the 64-bit length FORM as written bytes is ws_heartbeat's; the
4001 takeover close is ws_takeover's; the page's reconnect policy is reconnect's; the reload's
room-and-seat landing is session_reload's; the rejoin board, clock and routes are pb134's; the
endgame note across a reload is pb199's; the store's durability is pb716's; the deploy-drain and
idle-hold shapes are pb809's; the grace windows' restart survival is t034_absence's; the save-slot
layer is pb205/pb326/pb872's; the load-boundary resource drop is pb582's. This battery's rows
therefore edit only the GUARDS PB-896 grades - the 16-bit length form, the fragmented-order
reassembly, the 1 MB peer-buffer cap, the oversized-length refusal and the ping echo - and cite
the nodes above instead of re-pinning them.

  M-1  (p896-frame-126)     the 16-bit length loses its high byte, so a 1000-byte state frame
                            leaves claiming 232 bytes: mis-framed on the wire
  M-2  (p896-fragment)      a continuation frame is ignored outright, so a fragmented order is
                            half-parsed and dropped - the recorded bug class
  M-3  (p896-buffer-cap)    the 1 MB peer-buffer cap is gone, so a flooding peer grows the buffer
                            without bound until the process dies
  M-4  (p896-length-reject) a 64-bit length with a high word is accepted as a small frame's length
  M-5  (p896-ping-echo)     the ping's own payload is not echoed, so the answer proves nothing

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb896_ws_frame_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb896_ws_frame_mutants", env_prefix="PB896")
WS = WT / "web/server/ws.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb896_ws_frame_continuity.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-126-high-byte", WS,
     "      header.writeUInt16BE(n, 2);",
     "      header.writeUInt8(n & 0xff, 3); // MUTANT M-1: the 16-bit length's high byte is gone",
     "(p896-frame-126)",
     "the 1000-byte frame carries the 16-bit length"),
    ("M-2-fragment-dropped", WS,
     "        if (!this.fragment) continue;",
     "        continue; // MUTANT M-2: a continuation frame is ignored outright, as before the fix",
     "(p896-fragment)",
     "a fragmented order is delivered whole, once"),
    ("M-3-buffer-cap-gone", WS,
     "    if (this.buf.length > 1024 * 1024) {",
     "    if (this.buf.length > Number.MAX_SAFE_INTEGER) { // MUTANT M-3: the 1 MB buffer cap is gone",
     "(p896-buffer-cap)",
     "a peer buffer over 1 MB closes the connection"),
    ("M-4-high-word-accepted", WS,
     "        if (high !== 0) {",
     "        if (high !== 0 && false) { // MUTANT M-4: an oversized length word is no longer refused",
     "(p896-length-reject)",
     "a 64-bit length with a high word is refused"),
    ("M-5-ping-echo-empty", WS,
     "        this._frame(0xa, Buffer.from(payload));",
     "        this._frame(0xa, Buffer.alloc(0)); // MUTANT M-5: the ping's own payload is not echoed",
     "(p896-ping-echo)",
     "a ping is answered with its own payload"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def main():
    refuse_self_mutation("pb896_ws_frame_mutants", GRADED, MUTANTS)
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out, "", "", "", ""))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm, label in MUTANTS:
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        # Condition-3 discipline (PB-880, frodo 17983): the red must carry the expected assertion
        # LABEL, not merely the arm token - red for the wrong reason proves nothing about this arm.
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label))

    log = LOG or os.environ.get("PB896_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # The card's table: mutant - verdict - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-22s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next((m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-22s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())