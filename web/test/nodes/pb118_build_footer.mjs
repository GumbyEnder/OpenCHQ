// Node pb118_build_footer: the footer's build stamp is re-read on reconnect and on focus (PB-118).
//
// The defect this pins: the footer was filled by ONE top-level `fetch("/api/version")` with no
// `cache` directive, no re-fetch, and `.catch(() => {})` at the end. A tab that outlived a deploy
// therefore kept naming the build it loaded, forever, and a failed read left the footer blank with
// no signal at all. Measured on the page (not by reading this file): at `origin/web` a server swap
// under an open tab reconnected — "Reconnected. The match is where you left it." — and the footer
// still read `build aaaaaaa` while `/api/version` answered `bbbbbbb`, with one `/api/version`
// request for the whole session.
//
// What this file can honestly check, on the served page:
//   1. one version fetch, and it carries `cache: "no-store"` (a cached answer is not a legal one);
//   2. `loadVersion` is a function and is called from the three places the ticket names — startup,
//      the top of connect(), and a window focus listener — because "re-fetch on reconnect" only
//      holds if the reconnect funnel itself calls it;
//   3. a failed read is not silent (a visible word in the footer, a console line, and a marker),
//      and a stale answer cannot overwrite a newer one;
//   4. the "blank until the answer" property of T-007 AC5 survives: empty is what the success path
//      writes when the server names no build, and `#buildCommit:empty` stays hidden.
//
// It is a source pin, not a behaviour pin: the browser half is tests/e2e/run.mjs (footer text and
// title against the live /api/version) and the version-leg harness on disk drives the swap.
function fail(message) {
  throw new Error(message);
}

export const name = "pb118_build_footer";

