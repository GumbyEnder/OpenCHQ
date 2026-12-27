#!/usr/bin/env python3
"""PB-1013 negative control - the pin's own store isolation is what keeps pb903 green standalone.

Unlike every other battery in this directory, this one mutates the PIN (test code), not the
product: it bypasses pb903_endgame_resign_door_guards.mjs's OPENCHQ_WEB_DATA isolation and shows
the pin reds standalone against the operator's real room store - the carryover that minted
PB-1013 ("(p903-harness) the first resign must be accepted, got The match is already over.").

  M0-control            the tip pin, isolation intact, standalone via _only.mjs with
                        OPENCHQ_DATA and OPENCHQ_WEB_DATA unset: GREEN required first
  M-1-isolation-bypass  the env export is skipped (`if (owned)` -> `if (false)`); db.mjs
                        resolves ~/.local/share/openchq; the pin dies on the carried-over
                        ended p903 war: RED by the harness arm's name

THE REAL ACCOUNT DATABASE IS OPENED ON PURPOSE HERE - that is the control's whole point. The
control leg never touches it (the pin isolates); the mutant does, exactly as the pre-fix pin
did on every standalone run. A read-only probe names the carried rooms first; if the store
holds no p903 carryover (a 24 h idle prune may have taken it), M-1 seeds it with one documented
write - the same ended war the pre-fix pin wrote on its first standalone run - and then must
red. A negative control that cannot red proves nothing.

Binding header per #19283/#19284: worktree/HEAD on line one, dirty(before)=0, the pin's md5
before/mutated/after on its own line, dirty(after)=0.

Usage:  python3 web/test/mutants/pb1013_pb903_store_isolation_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery(env_prefix="PB1013")
PIN = WT / "web/test/nodes" / "pb903_endgame_resign_door_guards.mjs"
PIN_REL = "web/test/nodes/pb903_endgame_resign_door_guards.mjs"
ONLY = "web/test/nodes/_only.mjs"

# The one anchor: the pin's isolation env export. It appears exactly once in the pin.
OLD = "  if (owned) process.env.OPENCHQ_WEB_DATA = webDataDir;"
NEW = "  if (false) process.env.OPENCHQ_WEB_DATA = webDataDir; // MUTANT M-1: the isolation env is never exported"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-isolation-bypass", PIN, OLD, NEW, "p903-harness"),
]

# Read-only probe of the store the bypassed pin will resolve (OPENCHQ_WEB_DATA unset ->
# ~/.local/share/openchq). Names the carried rooms; never writes. The decisive carryover is
# the ENDED p903_blue war: arm 3 of the pin dies on it ("The match is already over.").
PROBE = """
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const store = path.join(process.env.HOME, ".local", "share", "openchq", "openchq.sqlite");
try {
  const db = new DatabaseSync(store, { readOnly: true });
  const rows = db.prepare("SELECT id, mode, note, state FROM rooms").all();
  const hits = rows.filter((r) => /p903_(blue|hold|layout)/.test(r.state || ""));
  console.log(JSON.stringify(hits.map((r) => ({ id: r.id, mode: r.mode, note: r.note }))));
} catch (e) {
  console.log("[]");
}
"""

# The seed: the exact write the pre-fix pin made to the real store on its first standalone run -
# open a 1986 bot war AS p903_blue (the pin's own username) and resign it, leaving the ended
# room the pin then inherits. Only runs when the probe found no carryover.
SEED = """
const lobbyModule = await import(process.argv[1]);
const lobby = lobbyModule.createLobby();
const peer = { sent: [], send(value) { this.sent.push(value); }, onclose: null };
lobby.join("p903_blue", peer);
const opened = lobby.handle("p903_blue", { op: "bot", era: "1986", side: "blue" });
if (!opened || opened.ok !== true) { console.error("SEED-FAIL open: " + JSON.stringify(opened)); process.exit(1); }
const resigned = lobby.handle("p903_blue", { op: "resign" });
if (!resigned || resigned.ok !== true) { console.error("SEED-FAIL resign: " + JSON.stringify(resigned)); process.exit(1); }
console.log("SEEDED");
"""


def md5_of(p):
    return hashlib.md5(pathlib.Path(p).read_bytes()).hexdigest()


def dirty_count():
    proc = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                          stdout=subprocess.PIPE, text=True, timeout=30)
    return len([line for line in proc.stdout.splitlines() if line.strip()])


def run_pin():
    """The pin standalone through the census driver, with BOTH data envs unset - the PB-1013
    symptom contract. The mutant resolves the operator's real store; the fixed pin does not."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_WEB_DATA", None)
    proc = subprocess.run(
        ["node", ONLY, "pb903_endgame_resign_door_guards.mjs"], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def probe_carryover():
    proc = subprocess.run(["node", "-e", PROBE], stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True, timeout=60)
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:  # noqa: BLE001 - an unreadable probe is "none", the seed path covers it
        return []


def seed_carryover():
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_WEB_DATA", None)
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", SEED,
         pathlib.Path(WT, "web", "server", "lobby.mjs").as_uri()],
        cwd=str(WT), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    print("dirty(before)=%d%s" % (dirty_count(), "" if dirty_count() == 0 else " (DIRTY - refusing)"))
    if dirty_count() != 0:
        print("the tree is not clean - a negative control grades the tree, not the contract")
        return 1

    carry = probe_carryover()
    print("real-store carryover probe: %s" % (json.dumps(carry) if carry else "none"))
    if not carry:
        rc, out = seed_carryover()
        print("seed write (the pre-fix pin's own first-run write): rc=%s %s" % (rc, out.strip()[:160]))
        if rc != 0:
            rows.append(("seed", "FAIL(seeding the carryover failed)", None, out))
            wrong = [r for r in rows if not str(r[1]).startswith("PASS")]
            print("\n%d rows, %d wrong" % (len(rows), len(wrong)))
            return 1
        carry = probe_carryover()
        print("real-store carryover probe after seed: %s" % json.dumps(carry))

    # M0 control FIRST: the fixed pin, isolation intact, standalone, env unset. Green required.
    rc, out = run_pin()
    control_ok = rc == 0 and "ONE_OK pb903_endgame_resign_door_guards.mjs" in out and "PB903_OK" in out
    rows.append(("M0-control", "PASS(GREEN)" if control_ok else "FAIL(GREEN REQUIRED)", rc, out))
    if not control_ok:
        print("the clean tree is already red - mutants prove nothing")

    original = PIN.read_bytes()
    md5_before = hashlib.md5(original).hexdigest()
    text = original.decode("utf-8")
    for name, path, old, new, arm in MUTANTS:
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        mutated = text.replace(old, new).encode("utf-8")
        path.write_bytes(mutated)
        md5_mutated = hashlib.md5(mutated).hexdigest()
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        md5_after = md5_of(path)
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        found = bool(hit) and hit.group(1) == arm
        over_line = "The match is already over." in out
        binding = ("%s md5 before=%s mutated=%s after=%s restored=%s"
                   % (PIN_REL, md5_before, md5_mutated, md5_after, md5_before == md5_after))
        if rc == 0:
            # A green bypass run means the store held no carryover for THIS username set; the
            # run itself seeded one (it wrote its ended war). Red must follow on the next run.
            rc2, out2 = run_pin()
            hit2 = re.search(r"Error: \(([a-z0-9-]+)\)", out2)
            found2 = bool(hit2) and hit2.group(1) == arm and "The match is already over." in out2
            verdict = ("PASS(red %s after the green bypass seeded the carryover)" % arm) if (rc2 != 0 and found2) \
                else "FAIL(green twice - the carryover never bit)"
            rows.append((name, verdict, rc2, out2 + "\n[seed run rc=%s]\n%s" % (rc, out)))
        else:
            verdict = "PASS(red %s)" % arm if (found and over_line) else \
                "FAIL(%s)" % ("red without the %s arm" % arm if found else
                              ("red but not on the carryover line" if over_line else "green-expected red missing"))
            rows.append((name, verdict, rc, out))
        print("%-22s %s\n    %s" % (name, rows[-1][1], binding))

    dirty_after = dirty_count()
    print("dirty(after)=%d%s" % (dirty_after, "" if dirty_after == 0 else " (DIRTY)"))
    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-22s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    ok = not wrong and dirty_after == 0
    print("\nPB1013_MUTANTS %s (%d mutants, %d wrong, dirty after=%d)"
          % ("OK" if ok else "FAIL", len(MUTANTS), len(wrong), dirty_after))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())