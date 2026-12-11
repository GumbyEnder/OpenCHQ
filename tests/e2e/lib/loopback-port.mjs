// PB-730 — the pinned loopback leg must pick a free port or refuse, and must refuse to grade a
// server it did not start.
//
// The failure this closes: a leg was pinned to 8123, the port was already held, `main.mjs` died on
// EADDRINUSE, and the grader kept fetching - landing on the OLD server behind that port. The HTML
// 404 it got back was graded as a verdict because nothing checked either the bind or the payload.
//
// Three rules, one module:
//   1. a port we were handed is CHECKED before the child starts; if it is taken we refuse and name
//      the holder (`ss -ltnp`, then `lsof`, then "holder unknown") instead of moving silently;
//   2. a port we were not handed (0 / "auto") is RESERVED by binding :0 and releasing it;
//   3. /api/version is only believed from the child we started: the child must print its listen
//      line, and the answer must be JSON with a commit. An HTML body, a 404 page or a silent
//      server is a refusal, never a verdict.
//
// No product byte lives here; this is harness.

import { execFileSync } from "node:child_process";
import { createServer } from "node:net";

export const LOOPBACK = "127.0.0.1";

export class PortBusy extends Error {
  constructor(port, holder) {
    super("port " + port + " is already held" + (holder ? " by " + holder : " (holder unknown)"));
    this.name = "PortBusy";
    this.port = port;
    this.holder = holder || null;
  }
}

export class VersionRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "VersionRefused";
  }
}

function tryRun(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

// Who is listening on this port, as "pid 1234 (node /path/to/main.mjs)". Best effort, named so a
// refusal tells a human where to look even when the tool is missing.
export function holderOf(port) {
  const ss = tryRun("ss", ["-ltnpH", "sport = :" + port]);
  if (ss) {
    for (const line of ss.split("\n")) {
      const users = /users:\(\((.*)\)\)/.exec(line);
      if (!users) continue;
      const pid = /pid=(\d+)/.exec(users[1]);
      const name = /"([^"]+)"/.exec(users[1]);
      if (pid) return "pid " + pid[1] + (name ? " (" + name[1] + ")" : "");
      return users[1];
    }
  }
  const lsof = tryRun("lsof", ["-nP", "-iTCP:" + port, "-sTCP:LISTEN", "-Fpc"]);
  if (lsof) {
    const pid = /^p(\d+)/m.exec(lsof);
    const cmd = /^c(.+)$/m.exec(lsof);
    if (pid) return "pid " + pid[1] + (cmd ? " (" + cmd[1].trim() + ")" : "");
  }
  return null;
}

// Can we bind it right now? The only honest test of "free" that also covers a bound-but-idle port.
export function portFree(port, host = LOOPBACK) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", (err) => {
      resolve(!(err && err.code === "EADDRINUSE"));
    });
    probe.listen({ port, host, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

// A port we were handed: check it. A port we were not: take one from the kernel and give it back.
export async function resolvePort({ want, host = LOOPBACK } = {}) {
  const auto = want === undefined || want === null || want === 0 || want === "auto" || want === "";
  if (auto) {
    const port = await new Promise((resolve, reject) => {
      const srv = createServer();
      srv.unref();
      srv.once("error", reject);
      srv.listen({ port: 0, host, exclusive: true }, () => {
        const assigned = srv.address().port;
        srv.close(() => resolve(assigned));
      });
    });
    return { port, how: "auto" };
  }
  const port = Number(want);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new PortBusy(String(want), "not a port number");
  }
  if (!(await portFree(port, host))) throw new PortBusy(port, holderOf(port));
  return { port, how: "checked" };
}

// The listen line main.mjs prints on a successful bind. Waiting for it is what separates "our
// child is serving" from "something else is serving this port".
export function watchForListen(child, port, host = LOOPBACK, timeoutMs = 30000) {
  const wanted = "OpenCHQ web shell http://" + host + ":" + port;
  return new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    const onOut = (chunk) => {
      out += String(chunk);
      if (out.includes(wanted)) {
        cleanup();
        resolve(wanted);
      }
    };
    const onErr = (chunk) => {
      err += String(chunk);
    };
    const onExit = (code, signal) => {
      cleanup();
      const tail = (err || out).trim().split("\n").slice(-4).join(" | ");
      reject(new VersionRefused(
        "the child server never bound " + host + ":" + port + " (exit " + (code === null ? signal : code) + ")"
        + (tail ? ": " + tail : "")));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new VersionRefused("the child printed no listen line for " + host + ":" + port + " within "
        + timeoutMs + " ms (last output: " + (out || err).trim().split("\n").slice(-2).join(" | ") + ")"));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", onOut);
      child.stderr.off("data", onErr);
      child.off("exit", onExit);
    };
    child.stdout.on("data", onOut);
    child.stderr.on("data", onErr);
    child.once("exit", onExit);
  });
}

export function looksLikeHtml(body, contentType) {
  if (/text\/html/i.test(contentType || "")) return true;
  const head = String(body || "").trimStart().slice(0, 200).toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<!");
}

// /api/version, believed only as JSON, with a commit. `expectCommit` pins the tree we meant to grade.
export async function readVersion(base, { timeoutMs = 20000, expectCommit } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = "no attempt";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(base + "/api/version", { cache: "no-store" });
      const body = await res.text();
      const type = res.headers.get("content-type") || "";
      if (looksLikeHtml(body, type)) {
        throw new VersionRefused("/api/version answered HTML (" + res.status + ", " + (type || "no type") + "), not JSON - the grader would have read a page, not a build");
      }
      if (!res.ok) {
        last = "HTTP " + res.status;
      } else {
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          throw new VersionRefused("/api/version answered " + (type || "no type") + " that is not JSON: " + body.slice(0, 80));
        }
        if (!parsed || typeof parsed.commit !== "string" || !parsed.commit.trim()) {
          throw new VersionRefused("/api/version JSON carries no commit: " + body.slice(0, 120));
        }
        if (expectCommit && parsed.commit !== expectCommit) {
          throw new VersionRefused("/api/version names " + parsed.commit.slice(0, 12) + ", the tree under test is " + String(expectCommit).slice(0, 12));
        }
        return parsed;
      }
    } catch (err) {
      if (err instanceof VersionRefused) throw err;
      last = err && err.message ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new VersionRefused("/api/version never answered JSON from " + base + " within " + timeoutMs + " ms (last: " + last + ")");
}
