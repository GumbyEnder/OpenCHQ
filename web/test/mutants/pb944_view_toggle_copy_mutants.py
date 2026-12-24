#!/usr/bin/env python3
"""PB-944 mutant battery - GUARD battery (tests-only, ZERO committed product bytes): drift one
piece of the view-toggle copy cluster, and the pin must red.

PB-944's subject is the copy side of card slice (c) - "help/tooltip/panel terminology consistency
without stale placeholder or contradictory strings" - measured unguarded at 98694f29: no test in
web/test/ references VIEW_LABEL, any of the three #viewToggle tooltip strings, the first-paint
">Terrain<" markup, or the macro page's "Ownership: on/off" row (grep web/test/: zero hits). pb878
pins the structure around the copy (VIEW_MODES, cycleViewMode, the P handler, the click listener);
pb889 pins the satellites readout; in_match_controls pins the button id. The copy itself was free
to drift from the labels the manual names (p.29 Show Satellites, p.32 Show Ownership). The pin that
grades the seam is web/test/nodes/pb944_view_toggle_copy.mjs; every anchor below is a string the
shipped code carries, so the mutants mutate product files (web/public/app.js, web/public/index.html)
and restore them byte-for-byte (AC3's md5 proof, transcribed per mutant below) - the COMMIT carries
zero product bytes.

Five mutants, and the arm set each one must red, as measured on this pin:

  M-1 label-political-renamed      VIEW_LABEL.political "Ownership" -> "Holdings"
                             -> (pb944-label-map) the map no longer carries the manual p.32 term;
                                (pb944-macro-panel-line) the panel row's "Ownership" now contradicts
                                the HUD label - panel/HUD terminology drift, map side.
  M-2 html-first-paint-drift       index.html first-paint text "Terrain" -> "Map"
                             -> (pb944-initial-markup) the first paint no longer equals the first
                                label setViewMode writes (PB-063).
  M-3 tooltip-next-swap            terrain tooltip "click for who holds what (P)" -> "click for
                                satellites (P)"
                             -> (pb944-tooltip-cycle) the tooltip no longer names the NEXT mode in
                                the cycle (terrain -> who holds what -> satellites -> terrain).
  M-4 macro-row-renamed            macro row "Ownership: on/off" -> "Holdings: on/off"
                             -> (pb944-macro-panel-line) the panel row's word no longer matches the
                                HUD label - terminology drift, panel side.
  M-5 stale-placeholder-injection  VIEW_LABEL.satellites "Satellites" -> "Satellites TODO"
                             -> (pb944-label-map) the map value is no longer the manual p.29 term;
                                (pb944-no-stale-copy) a placeholder token sits in shipped copy.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb944_view_toggle_copy_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 is transcribed (before / mutated / after) and must be identical before and after. The
pin reads the two product files as source text - no server, no store, no OPENCHQ_WEB_DATA.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb944_view_toggle_copy_mutants", env_prefix="PB944")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb944_view_toggle_copy.mjs"

APP = "web/public/app.js"
HTML = "web/public/index.html"

# M-1 - the label map's political value (unique: the macro row's "Ownership: on" is a different
# string; the VIEW_LABEL line carries `political: "Ownership"` exactly once).
POLITICAL_ANCHOR = 'political: "Ownership"'
POLITICAL_MUTANT = 'political: "Holdings"'

# M-2 - the first-paint button text in index.html (unique: the whole button tag carries it once).
HTML_ANCHOR = 'title="Terrain or who holds what (P)">Terrain</button>'
HTML_MUTANT = 'title="Terrain or who holds what (P)">Map</button>'

# M-3 - the terrain tooltip (unique: the three tooltip strings differ from each other).
TIP_ANCHOR = '"Showing terrain; click for who holds what (P)"'
TIP_MUTANT = '"Showing terrain; click for satellites (P)"'

# M-4 - the macro page ownership row's label words (unique: the row exists once).
MACRO_ANCHOR = '"Ownership: on" : "Ownership: off", "Who holds what (P)"'
MACRO_MUTANT = '"Holdings: on" : "Holdings: off", "Who holds what (P)"'

# M-5 - a placeholder token injected into the label map (unique: the satellites entry).
SAT_ANCHOR = 'satellites: "Satellites" };'
SAT_MUTANT = 'satellites: "Satellites TODO" };'

MUTANTS = [
    ("M-1-label-political-renamed", APP, POLITICAL_ANCHOR, POLITICAL_MUTANT,
     ["pb944-label-map", "pb944-macro-panel-line"]),
    ("M-2-html-first-paint-drift", HTML, HTML_ANCHOR, HTML_MUTANT,
     ["pb944-initial-markup"]),
    ("M-3-tooltip-next-swap", APP, TIP_ANCHOR, TIP_MUTANT,
     ["pb944-tooltip-cycle"]),
    ("M-4-macro-row-renamed", APP, MACRO_ANCHOR, MACRO_MUTANT,
     ["pb944-macro-panel-line"]),
    ("M-5-stale-placeholder-injection", APP, SAT_ANCHOR, SAT_MUTANT,
     ["pb944-label-map", "pb944-no-stale-copy"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb944_view_toggle_copy.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb944-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []
    md5rows = []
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
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            after = target.read_bytes()
            restored = after == original
            after_md5 = hashlib.md5(after).hexdigest()
            restored_md5 = after_md5 == original_md5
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
        md5rows.append((name, rel, original_md5, mutated_md5, after_md5, restored, restored_md5))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    print("\nmd5 proof (AC3, transcribed from on-disk evidence):")
    for name, rel, before, mutated, after_md5, restored, ok in md5rows:
        print("  %-36s %-22s before=%s mutated=%s after=%s restored=%s md5-match=%s"
              % (name, rel, before, mutated, after_md5, restored, ok))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB944_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())