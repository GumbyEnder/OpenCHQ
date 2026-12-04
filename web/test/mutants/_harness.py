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

PB-558: a `--log` that is parsed and dropped is a gate row with no evidence. Two rules close that:

  * `battery()` publishes the requested path as `<PREFIX>_LOG`, so a battery that only ever read the
    env var (pb374, pb375, pb381, pb386, pb389) now sees `--log` too, with no per-file edit;
  * `battery()` also installs a tee, so every line a battery prints - its head line, its rows, its
    own FAIL line - lands in the log with no per-file edit either. A battery that names `--log` and
    skips `battery()` is red in the suite (web/test/nodes/pb558_battery_log_contract.mjs).
"""
import atexit
import os
import pathlib
import subprocess
import sys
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


class _LogTee:
    """PB-558: every line a battery prints while `--log` is set, also goes to the log file.

    A battery copied from one of the eleven offenders keeps its existing print statements and no
    setup at all, so a new row cannot silently lose its evidence. `fileno()` is refused on purpose:
    a tee is not a file descriptor, and a battery that hands sys.stdout to a subprocess wants the
    real stdout, not a log.
    """

    def __init__(self, path, out, err):
        self._path = pathlib.Path(path).expanduser()
        if self._path.parent and not self._path.parent.is_dir():
            self._path.parent.mkdir(parents=True, exist_ok=True)
        self._file = open(self._path, "w", encoding="utf-8", buffering=1)
        self._out = out
        self._err = err

    def write(self, data):
        self._out.write(data)
        self._file.write(data)
        return len(data)

    def flush(self):
        self._out.flush()
        self._file.flush()

    def isatty(self):
        return False

    def fileno(self):
        raise OSError("a log tee has no file descriptor")

    @property
    def encoding(self):
        return "utf-8"

    def close(self):
        if sys.stdout is self:
            sys.stdout = self._out
        if sys.stderr is self:
            sys.stderr = self._err
        try:
            self._file.flush()
            self._file.close()
        except Exception:  # noqa: BLE001 - a close that cannot answer must not change the verdict
            pass

    def path(self):
        return self._path


def start_log(log):
    """PB-558: install the log tee for `log` (if any) and return it.

    `battery()` already calls this, so a battery needs no line of its own; it stays public because a
    battery that parses its own argv (none today, and the guard reds on one) still has a door.
    """
    if not log:
        return None
    tee = _LogTee(log, sys.stdout, sys.stderr)
    sys.stdout = tee
    sys.stderr = tee
    atexit.register(tee.close)
    return tee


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
    # PB-558: `--log` must reach the file. Publishing the parsed path is the whole fix for a battery
    # that reads only the environment (shape b); the tee writes the rows of a battery that only prints
    # (shape a). Both live here so no battery needs a line of its own.
    if log:
        os.environ[prefix + "_LOG"] = log
        start_log(log)
    print(head_line(worktree), flush=True)
    install_fail_line(name)
    return worktree, log

