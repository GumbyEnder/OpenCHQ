#!/usr/bin/env python3
"""PB-947 mutant battery - GUARD battery for the `{op:"over"}` wire frame on a last-capital end and
for the unnamed-decisive-capture fallback.

PB-947 is TESTS-ONLY (zero product bytes): the pin web/test/nodes/pb947_over_frame_capitals.mjs
grades seams that already ship - the lobby's end frame (lobby.mjs:3017), the tick's capital reason
(tick.mjs:333-340), the seat's result projection (view.mjs:853-887) and the shared sentence
(view.mjs:929-963). Nothing here fixes or re-words a product line, so every mutant below mutates a
shipped line, runs the pin, and restores the file byte-for-byte (the md5 proof the PB-941/PB-942/
PB-945 batteries established).

The arms, exactly as the pin names them:

  M-1 tick-reason-site-dropped    tick.mjs writes `siteId: null` on the capital reason
                                  -> (pb947-over-frame-capitals): the frame's lastCapital is
                                     {siteId: null, ...} instead of the decisive capture's site;
                                  -> (pb947-unnamed-decisive-capture): the unnamed arm's "the
                                     decisive site is still named by id" reds too. Both declared.
  M-2 tick-reason-name-dropped    tick.mjs writes `name: ""` on the capital reason
                                  -> (pb947-over-frame-capitals): the frame names no capital and the
                                     note loses "Moscow fell at round 7".
  M-3 frame-result-dropped        lobby.mjs's end frame stops carrying `result`
                                  -> (pb947-over-frame-capitals): no reason, no lastCapital, and the
                                     frame no longer agrees with the same seat's room frame.
  M-4 sentence-condition-loosened view.mjs's capitals branch drops the `&& .name` guard
                                  -> (pb947-unnamed-decisive-capture): with no capital nameable the
                                     sentence becomes "Blue wins:  fell at round 7, ..." - a capital
                                     that fell with no name in it.
  M-5 result-invents-name         view.mjs's resultOf writes a placeholder for an empty name
                                  -> (pb947-unnamed-decisive-capture): the seat's result invents
                                     "unknown" where the board could name nothing.
  M-6 end-frame-suppressed        lobby.mjs's tick path stops sending the end frame at all
                                  -> (pb947-over-frame-present) and (pb947-over-frame-capitals):
                                     no over frame reaches either seat.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - a battery that credits a substring signs a mutant that
reds every arm.

Usage:  python3 web/test/mutants/pb947_over_frame_capitals_mutants.py [--worktree <path>] [--log <path>]
The pin drives the lobby in-process against a throwaway OPENCHQ_WEB_DATA it points at before the
server modules are imported; no server, no real store, nothing sleeps.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb947_over_frame_capitals_mutants", env_prefix="PB947")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb947_over_frame_capitals.mjs"

# M-1 - the decisive capture's site on the capital reason (unique: the win event block below it
# carries `site: match.winReason.siteId`, not this ternary).
SITE_ANCHOR = "      siteId: last ? Number(last.site) : null,\n"
SITE_MUTANT = "      siteId: null, // PB-947 M-1\n"

# M-2 - the decisive capture's name on the same reason.
NAME_ANCHOR = '      name: last ? String(last.name || "") : "",\n'
NAME_MUTANT = '      name: "", // PB-947 M-2\n'

# M-3 - the frame's own result. The anchor is the whole send call on the tick path, so the
# resignation/absence frame at lobby.mjs:863 (same fields, different `result: mine || result`
# neighbourhood and a different room.note) is NOT matched: this one names `winner` alone.
FRAME_ANCHOR = (
    "          if (peer) peer.send({ op: \"over\", roomId: room.id, winner, result: mine || result, "
    "note: room.note, end: endLinesFor(room.match, side) });\n"
)
FRAME_MUTANT = (
    "          if (peer) peer.send({ op: \"over\", roomId: room.id, winner, result: null, "
    "note: room.note, end: endLinesFor(room.match, side) }); // PB-947 M-3\n"
)

# M-4 - the capitals sentence's guard. With `&& result.lastCapital.name` gone, a decisive capture
# that cannot name a capital prints a capital sentence with an empty name.
SENTENCE_ANCHOR = '  if (result.reason === "capitals" && result.lastCapital && result.lastCapital.name) {\n'
SENTENCE_MUTANT = '  if (result.reason === "capitals" && result.lastCapital) { // PB-947 M-4\n'

# M-5 - the seat's own lastCapital projection invents a name for an empty one.
RESULT_ANCHOR = (
    '      ? { siteId: reason.siteId ?? null, name: String(reason.name || ""), from: reason.from || null, '
    "round: reason.round ?? null }\n"
)
RESULT_MUTANT = (
    '      ? { siteId: reason.siteId ?? null, name: String(reason.name || "unknown"), '
    "from: reason.from || null, round: reason.round ?? null } // PB-947 M-5\n"
)

# M-6 - the tick path's whole end block (the frame lives inside it). The 8-space anchor is the tick
# path's own; the resignation path's block sits at a different indent and does not match.
ENDBLOCK_ANCHOR = "      if (room.match.over) {\n"
ENDBLOCK_MUTANT = "      if (false) { // PB-947 M-6\n"

PRESENT = "pb947-over-frame-present"
CAPITALS = "pb947-over-frame-capitals"
UNNAMED = "pb947-unnamed-decisive-capture"
SENTENCE = "pb947-match-over-sentence"

MUTANTS = [
    ("M-1-tick-reason-site-dropped", "web/server/tick.mjs", SITE_ANCHOR, SITE_MUTANT, [CAPITALS, UNNAMED]),
    ("M-2-tick-reason-name-dropped", "web/server/tick.mjs", NAME_ANCHOR, NAME_MUTANT, [CAPITALS]),
    ("M-3-frame-result-dropped", "web/server/lobby.mjs", FRAME_ANCHOR, FRAME_MUTANT, [CAPITALS]),
    ("M-4-sentence-condition-loosened", "web/server/view.mjs", SENTENCE_ANCHOR, SENTENCE_MUTANT, [UNNAMED, SENTENCE]),
    ("M-5-result-invents-name", "web/server/view.mjs", RESULT_ANCHOR, RESULT_MUTANT, [UNNAMED, SENTENCE]),
    ("M-6-end-frame-suppressed", "web/server/lobby.mjs", ENDBLOCK_ANCHOR, ENDBLOCK_MUTANT, [PRESENT, CAPITALS]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb947_over_frame_capitals.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (it throws one Error naming every failed arm)."""
    return re.findall(r"\((pb947-[a-z0-9-]+)\)", out)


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
    print("\nPB947_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
