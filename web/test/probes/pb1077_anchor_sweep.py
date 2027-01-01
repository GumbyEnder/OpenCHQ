#!/usr/bin/env python3
"""PB-1077 anchor sweep - the PB-887 v2 sweep (import-exact, report-only) with the
UNCHECKED=72 blind spot closed. Based on /mnt/nas/host-ops/openchq/pb887/
pb883_anchor_sweep_pb887.py; same CLI, same output contract, same STALE rule
(count != 1), same reconciling tail.

What PB-1077 changes (AC2): the sweep can now resolve the anchor shapes the PB-887
copy left as "dynamic/unclear element":

  R1 patches   dict entries carrying a "patches" list of {path, anchor, replacement}
               dicts (pb580 M-3/M-4): the path key names the target directly.
  R2 anchor    dict entries with an anchor/from/old key but no file key (pb580 M-1/M-2):
               the anchor string is content-tested against the module's candidate files.
  R3 entry     tuple entries whose anchor string (index >= 1 - index 0 is the LABEL by
  string       universal convention, and labels occur in other files: pb733 M-1's label
               literally occurs in the checked-in ledger doc) is found in exactly one
               candidate file. File-looking strings (bare basenames like
               "pb231_radius_kill.mjs") are never content-tested - they name pins, not
               anchors, and would false-resolve against the runner.
  R4 prefix    concatenated-constant cases (the AC2 example): an entry string that
  constant     starts with a module constant found in exactly one candidate resolves to
               (that candidate, the constant). pb417's CTX_LINE + "\\ndelete ..." and
               pb718's HOLD_HEAD + "..." land here.
  R5 module    an entry with no resolvable string resolves to the battery's single
  anchor       unique-hit anchor constant (pb391's OLD in blast.mjs). Constants already
               consumed by this battery's other entries are excluded; more than one
               remaining is AMBIGUOUS and stays UNCHECKED.
  un-shred     a single-entry attribute (a flat tuple with a file element, e.g. t031's
               SCHEMA_MUTANT) is treated as ONE entry instead of being shredded by the
               element-iterating scan into garbage tags.

Every anchor still UNCHECKED gets a written reason in the sweep output (AC2).
Report only; nothing is fixed here. STALE (count != 1) keeps its PB-879 meaning:
a mutant whose anchor is not unique in its target cannot be applied unambiguously.

Two resolution classes, two stale behaviors (measured, PB-1077):
  - POSITIONAL entries (R1 patches with a path key, R2 file+anchor dicts, the
    PB-887 flat/trips shapes) grade count independent of resolution: staling the
    anchor out of the target yields a STALE line naming battery, tag and target.
  - CONTENT-resolved entries (R3/R4/R5) locate their target by finding the anchor
    string; staling the anchor out makes it unresolvable, so the entry degrades to
    a named UNCHECKED line (NO-STATIC-ANCHOR / AMBIGUOUS-*), never to a silent
    checked pass. Both classes name the anchor; only positional ones emit STALE.

What PB-1083 adds (AC1 census at base f3f46a8: eight batteries ended here as
NO-MUTANT-LIST-FOUND; they split three ways - six hold their anchor at module
scope under a name/shape the scanner did not know, one has a function-local
anchor plus a structural JSON mutation, one mutates by byte append):

  R6 line      module string constants (uppercase, len >= 8, not a path, not
  constant     file-looking) that are source-line shaped (value ends with a
               newline, or starts with indentation) and are found in exactly
               ONE candidate file resolve to it. At base: pb552 DENSITY_OLD,
               pb566 ANCHOR, pb584 four *_LINE, pb589 three *_LINE, pb607
               four *_LINE - 13 anchors, every one measured count=1. Constants
               found in no candidate (replacement strings like DENSITY_NEW/
               PLANT) or in more than one (ambiguous) resolve to nothing.
  R5-ext       R5 semantics at battery scope: a battery whose line constants
               resolved nothing and whose unique-hit anchor constants number
               exactly ONE belongs to that constant (pb550's GOOD ->
               config/game.json; its mutant bodies RETIRED/SPLIT are computed,
               the anchor string itself is static).

pb582 (M-1 is a structural JSON write with no anchor string; M-2's anchor is
function-local at pb582:78-82, invisible to a module-attribute scan) and pb744
(one-newline byte append to the glob-discovered ledger; no anchor string
exists) remain unchecked BY SHAPE. Their NO-MUTANT-LIST-FOUND line now carries
the measured rule outcome (constants tried / resolved / ambiguous) instead of a
generic sentence, so no skip is silent. Report only; nothing is fixed here.

What PB-1088 adds (AC2 option (a), dirty-tree refusal): the sweep refuses to run
on a dirty tree (git status --porcelain non-empty) with rc=3 and the dirty lines
printed, because the sweep counts anchors in the LIVE files: a mutated tree is
not the graded state, and the batteries whose dirty-tree guards fire (pb157_bomb
_mutants exits 2, pb1020_node_fail_harness_mutants exits 1 via fail()) drop out
of the battery count as IMPORT-EXIT - this file's scan_battery_py SystemExit
handler - instead of being graded: the silent 294 -> 292. A tree whose git status
cannot be answered is refused too: cleanliness the sweep cannot verify, it cannot
certify. --allow-dirty is the explicit opt-in for mutant probes that sweep a tree
they are mutating on purpose; the report header then says the tree was dirty and
IMPORT-EXIT batteries stay visible in UNCHECKED with their exit codes. The
clean-tree output contract is unchanged, line for line.

What PB-1090 adds (the ratchet): the census is graded, not just reported. A swept
tree whose census carries STALE>0 or UNCHECKED>0 exits 4 and grows a RATCHET-FAIL
block naming every violation by battery file + MUTANTS index, so an UNCHECKED or
STALE anchor cannot creep back into a committed tree unnoticed. The graded set is
the printed UNCHECKED/STALE lines minus the battery-level IMPORT-EXIT dirty-tree
guards on the explicit --allow-dirty path (PB-1088 documents those two dropouts
as guard behavior, not anchor creep, and keeps them visible in UNCHECKED); a
clean tree grows no IMPORT-EXIT lines, so it excludes nothing and the flag cannot
bypass the ratchet. The green-path output stays byte-identical to the pre-PB-1090
sweep: no RATCHET-FAIL block, rc 0, census tail last.
Exit codes: 0 green census | 2 usage | 3 dirty-tree refusal (PB-1088) | 4 ratchet fail.

Usage:  python3 pb1077_anchor_sweep.py [--allow-dirty] <worktree-root> <output-path>
"""
import importlib.util
import pathlib
import re
import subprocess
import sys

