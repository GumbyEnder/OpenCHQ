#!/usr/bin/env python3
"""PB-1089 mutant battery - force the OPENING frame to the ROUND frame's shape in a throwaway
served copy, and the served-path spec must red on exactly the two marks the frame switch moves:
the r0 readout pin and the recorded gap. The settle side (the r0->r1 held delta, the r1+ pairing
window) must stay GREEN, because the mutant only changes what round 0 computes - the settle
already ran in the round frame.

Card of record: /mnt/nas/host-ops/openchq/pb1089/pb1089_card.md (PM #21161 item 3), AC3: "a
mutant forcing r0's out to the r1 shape must change the recorded gap; md5 restored, dirty 0/0".
The card leaves which side disagrees with the original open; this battery grades only that the
RECORDED GAP MOVES when the opening frame is forced to the round frame's shape.

The mutant - one anchor, the single frame switch the card names:
  resources.mjs:477  const roundFrame = (Number(match && match.round) || 0) > 0;
                 ->  const roundFrame = true;
With the gate always true, the round-0 readout bills the round frame (out 1812 = 1750 city
+ 62 piece + 0 blue flag) instead of the opening frame (out 1870 = 1750 city + 0 piece
+ 120 own flag), so the readout predicts +388 where the settle moves +388, and the recorded
gap falls from 58 to 0. The anchor occurs exactly once in resources.mjs at base c0a0cdf.

Rows:
  control-clean-copy        the throwaway-copy serve mechanism itself, unmutated -> leg GREEN,
                            recorded gap 58
  M-1-roundframe-always-true
      copy's resources.mjs:477
      const roundFrame = (Number(match && match.round) || 0) > 0;
        ->  const roundFrame = true;
      -> leg RED, and the red is attributable: the failed marks are EXACTLY
         {1986-R0-READOUT, 1986-GAP}; the r0->r1 delta, the r1+ window, the setup and the
         title-agreement marks stay green (the settle ran in the round frame already); and
         the verdict's recorded gap is 0, not 58 - the gap CHANGED, which is the AC3 claim.

Hygiene: the mutant is planted in a THROWAWAY COPY of the served tree (web/server + web/public +
config + web/data), the served server is restarted on that copy, the leg runs against it with
--expect=pb1089 while the copy's server stamps OPENCHQ_COMMIT=pb1089-* (the pin proves the leg
talked to the copy), and afterwards: the copy's resources.mjs md5 is restored to the pre-mutant
value, the worktree's resources.mjs md5 never moved, and the worktree's git status --porcelain
is identical before and after every row - dirty=0 when run on a committed tree. OPENCHQ_DATA
(the extracted board) and the playwright resolution are inherited.

web/data rides with the copy because the server resolves it against the PROJECT root, not the
extract: era.mjs reads web/data/eras.json (the era table - the 1986 FILE opening owners included),
and world/countries/dispositions/oilRegions/territory/font/footprints/build.json all resolve
project-root-relative too (the PB-1085 battery measured what a copy without it serves).

Usage:  python3 web/test/mutants/pb1089_r0_oil_gap_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from _harness import battery, run_under_host_lock

WT, LOG = battery("pb1089_r0_oil_gap_mutants", env_prefix="PB1089")
if not (WT / ".git").exists():
    raise SystemExit("not a git worktree: " + str(WT))

LEG = "tests/e2e/pb1089-r0-oil-gap.mjs"
RESOURCES = "web/server/resources.mjs"
ANCHOR = "const roundFrame = (Number(match && match.round) || 0) > 0;"
MUTATED = "const roundFrame = true; /* MUTANT M-1: PB-1089 forced the opening frame to the round frame */"
MARKER = "MUTANT M-1"
COPY_DIRS = ("web/server", "web/public", "config", "web/data")
LEG_TIMEOUT = 900

# The marks the frame switch is allowed to move - and ONLY those.
ALLOWED_FAILS = {"1986-R0-READOUT", "1986-GAP"}
GAP_AT_BASE = 58      # the recorded gap at base c0a0cdf (ac1-census.md, ac2-base/verdict.json)
GAP_UNDER_M1 = 0      # forcing the opening frame to the round frame closes the gap

MUTANTS = [
    ("M-1-roundframe-always-true", RESOURCES, ANCHOR, MUTATED,
     "the recorded gap: forcing round 0's out to the round frame's shape moves 58 -> 0"),
]


def md5_bytes(data):
    return hashlib.md5(data).hexdigest()


def git(*args):
    return subprocess.run(["git"] + list(args), cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)


def dirty_set():
    proc = git("status", "--porcelain")
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def make_copy(dest):
    (dest / "web").mkdir(parents=True, exist_ok=True)
    for rel in COPY_DIRS:
        shutil.copytree(WT / rel, dest / rel)


def serve(copy, commit):
    """Start the served build FROM THE COPY. Returns (proc, port, dataDir, version)."""
    port = free_port()
    data = tempfile.mkdtemp(prefix="pb1089-mut-data-")
    env = dict(os.environ)
    env.update({
        "OPENCHQ_WEB_HOST": "127.0.0.1",
        "OPENCHQ_WEB_PORT": str(port),
        "OPENCHQ_WEB_DATA": data,
        "OPENCHQ_COMMIT": commit,
    })
    env.pop("CHQ_BASE", None)
    env.pop("CHQ_EXPECT", None)
    proc = subprocess.Popen(["node", "web/server/main.mjs"],
                            cwd=str(copy), env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    deadline = time.time() + 25
    while time.time() < deadline:
        if proc.poll() is not None:
            out = proc.stdout.read() if proc.stdout else ""
            shutil.rmtree(data, ignore_errors=True)
            raise RuntimeError("the copy's server exited rc=%s: HEAD[%s] TAIL[%s]"
                               % (proc.returncode, out[:1200], out[-600:]))
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d/api/version" % port, timeout=2) as resp:
                version = json.loads(resp.read().decode("utf-8"))
            if version.get("commit"):
                return proc, port, data, version
        except Exception:
            pass
        time.sleep(0.5)
    proc.kill()
    shutil.rmtree(data, ignore_errors=True)
    raise RuntimeError("the copy's server never answered /api/version")


def run_leg(url, out_dir):
    env = dict(os.environ)
    env.pop("CHQ_BASE", None)
    env.pop("CHQ_EXPECT", None)
    proc = subprocess.run(
        ["node", LEG, "--url=" + url, "--expect=pb1089", "--out=" + out_dir],
        cwd=str(WT), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        timeout=LEG_TIMEOUT,
    )
    verdict = None
    vpath = pathlib.Path(out_dir) / "verdict.json"
    if vpath.exists():
        try:
            verdict = json.loads(vpath.read_text(encoding="utf-8"))
        except Exception:
            verdict = None
    return proc.returncode, proc.stdout, verdict


def failed_marks(verdict):
    if not verdict:
        return None
    return sorted(str(c.get("label")) for c in verdict.get("checks", []) if not c.get("ok"))


def recorded_gap(verdict):
    if not verdict:
        return None
    gap = verdict.get("gap") or {}
    return gap.get("gap")


def stash_leg_output(out_dir, name):
    """Keep the leg's evidence (verdict.json) next to LOG, then drop the tmp dir."""
    dest = pathlib.Path(LOG).parent / (name + "-leg-out") if LOG else None
    if dest is not None:
        shutil.rmtree(dest, ignore_errors=True)
        shutil.copytree(out_dir, dest)
    shutil.rmtree(out_dir, ignore_errors=True)


