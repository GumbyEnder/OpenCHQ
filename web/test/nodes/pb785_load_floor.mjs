// PB-785 (a) and (b): the load floor is scoped, printed, and gates the green stamp.
//
// (a) No script may set OPENCHQ_LOAD_HEADROOM in its OWN environment. Every writer must hand it to
//     a child (a Popen/exec env dict, or a one-command shell assignment), because a script that
//     mutates the environment it was started in is how a later suite run in the same shell ends up
//     grading a pinned floor while printing a count nobody can attribute. The scan below is the
//     rule; the planted-violation arm proves the scan catches a violation rather than passing
//     everything; the shell arm runs a real child with the variable set and shows the next command
//     in that same shell still reads the default.
//
// (b) web/test/loadfloor.mjs produces the summary line and the WEB_OK gate, and run.mjs must be
//     wired to both. The source assertions below are the wiring proof: a helper nothing calls is
//     decorative, and the AC is about what the runner prints and stamps.
//
// The floor constant itself is untouchable here (AC (d)): this file grades a floor being lowered,
// never lowers one.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { floorLine, floorRefusal, loadFloor, SHIPPED_LOAD_FLOOR, webOkAllowed } from "../loadfloor.mjs";

export const name = "pb785_load_floor";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");

const SCAN_DIRS = ["web/test", "tools", "tests"];
const SCAN_EXT = new Set([".mjs", ".js", ".py", ".sh", ".bash"]);
const KEY = "OPENCHQ_LOAD_HEADROOM";

// A self-mutation is an assignment to the process the script itself runs in. A child env dict, a
// read, and a `delete ... ` restore are not.
const SELF_MUTATION = [
  { id: "export", re: new RegExp("^\\s*export\\s+" + KEY + "\\b", "m"), why: "a shell export reaches every later command in that shell" },
  { id: "python-os.environ-set", re: new RegExp("os\\.environ\\[\\s*[\"']" + KEY + "[\"']\\s*\\]\\s*=(?!=)"), why: "assignment to this process' own environment" },
  { id: "python-os.putenv", re: new RegExp("os\\.putenv\\(\\s*[\"']" + KEY), why: "putenv mutates this process' own environment" },
  { id: "node-process.env-set", re: new RegExp("process\\.env\\." + KEY + "\\s*=(?!=)"), why: "assignment to the runner's own environment" },
  { id: "node-process.env-bracket-set", re: new RegExp("process\\.env\\[\\s*[\\\"']" + KEY + "[\\\"']\\s*\\]\\s*=(?!=)"), why: "assignment to the runner's own environment" },
  // PB-803: a bare assignment LINE in a shell script - the variable alone on its line - stays set for
  // every later command in that script, which is the leak the other five rules catch in their own
  // languages. The one-command prefix (`KEY=8 node ...`, the shape tools/ and the batteries use to
  // hand a floor to a child) carries a command after the value and is scoped to it, so the pattern is
  // anchored at both ends rather than at the start alone.
  {
    id: "shell-bare-assignment",
    re: new RegExp("^[ \\t]*" + KEY + "=[^\\s=]*[ \\t]*(?:#.*)?$", "m"),
    why: "a bare assignment line sets the floor for every later command in that script",
  },
];

function scanSource(text) {
  return SELF_MUTATION.filter((rule) => rule.re.test(text)).map((rule) => rule.id);
}

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = path.join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, out);
    else if (SCAN_EXT.has(path.extname(entry))) out.push(full);
  }
  return out;
}