# PB-1088: --allow-dirty is the explicit opt-in for mutant probes; anything else
# is positional, so a typo'd flag cannot silently bypass the refusal.
ALLOW_DIRTY = "--allow-dirty" in sys.argv[1:]
_positional = [a for a in sys.argv[1:] if a != "--allow-dirty"]
if len(_positional) != 2:
    print("usage: %s [--allow-dirty] <worktree-root> <output-path>" % sys.argv[0],
          file=sys.stderr)
    sys.exit(2)

# PB-1090: ratchet exit code. 0 green census | 2 usage | 3 dirty-tree refusal
# (PB-1088) | 4 ratchet fail: the graded census carries STALE>0 or UNCHECKED>0.
RATCHET_RC = 4

ROOT = pathlib.Path(_positional[0]).resolve()
OUT = pathlib.Path(_positional[1])
MUT = ROOT / "web" / "test" / "mutants"

sys.path.insert(0, str(MUT))

_cache = {}

# A string that looks like a repo path basename names a pin/leg, not an anchor.
FILE_LOOKING = re.compile(
    r"^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(mjs|cjs|js|ts|py|json|md|txt|sh|ya?ml|html|css)$")


def text_of(rel):
    key = str(rel)
    if key not in _cache:
        p = ROOT / key if not str(rel).startswith("/") else pathlib.Path(str(rel))
        try:
            _cache[key] = p.read_text(errors="replace") if p.is_file() else None
        except OSError:
            _cache[key] = None
    return _cache[key]


