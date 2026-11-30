// PB-417 fixture (underscore = never counted in the suite): the ctx run-one-node hands a node is
// run.mjs's makeContext, not a hand-built {fail}. This is arm (a) of the PB-417 battery.
//
// What fails if this is removed:
//   - the runner hands a bare {fail} again            -> config/skip/waitFor are not functions
//   - the runner passes a config it invented          -> ctx.config != config/game.json
//   - the runner passes no data dir / no base / no port -> those assertions red
//   - ctx.skip stops being a skip                     -> the probe below reds
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const name = "pb417_ctx_shape";

export async function run(ctx) {
  const { fail } = ctx;
  for (const key of ["fail", "skip", "waitFor", "waitUntil", "sqlite", "register", "socket"]) {
    if (typeof ctx[key] !== "function") fail("pb417: ctx." + key + " is not a function");
  }
  if (!ctx.config || typeof ctx.config !== "object") fail("pb417: ctx.config is missing");
  const onDisk = JSON.parse(
    readFileSync(fileURLToPath(new URL("../../../config/game.json", import.meta.url)), "utf8")
  );
  if (JSON.stringify(ctx.config) !== JSON.stringify(onDisk)) {
    fail("pb417: ctx.config is not the repo's config/game.json");
  }
  if (!Number.isInteger(Number(ctx.config.sightCells))) {
    fail("pb417: ctx.config.sightCells is not an integer");
  }
  if (typeof ctx.dataDir !== "string" || !ctx.dataDir) fail("pb417: ctx.dataDir is not a path");
  if (typeof ctx.base !== "string") fail("pb417: ctx.base is not a string");
  if (!Number.isInteger(ctx.port) || ctx.port < 0) fail("pb417: ctx.port is not a port");
  // ctx.skip must be the runner's SkipError, not a silent return: a probe that does not throw
  // would let a node "skip" by falling through and still read as a pass.
  let skipped = false;
  try {
    ctx.skip("pb417 probe: ctx.skip must throw");
  } catch (err) {
    if (!(err && err.skip)) fail("pb417: ctx.skip threw a non-skip error");
    skipped = true;
  }
  if (!skipped) fail("pb417: ctx.skip did not throw");
}
