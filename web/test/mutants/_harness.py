"""PB-415: one invocation contract for every mutant battery, and one failure line.

Before this module each battery parsed its own argv, and the shapes disagreed:

  * most took `--worktree <path>` / `--log <path>` and nothing else, so `--log=/tmp/x` fell into
    the positional slot and was resolved as the worktree (PB-412: the run exited 0 against the
    wrong tree);
  * a dozen filtered argv with `[a for a in argv if not a.startswith("--")]`, which drops
    `--worktree=/x` silently and grades the default tree;
  * a bad call surfaced as a traceback, so a caller had to regex the stack to learn it was a call
    error and not a mutant verdict.

The contract every battery now speaks:

    python3 <battery>.py [--worktree PATH|--worktree=PATH] [--log PATH|--log=PATH] [WORKTREE]
    line one : worktree=<absolute path> HEAD=<full sha>
    bad call : FAIL <battery> :: bad invocation: <why>   + usage, exit 64
    crash    : FAIL <battery> :: <ExcType>: <msg>  at <file>:<line>, exit 1 (no bare traceback)

Environment fallbacks keep their old names: `<PREFIX>_WT` and `<PREFIX>_LOG`, where PREFIX is the
battery's own token (PB418 for pb418_attempt_record_mutants.py) or the prefix the file used before.
"""
import fcntl
import os
import pathlib
import subprocess
import sys
import time
import traceback


def _usage(name):
    sys.stderr.write(
        "usage: python3 web/test/mutants/%s.py [--worktree PATH|--worktree=PATH] "
        "[--log PATH|--log=PATH] [WORKTREE]\n" % name)


def _bad(name, why):
    sys.stderr.write("FAIL %s :: bad invocation: %s\n" % (name, why))
    _usage(name)
    sys.exit(64)


def _head(worktree):
    try:
        proc = subprocess.run(["git", "-C", str(worktree), "rev-parse", "HEAD"],
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=15)
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
        return "unknown(rc=%d)" % proc.returncode
    except Exception as exc:  # noqa: BLE001 - a probe that cannot answer says so, it does not crash
        return "unknown(%s)" % exc


def head_line(worktree):
    """The one line every battery prints before it grades anything."""
    return "worktree=%s HEAD=%s" % (worktree, _head(worktree))


def install_fail_line(name):
    """Turn an uncaught exception into the battery's own FAIL line instead of a bare traceback."""
    def hook(kind, value, tb):
        frames = traceback.extract_tb(tb)
        where = " at %s:%s" % (frames[-1].filename, frames[-1].lineno) if frames else ""
        sys.stderr.write("FAIL %s :: %s: %s%s\n" % (name, kind.__name__, value, where))
    sys.excepthook = hook


def battery(name=None, argv=None, env_prefix=None):
    """Parse the one invocation contract; print line one; return (worktree, log).

    `env_prefix` keeps a battery's existing environment variable (pb157 still reads PB194_WT);
    when it is None the prefix is the battery name's first token, uppercased.
    """
    name = name or pathlib.Path(sys.argv[0]).stem
    argv = list(sys.argv[1:] if argv is None else argv)
    prefix = (env_prefix or name.split("_")[0]).upper()
    wt_raw = os.environ.get(prefix + "_WT") or "."
    log = os.environ.get(prefix + "_LOG", "")
    positional = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("-h", "--help"):
            _usage(name)
            sys.exit(0)
        if arg.startswith("--worktree=") or arg.startswith("--log="):
            key, value = arg[2:].split("=", 1)
            if not value:
                _bad(name, "--%s= needs a value" % key)
            if key == "worktree":
                wt_raw = value
            else:
                log = value
            i += 1
            continue
        if arg in ("--worktree", "--log"):
            if i + 1 >= len(argv) or argv[i + 1].startswith("--"):
                _bad(name, "%s needs a value" % arg)
            if arg == "--worktree":
                wt_raw = argv[i + 1]
            else:
                log = argv[i + 1]
            i += 2
            continue
        if arg.startswith("-") and arg != "-":
            _bad(name, "unknown option %s" % arg)
        positional.append(arg)
        i += 1
    if len(positional) > 1:
        _bad(name, "at most one repo root, got %d" % len(positional))
    if positional:
        wt_raw = positional[0]
    worktree = pathlib.Path(wt_raw).expanduser().resolve()
    if not (worktree / "web").is_dir():
        _bad(name, "not a worktree (no web/): %s" % worktree)
    print(head_line(worktree), flush=True)
    install_fail_line(name)
    return worktree, log


# PB-803: one rule about which rows a battery may contain.
#
# A row names a file, edits it, runs the node and requires red. A row whose file IS that node moves
# the grader instead of the product: it can green by deleting the assertion it fails, or red by
# carrying the arm token the edit just wrote, and "red as required" then proves nothing about the
# tree. Two pins in a row can also drift together - the same failure as a constant defined twice.
# So a battery hands its rows through refuse_self_mutation() with the node it grades, and gets a
# refusal that names the row rather than a green row that means nothing.
SELF_MUTATION = "SELF_MUTATION"
SELF_MUTATION_EXIT = 65


