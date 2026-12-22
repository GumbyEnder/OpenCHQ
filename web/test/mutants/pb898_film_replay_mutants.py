#!/usr/bin/env python3
"""PB-898 mutant battery - one mutant per graded arm of the War Films replay transport.

The claim is narrow: for every arm PB-898 pins, there is a code defect that puts the replay
transport back to a state the manual does not describe, and the pin notices it. A mutant that
stays green means the arm it targets does not exist.

Verify-first (the card's rule): the film.mjs view model is t031_film_view's; the recorder is
t031_history's; the film API and its 200-frame window are t031_films's; the .film envelope and
file lifecycle are t031_file_io/t031_lifecycle's; the Film to Game server leg is pb305's; the
film header on handover is pb591's; the money generation a film records is pb748's; the camera a
film frame paints through is camera_zoom/camera_pan's. This battery's rows therefore edit only
the client replay transport PB-898 grades - the open's two reads, the windowed frame pull, the
play/pause rewind, the step stop, the fog-off paint and the to-game client contract - and cite
the nodes above instead of re-pinning them.

  M-1  (p898-play-pause-rewind)    Play at the film's end no longer rewinds - it stalls on the
                                   last frame, the recorded bug class for a replay transport
  M-2  (p898-window-continuation)  the next 200-frame window is never pulled - a 400-round war
                                   stops dead at frame 200
  M-3  (p898-step-stops-playback)  stepping no longer stops the timer - a stepped film keeps
                                   playing under the player's hand
  M-4  (p898-fog-off-playback)     the film paints with the room's fog mode instead of terrain -
                                   replay is no longer fog-off playback
  M-5  (p898-to-game-client)       the war's last round is offered to Film to Game - the server
                                   would be asked to play a war that is already over

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb898_film_replay_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb898_film_replay_mutants", env_prefix="PB898")
APP = WT / "web/public/app.js"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb898_film_replay_transport.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-play-end-no-rewind", APP,
     "    if (film.at + 1 >= frameCount(film)) film.at = 0;",
     "    if (film.at + 1 >= frameCount(film)) film.at = film.at; // MUTANT M-1: Play at the end no longer rewinds",
     "(p898-play-pause-rewind)",
     "Play at the film's end rewinds to the first frame"),
    ("M-2-window-never-pulled", APP,
     "    if (film.at + 1 < frameCount(film) || await loadMoreFrames()) {",
     "    if (film.at + 1 < frameCount(film)) { // MUTANT M-2: the next window is never pulled",
     "(p898-window-continuation)",
     "playback pulls the next window when the held one runs out"),
    ("M-3-step-does-not-stop", APP,
     "  stepFilm(film, delta);\n  clearTimeout(filmTimer);\n  filmTimer = null;",
     "  stepFilm(film, delta); // MUTANT M-3: stepping no longer stops the timer",
     "(p898-step-stops-playback)",
     "stepping stops the playback timer"),
    ("M-4-film-paints-fog", APP,
     '    viewMode: "terrain",',
     '    viewMode: view.mode || "terrain", // MUTANT M-4: the film paints with the room fog mode',
     "(p898-fog-off-playback)",
     "the film paints fog-off: terrain view, never the room's fog"),
    ("M-5-last-round-offered", APP,
     "  if (frame.state && frame.state.over) {",
     "  if (false && frame.state && frame.state.over) { // MUTANT M-5: the war's last round is offered",
     "(p898-to-game-client)",
     "the war's last round is refused for Film to Game"),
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
    refuse_self_mutation("pb898_film_replay_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB898_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # The card's table: mutant - edit - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next(
            (m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())