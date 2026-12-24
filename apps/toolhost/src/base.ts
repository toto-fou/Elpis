// SPDX-License-Identifier: MIT
/** apps/toolhost/src/base.ts — the host's own routes (toolhost/app.py): open `/health`, `/manifest` and the history session opened by main at login. */
import { fixedText, stringifyExactInts } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { parseParams, textParam } from "@elpis/http";
import { hostStdioCommand, FAMILY_NAMES } from "@elpis/mcp";
import type { FastifyReply } from "fastify";

import type { Famille } from "./app";
import { publicDict } from "./config";
import type { ToolhostConfig } from "./config";
import { currentSession, startSession } from "./files";
import { endpointsView, exportMcpServers } from "./manifest";
import type { HostView } from "./manifest";
import type { ServiceNatif } from "./mcp/natives";
import { HTTP_MOUNT_PATH, SSE_MOUNT_PATH } from "./porte";

export const FILE_HISTORY_SESSION_PATH = "/internal/file-history/session";
/** Prefixes of the API relayed by main that this host serves (a subset of `RELAY_PREFIXES`). */
export const SERVED_PREFIXES: readonly string[] = [
  "/api/sandbox/",
  "/api/terminal/",
  "/ws/terminal",
  "/api/playwright/screenshot/",
  "/api/desktop/frame/",
];
const STARTED_AT = Date.now() / 1000;

/** A JSON reply: compact, non-ASCII as is, a bigint as its digits, NaN and ±Infinity as `null`; `application/json` without a charset (bytes: Fastify adds none). */
export function jsonReply(rep: FastifyReply, value: unknown): FastifyReply {
  return rep.header("content-type", "application/json").send(Buffer.from(stringifyExactInts(value), "utf-8"));
}

interface BaseContext {
  readonly tc: ToolhostConfig;
  readonly native?: ServiceNatif | null;
  readonly startedAt?: number;
}

/** Transports served by the native families, in configuration order. */
function servedTransports(ctx: BaseContext): string[] {
  const served = new Set(ctx.native?.transports() ?? []);
  return ctx.tc.transports.filter((t) => served.has(t));
}

/** Tools of the native families, in the canonical family order (that of a single server). */
function nativeTools(ctx: BaseContext): Map<string, string> {
  const source = ctx.native?.outils() ?? new Map<string, string>();
  const byTool = new Map<string, string>();
  for (const fam of FAMILY_NAMES)
    for (const [name, f] of source) if (f === fam && !byTool.has(name)) byTool.set(name, f);
  return byTool;
}

function liveFamilies(ctx: BaseContext): string[] {
  const alive = new Set(nativeTools(ctx).values());
  return FAMILY_NAMES.filter((f) => alive.has(f));
}

function hostView(ctx: BaseContext): HostView {
  return {
    host: ctx.tc.host,
    port: ctx.tc.port,
    transports: servedTransports(ctx),
    transportsOf: (f) => (ctx.native?.sert(f) ? ctx.native.transports() : []),
    families: liveFamilies(ctx),
    stdio: (f) => hostStdioCommand([f]),
  };
}

/** Mount paths: `/mcp` always, `/sse` only if served. */
function mountPaths(ctx: BaseContext): { mcp_path: string; sse_path: string } {
  return {
    mcp_path: HTTP_MOUNT_PATH,
    sse_path: servedTransports(ctx).includes("sse") ? SSE_MOUNT_PATH : "",
  };
}

export function health(ctx: BaseContext, now = Date.now() / 1000): Dict {
  return {
    ok: true,
    service: "elpis-toolhost",
    uptime_s: Number(fixedText(now - (ctx.startedAt ?? STARTED_AT), 1)),
    families: liveFamilies(ctx),
    tools: nativeTools(ctx).size,
    ...mountPaths(ctx),
    transports: servedTransports(ctx),
    auth: Boolean(ctx.tc.token),
  };
}

/** Number of tools per family, in registration order. */
function countByFamily(ctx: BaseContext): Dict {
  const out: Dict = {};
  for (const fam of nativeTools(ctx).values()) out[fam] = ((out[fam] as number | undefined) ?? 0) + 1;
  return out;
}

export function buildManifest(ctx: BaseContext, transport: string, baseUrl: string): Dict {
  const v = hostView(ctx);
  return {
    ok: true,
    config: publicDict(ctx.tc),
    families: countByFamily(ctx),
    served_prefixes: [...SERVED_PREFIXES],
    ...mountPaths(ctx),
    transports: [...v.transports],
    endpoints: endpointsView(v, baseUrl),
    ...exportMcpServers(v, transport, baseUrl),
  };
}

export function createBaseFamily(ctx: BaseContext): Famille {
  return {
    nom: "socle",
    routes: [
      {
        methode: "GET",
        chemin: "/health",
        processus: ["toolhost"],
        acces: "public",
        traiter: (_req, rep) => jsonReply(rep, health(ctx)),
      },
      {
        methode: "GET",
        chemin: "/manifest",
        processus: ["toolhost"],
        acces: "enveloppe",
        traiter: (req, rep) => {
          const q = parseParams(req, {
            query: { transport: textParam().default("http"), base_url: textParam().default("") },
          }).query;
          return jsonReply(rep, buildManifest(ctx, q.transport, q.base_url));
        },
      },
      {
        methode: "POST",
        chemin: FILE_HISTORY_SESSION_PATH,
        processus: ["toolhost"],
        acces: "enveloppe",
        traiter: async (req, rep) => {
          const uid = Math.trunc(req.identite?.user_id ?? 0);
          const sid = await startSession(uid);
          return jsonReply(rep, { ok: (await currentSession(uid)) === sid, id: sid });
        },
      },
    ],
  };
}
