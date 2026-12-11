#!/usr/bin/env python3
"""PB-747 mutant battery - the sight memory's SPAN, graded from the live leg's own named arm.

`tests/e2e/pb740-sight-memory.mjs --live` builds a two-human-seat war, marches blue's fleet until a
red hull is sighted, has RED order that hull away, and then counts the rounds blue's wire keeps
drawing it. PB-747 made that count mean something: the anchor is the last round on which blue's drawn
cell agreed with red's OWN wire, so `goneAt - lastSightRound` is the 0xc46 counter's real span and not
the arm agreeing with itself (the old rule refreshed on blue's own `source=sight`, which view.mjs:314
also stamps on a REMEMBERED row - frodo's soft spot at the PB-740 gate).

  clean   the unmutated tree must PASS, with the span arm PASS and its span printed
  M-1     `entry.n = (n + 1) & 7` becomes `% 12`: the memory row is kept TWO rounds longer. The
          counter is aged by two call sites per port round (measured: three rounds drawn at `& 7`),
          so two extra ROUNDS is four extra VALUES (2..11 instead of 2..7). The live span arm must go
          RED BY NAME, and the output must carry that arm's own line - rc != 0 alone would pass if
          the leg died somewhere else.
  M-2     (PB-747 item (e), PM 15354) `strength: memory.strength` becomes `strength: unit.strength`:
          the remembered row inherits the LIVE strength. The loopback fixture carries a save-made
          memory whose strength (37) the live hull does not have, so the strength arm must go RED BY
          NAME on the fixture leg. This mutant is graded on the FIXTURE half, not on live: a quiet
          hull's live strength does not change while it is dark, so a live-only battering of M-2
          would survive for want of a difference to measure.

Each run gets its own loopback server on a free port with a throwaway data dir, and the leg is pinned
to the tree's HEAD through CHQ_EXPECT (pin.mjs reads the env first), so a red cannot be a sample of
another build. A clean run whose contact never expired inside the budget (the span arm prints N/A)
measured nothing; it is retried, up to three attempts, and a battery that never graded says so.

Usage: python3 web/test/mutants/pb747_sight_span_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _harness import battery  # noqa: E402

WT, LOG = battery("pb747_sight_span_mutants", env_prefix="PB747")
OUT = os.path.dirname(LOG) if LOG else str(WT)
os.makedirs(OUT, exist_ok=True)

VIEW = "web/server/view.mjs"
LEG = "tests/e2e/pb740-sight-memory.mjs"
ARM_SPAN = "(a) live: the memory ends within the counter's span"
ARM_STRENGTH = "(b) the remembered row's strength is the snapshot's"
OLD = "      entry.n = (Number(entry.n) + 1) & 7;"
NEW = "      entry.n = (Number(entry.n) + 1) % 12;  // MUTANT M-1: the memory row is kept two rounds longer"
OLD_STRENGTH = "        strength: memory.strength,"
NEW_STRENGTH = "        strength: unit.strength,  // MUTANT M-2: the remembered row paints the LIVE strength"
DATA = os.environ.get("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")
BUDGET = int(os.environ.get("PB747_BUDGET", "240000"))
ATTEMPTS = 3


def say(msg):
    line = "%s %s" % (time.strftime("%H:%M:%S"), msg)
    print(line, flush=True)
    if LOG:
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")


def head_sha():
    return subprocess.run(["git", "-C", str(WT), "rev-parse", "HEAD"],
                          capture_output=True, text=True).stdout.strip()


def blob_sha(path):
    return subprocess.run(["git", "-C", str(WT), "hash-object", path],
                          capture_output=True, text=True).stdout.strip()


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(port, datadir, sha):
    env = dict(os.environ)
    env.update({
        "OPENCHQ_WEB_HOST": "127.0.0.1",
        "OPENCHQ_WEB_PORT": str(port),
        "OPENCHQ_WEB_DATA": datadir,
        "OPENCHQ_DEBUG": "1",
        "OPENCHQ_COMMIT": sha,
        "OPENCHQ_TEST_TOKEN": "openchq-local-leg-token-1",
        "OPENCHQ_LOAD_HEADROOM": "8",
    })
    if os.path.isdir(DATA):
        env["OPENCHQ_DATA"] = DATA
    child = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(WT), env=env,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    deadline = time.time() + 40
    log = ""
    while time.time() < deadline:
        line = child.stdout.readline()
        if not line:
            if child.poll() is not None:
                raise RuntimeError("server exited %s: %s" % (child.returncode, log[-800:]))
            time.sleep(0.1)
            continue
        log += line
        if "OpenCHQ web shell" in log:
            return child, log
    child.kill()
    raise RuntimeError("server never announced itself: " + log[-800:])


def stop_server(child):
    child.terminate()
    try:
        child.wait(timeout=10)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait(timeout=5)


def run_leg(tag, attempt, sha):
    port = free_port()
    datadir = tempfile.mkdtemp(prefix="pb747-mut-")
    out = os.path.join(OUT, "leg-%s-attempt%d" % (tag, attempt))
    logpath = os.path.join(OUT, "leg-%s-attempt%d.log" % (tag, attempt))
    child, startup = start_server(port, datadir, sha)
    try:
        env = dict(os.environ)
        env["CHQ_EXPECT"] = sha
        env.pop("CHQ_BASE", None)
        env.pop("E2E_URL", None)
        with open(logpath, "w", encoding="utf-8") as fh:
            rc = subprocess.run(
                ["node", LEG, "--url=http://127.0.0.1:%d" % port, "--live",
                 "--budget=%d" % BUDGET, "--out=" + out],
                cwd=str(WT), env=env, stdout=fh, stderr=subprocess.STDOUT, timeout=900).returncode
    finally:
        stop_server(child)
        shutil.rmtree(datadir, ignore_errors=True)
    text = open(logpath, encoding="utf-8", errors="replace").read()
    arm = [ln.strip() for ln in text.splitlines() if ARM_SPAN in ln]
    summary = [ln.strip() for ln in text.splitlines() if ln.startswith("pb740 sight-memory leg:")]
    md5 = hashlib.md5(text.encode("utf-8", "replace")).hexdigest()
    say("leg %s attempt%d rc=%s arm=%r summary=%r md5=%s log=%s"
        % (tag, attempt, rc, arm[-1] if arm else None, summary[-1] if summary else None, md5, logpath))
    return {"tag": tag, "attempt": attempt, "rc": rc, "arm": arm[-1] if arm else None,
            "text": text, "log": logpath, "md5": md5, "summary": summary[-1] if summary else None}


def graded(res):
    """True when the span arm actually took a verdict (PASS or FAIL) rather than N/A."""
    return bool(res["arm"] and re.match(r"^(PASS|FAIL)\s", res["arm"]))


def run_fixture(tag, sha):
    """The loopback half. The leg builds its own crafted save and starts its own server, so this needs
    no server of its own - only the pin to the tree's HEAD (CHQ_EXPECT) and an out dir."""
    out = os.path.join(OUT, "fixture-%s" % tag)
    logpath = os.path.join(OUT, "fixture-%s.log" % tag)
    env = dict(os.environ)
    env["CHQ_EXPECT"] = sha
    env.pop("CHQ_BASE", None)
    env.pop("E2E_URL", None)
    with open(logpath, "w", encoding="utf-8") as fh:
        rc = subprocess.run(["node", LEG, "--out=" + out], cwd=str(WT), env=env,
                            stdout=fh, stderr=subprocess.STDOUT, timeout=900).returncode
    text = open(logpath, encoding="utf-8", errors="replace").read()
    arm = [ln.strip() for ln in text.splitlines() if ARM_STRENGTH in ln]
    summary = [ln.strip() for ln in text.splitlines() if ln.startswith("pb740 sight-memory leg:")]
    md5 = hashlib.md5(text.encode("utf-8", "replace")).hexdigest()
    say("fixture %s rc=%s arm=%r summary=%r md5=%s log=%s"
        % (tag, rc, arm[-1] if arm else None, summary[-1] if summary else None, md5, logpath))
    return {"tag": tag, "rc": rc, "arm": arm[-1] if arm else None, "text": text,
            "log": logpath, "md5": md5, "summary": summary[-1] if summary else None}