def rel_of(v):
    """A resolved element that names an existing repo file, as a ROOT-relative string.

    PB-887 AC1a fix 2 kept: an anchor text is not a path candidate. Anything longer
    than one filename component, or containing a newline, can never be a repo path;
    is_file() on such strings raised ENAMETOOLONG and aborted the run.
    """
    if isinstance(v, pathlib.PurePath):
        v = str(v)
    if not isinstance(v, str):
        return None
    if len(v) > 255 or "\n" in v or "\r" in v:
        return None
    try:
        p = v if v.startswith("/") else str(ROOT / v)
        p = pathlib.Path(p)
        if p.is_file():
            try:
                return str(p.relative_to(ROOT))
            except ValueError:
                name = p.name
                if len(name) > 255 or "\n" in name:
                    return None
                return name if (ROOT / name).is_file() else None
    except OSError:
        return None
    return None


def looks_like_file(v):
    return isinstance(v, str) and bool(FILE_LOOKING.match(v)) and not v.startswith("/")


def build_candidates(mod):
    """The battery's candidate target files: every module constant (str or PurePath)
    that resolves to a repo file, plus path-shaped elements of list/tuple/dict
    attributes (recursively, bounded). Mirrors the census tool's module_candidates."""
    cands = set()

    def add(v):
        r = rel_of(v)
        if r:
            cands.add(r)

    for name, val in vars(mod).items():
        if name.startswith("__"):
            continue
        add(val)
        if isinstance(val, (list, tuple, dict)):
            stack = list(val.values() if isinstance(val, dict) else val)
            seen = 0
            while stack and seen < 60:
                e = stack.pop(0)
                seen += 1
                if isinstance(e, str):
                    add(e)
                elif isinstance(e, (list, tuple)) and seen < 60:
                    stack.extend(e)
                elif isinstance(e, dict) and seen < 60:
                    stack.extend(e.values())
    return sorted(cands)


def hits_in(value, cands):
    return [c for c in cands if value in (text_of(c) or "")]


def unique_anchor_constants(mod, cands):
    """Uppercase string constants (len >= 8, not a path, not file-looking) whose value
    is found in exactly ONE candidate file. Returns {name: (rel, value)}."""
    out = {}
    for name, val in vars(mod).items():
        if name.startswith("__"):
            continue
        if not name.isupper() or not isinstance(val, str):
            continue
        if len(val) < 8 or rel_of(val) or looks_like_file(val):
            continue
        h = hits_in(val, cands)
        if len(h) == 1:
            out[name] = (h[0], val)
    return out


def entry_strings(node):
    """Anchor-candidate strings of an entry. Index 0 of a tuple is the LABEL (labels
    occur in other files - pb733 M-1's label is in the ledger); dict values under
    name/label/id/tag keys are labels too."""
    out = []
    if isinstance(node, (list, tuple)):
        out = [v for v in node[1:] if isinstance(v, str)]
    elif isinstance(node, dict):
        out = [v for k, v in node.items()
               if isinstance(v, str) and k not in ("name", "label", "id", "tag")]
    return out


