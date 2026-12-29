// SPDX-License-Identifier: MIT
/** apps/core/src/audit-log/auditer.ts — security log of a request: account and IP address of the client (X-Forwarded-For read from right to left, trusted front ends skipped), repeated refusals counted by source and route, reads by an administrator counted apart. */
import { ipDuClient } from "@elpis/auth";
import type { MotifRefus } from "@elpis/auth";
import { auditEvent, auditLecture, auditRafale, boundedText } from "@elpis/security";
import type { AuditOutcome } from "@elpis/security";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { maskPreviewTokens } from "../events";

const NO_ROUTE = "(no route)";
/** Its replies are those of the person's own application, not refusals of Elpis. */
const VIEWS = "/webview/";
const reported = new WeakSet<FastifyRequest>();

/** IP address of the client (`ipDuClient`, front ends of `ACCESS_LOG_TRUSTED_PROXIES`): `req.ip` and each entry of X-Forwarded-For checked, never a value taken as it is. */
export function ipDeRequete(req: FastifyRequest): string {
  return ipDuClient(req);
}

/** Who makes the request, for the security log: account of the session and IP address of the client. */
export const requestActor = (req: FastifyRequest) => ({
  userId: req.utilisateur?.id ?? null,
  username: req.utilisateur?.username ?? null,
  ip: ipDeRequete(req),
});

interface RequestAuditOptions {
  issue?: AuditOutcome;
  /** Account to write when the request does not carry it yet (login, logout). */
  userId?: number | null;
  username?: string | null;
}

/** One line of the security log for the request: account of the session (or the one given) and IP address of the client. */
export function auditerRequete(
  req: FastifyRequest,
  action: string,
  details: Record<string, unknown> = {},
  o: RequestAuditOptions = {},
): void {
  auditEvent({
    userId: o.userId !== undefined ? o.userId : (req.utilisateur?.id ?? null),
    username: o.username !== undefined ? o.username : (req.utilisateur?.username ?? null),
    action,
    details,
    ip: ipDeRequete(req),
    ...(o.issue ? { outcome: o.issue } : {}),
  });
}

/** The log read by an administrator (search, page after page): the first read at once, the next ones with the same `key` counted by minute, outside the quotas of refusals. */
export function auditerLecture(
  req: FastifyRequest,
  action: string,
  key: string,
  details: Record<string, unknown> = {},
): void {
  const ip = ipDeRequete(req);
  const uid = req.utilisateur?.id ?? null;
  auditLecture(`${ip}|${uid ?? "-"}|${key}`, {
    userId: uid,
    username: req.utilisateur?.username ?? null,
    action,
    ip,
    details,
  });
}

/** A refusal that may come in bursts: the first at once, the next ones summed up by minute (by action, IP address, account, method and route). */
export function auditerRefus(
  req: FastifyRequest,
  action: string,
  details: Record<string, unknown> = {},
): void {
  const ip = ipDeRequete(req);
  const pattern = (req.routeOptions as { url?: string } | undefined)?.url;
  const route = pattern ?? NO_ROUTE;
  const uid = req.utilisateur?.id ?? null;
  const path = maskPreviewTokens(req.url.split("?")[0] ?? "");
  reported.add(req);
  auditRafale(`${ip}|${uid ?? "-"}|${req.method}|${route}`, {
    userId: uid,
    username: req.utilisateur?.username ?? null,
    action,
    outcome: "failure",
    ip,
    details: {
      method: req.method,
      route,
      ...(pattern === undefined ? { path: boundedText(path, 200) } : {}),
      ...details,
    },
  });
}

/** Any 403 answered without a refusal already reported (checks made by the handlers): `auth.forbidden`, counted as the other refusals. */
export function installerRefusGeneriques(app: FastifyInstance): void {
  app.addHook("onResponse", async (req, rep) => {
    if (rep.statusCode !== 403 || reported.has(req) || req.url.startsWith(VIEWS)) return;
    auditerRefus(req, "auth.forbidden", { status: 403 });
  });
}

/** `DependancesAuth.signalerRefus` of the core: `auth.csrf.denied`, `auth.role.denied`, `auth.loopback.denied`, `auth.internal.denied`, `auth.service.denied`. */
export function signalerRefusAuth(
  req: FastifyRequest,
  motif: MotifRefus,
  details: Record<string, unknown>,
): void {
  auditerRefus(req, `auth.${motif}.denied`, details);
}