def stop(proc, data):
    proc.kill()
    try:
        proc.wait(timeout=10)
    except Exception:
        pass
    shutil.rmtree(data, ignore_errors=True)


def row_control():
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pb1089-ctl-"))
    try:
        make_copy(tmp)
        proc, port, data, version = serve(tmp, "pb1089-control-throwaway")
        try:
            out = tempfile.mkdtemp(prefix="pb1089-ctl-leg-")
            rc, out_text, verdict = run_leg("http://127.0.0.1:%d" % port, out)
            stash_leg_output(out, "control")
            fails = failed_marks(verdict)
            gap = recorded_gap(verdict)
            served = (verdict or {}).get("served") or {}
            pinned = str(served.get("commit") or version.get("commit") or "").startswith("pb1089")
            ok = rc == 0 and fails == [] and pinned and gap == GAP_AT_BASE
            why = [] if ok else ["rc=%s" % rc, "failed=%s" % (fails or "no verdict.json"),
                                 "pin=%s" % pinned, "gap=%s (want %s)" % (gap, GAP_AT_BASE)]
            return ("control-clean-copy", "PASS" if ok else "FAIL(" + "; ".join(why) + ")", rc, out_text)
        finally:
            stop(proc, data)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def row_m1():
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pb1089-m1-"))
    try:
        make_copy(tmp)
        target = tmp / RESOURCES
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(ANCHOR) != 1:
            return ("M-1-roundframe-always-true",
                    "FAIL(anchor found %d times in the copy - refusing to guess)" % text.count(ANCHOR),
                    -1, "")
        md5_before = md5_bytes(original)
        target.write_bytes(text.replace(ANCHOR, MUTATED).encode("utf-8"))
        md5_mutated = md5_bytes(target.read_bytes())
        proc, port, data, version = serve(tmp, "pb1089-m1-throwaway")
        try:
            out = tempfile.mkdtemp(prefix="pb1089-m1-leg-")
            rc, out_text, verdict = run_leg("http://127.0.0.1:%d" % port, out)
            stash_leg_output(out, "m1")
            fails = failed_marks(verdict)
            gap = recorded_gap(verdict)
            served = (verdict or {}).get("served") or {}
            pinned = str(served.get("commit") or version.get("commit") or "").startswith("pb1089")
        finally:
            stop(proc, data)
        # restore md5 on the throwaway copy - the mutation is provably the only change
        target.write_bytes(original)
        md5_restored = md5_bytes(target.read_bytes())

        reasons = []
        if rc == 0:
            reasons.append("the leg stayed GREEN under the mutant")
        if fails is None:
            reasons.append("no verdict.json to attribute")
        else:
            fail_set = set(fails)
            if fail_set != ALLOWED_FAILS:
                reasons.append("failed marks %s != the allowed set %s"
                               % (sorted(fail_set), sorted(ALLOWED_FAILS)))
        if gap is None:
            reasons.append("the verdict carries no recorded gap")
        elif gap == GAP_AT_BASE:
            reasons.append("the recorded gap did NOT change (still %s)" % gap)
        elif gap != GAP_UNDER_M1:
            reasons.append("the recorded gap moved to %s, expected %s" % (gap, GAP_UNDER_M1))
        if not pinned:
            reasons.append("the pin did not verify the copy's server")
        if md5_mutated == md5_before:
            reasons.append("the mutation never landed in the copy")
        if md5_restored != md5_before:
            reasons.append("the copy's md5 was not restored")
        verdict_text = "PASS(red on the r0 readout + the gap only; gap %s -> %s; md5 %s -> %s -> restored)" % (
            GAP_AT_BASE, gap, md5_before[:8], md5_mutated[:8]) if not reasons else \
            "FAIL(" + "; ".join(reasons) + ")"
        return ("M-1-roundframe-always-true -> leg", verdict_text, rc, out_text)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def run_battery():
    baseline_dirty = dirty_set()
    res_before = md5_bytes((WT / RESOURCES).read_bytes())
    rows = []
    rows.append(row_control())
    rows.append(row_m1())

    res_after = md5_bytes((WT / RESOURCES).read_bytes())
    dirty_after = dirty_set()
    hygiene = []
    if res_after != res_before:
        hygiene.append("the worktree's resources.mjs md5 moved: %s -> %s" % (res_before, res_after))
    if dirty_after != baseline_dirty:
        hygiene.append("the worktree's dirty set moved: %s -> %s" % (baseline_dirty, dirty_after))
    leftover = MARKER if MARKER in (WT / RESOURCES).read_text(encoding="utf-8") else ""
    if leftover:
        hygiene.append("a MUTANT marker survived in the worktree")

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows)
            + "\n\nhygiene: resources md5 %s, dirty before %d lines, after %d lines" % (
                res_before, len(baseline_dirty), len(dirty_after)), encoding="utf-8")
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
        for line in body.splitlines():
            if line.startswith("FAIL "):
                print("    " + line[:240])
    print("worktree hygiene: resources.mjs md5 %s (unchanged=%s), dirty=%d lines before/after (identical=%s)"
          % (res_before[:8], res_after == res_before, len(baseline_dirty), dirty_after == baseline_dirty))
    for item in hygiene:
        print("HYGIENE FAIL: " + item)
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB1089_MUTANTS " + ("OK" if not wrong and not hygiene else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    if hygiene:
        return 1
    return 1 if wrong else 0


def main():
    """PB-1091: refuse a concurrent run instead of grading a load-contaminated wall window."""
    return run_under_host_lock("PB1089", run_battery, why=(
        "this battery's leg samples on wall timestamps inside a scan budget (tests/e2e/pb1089-r0-oil-gap.mjs:61,:213-222), the same collector/stall family as pb1085-oil-readout.mjs:287-318; host load trips it."))

if __name__ == "__main__":
    sys.exit(main())