def find_pairs(container, tag, out, mod, cands):
    """container: one mutant entry. Appends (tag, rel, old, reason) to out.
    rel/old are None with a written reason when the entry cannot be resolved.
    Shapes handled (PB-1077 order):
       R1 patches  {"patches": [{"path": ..., "anchor": ...}, ...]}
       R2 file+anchor / anchor-only dicts
       trips       (name?, [(rel, old, new), ...])    - self-contained triples
       flat/pairs  (name?, rel, old, new, ...)        - PB-887 shapes, unchanged
       R3/R4/R5    no rel element: entry-string content test, prefix constant,
                   unique module anchor constant - each with a written reason
    """
    if isinstance(container, dict):
        # R1: patches list with explicit path keys.
        patches = container.get("patches")
        if isinstance(patches, list) and patches:
            got = False
            for p in patches:
                if not isinstance(p, dict):
                    continue
                r = next((rel_of(p[k]) for k in ("path", "file", "rel", "target")
                          if isinstance(p.get(k), str) and rel_of(p[k])), None)
                old = next((p[k] for k in ("anchor", "from", "old")
                            if isinstance(p.get(k), str) and len(p[k]) >= 8), None)
                if r and old:
                    out.append((tag, r, old, None))
                    got = True
            if got:
                return
            out.append((tag, None, None,
                        "PATCHES-UNRESOLVED: patches list present but a patch lacks "
                        "a resolvable path+anchor pair"))
            return
        kv = {}
        for k, v in container.items():
            if isinstance(k, str):
                kv[k.lower()] = v
        rel = next((rel_of(kv[k]) for k in ("file", "rel", "path", "target")
                    if isinstance(kv.get(k), str) and rel_of(kv[k])), None)
        old = next((kv[k] for k in ("from", "old", "anchor")
                    if isinstance(kv.get(k), str) and len(kv[k]) >= 8), None)
        if rel and old:
            out.append((tag, rel, old, None))
            return
        if old and rel is None:
            # R2: anchor key, no file key - content-test the anchor itself.
            h = hits_in(old, cands)
            if len(h) == 1:
                out.append((tag, h[0], old, None))
                return
            if len(h) > 1:
                out.append((tag, None, None,
                            "AMBIGUOUS-TARGET: anchor string found in %d candidates: %s"
                            % (len(h), "|".join(h))))
                return
            out.append((tag, None, None,
                        "ANCHOR-NOT-IN-CANDIDATES: anchor key present but its string "
                        "is found in no candidate file"))
            return
        # dict with no anchor key: content-test the non-label value strings.
        strings = entry_strings(container)
        for s in strings:
            if len(s) < 8 or rel_of(s) or looks_like_file(s):
                continue
            h = hits_in(s, cands)
            if len(h) == 1:
                out.append((tag, h[0], s, None))
                return
            if len(h) > 1:
                out.append((tag, None, None,
                            "AMBIGUOUS-TARGET: entry string found in %d candidates: %s"
                            % (len(h), "|".join(h))))
                return
        out.append((tag, None, None,
                    "DICT-NO-ANCHOR: no file/anchor key and no value string found in "
                    "any candidate file"))
        return

    if not isinstance(container, (tuple, list)):
        out.append((tag, None, None,
                    "NON-CONTAINER-ELEMENT: entry is a %s, not a tuple/list/dict"
                    % type(container).__name__))
        return

    items = list(container)

    # shape trips: nested list of self-contained (rel, old, ...) triples (all of them)
    for sub in items:
        if isinstance(sub, (list, tuple)):
            got = False
            for triple in sub:
                if isinstance(triple, (list, tuple)) and len(triple) >= 2:
                    r = rel_of(triple[0])
                    if r and isinstance(triple[1], str) and len(triple[1]) >= 8 \
                            and not rel_of(triple[1]):
                        out.append((tag, r, triple[1], None))
                        got = True
            if got:
                return

    # shape flat/pairs: first rel element (str or PurePath), then old (or ALL
    # list-of-pairs) - the PB-887 behaviour, unchanged.
    rel, rel_idx = None, None
    for i, v in enumerate(items):
        r = rel_of(v)
        if r:
            rel, rel_idx = r, i
            break
    if rel is not None:
        for v in items[rel_idx + 1:]:
            if isinstance(v, str) and len(v) >= 8 and not rel_of(v) \
                    and not looks_like_file(v):
                out.append((tag, rel, v, None))
                return
            if isinstance(v, (list, tuple)):
                for pair in v:
                    if isinstance(pair, (list, tuple)) and pair:
                        p0 = pair[0]
                        if isinstance(p0, str) and len(p0) >= 8 and not rel_of(p0) \
                                and not looks_like_file(p0):
                            out.append((tag, rel, p0, None))
                return
        out.append((tag, None, None,
                    "REL-BUT-NO-OLD: entry names %s but carries no anchor string "
                    "after it" % rel))
        return

    # No rel element. A callable element means the mutation body (or its needle)
    # is computed - checked AFTER the flat shape so an entry that carries both a
    # rel element and a lambda needle still resolves (pb633 M-2).
    if any(callable(v) for v in items):
        out.append((tag, None, None,
                    "DYNAMIC-CALLABLE: entry element(s) are functions/lambdas; "
                    "no static anchor string exists"))
        return

    # R3: entry-string content test (index >= 1; labels excluded).
    strings = entry_strings(container)
    for s in strings:
        if len(s) < 8 or rel_of(s) or looks_like_file(s):
            continue
        h = hits_in(s, cands)
        if len(h) == 1:
            out.append((tag, h[0], s, None))
            return
        if len(h) > 1:
            out.append((tag, None, None,
                        "AMBIGUOUS-TARGET: entry string found in %d candidates: %s"
                        % (len(h), "|".join(h))))
            return

    # R4: concatenated-constant case - the entry string starts with a module
    # constant that is unique to one candidate (the AC2 CTX_LINE example).
    # No consumption: every entry of the battery whose patch string starts with
    # the constant anchors on it (pb417 M-1 and M-2 both patch around CTX_LINE).
    consts = unique_anchor_constants(mod, cands)
    for s in strings:
        if len(s) < 8 or rel_of(s) or looks_like_file(s):
            continue
        for cname, (crel, cval) in sorted(consts.items()):
            if s.startswith(cval):
                out.append((tag, crel, cval, None))
                return

    # R5: the battery's single unique-hit anchor constant. No consumption either:
    # the battery's entries that resolve no other way belong to its one anchor
    # (pb391's two pins both grade OLD in blast.mjs).
    if len(consts) == 1:
        cname, (crel, cval) = next(iter(consts.items()))
        out.append((tag, crel, cval, None))
        return
    if len(consts) > 1:
        out.append((tag, None, None,
                    "AMBIGUOUS-MODULE-ANCHOR: %d unique-hit anchor constants "
                    "(%s); entry string found in no candidate"
                    % (len(consts), ", ".join(sorted(consts)))))
        return
    if not strings:
        out.append((tag, None, None,
                    "NO-ANCHOR-STRING: entry carries no candidate anchor string "
                    "(pin-descriptor shape)"))
        return
    out.append((tag, None, None,
                "NO-STATIC-ANCHOR: no entry string and no module constant is found "
                "in any candidate file (concatenation or computed shape)"))