def clean_control(sha):
    for attempt in range(1, ATTEMPTS + 1):
        res = run_leg("clean", attempt, sha)
        if not graded(res):
            say("clean attempt%d graded nothing (the contact was re-sighted inside the budget) - retrying" % attempt)
            continue
        if res["rc"] != 0 or res["arm"].startswith("FAIL"):
            return False, res
        return True, res
    return None, res


def mutant(sha):
    path = str(WT / VIEW)
    original = open(path, "rb").read()
    good = blob_sha(path)
    if OLD.encode() not in original:
        say("FAIL: the mutant's anchor line is not in %s - this battery is stale" % VIEW)
        return False, None
    try:
        open(path, "wb").write(original.replace(OLD.encode(), NEW.encode(), 1))
        for attempt in range(1, ATTEMPTS + 1):
            res = run_leg("M-1-memory-kept-two-rounds", attempt, sha)
            if not graded(res):
                say("M-1 attempt%d graded nothing - retrying" % attempt)
                continue
            ok = res["rc"] != 0 and res["arm"].startswith("FAIL")
            say("M-1 verdict: rc=%s arm=%r -> %s" % (res["rc"], res["arm"], "RED AS REQUIRED" if ok else "NOT RED"))
            return ok, res
        return False, res
    finally:
        open(path, "wb").write(original)
        back = blob_sha(path)
        say("restore %s blob %s -> %s %s" % (VIEW, good[:12], back[:12], "SAME" if back == good else "DIFFERENT"))


