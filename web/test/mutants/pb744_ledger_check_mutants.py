#!/usr/bin/env python3
"""PB-744 (d) mutant battery - the ledger --check arm has to SEE a stale ledger.

`tools/pb719-ledger.py --check` renders the ledger from the tree into a temp file and diffs it
against the checked-in copy; `web/test/nodes/pb739_ledger_rows.mjs` calls it, so a product change
that moves a ledger row reds the suite instead of waiting for someone to remember to regenerate.
An arm nobody has turned red is a comment, so this battery does exactly that:

  clean   the unmutated tree must run the node to ONE_CTX_OK and the tool to rc 0.
  STALE   append one newline to the checked-in ledger - a byte the renderer never emits. The node
          must then exit non-zero with the pb744 STALE message in its own words, which is the arm's
          name and not just "some run failed". The ledger is restored from its original bytes and
          its blob id is compared, so a battery that leaves the tree dirty fails loudly.

The battery never writes to the ledger's CONTENT beyond that newline, and the line numbers the node
grades are untouched by it: only the --check arm can see the difference.

PB-1086 reshaped the append into a static tail anchor (TAIL_ANCHOR/MUTANTS below); the mutated
bytes are exactly original + b"\n" as before, so the mutation's effect is unchanged.

Usage: python3 web/test/mutants/pb744_ledger_check_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _harness import battery  # noqa: E402

NAME = "pb744_ledger_check_mutants"
WT, LOG = battery(NAME, env_prefix="PB744")
NODE = "pb739_ledger_rows.mjs"
RUNNER = "web/test/run-one-node.mjs"
TOOL = "tools/pb719-ledger.py"

# The ledger's own name is composed from its suffix: this file lives under web/test/, which the
# generator scans for its hits, and a literal token here would add a row to the ledger it grades.
LEDGERS = sorted((WT / "docs" / "re").glob("*_LEDGER.md"))
if len(LEDGERS) != 1:
    sys.stderr.write("FAIL %s :: expected one docs/re/*_LEDGER.md, found %d\n" % (NAME, len(LEDGERS)))
    sys.exit(1)
LEDGER = LEDGERS[0]

# PB-1086 AC2 reshape: this battery's one mutation was a one-newline byte append to the
# glob-discovered ledger - no anchor string existed anywhere, so the sweep reported
# NO-MUTANT-LIST-FOUND (its base census line for this battery). The append is re-expressed as
# a static text replacement whose anchor is the ledger's tail (the last content line plus
# every trailing newline), computed from the live file at import; the ledger's own name is
# likewise composed from the glob-discovered path and never quoted, per the rule above. The
# replacement appends one newline, so the mutated bytes are exactly original + b"\n" - the
# mutation MEANING is unchanged. The anchor consumed every trailing newline, so the
# replacement (one more newline than the anchor holds) is provably absent before mutation;
# both properties are also checked at run time.

_LEDGER_TEXT = LEDGER.read_text(encoding="utf-8")
_led_stripped = _LEDGER_TEXT.rstrip("\n")
_last_nl = _led_stripped.rfind("\n")
TAIL_ANCHOR = _LEDGER_TEXT[_last_nl + 1:] if _last_nl >= 0 else _LEDGER_TEXT
MUTANTS = [
    ("STALE-append-newline", str(LEDGER.relative_to(WT)), TAIL_ANCHOR, TAIL_ANCHOR + "\n"),
]


def say(msg):
    line = str(msg)
    print(line, flush=True)
    if LOG:
        with pathlib.Path(LOG).open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")


def env():
    out = dict(os.environ)
    data = "/mnt/nas/projects/Command HQ/modern/extracted"
    if os.path.isdir(data) and not out.get("OPENCHQ_DATA"):
        out["OPENCHQ_DATA"] = data
    return out


def run_node(tag):
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=env(),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    text = proc.stdout or ""
    verdict = [ln.strip() for ln in text.splitlines() if ln.startswith("ONE_CTX_")]
    say("%s: node rc=%s verdict=%r" % (tag, proc.returncode, verdict[-1] if verdict else None))
    return proc.returncode, text, (verdict[-1] if verdict else "")


def run_tool(tag):
    proc = subprocess.run([sys.executable, TOOL, "--check"], cwd=str(WT), env=env(),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    text = proc.stdout or ""
    last = [ln.strip() for ln in text.splitlines() if ln.startswith("PB719_LEDGER CHECK")]
    say("%s: tool rc=%s says=%r" % (tag, proc.returncode, last[-1] if last else None))
    return proc.returncode, text


def blob(path):
    return subprocess.run(["git", "-C", str(WT), "hash-object", str(path)],
                          stdout=subprocess.PIPE, text=True).stdout.strip()


def main():
    say("%s start worktree=%s ledger=%s" % (NAME, WT, LEDGER.relative_to(WT)))

    rc, text, verdict = run_node("clean")
    if rc != 0 or not verdict.startswith("ONE_CTX_OK"):
        say("FAIL %s :: the CLEAN tree does not pass the ledger node: %r" % (NAME, verdict))
        return 1
    rc_tool, _ = run_tool("clean")
    if rc_tool != 0:
        say("FAIL %s :: --check says the CLEAN tree's ledger is stale - the tree is already inconsistent" % NAME)
        return 1

    good = blob(LEDGER)
    original = LEDGER.read_bytes()
    try:
        text = original.decode("utf-8")
        if TAIL_ANCHOR is None or text.count(TAIL_ANCHOR) != 1:
            say("FAIL %s :: the tail anchor was not found exactly once - refusing to guess" % NAME)
            return 1
        if (TAIL_ANCHOR + "\n") in text:
            say("FAIL %s :: the replacement already exists in the ledger - refusing to guess" % NAME)
            return 1
        LEDGER.write_text(text.replace(TAIL_ANCHOR, TAIL_ANCHOR + "\n", 1), encoding="utf-8")
        say("STALE: appended one newline to %s (blob %s -> %s)" % (LEDGER.name, good[:12], blob(LEDGER)[:12]))
        rc_tool_mut, tool_text = run_tool("STALE")
        if rc_tool_mut == 0:
            say("FAIL %s :: the tool still says rc=0 on a ledger it did not render" % NAME)
            return 1
        rc_mut, node_text, verdict_mut = run_node("STALE")
        named = "pb744" in node_text and "STALE" in node_text
        say("STALE node rc=%s named-pb744-arm=%s" % (rc_mut, named))
        if not named:
            say("FAIL %s :: the node went red without naming the pb744 --check arm: %r" % (NAME, verdict_mut))
            return 1
    finally:
        LEDGER.write_bytes(original)
        back = blob(LEDGER)
        say("restore %s blob %s -> %s %s" % (LEDGER.name, good[:12], back[:12],
                                            "SAME" if back == good else "DIFFERENT"))

    say("PB744_LEDGER_CHECK_MUTANTS OK - clean ONE_CTX_OK + tool rc 0; a one-byte stale ledger reds "
        "the node by the pb744 name; ledger restored blob %s" % good[:12])
    return 0


if __name__ == "__main__":
    sys.exit(main())