function occurrences(haystack, needle) {
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    count += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

// The body of a named function, from its `function name(` line to the next top-level `\n}` that a
// following line starts at column 0. Good enough for this file's style (no nested bare `}` at
// column 0 inside a function body) and it fails loudly instead of silently grading the whole file.
function bodyOf(source, signature, nextSignature) {
  const start = source.indexOf(signature);
  if (start < 0) fail("app.js no longer declares " + signature.trim());
  const end = source.indexOf(nextSignature, start);
  if (end < 0) fail("the function after " + signature.trim() + " (" + nextSignature.trim() + ") is gone");
  return source.slice(start, end);
}

export async function run(ctx) {
  const base = ctx.base;
  const app = await (await fetch(base + "/app.js")).text();
  const html = await (await fetch(base + "/")).text();
  const css = await (await fetch(base + "/app.css")).text();

  // 1. One fetch of the version endpoint, carrying no-store.
  if (occurrences(app, 'fetch("/api/version"') !== 1) {
    fail('expected exactly one fetch("/api/version") in app.js, found ' + occurrences(app, 'fetch("/api/version"'));
  }
  const fetchLine = app.slice(app.indexOf('fetch("/api/version"'), app.indexOf('fetch("/api/version"') + 80);
  if (!/fetch\("\/api\/version",\s*\{\s*cache:\s*"no-store"\s*\}\)/.test(fetchLine)) {
    fail('the version fetch does not carry cache: "no-store" — got ' + JSON.stringify(fetchLine.split("\n")[0]));
  }

  // 2. loadVersion is a declaration, and the three call sites exist.
  if (!/function loadVersion\(\)\s*\{/.test(app)) {
    fail("loadVersion is not declared as a function; the footer is a bare top-level fetch again");
  }
  const declarationAt = app.indexOf("function loadVersion()");
  const withoutDeclaration = app.slice(0, declarationAt) + app.slice(declarationAt + "function loadVersion()".length);
  if (occurrences(withoutDeclaration, "loadVersion()") !== 3) {
    fail("loadVersion() is called " + occurrences(withoutDeclaration, "loadVersion()") +
      " times besides its declaration; the ticket names three (startup, connect, focus)");
  }
  if (!/^loadVersion\(\);$/m.test(app)) {
    fail("no line starts with `loadVersion();` — the startup call is not there");
  }
  const connect = bodyOf(app, "function connect() {", "\nasync function signOut()");
  if (!/function connect\(\) \{\s*\n(?:[^\n]*\n){0,3}?\s*loadVersion\(\);/.test(connect)) {
    fail("connect() does not call loadVersion() near its top — a reconnect would not re-read the build");
  }
  if (!/window\.addEventListener\("focus",\s*\(\)\s*=>\s*loadVersion\(\)\)/.test(app)) {
    fail("no window focus listener calls loadVersion() — the focus leg of the ruling is missing");
  }

  // 3. A failed read is not silent, and an out-of-date answer cannot win.
  const loadVersion = bodyOf(app, "function loadVersion() {", "\nloadVersion();");
  if (/\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(loadVersion)) {
    fail("loadVersion still ends in an empty .catch(() => {}) — that is the silent failure the ticket names");
  }
  if (!/console\.warn\(\s*"PB-118/.test(loadVersion)) {
    fail("the version failure path writes nothing to the console");
  }
  if (!/line\.textContent = "build unknown"/.test(loadVersion)) {
    fail('the version failure path does not say anything a player can see (expected `line.textContent = "build unknown"`)');
  }
  if (!/line\.dataset\.build = "error"/.test(loadVersion)) {
    fail('the version failure path sets no marker (expected `line.dataset.build = "error"`)');
  }
  if (occurrences(loadVersion, "if (seq !== versionSeq) return;") !== 2) {
    fail("the sequence guard is not on both arms — a slow read could land after a newer one");
  }

  // 4. T-007 AC5 survives: blank until the answer, and the blank row stays invisible.
  if (!/line\.textContent = data && data\.short \? "build " \+ data\.short : "";/.test(loadVersion)) {
    fail('the success path no longer writes "" when the server names no build (T-007 AC5)');
  }
  if (!/<span id="buildCommit"><\/span>/.test(html)) {
    fail("the served page no longer ships an empty #buildCommit span");
  }
  if (!/#buildCommit:empty\s*\{\s*display:\s*none;?\s*\}/.test(css)) {
    fail("#buildCommit:empty is no longer hidden — an empty footer row would flash on the way in");
  }

  // 5. PB-140: one warn per outage, never overwrite a known sha, and the flag clears on success.
  //    Structural pins only — the warn COUNT is the ship-time browser leg's job (A1/A2), never this file.
  const decls = app.match(/^let versionOutageWarned = false;\s*(?:\/\/.*)?$/gm) || [];
  if (decls.length !== 1) {
    fail("expected exactly one column-0 module-scope `let versionOutageWarned = false;` (C2), found " + decls.length);
  }
  // The declaration has to sit outside loadVersion() — a `let` at the top of loadVersion() re-inits on
  // every 250 ms retry, which is the ~4 warns/s this ticket exists to stop.
  const declarationIndex = app.search(/^let versionOutageWarned = false;/m);
  if (declarationIndex > app.indexOf("function loadVersion()")) {
    fail("versionOutageWarned is declared inside or after loadVersion() — it must be module scope (C2)");
  }
  if (/\blet versionOutageWarned\b/.test(loadVersion)) {
    fail("versionOutageWarned is re-declared inside loadVersion() — the throttle would be a no-op (C2)");
  }

  // The clear is the statement WITHOUT `let` — that is what separates it from the declaration. It is
  // indented inside the success callback, so a column-0 anchor would red correct code (the same defect
  // frodo 7121 §2 named); the discriminator is the absent `let` plus exactly-once plus its position.
  const clears = loadVersion.match(/^\s*versionOutageWarned = false;\s*(?:\/\/.*)?$/gm) || [];
  if (clears.length !== 1) {
    fail("expected exactly one column-0 `versionOutageWarned = false;` (the clear) in loadVersion(), found " + clears.length);
  }
  const successGuardAt = loadVersion.indexOf("if (seq !== versionSeq) return;");
  const clearAt = loadVersion.search(/^\s*versionOutageWarned = false;/m);
  const deleteAt = loadVersion.indexOf("delete line.dataset.build;");
  const successLookupAt = loadVersion.indexOf('const line = document.getElementById("buildCommit");');
  if (successGuardAt < 0 || clearAt < successGuardAt) {
    fail("the clear is not after the success arm's seq guard — a stale success could arm a second warn (C3)");
  }
  if (successLookupAt >= 0 && clearAt > successLookupAt) {
    fail("the clear sits after the footer lookup — a page with no #buildCommit would never reset it (C3 symmetric, PM 7144)");
  }
  if (deleteAt < 0 || clearAt > deleteAt) {
    fail("the clear is not before `delete line.dataset.build;` — it moved with the footer write (C3)");
  }

  const warns = loadVersion.match(/console\.warn\(/g) || [];
  if (warns.length !== 1) {
    fail("expected exactly one console.warn in loadVersion(), found " + warns.length);
  }
  const warnAt = loadVersion.indexOf("console.warn(");
  const flagGuardAt = loadVersion.indexOf("if (!versionOutageWarned) {");
  if (flagGuardAt < 0 || flagGuardAt > warnAt) {
    fail("the console.warn is not under `if (!versionOutageWarned) {` — the flag alone must gate it (C1)");
  }
  const guardText = loadVersion.slice(flagGuardAt, flagGuardAt + "if (!versionOutageWarned) {".length);
  if (/unknown\s*&&/.test(guardText)) {
    fail("the warn guard is coupled to `unknown &&` — a tab holding a sha would stay silent (C1) and m2 could not red");
  }

  const unknownAt = loadVersion.indexOf("if (unknown) {");
  if (unknownAt < 0) {
    fail("the catch no longer gates its footer writes on `if (unknown) {` — a failed read would overwrite a known sha (C1/AC1)");
  }
  const unknownBlock = loadVersion.slice(unknownAt, loadVersion.indexOf("\n      }", unknownAt));
  for (const write of ['line.textContent = "build unknown";', 'line.dataset.build = "error";']) {
    if (!unknownBlock.includes(write)) {
      fail("`" + write + "` is not inside `if (unknown) {` — a known sha would be overwritten on a failed read (C1/AC1)");
    }
    const at = loadVersion.indexOf(write);
    if (at >= 0 && at < unknownAt) {
      fail("`" + write + "` also appears outside the `unknown` guard (C1/AC1)");
    }
  }

  const catchAt = loadVersion.indexOf(".catch((err) => {");
  if (catchAt < 0) fail("loadVersion has no catch arm to grade");
  const catchBody = loadVersion.slice(catchAt);
  const catchCode = catchBody.replace(/^\s*\/\/.*$/gm, "").replace(/\s+/g, " ");
  if (!/\.catch\(\(err\) => \{ if \(seq !== versionSeq\) return; /.test(catchCode)) {
    fail("the catch's `if (seq !== versionSeq) return;` is not its first statement — a slow failure could land late");
  }
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// pb118_build_footer.mjs:51 (base); standalone under _only.mjs at base: TypeError: Failed to parse URL from undefined/app.js. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