def mutant_strength(sha):
    path = str(WT / VIEW)
    original = open(path, "rb").read()
    good = blob_sha(path)
    if OLD_STRENGTH.encode() not in original:
        say("FAIL: the M-2 anchor line is not in %s - this battery is stale" % VIEW)
        return False, None
    try:
        open(path, "wb").write(original.replace(OLD_STRENGTH.encode(), NEW_STRENGTH.encode(), 1))
        res = run_fixture("M-2-live-strength", sha)
        ok = res["rc"] != 0 and bool(res["arm"]) and res["arm"].startswith("FAIL")
        say("M-2 verdict: rc=%s arm=%r -> %s" % (res["rc"], res["arm"], "RED AS REQUIRED" if ok else "NOT RED"))
        return ok, res
    finally:
        open(path, "wb").write(original)
        back = blob_sha(path)
        say("restore %s blob %s -> %s %s" % (VIEW, good[:12], back[:12], "SAME" if back == good else "DIFFERENT"))


def main():
    sha = head_sha()
    say("pb747 span battery start worktree=%s HEAD=%s" % (WT, sha))
    ok_clean, clean_res = clean_control(sha)
    if ok_clean is None:
        say("FAIL pb747_sight_span_mutants :: the clean control never graded a span in %d attempts - nothing proven" % ATTEMPTS)
        return 1
    if not ok_clean:
        say("FAIL pb747_sight_span_mutants :: the CLEAN tree does not pass its own span arm: %r" % clean_res["arm"])
        return 1
    ok_mut, mut_res = mutant(sha)
    if not ok_mut:
        say("FAIL pb747_sight_span_mutants :: M-1 did not red the live span arm by name")
        return 1
    clean_fixture = run_fixture("clean", sha)
    if not (clean_fixture["rc"] == 0 and clean_fixture["arm"] and clean_fixture["arm"].startswith("PASS")):
        say("FAIL pb747_sight_span_mutants :: the CLEAN tree does not pass the fixture strength arm: %r"
            % clean_fixture["arm"])
        return 1
    ok_two, two_res = mutant_strength(sha)
    if not ok_two:
        say("FAIL pb747_sight_span_mutants :: M-2 did not red the fixture strength arm by name")
        return 1
    say("PB747_SPAN_MUTANTS OK - clean PASS (arm %r), M-1 FAIL by name (%r), "
        "fixture clean PASS (arm %r), M-2 FAIL by name (%r)"
        % (clean_res["arm"], mut_res["arm"], clean_fixture["arm"], two_res["arm"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
