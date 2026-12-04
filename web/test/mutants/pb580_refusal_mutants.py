#!/usr/bin/env python3
"""PB-580 mutants - the two seams the fallback stands on, in both air legs.

M-1 refuse-a-ready-plane's-bomb (AC3). web/server/air.mjs sendMission() validates a bombing run's
target (owner, emptiness, kind) and only then assigns `bombTarget = site`; a refusal there leaves the
aircraft ready, the target untouched and the budget whole. The mutant returns that refusal for EVERY
ready plane's bomb order - the product saying no, not a lost plane.
  pb157a-air-bomb.mjs must be RED on "the server records the air-panel run", and that arm must NOT
  read UNPROBED (only a lost attacker may make it UNPROBED, AC2).
  pb157-158-handcheck.mjs must be RED on "a red city accepted the bombing run", and that arm must NOT
  read UNPROBED.
So the target fallback cannot hide a product refusal.

M-2 every-bomb-kills-the-attacker (AC2). resolveAirMission() returns its result object with
`branch: "flown"`; the mutant forces the attacker-lost branch before it can be consulted, so every
bomb emits air_mission_failed { killed: "attacker" } + destroyed { airShootDown: true }.
  pb157a-air-bomb.mjs must read UNPROBED on "the air-panel run charges the owner 125 M" naming a
  piece id and a branch, and must never read PASS on "the server records the air-panel run".
  pb157-158-handcheck.mjs must read UNPROBED on "a red city accepted the bombing run" (the attacker
  and its one replacement both lost) and must never read PASS on it.
That is the only evidence that the UNPROBED branch runs at all; the dice reach it about once in 30
cold runs, which no acceptance budget can rely on.

The clean tree is graded first (both legs GREEN), so a mutant row cannot be explained by a tree that
was already red. Every source is restored byte-for-byte.

Usage: python3 web/test/mutants/pb580_refusal_mutants.py [--worktree PATH] [--log PATH]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time

from _harness import battery

WT, LOG = battery("pb580_refusal_mutants", env_prefix="PB580")

AIR = pathlib.Path("web/server/air.mjs")
BOMB_ANCHOR = "    bombTarget = site;\n"
BOMB_MUTANT = (
    "    return { error: \"That mission was refused.\" };  // MUTANT PB580-REFUSE-BOMB\n"
    "    bombTarget = site;\n"
)
RESOLVE_ANCHOR = '    branch: "flown",\n  };\n'
RESOLVE_MUTANT = (
    '    branch: "flown",\n'
    "  };\n"
    "  result.branch = \"dogfight-attacker-lost\";  // MUTANT PB580-KILL-ATTACKER\n"
    "  result.flown = false;\n"
    "  result.killed = \"attacker\";\n"
    "  return result;\n"
)

LEGS = {
    "pb157a": {
        "cmd": ["node", "tests/e2e/pb157a-air-bomb.mjs"],
        "need_url": False,
    },
    "handcheck": {
        "cmd": ["node", "tests/e2e/pb157-158-handcheck.mjs"],
        "need_url": True,
    },
}

MUTANTS = [
    {
        "name": "M-1-refuse-bomb",
        "anchor": BOMB_ANCHOR,
        "replacement": BOMB_MUTANT,
        "expect": {
            # leg -> (row, must-be, forbidden)
            "pb157a": ("the server records the air-panel run", "FAIL", "UNPROBED the air-panel run"),
            "handcheck": ("a red city accepted the bombing run", "FAIL", "UNPROBED a red city accepted"),
        },
        "rc": "red",
    },
    {
        "name": "M-2-kill-attacker",
        "anchor": RESOLVE_ANCHOR,
        "replacement": RESOLVE_MUTANT,
        "expect": {
            "pb157a": ("the air-panel run charges the owner 125 M", "UNPROBED", "PASS the server records the air-panel run"),
            "handcheck": ("a red city accepted the bombing run", "UNPROBED", "PASS a red city accepted"),
        },
        "rc": "unprobed",
    },
]


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_version(port, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        proc = subprocess.run(["curl", "-fsS", "http://127.0.0.1:%d/api/version" % port],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if proc.returncode == 0:
            return True
        time.sleep(0.25)
    return False


def run_leg(leg, outdir):
    """One leg, one fresh server+data. Returns (rc, output)."""
    os.makedirs(outdir, exist_ok=True)
    env = dict(os.environ)
    env.setdefault("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")
    cmd = list(leg["cmd"]) + ["--out=" + outdir]
    server = None
    data = None
    log = None
    try:
        if leg["need_url"]:
            port = free_port()
            data = tempfile.mkdtemp(prefix="pb580-mut-", dir=env.get("TMPDIR", "/tmp"))
            server_env = dict(env)
            server_env.update({
                "OPENCHQ_WEB_HOST": "127.0.0.1",
                "OPENCHQ_WEB_PORT": str(port),
                "OPENCHQ_WEB_DATA": data,
                "OPENCHQ_TEST_TOKEN": "pb580-mutants",
            })
            log = open(os.path.join(outdir, "server.log"), "w", encoding="utf-8")
            server = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(WT),
                                      env=server_env, stdout=log, stderr=subprocess.STDOUT)
            if not wait_version(port):
                return 90, "the server never answered on 127.0.0.1:%d" % port
            cmd.append("--url=http://127.0.0.1:%d" % port)
        proc = subprocess.run(cmd, cwd=str(WT), env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, timeout=1500)
        return proc.returncode, proc.stdout
    finally:
        if log is not None:
            log.close()
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=15)
            except subprocess.TimeoutExpired:
                server.kill()
        if data:
            subprocess.run(["rm", "-rf", data])


def grade(mutant, leg_name, rc, out):
    row, want, forbidden = mutant["expect"][leg_name]
    seen = ("%s %s" % (want, row)) in out
    laundered = forbidden in out
    rc_ok = (rc != 0) if mutant["rc"] == "red" else (rc == 0)
    if seen and not laundered and rc_ok:
        return "PASS(%s: %s)" % (want.lower(), row)
    why = []
    if not seen:
        why.append("no \"%s %s\"" % (want, row))
    if laundered:
        why.append("forbidden \"%s\"" % forbidden)
    if not rc_ok:
        why.append("rc=%d (wanted %s)" % (rc, mutant["rc"]))
    return "FAIL(" + "; ".join(why) + ")"


def main():
    target = WT / AIR
    rows = []
    logs = []
    original = target.read_bytes()
    text = original.decode("utf-8")
    for mutant in MUTANTS:
        if text.count(mutant["anchor"]) != 1:
            print("the %s anchor was found %d times in %s - refusing to guess"
                  % (mutant["name"], text.count(mutant["anchor"]), AIR))
            return 1

    outroot = pathlib.Path(tempfile.mkdtemp(prefix="pb580-mutants-", dir=os.environ.get("TMPDIR", "/tmp")))
    try:
        # --- clean control: both legs green before any seam is touched
        for name, leg in LEGS.items():
            rc, out = run_leg(leg, str(outroot / (name + "-clean")))
            verdict = "PASS" if rc == 0 else "FAIL(GREEN REQUIRED rc=%d)" % rc
            rows.append((name + "-clean", verdict, rc))
            logs.append("===== %s clean (rc=%d)\n%s" % (name, rc, out))

        for mutant in MUTANTS:
            target.write_bytes(text.replace(mutant["anchor"], mutant["replacement"]).encode("utf-8"))
            try:
                for name, leg in LEGS.items():
                    rc, out = run_leg(leg, str(outroot / (name + "-" + mutant["name"])))
                    rows.append((name + "-" + mutant["name"], grade(mutant, name, rc, out), rc))
                    logs.append("===== %s %s (rc=%d)\n%s" % (name, mutant["name"], rc, out))
            finally:
                target.write_bytes(original)
    finally:
        if target.read_bytes() != original:
            target.write_bytes(original)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-60s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB580_MUTANTS " + ("OK" if not bad else "FAIL") + " - "
          + str(len(rows) - len(bad)) + "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
