#!/usr/bin/env python3
"""PB-1085 mutant battery - zero the oil INCOME CREDIT in a throwaway served copy, and the
served-path spec must red on exactly the delta claim and nothing else.

Card of record: /mnt/nas/host-ops/openchq/pb1085/pb1085_card.md, amendment #21077 item 4: use
frodo's option A mutant - the settleOil income credit at resources.mjs:831 -> 0. Zeroing inAmount
(:479) or inPerWell does NOT count as the AC3 red, because it passes the pure numeric+delta
predicate vacuously (measured by frodo, #21056: PREDICATE_NUMERIC_AND_PREV_DELTA_PASS stays true
under both upstream mutants). The spec carries the amendment's in > 0 clause, so an upstream
mutant would red that clause too - but the card's AC3 mutant is the settleOil credit, and that is
the row this battery grades.

Rows:
  control-clean-copy        the throwaway-copy serve mechanism itself, unmutated -> leg GREEN
  M-1-settle-oil-income-credit-zero
      copy's resources.mjs:831
      held + Number(flow.in || 0) - bombed  ->  held + Number(0) - bombed
      -> leg RED, and the red is attributable: every failed mark is a 1986-DELTA-* transition or
      the 1986-WINDOW, at least one DELTA fails, and the 1942/1918 arms plus the 1986 setup and
      DOM marks stay green (the free-era branch of settleOil returns before the mutated line, and
      the readout's own `in` is oilFlow's, untouched by this mutant).

Hygiene (amendment item 4 + frodo #21056): the mutant is planted in a THROWAWAY COPY of the
served tree (web/server + web/public + config), the served server is restarted on that copy, the
leg runs against it with --expect=pb1085 while the copy's server stamps OPENCHQ_COMMIT=pb1085-*
(the pin proves the leg talked to the copy), and afterwards: the copy's resources.mjs md5 is
restored to the pre-mutant value, the worktree's resources.mjs md5 never moved, and the worktree's
git status --porcelain is identical before and after every row - dirty=0 when run on a committed
tree. OPENCHQ_DATA (the extracted board) and the playwright resolution are inherited.

Usage:  python3 web/test/mutants/pb1085_oil_income_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb1085_oil_income_mutants", env_prefix="PB1085")
if not (WT / ".git").exists():
    raise SystemExit("not a git worktree: " + str(WT))

LEG = "tests/e2e/pb1085-oil-readout.mjs"
RESOURCES = "web/server/resources.mjs"
ANCHOR = "held + Number(flow.in || 0) - bombed"
# A line comment here would swallow the closing `);` of the Math.max(...) line - block comment.
MUTATED = "held + Number(0) - bombed  /* MUTANT M-1: PB-1085 zeroed the income credit */"
MARKER = "MUTANT M-1"
COPY_DIRS = ("web/server", "web/public", "config", "web/data")
# web/data rides with the copy because the server resolves it against the PROJECT root, not the
# extract: era.mjs reads web/data/eras.json (the era table - the 1986 FILE opening owners included),
# and world/countries/dispositions/oilRegions/territory/font/footprints/build.json all resolve
# project-root-relative too. Without it eraTable("1986") is null, seedOwners falls back to country
# seeding, and the copy serves a DIFFERENT DEAL (measured: in 600 / out 854, OIL SHORT from round
# 0, instead of the file opening's in 2200 / out 1812) - the control row of run 2 caught exactly
# that (battery-run2.stdout). The extract itself (tmap.bin, sites.json, resources_oil.json, the
# unpacked EXE) still comes from OPENCHQ_DATA, which serve() inherits.
LEG_TIMEOUT = 900

MUTANTS = [
    ("M-1-settle-oil-income-credit-zero", RESOURCES, ANCHOR, MUTATED,
     "the delta claim: held[r+1] - held[r] == in[r] - out[r], plus the 3-consecutive window"),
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
    data = tempfile.mkdtemp(prefix="pb1085-mut-data-")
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
        ["node", LEG, "--url=" + url, "--expect=pb1085", "--out=" + out_dir],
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
    return [str(c.get("label")) for c in verdict.get("checks", []) if not c.get("ok")]


def stash_leg_output(out_dir, name):
    """Keep the leg's evidence (verdict.json + screenshots) next to LOG, then drop the tmp dir."""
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
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pb1085-ctl-"))
    try:
        make_copy(tmp)
        proc, port, data, version = serve(tmp, "pb1085-control-throwaway")
        try:
            out = tempfile.mkdtemp(prefix="pb1085-ctl-leg-")
            rc, out_text, verdict = run_leg("http://127.0.0.1:%d" % port, out)
            stash_leg_output(out, "control")
            fails = failed_marks(verdict)
            served = (verdict or {}).get("served") or {}
            pinned = str(served.get("commit") or version.get("commit") or "").startswith("pb1085")
            ok = rc == 0 and fails == [] and pinned
            why = [] if ok else ["rc=%s" % rc, "failed=%s" % (fails or "no verdict.json"),
                                 "pin=%s" % pinned]
            return ("control-clean-copy", "PASS" if ok else "FAIL(" + "; ".join(why) + ")", rc, out_text)
        finally:
            stop(proc, data)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def row_m1():
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="pb1085-m1-"))
    try:
        make_copy(tmp)
        target = tmp / RESOURCES
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(ANCHOR) != 1:
            return ("M-1-settle-oil-income-credit-zero",
                    "FAIL(anchor found %d times in the copy - refusing to guess)" % text.count(ANCHOR),
                    -1, "")
        md5_before = md5_bytes(original)
        target.write_bytes(text.replace(ANCHOR, MUTATED).encode("utf-8"))
        md5_mutated = md5_bytes(target.read_bytes())
        proc, port, data, version = serve(tmp, "pb1085-m1-throwaway")
        try:
            out = tempfile.mkdtemp(prefix="pb1085-m1-leg-")
            rc, out_text, verdict = run_leg("http://127.0.0.1:%d" % port, out)
            stash_leg_output(out, "m1")
            fails = failed_marks(verdict)
            served = (verdict or {}).get("served") or {}
            pinned = str(served.get("commit") or version.get("commit") or "").startswith("pb1085")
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
            delta_fails = [l for l in fails if l.startswith("1986-DELTA-")]
            window_fail = "1986-WINDOW" in fails
            others = [l for l in fails if not (l.startswith("1986-DELTA-") or l == "1986-WINDOW")]
            if not delta_fails:
                reasons.append("no 1986-DELTA-* mark failed")
            if not window_fail:
                reasons.append("1986-WINDOW did not fail")
            if others:
                reasons.append("red outside the delta claim: " + ", ".join(others))
        if not pinned:
            reasons.append("the pin did not verify the copy's server")
        if md5_mutated == md5_before:
            reasons.append("the mutation never landed in the copy")
        if md5_restored != md5_before:
            reasons.append("the copy's md5 was not restored")
        verdict_text = "PASS(red on the delta claim only; md5 %s -> %s -> restored)" % (
            md5_before[:8], md5_mutated[:8]) if not reasons else \
            "FAIL(" + "; ".join(reasons) + ")"
        return ("M-1-settle-oil-income-credit-zero -> leg", verdict_text, rc, out_text)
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
    print("\nPB1085_MUTANTS " + ("OK" if not wrong and not hygiene else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    if hygiene:
        return 1
    return 1 if wrong else 0


def main():
    """PB-1091: refuse a concurrent run instead of grading a load-contaminated wall window."""
    return run_under_host_lock("PB1085", run_battery, why=(
        "this battery's leg collects on a 120 s wall window with a 6 s stall-bump detector (tests/e2e/pb1085-oil-readout.mjs:287-295,:317-318); host load trips the stall or exhausts the budget."))

if __name__ == "__main__":
    sys.exit(main())