#!/usr/bin/env python3
"""PB-950 mutant battery - GUARD battery (tests-only, ZERO committed product bytes): flip the
takeover stale-close guard one way or the other, and the pin must red by exact arm set.

PB-950's subject is the mutation side of the disconnect-cleanup contract on a SEATED account (the
card's seam (c) - "disconnect/reconnect cleanup without corrupting match state"), measured
unguarded at f4269a4: join()'s stale-close guard (`if (sockets.get(username) !== peer) return;`,
lobby.mjs:1058, unique in the tree) is the only thing between a second-tab takeover and three
corruptions - the new socket deleted from the map (the player orphaned, tellRoom skips them), the
room held with the disconnect note pushed to the opponent, and the 120 s forfeit window armed
(t034 proved such a window survives a restart and ends the war on expiry). The legitimate-close
side is densely pinned - pb134 4a/4b/4c, t034_absence arms (c)-(g), pb315, pb809, pb932,
reconnect/session_reload - and the takeover handshake is pinned by ws_takeover/ws_single_socket,
but neither of those ever fires a REPLACED socket's close while the account is seated: ws_takeover
seats a room only after the takeover, ws_single_socket reads presence only. No node calls a stale
onclose; no battery mutates the guard line. The pin that grades the seam is
web/test/nodes/pb950_takeover_stale_close.mjs; the anchor below is a string the shipped code
carries, so the mutants mutate the product file and restore it byte-for-byte (AC3's md5 proof) -
the COMMIT carries zero product bytes.

Two mutants, and the arm set each one must red, as measured on this pin:

  M-1-stale-close-guard-dropped   the guard line stops guarding (a replaced socket's late close
                                  acts on the live socket)
                                  -> (pb950-stale-close-frames-nothing): the opponent is pushed a
                                     room frame the stale close never had the right to send;
                                     (pb950-stale-close-leaves-the-war-running): the clock leaves
                                     running, the room hold is set, the disconnect note is written,
                                     and the rejoined socket hears no frame (it was orphaned from
                                     the sockets map);
                                     (pb950-stale-close-arms-no-forfeit-window): the stored room
                                     carries a finite grace.blue deadline - a forfeit window armed
                                     by a tab switch.
  M-2-every-close-treated-as-stale the guard line treats EVERY close as stale (no disconnect
                                  cleanup ever runs)
                                  -> (pb950-real-disconnect-still-holds): the current socket's
                                     close no longer holds the room - the opponent gets no held
                                     frame, the stored room is not held and carries no disconnect
                                     note. The stale-close arms stay green, because a no-op close
                                     is exactly what the clean tree produces for them.

The two arm sets are disjoint: M-1 over-corrects (a stale close acts), M-2 under-corrects (no
close acts). The clean tree is graded first (must be green). "red as required" means rc != 0 AND
the pin's arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb950_takeover_stale_close_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The pin drives the lobby in-process against a
throwaway OPENCHQ_WEB_DATA (the pin points it at its own temp dir before the server modules are
imported - db.mjs resolves it at import); no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb950_takeover_stale_close_mutants", env_prefix="PB950")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb950_takeover_stale_close.mjs"

# The stale-close guard, with the onclose opener above it for uniqueness: the guard line alone is
# unique in lobby.mjs (count=1, measured at f4269a4), and the two-line anchor keeps it anchored if
# the surrounding lines ever move.
STALE_CLOSE_ANCHOR = (
    "    peer.onclose = () => {\n"
    "      if (sockets.get(username) !== peer) return;\n"
)

# M-1 - the guard stops guarding: a replaced socket's late close acts on the live socket.
STALE_CLOSE_M1 = (
    "    peer.onclose = () => {\n"
    "      if (false) return; // PB-950 M-1: the stale-close guard, dropped\n"
)

# M-2 - the guard treats every close as stale: no disconnect cleanup ever runs, so the real
# disconnect stops holding the room.
STALE_CLOSE_M2 = (
    "    peer.onclose = () => {\n"
    "      if (true) return; // PB-950 M-2: every close is treated as stale - no disconnect cleanup\n"
)

MUTANTS = [
    ("M-1-stale-close-guard-dropped", "web/server/lobby.mjs", STALE_CLOSE_ANCHOR, STALE_CLOSE_M1,
     ["pb950-stale-close-frames-nothing",
      "pb950-stale-close-leaves-the-war-running",
      "pb950-stale-close-arms-no-forfeit-window"]),
    ("M-2-every-close-treated-as-stale", "web/server/lobby.mjs", STALE_CLOSE_ANCHOR, STALE_CLOSE_M2,
     ["pb950-real-disconnect-still-holds"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb950_takeover_stale_close.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb950-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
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
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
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
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB950_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())