export async function run(ctx = {}) {
  const ok = typeof ctx.ok === "function" ? ctx.ok : (condition, message) => { if (!condition) throw new Error(message); };

  // ---- (b) the producer ----------------------------------------------------
  ok(SHIPPED_LOAD_FLOOR === 10, "the shipped floor is not 10x: " + SHIPPED_LOAD_FLOOR);
  ok(floorLine({}) === "load floor 10x (source: default)",
    "the default summary line is not the AC's shape: " + JSON.stringify(floorLine({})));
  ok(floorLine({ [KEY]: "8" }) === "load floor 8x (source: env)",
    "an env floor is not reported with its source: " + JSON.stringify(floorLine({ [KEY]: "8" })));
  ok(floorLine({ [KEY]: "" }) === "load floor 10x (source: default)",
    "an empty env value is reported as a floor: " + JSON.stringify(floorLine({ [KEY]: "" })));
  ok(loadFloor({ [KEY]: "0.5" }).floor === 0.5 && loadFloor({ [KEY]: "0.5" }).source === "env",
    "a fractional env floor is not passed through like load_test.mjs does");

  ok(webOkAllowed({}) === true, "the default floor is refused WEB_OK");
  ok(webOkAllowed({ [KEY]: "8" }) === false, "a floor of 8x is allowed to stamp WEB_OK");
  ok(webOkAllowed({ [KEY]: "9.9" }) === false, "a floor just under the shipped one is allowed to stamp WEB_OK");
  ok(webOkAllowed({ [KEY]: "12" }) === true, "a floor above the shipped one is refused WEB_OK");
  ok(/^WEB_FLOOR_LOW: /.test(floorRefusal({ [KEY]: "8" })),
    "the refusal line does not name itself: " + JSON.stringify(floorRefusal({ [KEY]: "8" })));

  // ---- (b) the wiring -----------------------------------------------------
  const runner = readFileSync(path.join(root, "web", "test", "run.mjs"), "utf8");
  ok(/from\s+["']\.\/loadfloor\.mjs["']/.test(runner),
    "run.mjs does not import the loadfloor producer");
  ok(/console\.log\(floorLine\(\)\)/.test(runner),
    "run.mjs does not print floorLine() in its summary");
  const gate = runner.indexOf("webOkAllowed()");
  const stamp = runner.indexOf('console.log("WEB_OK")');
  ok(gate > 0 && stamp > gate,
    "run.mjs prints WEB_OK without asking webOkAllowed() first (gate at " + gate + ", stamp at " + stamp + ")");
  ok(gate > runner.indexOf("if (results.failed > 0) process.exit(1)"),
    "the floor gate sits before the failure exit, so a red run could reach it");

  // ---- (a) the scoping rule ----------------------------------------------
  const offenders = [];
  const mentions = [];
  for (const sub of SCAN_DIRS) {
    for (const file of walk(path.join(root, sub))) {
      const text = readFileSync(file, "utf8");
      if (!text.includes(KEY)) continue;
      mentions.push(path.relative(root, file));
      const hits = scanSource(text);
      if (hits.length) offenders.push(path.relative(root, file) + " [" + hits.join(", ") + "]");
    }
  }
  ok(mentions.length > 0, "no file under " + SCAN_DIRS.join("/ ") + " mentions " + KEY + " at all");
  ok(offenders.length === 0,
    "a script sets " + KEY + " in its own environment, which leaks to the next suite run in that shell: "
    + offenders.join("; "));

  // The detector must fail on a violation, or the arm above proves nothing. The samples are built
  // from parts so this file's own source does not contain the shape it is testing for.
  const planted = "export " + KEY + "=8\n";
  const plantedPy = "os.environ[\"" + KEY + "\"] = \"8\"\n";
  const plantedNode = "process.env." + KEY + " = 8\n";
  ok(scanSource(planted).includes("export"), "the scan does not catch an exported floor");
  ok(scanSource(plantedPy).includes("python-os.environ-set"), "the scan does not catch a python own-env assignment");
  ok(scanSource(plantedNode).includes("node-process.env-set"), "the scan does not catch a node own-env assignment");
  // PB-803: the bare assignment line, the shape the five rules above could not see. A shell script
  // that sets the floor on its own line leaves it set for every later command in that script.
  ok(scanSource(KEY + "=8\n").includes("shell-bare-assignment"),
    "the scan does not catch a bare floor assignment line (PB-803)");
  ok(scanSource("if true; then\n  " + KEY + "=9  # a pinned floor\nfi\n").includes("shell-bare-assignment"),
    "the scan does not catch an indented bare floor assignment line, comment and all (PB-803)");
  ok(scanSource(KEY + "=8 node -e \"process.exit(0)\"\n").length === 0,
    "the scan flags a one-command floor prefix, which is scoped to its own command (PB-803)");
  // ...and must not fire on the shapes the tree actually uses.
  ok(scanSource('env = dict(os.environ)\nenv.update({"OPENCHQ_LOAD_HEADROOM": "8"})\n').length === 0,
    "the scan flags a child env dict as a self-mutation");
  ok(scanSource('const floor = Number(process.env.OPENCHQ_LOAD_HEADROOM) > 0 ? 1 : 10;\n').length === 0,
    "the scan flags a read as a self-mutation");

  // The shell arm: a one-command assignment is scoped to that command. This is the AC's own claim
  // ("a later suite run in the same shell reads the default 10") executed rather than asserted.
  const shell = spawnSync("bash", ["-c",
    'OPENCHQ_LOAD_HEADROOM=8 node -e "process.exit(process.env.OPENCHQ_LOAD_HEADROOM === \'8\' ? 0 : 3)"'
    + ' && node -e "process.stdout.write(String(process.env.OPENCHQ_LOAD_HEADROOM ?? \'unset\'))"',
  ], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH || "/usr/bin:/bin" } });
  ok(shell.status === 0, "the child did not see its own one-command floor: " + (shell.stderr || "").trim());
  ok(String(shell.stdout).trim() === "unset",
    "the floor leaked past its command in the same shell: " + JSON.stringify(String(shell.stdout).trim()));

  // pb747 is the script the card names. It must hand the floor to its child, not set its own.
  const pb747 = readFileSync(path.join(root, "web", "test", "mutants", "pb747_sight_span_mutants.py"), "utf8");
  ok(pb747.includes('"OPENCHQ_LOAD_HEADROOM": "8"'),
    "pb747 no longer names the 8x fixture floor, so this arm is grading a different script");
  ok(/"OPENCHQ_LOAD_HEADROOM": "8",[\s\S]{0,400}?subprocess\.Popen\([\s\S]{0,300}?env=env/.test(pb747),
    "pb747's 8x floor is not inside the env dict handed to its child server");
}
