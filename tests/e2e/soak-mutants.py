#!/usr/bin/env python3
"""PB-628 (d): a mutant that puts one NaN into the purse, and the soak must go red on it.

The harness's invariants are only worth what a broken server does to them. This battery copies the
tree, injects ONE write into the product's own credit path - `economy.credit`, the single place every
income, capture reward and refund passes through - so that Blue's purse becomes NaN from a chosen
round on, and then requires the soak to:

  * exit 1 (red),
  * name the round, and
  * name the rule `cash`, with the wire value the seat actually carried.

The control arm is the SAME harness on the SAME tree with the same cap and seed and no injection: it
must stay green, otherwise the red says nothing about the mutation.

Why NaN shows up as null: the seat view converts a non-finite purse to null before it goes on the
wire (view.mjs seatStatus, "null means the economy has not touched this side yet"), and JSON has no
NaN. So the harness checks the purse is a NUMBER, not merely non-negative - which is what makes the
injection visible at all.

Usage
    OPENCHQ_DATA=/path/to/extract python3 tests/e2e/soak-mutants.py [--round 5] [--cap 30] [--keep]
    PLAYWRIGHT_MODULE=/path/playwright/index.mjs OPENCHQ_DATA=... python3 tests/e2e/soak-mutants.py

Exit 0 when the control is green AND the mutant is red for the cash rule at the named round.
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
OLD = "  seat.cash = next;"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(base, seconds=40):
    import urllib.request
    deadline = time.time() + seconds
    last = ""
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(base + "/api/version", timeout=2) as res:
                body = json.loads(res.read().decode("utf-8"))
                if body.get("commit"):
                    return body
        except Exception as err:  # noqa: BLE001 - the wait is the point
            last = str(err)
        time.sleep(0.5)
    raise SystemExit("server never became ready at %s (%s)" % (base, last))


def start_server(tree, data_root, store):
    port = free_port()
    base = "http://127.0.0.1:%d" % port
    env = dict(os.environ)
    env.update({
        "PORT": str(port),
        "OPENCHQ_WEB_HOST": "127.0.0.1",
        "OPENCHQ_DATA": data_root,
        "OPENCHQ_WEB_DATA": str(store),
    })
    log = open(store.parent / ("server-%d.log" % port), "wb")
    proc = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(tree), env=env,
                            stdout=log, stderr=subprocess.STDOUT)
    info = wait_ready(base)
    return proc, base, info, log


def stop_server(proc, log):
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    log.close()


def run_soak(tree, base, out, cap, era, seed):
    cmd = ["node", "tests/e2e/soak.mjs", "--url=" + base, "--era", era, "--seed", str(seed),
           "--cap", str(cap), "--speed", "6", "--out=" + str(out)]
    proc = subprocess.run(cmd, cwd=str(tree), text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, env=dict(os.environ))
    report = None
    path = out / "report.json"
    if path.exists():
        report = json.loads(path.read_text())
    return proc.returncode, proc.stdout, report


def main():
    args = sys.argv[1:]
    def opt(name, fallback):
        if name in args:
            return args[args.index(name) + 1]
        return fallback
    mut_round = int(opt("--round", "5"))
    cap = int(opt("--cap", "30"))
    era = opt("--era", "1942")
    seed = int(opt("--seed", "1"))
    keep = "--keep" in args
    data_root = os.environ.get("OPENCHQ_DATA") or os.environ.get("OPENCHQ_EXTRACT") or ""
    if not data_root or not os.path.isdir(data_root):
        raise SystemExit("soak-mutants: set OPENCHQ_DATA to the extract that carries data/tmap.bin")

    work = pathlib.Path(tempfile.mkdtemp(prefix="pb628-mut-"))
    tree = work / "tree"
    store = work / "store"
    store.mkdir(parents=True, exist_ok=True)
    shutil.copytree(ROOT, tree, ignore=shutil.ignore_patterns(".git", "node_modules", "soak-*", "*.png"))

    rows = []
    def row(name, ok, detail):
        rows.append((name, ok, detail))
        print(("PASS " if ok else "FAIL ") + name + (" — " + detail if detail else ""))

    try:
        # ---- control arm: the same harness, the same tree, no injection ----------------
        out_control = work / "control"
        proc, base, info, log = start_server(tree, data_root, store)
        try:
            rc, text, report = run_soak(tree, base, out_control, cap, era, seed)
        finally:
            stop_server(proc, log)
        green = rc == 0 and report is not None and report.get("invariants", {}).get("ok") is True
        row("C-control the unmutated tree stays green",
            green,
            "rc=%d end=%s rounds=%s violations=%s" % (
                rc,
                (report or {}).get("endReason"),
                (report or {}).get("rounds", {}).get("end"),
                len((report or {}).get("violations", [])),
            ))

        # ---- the mutant: one NaN into Blue's purse, from mut_round on ------------------
        economy = tree / "web" / "server" / "economy.mjs"
        source = economy.read_text()
        if source.count(OLD) != 1:
            raise SystemExit("the credit write is not where this battery expects it (%d matches)" % source.count(OLD))
        injected = (
            "  // MUTANT M-1 (PB-628 d): one NaN write into the purse, from round %d on for blue.\n"
            "  seat.cash = (side === \"blue\" && Number(match.round) >= %d) ? NaN : next;" % (mut_round, mut_round)
        )
        economy.write_text(source.replace(OLD, injected))

        out_mutant = work / "mutant"
        proc, base, info, log = start_server(tree, data_root, store)
        try:
            rc, text, report = run_soak(tree, base, out_mutant, cap, era, seed)
        finally:
            stop_server(proc, log)

        violations = (report or {}).get("violations", [])
        first = violations[0] if violations else {}
        named_round = first.get("round")
        red = rc == 1 and (report or {}).get("endReason") == "invariant"
        row("M-1 the run goes red on the injected NaN", red,
            "rc=%d end=%s" % (rc, (report or {}).get("endReason")))
        cash_rule = first.get("rule") == "cash"
        row("M-1 the first violation is the cash rule", cash_rule, json.dumps(first))
        at_round = isinstance(named_round, int) and mut_round <= named_round <= mut_round + 2
        row("M-1 the violation names the round (%d..%d)" % (mut_round, mut_round + 2), at_round,
            "named round %s" % named_round)
        wire_null = "null" in str(first.get("detail", ""))
        row("M-1 the detail carries the wire value the seat held (NaN arrives as null)", wire_null,
            str(first.get("detail", "")))
        row("M-1 0 page errors and 0 5xx on the mutant run",
            (report or {}).get("pageErrors") == [] and (report or {}).get("server5xx") == [],
            json.dumps({"pageErrors": (report or {}).get("pageErrors"), "server5xx": (report or {}).get("server5xx")}))
    finally:
        if keep:
            print("kept %s" % work)
        else:
            shutil.rmtree(work, ignore_errors=True)

    bad = [name for name, ok, _ in rows if not ok]
    print("")
    print("soak-mutants: %d/%d green" % (len(rows) - len(bad), len(rows)))
    print("SOAK_MUTANTS_OK" if not bad else "SOAK_MUTANTS_FAILED " + json.dumps(bad))
    raise SystemExit(0 if not bad else 1)


if __name__ == "__main__":
    main()
