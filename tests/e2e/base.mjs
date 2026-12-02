// PB-506: ONE rule for the host a live leg grades.
//
// The defect this replaces: tests/e2e/pb502-worldgen-live.mjs read its base from CHQ_BASE with a
// hard-coded fallback to the production host and never looked at argv, so a run written as
// `--url=http://127.0.0.1:8094` graded production while the log and the reader both said loopback
// (frodo's 12344 §3, PM 12345 §3). A leg that is told one host and talks to another is not a leg.
//
// The rule, in one place, for every leg live-with-token.sh runs:
//   1. --url=<host> (or the pair form --url <host>) on the leg's own argv;
//   2. CHQ_BASE, which the runner exports as the host it measured and read a board from;
//   3. OPENCHQ_BASE, then E2E_URL, for a leg started by hand.
// If any two of those name DIFFERENT hosts the leg refuses (exit 65) instead of picking one: a stale
// E2E_URL in the shell against a fresh --url is the same silent-substitution bug in a different coat.
// With nothing named, the leg refuses (exit 64). There is deliberately NO default host anywhere, so
// "I forgot to say where" can never read as "production was fine".
//
// Normalisation is trailing-slash only; case and path are left alone (a base with a path prefix is a
// host we cannot second-guess).

export const EXIT_NO_BASE = 64;
export const EXIT_BASE_CONFLICT = 65;

export const BASE_ENV_KEYS = ["CHQ_BASE", "OPENCHQ_BASE", "E2E_URL"];

export class NoBaseError extends Error {
  constructor(message) {
    super(message);
    this.name = "NoBaseError";
    this.code = EXIT_NO_BASE;
  }
}

export class BaseConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = "BaseConflictError";
    this.code = EXIT_BASE_CONFLICT;
  }
}

export function normalizeBase(value) {
  return String(value === null || value === undefined ? "" : value).trim().replace(/\/+$/, "");
}

// The argv reader every leg already carried, kept in one place so --out/--era keep working the same.
export function argOf(name, fallback = "", argv = process.argv) {
  const hit = argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = argv.indexOf("--" + name);
  return at >= 0 && argv[at + 1] && !String(argv[at + 1]).startsWith("--") ? argv[at + 1] : fallback;
}

// Every host the invocation names, with the spelling that named it. Named, not collapsed, because a
// refusal has to say which two spellings disagreed.
export function baseSources({ argv = process.argv, env = process.env } = {}) {
  const sources = [];
  const arg = normalizeBase(argOf("url", "", argv));
  if (arg) sources.push({ source: "--url", base: arg });
  for (const key of BASE_ENV_KEYS) {
    const base = normalizeBase(env[key]);
    if (base) sources.push({ source: key, base });
  }
  return sources;
}

export function resolveBase({ argv = process.argv, env = process.env, required = true } = {}) {
  const sources = baseSources({ argv, env });
  const distinct = [...new Set(sources.map((entry) => entry.base))];
  if (distinct.length > 1) {
    throw new BaseConflictError(
      "E_BASE_MISMATCH " +
        sources.map((entry) => entry.source + "=" + entry.base).join(" vs ") +
        " — one host per leg; refusing to grade a server this run did not name",
    );
  }
  const base = distinct[0] || "";
  if (!base && required) {
    throw new NoBaseError(
      "E_NO_BASE no host named: pass --url=<host> (tests/e2e/live-with-token.sh exports CHQ_BASE for you); " +
        "this leg has no default host",
    );
  }
  return base;
}

// The leg-facing entry. A refusal must be an rc, not an unhandled throw: the runner maps the leg's own
// rc through, and a stack trace would read as a crash in the instrument instead of a refusal.
export function baseOrExit(options = {}) {
  try {
    return resolveBase(options);
  } catch (error) {
    console.error(error.name + ": " + error.message);
    process.exit(error.code || EXIT_NO_BASE);
  }
}