def is_single_entry_attr(val):
    """A flat mutant tuple held directly in one attribute (t031's SCHEMA_MUTANT):
    first element is a scalar (the label) and some element resolves to a file.
    A list-of-mutants (MUTANTS = [(...), ...]) has container first elements and
    is NOT single-entry."""
    if not isinstance(val, (tuple, list)) or len(val) < 3:
        return False
    if isinstance(val[0], (list, tuple, dict)):
        return False
    return any(rel_of(v) for v in val)


def scan_battery_py(path):
    """Import the battery and return (findings, error). findings: (tag, rel, old, reason)."""
    name = path.stem
    saved_argv = sys.argv
    try:
        sys.argv = [name + ".py", "--worktree", str(ROOT)]
        spec = importlib.util.spec_from_file_location(name, str(path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    except SystemExit as e:
        return [], "IMPORT-EXIT(%s)" % e.code
    except BaseException as e:  # noqa: BLE001
        return [], "IMPORT-FAILED: %s: %s" % (type(e).__name__, e)
    finally:
        sys.argv = saved_argv
    cands = build_candidates(mod)
    entries = []
    for attr in dir(mod):
        if not re.search(r"MUT|CASES|ROWS|FLIPS", attr.upper()):
            continue
        val = getattr(mod, attr)
        if not isinstance(val, (list, tuple)):
            continue
        if is_single_entry_attr(val):
            # PB-1077 un-shred: one attribute, one mutant - do not iterate elements.
            find_pairs(val, attr, entries, mod, cands)
            continue
        for i, el in enumerate(val):
            if isinstance(el, (tuple, list, dict)):
                find_pairs(el, "%s[%d]" % (attr, i), entries, mod, cands)
    if not entries:
        # single-mutant batteries: module constants OLD/MUTANT_OLD/ANCHOR + a file constant
        old = old_attr = None
        rel = rel_attr = None
        for attr in dir(mod):
            if not attr.isupper():
                continue
            v = getattr(mod, attr)
            if not isinstance(v, str):
                continue
            if attr in ("OLD", "MUTANT_OLD", "ANCHOR", "OLD_TEXT") and len(v) >= 8 and old is None:
                old, old_attr = v, attr
            r = rel_of(v)
            if r and rel is None and re.search(
                    r"FILE|TARGET|PATH|VIEW|APP|RENDER|BOT|LOG|PEACE|ROOMS|SLOTS|MJS|JSON|SRC|SOURCE", attr):
                rel, rel_attr = r, attr
        if old and rel:
            entries = [("%s@%s" % (old_attr, rel_attr), rel, old, None)]

    # PB-1083 R6: module-level source-line constants (see header). Runs only for
    # batteries the scan above resolved nothing for, so no checked battery's
    # behavior changes.
    r6_tried = r6_got = r6_ambig = 0
    if not entries:
        for attr in dir(mod):
            if not attr.isupper():
                continue
            v = getattr(mod, attr)
            if not isinstance(v, str) or len(v) < 8:
                continue
            if rel_of(v) or looks_like_file(v):
                continue
            if not (v.endswith("\n") or re.match(r"^ +\S", v)):
                continue
            r6_tried += 1
            h = hits_in(v, cands)
            if len(h) == 1:
                entries.append((attr, h[0], v, None))
                r6_got += 1
            elif len(h) > 1:
                r6_ambig += 1

    # PB-1083 R5-ext: single unique-hit anchor constant at battery scope.
    r5ext_n = 0
    if not entries:
        consts = unique_anchor_constants(mod, cands)
        r5ext_n = len(consts)
        if r5ext_n == 1:
            cname, (crel, cval) = next(iter(consts.items()))
            entries.append((cname, crel, cval, None))

    if not entries:
        return [], ("NO-MUTANT-LIST-FOUND: no MUT*/CASES/ROWS/FLIPS attribute; no "
                    "OLD+file-constant pair; PB-1083 R6 %d line-shaped constant(s) "
                    "tried (%d resolved, %d ambiguous); R5-ext %d unique-hit anchor "
                    "constant(s) - no statically discoverable module-scope anchor"
                    % (r6_tried, r6_got, r6_ambig, r5ext_n))
    return entries, None


def js_unescape(s):
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            n = s[i + 1]
            out.append({"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"', "'": "'"}.get(n, n))
            i += 2
        else:
            out.append(c)
            i += 1
    return "".join(out)


def scan_battery_mjs(path):
    src = path.read_text()
    consts = {}
    for m in re.finditer(r'const\s+([A-Z_][A-Z0-9_]*)\s*=\s*path\.join\(ROOT((?:,\s*"[^"]*")+)\)', src):
        consts[m.group(1)] = "/".join(re.findall(r'"([^"]*)"', m.group(2)))
    # the mutated file is the one read with readFileSync (not the runner)
    targets = set()
    for m in re.finditer(r'readFileSync\(\s*([A-Z_][A-Z0-9_]*)\s*\)', src):
        if m.group(1) in consts and "run-one-node" not in consts[m.group(1)]:
            targets.add(consts[m.group(1)])
    entries = []
    chunks = re.split(r'\n\s*id:\s*', src)
    for chunk in chunks[1:]:
        mid = re.match(r'"([^"]+)"', chunk)
        tag = mid.group(1) if mid else "?"
        frm = re.search(r"\bfrom:\s*(?:'((?:[^'\\]|\\.)*)'|\"((?:[^\"\\]|\\.)*)\")", chunk)
        if not frm:
            entries.append((tag, "?", None, "MJS-NO-FROM: id chunk carries no from: string"))
            continue
        old = js_unescape(frm.group(1) if frm.group(1) is not None else frm.group(2))
        fm = re.search(r'\bfile:\s*([A-Z_][A-Z0-9_]*)', chunk)
        if fm and fm.group(1) in consts:
            rel = consts[fm.group(1)]
        elif len(targets) == 1:
            rel = next(iter(targets))
        else:
            entries.append((tag, "?", None,
                            "MJS-AMBIGUOUS-TARGET: no file: key and %d read targets"
                            % len(targets)))
            continue
        entries.append((tag, rel, old, None))
    if not entries:
        return [], "NO-ID-ENTRIES-FOUND"
    return entries, None


def head_of_tree():
    try:
        proc = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30)
        sha = proc.stdout.strip()
        return sha if proc.returncode == 0 and sha else "HEAD-UNRESOLVED"
    except Exception:  # noqa: BLE001
        return "HEAD-UNRESOLVED"


def dirty_lines(root):
    """The tree's git status --porcelain lines, or None when git cannot answer.

    PB-1088: the sweep counts anchors in the LIVE files, so tree cleanliness is a
    precondition, not a detail - a dirty tree grades a state no gate ever sees and
    drops the dirty-tree-guard batteries (pb157_bomb rc=2, pb1020 rc=1) out of the
    battery count as IMPORT-EXIT.
    """
    try:
        proc = subprocess.run(["git", "-C", str(root), "status", "--porcelain"],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, timeout=30)
    except Exception:  # noqa: BLE001
        return None
    if proc.returncode != 0:
        return None
    return [ln for ln in proc.stdout.splitlines() if ln.strip()]


def refuse_dirty(dirty):
    """PB-1088 AC2(a): fail closed on a dirty or unverifiable tree. rc=3."""
    if dirty is None:
        lines = ["PB-1088 SWEEP-REFUSED-DIRTY: git status cannot be answered in %s (not a "
                 "git worktree, or git failed) - tree cleanliness cannot be verified, and "
                 "the sweep refuses what it cannot verify. Refusing per PB-1088 AC2 "
                 "option (a). Re-run in a git worktree, or pass --allow-dirty to sweep "
                 "knowingly (mutant probes)." % ROOT]
    else:
        lines = ["PB-1088 SWEEP-REFUSED-DIRTY: %d dirty line(s) in %s. The sweep counts "
                 "anchors in the LIVE files, so a mutated tree is not the graded state: "
                 "the other batteries would grade a tree no gate ever sees, and the "
                 "batteries whose dirty-tree guards fire (pb157_bomb_mutants rc=2, "
                 "pb1020_node_fail_harness_mutants rc=1) would drop out of the battery "
                 "count as IMPORT-EXIT instead of being graded - the silent 294 -> 292."
                 % (len(dirty), ROOT),
                 "Refusing per PB-1088 AC2 option (a). Re-run on a clean tree, or pass "
                 "--allow-dirty to sweep a dirty tree knowingly (mutant probes)."]
        lines.extend("   " + ln for ln in dirty[:20])
        if len(dirty) > 20:
            lines.append("   ... %d more dirty line(s)" % (len(dirty) - 20))
    text = "\n".join(lines) + "\n"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text)
    print(text, end="", file=sys.stderr)
    sys.exit(3)


def main():
    # PB-1088: the refusal runs before any battery is imported - a refused sweep
    # imports nothing and mutates nothing. --allow-dirty opts out of the
    # cleanliness precondition entirely, dirty or unverifiable.
    dirty = dirty_lines(ROOT)
    if not ALLOW_DIRTY and (dirty is None or dirty):
        refuse_dirty(dirty)
    stale, unchecked, checked = [], [], 0
    batteries = checked_batteries = failed_batteries = 0
    for path in sorted(MUT.glob("*.py")):
        if path.name == "_harness.py":
            continue
        batteries += 1
        try:
            entries, err = scan_battery_py(path)
        except BaseException as e:  # noqa: BLE001  -- PB-887 AC1a fix 2 kept: a scan
            # crash is this battery's UNCHECKED, never the run's.
            unchecked.append("%-46s SCAN-FAILED: %s: %s" % (path.name, type(e).__name__, e))
            failed_batteries += 1
            continue
        if err:
            unchecked.append("%-46s %s" % (path.name, err))
            continue
        checked_batteries += 1
        for tag, rel, old, reason in entries:
            if old is None or rel in (None, "?"):
                unchecked.append("%-46s %s :: %s" % (path.name, tag, reason or "dynamic/unclear element"))
                continue
            body = text_of(rel)
            if body is None:
                unchecked.append("%-46s %s :: TARGET-MISSING %s" % (path.name, tag, rel))
                continue
            checked += 1
            n = body.count(old)
            if n != 1:
                stale.append("STALE   %-44s %-26s %s :: count=%d" % (path.name, tag, rel, n))
    for path in sorted(MUT.glob("*.mjs")):
        batteries += 1
        try:
            entries, err = scan_battery_mjs(path)
        except BaseException as e:  # noqa: BLE001
            unchecked.append("%-46s SCAN-FAILED: %s: %s" % (path.name, type(e).__name__, e))
            failed_batteries += 1
            continue
        if err:
            unchecked.append("%-46s %s" % (path.name, err))
            continue
        checked_batteries += 1
        for tag, rel, old, reason in entries:
            if old is None or rel in (None, "?"):
                unchecked.append("%-46s %s :: %s" % (path.name, tag, reason or "dynamic/unclear element"))
                continue
            body = text_of(rel)
            if body is None:
                unchecked.append("%-46s %s :: TARGET-MISSING %s" % (path.name, tag, rel))
                continue
            checked += 1
            n = body.count(old)
            if n != 1:
                stale.append("STALE   %-44s %-26s %s :: count=%d" % (path.name, tag, rel, n))
    unchecked_batteries = batteries - checked_batteries - failed_batteries
    # PB-1090: the ratchet. The census is graded, not just reported: a swept tree
    # whose census carries STALE>0 or UNCHECKED>0 exits RATCHET_RC and grows a
    # RATCHET-FAIL block naming every violation by battery file + MUTANTS index,
    # so UNCHECKED/STALE cannot creep back into a committed tree unnoticed. The
    # graded set is the printed UNCHECKED/STALE lines minus the battery-level
    # IMPORT-EXIT dirty-tree guards on the explicit --allow-dirty path (PB-1088
    # documents those two dropouts as guard behavior, not anchor creep, and keeps
    # them visible in UNCHECKED). A clean tree grows no IMPORT-EXIT lines, so it
    # excludes nothing and the flag cannot bypass the ratchet.
    ratchet_unchecked = [ln for ln in unchecked
                         if not (ALLOW_DIRTY and re.search(r"IMPORT-EXIT\(\d+\)\s*$", ln))]
    excluded_guards = len(unchecked) - len(ratchet_unchecked)
    ratchet_fail = bool(stale) or bool(ratchet_unchecked)
    ratchet = []
    if ratchet_fail:
        ratchet = [
            "",
            "PB-1090 RATCHET-FAIL: STALE=%d UNCHECKED=%d - the sweep exits %d while either"
            % (len(stale), len(ratchet_unchecked), RATCHET_RC),
            "count is non-zero: UNCHECKED/STALE may not creep back into a graded tree.",
            "Violations, by battery file + MUTANTS index:",
        ]
        ratchet += ["  " + ln for ln in stale]
        ratchet += ["  " + ln for ln in ratchet_unchecked]
        if excluded_guards:
            ratchet.append("  (%d battery-level IMPORT-EXIT dirty-tree guard line(s) excluded"
                           % excluded_guards)
            ratchet.append("   from the count on the --allow-dirty opt-in path per PB-1088;")
            ratchet.append("   still visible above in UNCHECKED, not anchor creep.)")
    header = [
        "PB-1077 anchor sweep @ %s (PB-887 v2 base + AC2 resolver: patches/anchor-key/"
        "entry-string/prefix-constant/module-anchor + un-shred; PB-1083 adds R6 "
        "line-constant + R5-ext single-anchor fallback)" % head_of_tree(),
        "worktree=%s" % ROOT,
        "script=%s" % pathlib.Path(__file__).resolve(),
        "method: every .py battery imported with --worktree; each mutant's (target, old anchor)",
        "        counted in the live file. count != 1 is STALE. .mjs via readFileSync-target regex.",
        "        Every UNCHECKED line carries a written reason. Report only; nothing fixed here.",
        "",
    ]
    if dirty:
        # PB-1088 opt-in path only: a clean tree never grows this line, so the
        # clean-tree output contract stays line-identical.
        header.insert(2, "TREE-DIRTY (%d line(s), --allow-dirty opt-in): anchors counted in "
                         "a mutated tree are not the graded state; IMPORT-EXIT batteries "
                         "stay listed in UNCHECKED with their exit codes." % len(dirty))
    elif dirty is None:
        header.insert(2, "TREE-STATE-UNVERIFIABLE (--allow-dirty opt-in): git status cannot "
                         "be answered in this tree; anchors are counted as found.")
    body = (stale if stale else ["(no stale anchors found)"]) + [""] + \
           (unchecked if unchecked else ["(nothing unchecked)"])
    tail = ["", "anchors_checked=%d STALE=%d UNCHECKED=%d" % (checked, len(stale), len(unchecked)),
            "batteries=%d checked=%d unchecked=%d failed=%d (reconciles: %s)"
            % (batteries, checked_batteries, unchecked_batteries, failed_batteries,
               checked_batteries + unchecked_batteries + failed_batteries == batteries)]
    text = "\n".join(header + body + ratchet + tail) + "\n"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text)
    print(text)
    # PB-1090: a green census exits 0 (byte-identical to the pre-PB-1090 sweep);
    # a ratchet fail exits 4. The census tail above stays the last lines either
    # way, so tail-parsing consumers see the same shape on both paths.
    return RATCHET_RC if ratchet_fail else 0


if __name__ == "__main__":
    sys.exit(main())