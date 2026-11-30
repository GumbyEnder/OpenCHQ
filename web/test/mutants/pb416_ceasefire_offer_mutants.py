#!/usr/bin/env python3
"""PB-416 mutant battery - break one rule at a time, and the cease-fire live leg must red exactly there.

PB-416's subject is the cease-fire OFFER from the manual's L1032 ("Your opponent must agree to your
proposed cease-fire, or the war continues"), measured from two real seats:
tests/e2e/pb416-ceasefire-live.mjs.

Five mutants, one per arm family, and the exact arms each one must red:

  M-1 decline-is-an-agreement  the decline writes status "accepted" and returns accepted:true,
                               but enters no peace           -> (a) declined-leaves-war red only:
                               peace.active and `over` are untouched, so (a)'s combat and (c)'s
                               lines stay green.
  M-2 accept-never-enters-peace  enterPeace is replaced by an inert object -> (b) peace red AND
                               (b) panel red: the War panel prints the counter off the same served
                               state, so a mutant on the state cannot separate them.
  M-3 decline-not-logged       the decline returns no events -> (c) decline line red only; the
                               status byte still lands, so (a) stays green.
  M-4 proposal-not-logged      the proposal emits no event -> (c) offer lines red only; the offer
                               is still pending, so the offer/answer buttons and (b) stay green.
  M-5 agreement-not-logged     the acceptance returns no events but still enters the peace ->
                               (c) accept line red only; (b) stays green because the peace stands.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the leg's FAIL
lines are exactly the set the mutant declares, each matched by its own sentence - not a token found
anywhere in the output, because a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb416_ceasefire_offer_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte. PLAYWRIGHT_MODULE is
inherited when set. The leg starts its own server with its own throwaway OPENCHQ_WEB_DATA, so the
real account database is never opened.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB416_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB416_WT", ".")).resolve()
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

LEG = "tests/e2e/pb416-ceasefire-live.mjs"

MUTANTS = [
    (
        "M-1-decline-is-an-agreement", "web/server/late.mjs",
        '  if (!accept) {\n'
        '    return { ok: true, accepted: false, events: [{ type: "ceasefire_declined", side, by: read.by, round, note: CEASEFIRE_DECLINED_NOTE }] };\n'
        '  }',
        '  if (!accept) {\n'
        '    match.ceasefire.status = "accepted"; // MUTANT M-1: the decline is credited as an agreement\n'
        '    return { ok: true, accepted: true, events: [{ type: "ceasefire_declined", side, by: read.by, round, note: CEASEFIRE_DECLINED_NOTE }] };\n'
        '  }',
        ["(a) a declined offer leaves both seats at war"],
    ),
    (
        "M-2-accept-never-enters-peace", "web/server/late.mjs",
        '  const peace = enterPeace(match, read.by, round);',
        '  const peace = { active: false, since: null, untilRound: null }; // MUTANT M-2: the acceptance never enters the peace',
        ["(b) an accepted offer puts both seats at peace with the counter started",
         "(b) the War panel prints the started peace counter"],
    ),
    (
        "M-3-decline-not-logged", "web/server/late.mjs",
        '    return { ok: true, accepted: false, events: [{ type: "ceasefire_declined", side, by: read.by, round, note: CEASEFIRE_DECLINED_NOTE }] };',
        '    return { ok: true, accepted: false, events: [] }; // MUTANT M-3: the decline is not logged',
        ["(c) the decline answer gets exactly one Log line on each seat"],
    ),
    (
        "M-4-proposal-not-logged", "web/server/late.mjs",
        '    events.push({ type: "ceasefire_proposed", side, round, note: CEASEFIRE_PROPOSED_NOTE });',
        '    // MUTANT M-4: the proposal is not logged',
        ["(c) each offer gets exactly one Log line on each seat (two offers, two lines)"],
    ),
    (
        "M-5-agreement-not-logged", "web/server/late.mjs",
        '    events: [{ type: "ceasefire_accepted", side, by: read.by, round, note: CEASEFIRE_NOTE }],',
        '    events: [], // MUTANT M-5: the agreement is not logged',
        ["(c) the accept answer gets exactly one Log line on each seat"],
    ),
]


def run_leg():
    env = dict(os.environ)
    if not env.get("PLAYWRIGHT_MODULE"):
        env.pop("PLAYWRIGHT_MODULE", None)
    out_dir = tempfile.mkdtemp(prefix="pb416-mut-leg-")
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(ROOT_DIR), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The leg's own `FAIL <arm> :: <detail>` lines, arm text only."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_leg()
    clean_ok = rc == 0 and not failed_arms(out)
    rows.append((LEG + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % LEG)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no FAIL line")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no FAIL line for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> leg", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB416_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
