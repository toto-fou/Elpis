// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/console.ts — internal routes `/api/internal/sandboxes/*` of the console: health of the daemon, containers of the accounts, stop, destruction and cleaning of the idle ones; only the host runs docker. */
import { lstatSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import {
  callDocker,
  containerName,
  decoderRemplace,
  findImageArchive,
  forgetPreviewIp,
  labelFilter,
  labelTpl,
  resetUserSandboxCache,
  sousVerrouDeCycle,
  which,
} from "@elpis/sandbox";
import { estDict, HttpError, journalDe, safeSlice, warnThrottled, integerFromText } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { numberParam, parseParams, textParam } from "@elpis/http";
import { z } from "zod";
import { auditEvent, usernameFor } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { DefinitionRoute } from "../app";
import { textLines } from "../mcp/fs/lines";
import { jsonReply } from "../base";
import { uidDe } from "./routes-me";
import { warnUnlessAbsent } from "../redacted-cause";

const log = journalDe("sandbox");
/** Docker's output read as strict UTF-8: an invalid byte throws. */
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** A line of `docker ps --format` JSON: only the container name is read, the rest is forwarded as it came. */
const containerLineSchema = z.object({ name: z.string() });
const DAEMON_HINT =
  "Le daemon Docker n'est pas joignable. Vérifie :\n" +
  "  • sudo systemctl status docker\n" +
  "  • L'utilisateur de l'app a-t-il le droit (groupe docker) ?\n" +
  "  • Le socket /var/run/docker.sock existe-t-il ?";
const FORMAT_PS =
  '{"id":"{{.ID}}","name":"{{.Names}}","image":"{{.Image}}",' +
  '"state":"{{.State}}","status":"{{.Status}}","created":"{{.CreatedAt}}"}';

/** Times of the Docker calls (ms) and budget of the cleaning (below the core's own time), tuned by the tests. */
export const dockerTimeouts = {
  budgetGc: 240_000,
  version: 10_000,
  image: 10_000,
  ps: 15_000,
  inspect: 5_000,
  stop: 15_000,
  rm: 20_000,
};

/** Daemon (10 s), loaded image (10 s), archive on disk; the console adds the loading state of its process. */
async function healthCheck(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const image = parseParams(request, { query: { image: textParam() } }).query.image;
  const r = await callDocker(["version", "--format", "{{.Server.Version}}"], dockerTimeouts.version);
  if (r.timedOut)
    return jsonReply(reply, {
      daemon_ok: false,
      error: "Timeout — le daemon Docker ne répond pas",
      hint: "Vérifie : sudo systemctl status docker",
    });
  if (r.code !== 0)
    return jsonReply(reply, {
      daemon_ok: false,
      error: safeSlice(decoderRemplace(r.error).trim().split("\n")[0] ?? "", 0, 300),
      hint: DAEMON_HINT,
    });
  const version = strictUtf8.decode(r.output).trim();
  const r2 = await callDocker(["image", "inspect", image], dockerTimeouts.image);
  const loaded = !r2.timedOut && r2.code === 0;
  const archive = loaded ? null : findImageArchive(image);
  return jsonReply(reply, {
    daemon_ok: true,
    server_version: version,
    image,
    image_loaded: loaded,
    archive_available: archive !== null,
    archive_path: archive,
  });
}

/** Running containers labelled `elpis.user_id`, one raw line (name, account, labels) each; any docker error: no line. */
async function runningContainers(_request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const format =
    `{{.Names}}\t${labelTpl("user_id", true)}\t${labelTpl("username", true)}\t` +
    `${labelTpl("netcfg", true)}\t${labelTpl("spec", true)}\t${labelTpl("durci", true)}\t` +
    labelTpl("resolved", true);
  const r = await callDocker(["ps", ...labelFilter("user_id"), "--format", format], dockerTimeouts.ps);
  const rows: string[][] = [];
  if (!r.timedOut && r.code === 0)
    for (const line of textLines(decoderRemplace(r.output))) {
      const parts = line.split("\t");
      if (parts.length >= 4) rows.push(Array.from({ length: 7 }, (_, i) => parts[i] ?? ""));
    }
  return jsonReply(reply, { containers: rows });
}

/** Containers labelled `elpis.user_id`, account read again by `docker inspect`; 502 when `docker ps` fails. */
async function listContainers(_request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const r = await callDocker(
    ["ps", "-a", ...labelFilter("user_id"), "--format", FORMAT_PS],
    dockerTimeouts.ps,
  );
  if (r.timedOut) throw new HttpError(502, "docker ps timeout");
  if (r.code !== 0) throw new HttpError(502, safeSlice(decoderRemplace(r.error).trim(), 0, 300));
  const containers: unknown[] = [];
  for (const rawLine of textLines(strictUtf8.decode(r.output))) {
    const line = rawLine.trim();
    if (!line) continue;
    let c: unknown;
    try {
      c = JSON.parse(line);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      warnThrottled("sandbox: a container line was skipped", new Error("not JSON"));
      continue;
    }
    const named = containerLineSchema.safeParse(c);
    if (!named.success || !estDict(c)) {
      warnThrottled("sandbox: a container line was skipped", new Error("no container name"));
      continue;
    }
    const ri = await callDocker(
      ["inspect", "--format", `${labelTpl("user_id")}|${labelTpl("username")}`, named.data.name],
      dockerTimeouts.inspect,
    );
    const labels = strictUtf8.decode(ri.output).trim();
    const i = labels.indexOf("|");
    const [uidText, accountName] = i < 0 ? [labels, ""] : [labels.slice(0, i), labels.slice(i + 1)];
    containers.push({ ...c, user_id: integerFromText(uidText) ?? null, username: accountName || null });
  }
  return jsonReply(reply, { containers: containers, count: containers.length });
}

/** Stop or destruction of the container of the envelope's account (action of the administrator, audited as such), under the life-cycle lock; nothing to do without docker, whose result is ignored. */
async function actOnSandbox(
  request: FastifyRequest,
  reply: FastifyReply,
  action: "stop" | "destroy",
): Promise<FastifyReply> {
  const uid = uidDe(request);
  if (which("docker") === null) return jsonReply(reply, { ok: true });
  const username = await usernameFor(uid);
  const container = containerName(safeSandboxName(username));
  const [args, timeoutMs] =
    action === "stop"
      ? ([["stop", "-t", "5", container], dockerTimeouts.stop] as const)
      : ([["rm", "-fv", container], dockerTimeouts.rm] as const);
  try {
    await sousVerrouDeCycle(uid, () => callDocker(args, timeoutMs));
  } finally {
    if (action === "destroy") {
      forgetPreviewIp(uid);
      resetUserSandboxCache(uid);
    }
  }
  auditEvent({ userId: uid, username, action: `admin.sandbox.${action}`, details: { container: container } });
  return jsonReply(reply, { ok: true });
}

/** A container's account label names a sandbox folder only as one plain path component. */
function isFolderName(label: string): boolean {
  return label !== "" && label !== "." && label !== ".." && !label.includes("/");
}

/** Last activity in the `/work` of an account: mtime of the folder and of the logs of `.bg/` (links not followed); 0 when it cannot be read. */
function lastActivity(workDir: string): number {
  let latest: number;
  try {
    latest = statSync(workDir).mtimeMs / 1000;
  } catch (e) {
    warnUnlessAbsent("sandbox: reading the work folder date", e);
    latest = 0;
  }
  try {
    const bg = path.posix.join(workDir, ".bg");
    if (statSync(bg).isDirectory() && !lstatSync(bg).isSymbolicLink()) {
      for (const name of readdirSync(bg)) {
        try {
          latest = Math.max(latest, lstatSync(path.posix.join(bg, name)).mtimeMs / 1000);
        } catch (e) {
          warnUnlessAbsent("sandbox: reading a background job log date", e);
          continue;
        }
      }
    }
  } catch (e) {
    warnUnlessAbsent("sandbox: reading the background jobs folder", e);
  }
  return latest;
}

/** Stops the containers whose `/work` has been idle for `idle_kill_hours` (no more stops after `budgetGc`); returns the names of the stopped ones. */
export async function stopIdleContainers(idleKillHours: number, now = Date.now() / 1000): Promise<string[]> {
  if (which("docker") === null) return [];
  const threshold = idleKillHours * 3600;
  if (threshold <= 0) return [];
  const r = await callDocker(["ps", ...labelFilter("user_id"), "--format", "{{.Names}}"], dockerTimeouts.ps);
  if (r.timedOut || r.code !== 0) return [];
  const stopped: string[] = [];
  const deadline = Date.now() + dockerTimeouts.budgetGc;
  for (const rawName of textLines(strictUtf8.decode(r.output))) {
    if (Date.now() >= deadline) break;
    const name = rawName.trim();
    if (!name) continue;
    const r2 = await callDocker(["inspect", "--format", labelTpl("username"), name], dockerTimeouts.inspect);
    if (r2.timedOut || r2.code !== 0) continue;
    const account = strictUtf8.decode(r2.output).trim();
    const latest = isFolderName(account)
      ? lastActivity(path.posix.join(config.SANDBOX_DIR, account, "work"))
      : 0;
    if (now - latest > threshold) {
      await callDocker(["stop", "-t", "5", name], dockerTimeouts.stop);
      stopped.push(name);
      log.info(`[sandbox-gc] container stoppé (idle ${Math.trunc(now - latest)}s) : ${name}`);
    }
  }
  return stopped;
}

async function collectIdle(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const hours = parseParams(request, { query: { idle_kill_hours: numberParam() } }).query.idle_kill_hours;
  return jsonReply(reply, { stopped: await stopIdleContainers(hours) });
}

export function consoleRoutes(): DefinitionRoute[] {
  const route = (
    method: "GET" | "POST",
    url: string,
    handle: DefinitionRoute["traiter"],
  ): DefinitionRoute => ({
    methode: method,
    chemin: url,
    processus: ["toolhost"],
    acces: "enveloppe",
    traiter: handle,
  });
  return [
    route("GET", "/api/internal/sandboxes/health", healthCheck),
    route("GET", "/api/internal/sandboxes/running", runningContainers),
    route("GET", "/api/internal/sandboxes/containers", listContainers),
    route("POST", "/api/internal/sandboxes/stop", (q, r) => actOnSandbox(q, r, "stop")),
    route("POST", "/api/internal/sandboxes/destroy", (q, r) => actOnSandbox(q, r, "destroy")),
    route("POST", "/api/internal/sandboxes/gc", collectIdle),
  ];
}
