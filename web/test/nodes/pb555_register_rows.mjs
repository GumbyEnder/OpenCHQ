// Node test: PB-555 s2b — rows 7 and 8 of nukes.deviations are rebuilt by a committed tool.
//
// PM 13102 (the 13095 condition that was still open): the register rows the s2b build added to
// config/game.json were written by a one-off script that lived outside the repo, in notes/. That
// makes the rows unreproducible from a commit. tools/pb555-s2b-register.py is the committed tool,
// and this node is its guard:
//
//   1. the tool exists in the repo and `--check` says both rows are current on the head's config;
//   2. a config with the two rows REMOVED is rebuilt by the tool into exactly the head's rows;
//   3. a second run writes nothing (the tool is idempotent, not append-on-every-run).
//
// The rebuild arm compares the parsed deviations list, not bytes: the tool edits textually to keep
// the file's formatting, and a whole-file json round trip would be a second implementation of it.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb555_register_rows";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TOOL = path.join(root, "tools", "pb555-s2b-register.py");
const CONFIG = path.join(root, "config", "game.json");
const ROW_555 = "PB-555 s2 CODEC";
const ROW_562 = "PB-562 (PM 13070)";

function fail(message) {
  throw new Error(message);
}

function runTool(configPath) {
  const out = spawnSync("python3", [TOOL, configPath, "--check"], { cwd: root, encoding: "utf8" });
  return out;
}

export async function run() {
  if (!existsSync(TOOL)) {
    fail("tools/pb555-s2b-register.py is missing: rows 7 and 8 cannot be rebuilt from a commit");
  }
  const head = JSON.parse(readFileSync(CONFIG, "utf8"));
  const headRows = head.nukes.deviations;
  const want555 = headRows.filter((row) => row.startsWith(ROW_555));
  const want562 = headRows.filter((row) => row.startsWith(ROW_562));
  if (want555.length !== 1) fail("config has " + want555.length + " rows starting " + ROW_555);
  if (want562.length !== 1) fail("config has " + want562.length + " rows starting " + ROW_562);

  // 1. the head is already current, and the tool says so.
  const check = runTool(CONFIG);
  if (check.status !== 0) {
    fail("the committed register tool says the head's rows are not current: "
      + String(check.stdout || check.stderr).trim());
  }
  if (!/PB-555 s2 CODEC row current/.test(check.stdout) || !/PB-562 row current/.test(check.stdout)) {
    fail("--check passed without naming both rows: " + String(check.stdout).trim());
  }

  // 2. remove both rows and rebuild them.
  const dir = mkdtempSync(path.join(tmpdir(), "pb555-register-"));
  try {
    const old = JSON.parse(JSON.stringify(head));
    old.nukes.deviations = headRows.filter(
      (row) => !row.startsWith(ROW_555) && !row.startsWith(ROW_562));
    if (old.nukes.deviations.length !== headRows.length - 2) {
      fail("the fixture did not drop exactly two rows");
    }
    const scratch = path.join(dir, "game.json");
    writeFileSync(scratch, JSON.stringify(old, null, 2) + "\n");
    const rebuilt = spawnSync("python3", [TOOL, scratch], { cwd: root, encoding: "utf8" });
    if (rebuilt.status !== 0) {
      fail("the register tool refused the rebuild: "
        + String(rebuilt.stdout || rebuilt.stderr).trim());
    }
    const rows = JSON.parse(readFileSync(scratch, "utf8")).nukes.deviations;
    if (JSON.stringify(rows) !== JSON.stringify(headRows)) {
      fail("the rebuilt rows are not the head's rows: " + rows.length + " vs " + headRows.length);
    }

    // 3. a second run is a no-op, not a duplicate append.
    const again = spawnSync("python3", [TOOL, scratch], { cwd: root, encoding: "utf8" });
    if (again.status !== 0 || !/nothing to do/.test(String(again.stdout))) {
      fail("the register tool is not idempotent: " + String(again.stdout || again.stderr).trim());
    }
    const twice = JSON.parse(readFileSync(scratch, "utf8")).nukes.deviations;
    if (twice.length !== headRows.length) {
      fail("a second run grew the register: " + twice.length + " rows");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