def self_mutation_rows(graded, rows):
    """(row name, file) for every row that edits the node this battery grades.

    `graded` is the node file the battery runs and requires green - a string, or an iterable of
    them for a battery that runs several. `rows` is the battery's own MUTANTS list; only the first
    two fields (row name, relative path) are read, so every battery's row shape works.
    """
    nodes = {graded} if isinstance(graded, str) else set(graded)
    bad = []
    for row in rows or []:
        try:
            row_name, rel = row[0], row[1]
        except (TypeError, IndexError):
            continue
        if rel in nodes:
            bad.append((str(row_name), str(rel)))
    return bad


def refuse_self_mutation(name, graded, rows):
    """Refuse the battery when any row edits its own node: name the row, name the node, exit 65.

    Called by a battery before its clean run, so a self-mutating row costs nothing and cannot be
    mistaken for a mutant that the product changed.
    """
    bad = self_mutation_rows(graded, rows)
    if not bad:
        return
    detail = "; ".join("%s edits %s" % (row, rel) for row, rel in bad)
    sys.stderr.write(
        "FAIL %s :: %s: %d row(s) mutate the node this battery grades, so the battery refuses to "
        "run - a row that edits its own node moves the grader, and its red would not name a product "
        "change: %s\n" % (name, SELF_MUTATION, len(bad), detail))
    sys.exit(SELF_MUTATION_EXIT)


# ---------------------------------------------------------------------------
# PB-1091: one shared host lock for every battery whose grade is a wall-clock number or a
# fixed-sleep observation window.
#
# PB-1087 proved the failure mode: a concurrent run stretched the handcheck leg's measured
# transport time and reddened a row that grades it (a false 8/9, frodo #21033). PB-1091
# generalises the refusal from pb580 alone to every wall-clock battery, so a second runner
# can never produce a load-contaminated verdict in the first place.
#
# The shape is PB-1087's exactly: one lock path, env override (OPENCHQ_HOST_LOCK), a holder
# note, refusal rc=75, release in finally. flock releases when the holder process exits or
# dies, so there is no stale-lock path to get wrong; the pid/start note is best-effort - it
# names the holder in the refusal, nothing more.
#
# WHY THIS IS NOT gate-suite.sh's MARKER (PB-1091 AC2 answer, full text on the card): the
# suite marker serialises the WHOLE node suite and QUEUES a second suite (OPENCHQ_GATE_WAIT,
# 3h/dead-pid steal). This lock serialises ONE wall-clock battery and REFUSES FAST: a battery
# that waited would stretch the wall-clock budget the next run grades, reintroducing PB-1087
# inside the lock. Merging them would change gate-suite.sh's queue semantics, which PB-1091
# must not do silently. Residual, stated: a battery running WHILE a suite grades is covered
# by neither lock; that case's defense is the suite's load-floor arm + the house serial rule.
# ---------------------------------------------------------------------------

HOST_LOCK_PATH = os.environ.get("OPENCHQ_HOST_LOCK", "/tmp/openchq-wallclock-battery.lock")
HOST_LOCK_RC = 75


def acquire_host_lock(name):
    """Take the shared host lock. Returns (fd, None) on success; (None, holder_note) on refusal.

    flock(LOCK_EX|LOCK_NB) on HOST_LOCK_PATH: the kernel releases it when the holder exits or
    dies, so a crashed run never blocks the next one. The pid/start note written into the file
    is best-effort - it exists so the refusal can name the holder, not for any liveness decision.
    """
    fd = os.open(HOST_LOCK_PATH, os.O_CREAT | os.O_RDWR, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        note = ""
        try:
            with open(HOST_LOCK_PATH, "r", encoding="utf-8") as handle:
                note = handle.read().strip()
        except OSError:
            pass
        os.close(fd)
        return None, note
    os.ftruncate(fd, 0)
    os.lseek(fd, 0, os.SEEK_SET)
    os.write(fd, ("%s-battery pid=%d started=%s lock=%s\n"
                  % (name, os.getpid(), time.strftime("%Y-%m-%dT%H:%M:%S%z"), HOST_LOCK_PATH)).encode("utf-8"))
    os.fsync(fd)
    return fd, None


def release_host_lock(fd):
    """Drop the lock; the fd close releases it even if the unlock call fails."""
    if fd is None:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    finally:
        os.close(fd)


def run_under_host_lock(name, run, why=None):
    """Run a wall-clock battery under the shared host lock; refuse fast when it is held.

    `name` is the battery's refusal token (PB580, PB394, ...); `run` is the battery body;
    `why` names the wall-clock dependency this battery carries (one or more lines). On refusal
    the message names the holder and returns HOST_LOCK_RC without touching the tree, so a
    concurrent gate run can never grade a load-contaminated row and quote it as a product
    verdict. Release happens in finally: the lock is held for exactly one run.
    """
    lock_fd, holder_note = acquire_host_lock(name)
    if lock_fd is None:
        print("%s BATTERY REFUSED: another wall-clock battery holds the host lock %s"
              % (name, HOST_LOCK_PATH), flush=True)
        if holder_note:
            print("  holder note: %s" % holder_note, flush=True)
        if why:
            for line in str(why).splitlines():
                print("  " + line.strip(), flush=True)
        print("  serial execution is load-bearing (PB-1087, PB-1091); the lock releases",
              flush=True)
        print("  automatically if the holder dies; re-run once it finishes.", flush=True)
        return HOST_LOCK_RC
    try:
        return run()
    finally:
        release_host_lock(lock_fd)
