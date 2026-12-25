// SPDX-License-Identifier: MIT
/** apps/core/src/routines/routes-webhooks.ts — public delivery of a routine webhook (scheduling/routes_webhooks.py): HMAC signature of the raw body or token, undifferentiated replies, filters, dedup, per-IP rate. */
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";

import { ErreurValidation, estDict, estErreurAnnulation, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { cleAdresse, compteSuspendu, ligneUtilisateur } from "@elpis/auth";
import { egauxEnTempsConstant } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { journal } from "../journal";
import {
  forgetWebhookDelivery,
  getRoutineInternal,
  getRoutineWebhookSecret,
  recordWebhookDelivery,
} from "./store";
import { routinesPolicy } from "./policy";
import type { Scheduler } from "./scheduler";
import { readWebhookFilter } from "./rows-schema";
import type { Routine } from "./rows-schema";
import { branchOf, BODY_MAX, RateLimiter, payloadRepository, eventSummary } from "./webhooks";
import type { Famille } from "../routes";
import { intParam, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";

interface WebhooksDeps {
  readonly base: Base;
  readonly scheduler: Scheduler;
}

const ROUTE_PATH = "/api/webhooks/routines/:routine_id";
const TOO_LARGE = { ok: false, error: "payload trop volumineux" };
const TOO_DEEP = { ok: false, error: "payload trop imbriqué" };
/** Nesting a delivered payload may have: no forge nests near it, and the summary could not quote a deeper one. */
const PAYLOAD_DEPTH_MAX = 1000;
const log = journal("webhooks");

/** Reply decided before the body is read (rate, size): written as is by the family's handler. */
class WebhookReply extends Error {
  readonly status: number;
  readonly body: Dict;

  constructor(status: number, body: Dict) {
    super(String(body["error"] ?? ""));
    this.status = status;
    this.body = body;
  }
}

/** A delivery read: routine id (`null` beyond 2^53: nonexistent, as outside SQLite's bounds) and the bytes received. */
interface Delivery {
  readonly id: number | null;
  readonly raw: Buffer;
}

/** First occurrence of the named request header, "" if absent. */
function header(req: FastifyRequest, name: string): string {
  const raw = req.raw.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2)
    if ((raw[i] ?? "").toLowerCase() === name) return raw[i + 1] ?? "";
  return "";
}

/** `request.client.host` under uvicorn: IPv4 mapped into IPv6 brought back to IPv4. */
function clientHost(req: FastifyRequest): string {
  const ip = req.ip;
  return ip.startsWith("::ffff:") && ip.includes(".") ? ip.slice(7) : ip;
}

/** Path id: an integer (422 otherwise), or `null` for decimal digits beyond 2^53 where no routine can exist, so the reply is the same 202 (no oracle). */
function pathId(req: FastifyRequest): number | null {
  const text = parseParams(req, { path: { routine_id: textParam() } }).path.routine_id;
  if (/^-?[0-9]+$/u.test(text) && !Number.isSafeInteger(Number(text))) return null;
  return parseParams(req, { path: { routine_id: intParam() } }).path.routine_id;
}

/** True when arrays or objects nest deeper than `max` levels (iterative, so any depth is measured). */
function deeperThan(root: unknown, max: number): boolean {
  const stack: [unknown, number][] = [[root, 1]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [v, depth] = top;
    if (v === null || typeof v !== "object") continue;
    if (depth > max) return true;
    const children: unknown[] = Array.isArray(v) ? v : Object.values(v);
    for (const child of children) stack.push([child, depth + 1]);
  }
  return false;
}

/** The delivered JSON object (bytes decoded with replacement); text that is not JSON, or not an object, is `{}`; `null` when it nests deeper than `PAYLOAD_DEPTH_MAX`. */
function readPayload(raw: Buffer): Dict | null {
  let v: unknown;
  try {
    v = JSON.parse(raw.toString("utf8"));
  } catch (e) {
    if (e instanceof SyntaxError) return {};
    throw e;
  }
  if (deeperThan(v, PAYLOAD_DEPTH_MAX)) return null;
  return estDict(v) ? v : {};
}

/** Reason the routine's filter refuses the delivery, `null` when it passes; a filter that cannot be read lets nothing through. */
function filterRefusal(r: Routine, event: string, payload: Dict): string | null {
  const flt = readWebhookFilter(r.webhook_filter);
  if (flt.eventsDeclared && !flt.events.includes(event)) return `event ${JSON.stringify(event)} hors filtre`;
  if (flt.branch === undefined || (flt.branch !== "" && branchOf(event, payload) !== flt.branch))
    return "branche hors filtre";
  if (flt.repo === undefined || (flt.repo !== "" && payloadRepository(payload).toLowerCase() !== flt.repo))
    return "dépôt hors filtre";
  return null;
}

/** Secret presented by HMAC signature (takes priority, it is authoritative) or by token; no value logged. */
function authenticate(req: FastifyRequest, secret: string, raw: Buffer): [boolean, string] {
  let sig = (
    header(req, "x-gitea-signature") ||
    header(req, "x-hub-signature-256") ||
    header(req, "x-webhook-signature")
  ).trim();
  if (sig.toLowerCase().startsWith("sha256=")) sig = sig.slice("sha256=".length);
  const fromQuery = parseParams(req, { query: { token: textParam().default("") } }).query.token;
  const token = (header(req, "x-webhook-token") || fromQuery).trim();
  const kind = sig ? "signature" : token ? "token" : "absent";
  if (sig) {
    const expected = createHmac("sha256", Buffer.from(secret, "utf8")).update(raw).digest("hex");
    return [
      egauxEnTempsConstant(Buffer.from(expected, "ascii"), Buffer.from(sig.toLowerCase(), "utf8")),
      kind,
    ];
  }
  if (token) return [egauxEnTempsConstant(Buffer.from(secret, "utf8"), Buffer.from(token, "utf8")), kind];
  return [false, kind];
}

/** Public route: webhooks turned off in the console, absent or disabled routine, no secret or a wrong secret all answer the same 202; a failure (500) is logged without the request (`?token=`). */
export function createWebhooksFamily(dep: WebhooksDeps): Famille {
  const { base, scheduler } = dep;
  const limiter = new RateLimiter();
  const deliveries = new WeakMap<FastifyRequest, Delivery>();
  const ok = (rep: FastifyReply, extra: Dict = {}): FastifyReply =>
    rep.code(202).send({ ok: true, ...extra });

  /** Before any read: path (422), rate (429), announced length (413); then bounded streamed read. */
  async function readDelivery(
    req: FastifyRequest,
    payload: AsyncIterable<unknown> | Iterable<unknown>,
  ): Promise<Delivery> {
    const id = pathId(req);
    if (limiter.isLimited(cleAdresse(clientHost(req))))
      throw new WebhookReply(429, { ok: false, error: "rate limited" });
    const announced = Number(req.headers["content-length"] ?? 0);
    if (announced > BODY_MAX) throw new WebhookReply(413, TOO_LARGE);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const m of payload) {
      const bytes = Buffer.isBuffer(m) ? m : Buffer.from(m as string);
      total += bytes.length;
      if (total > BODY_MAX) throw new WebhookReply(413, TOO_LARGE);
      chunks.push(bytes);
    }
    const delivery = { id, raw: Buffer.concat(chunks) };
    deliveries.set(req, delivery);
    return delivery;
  }

  async function deliver(req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply> {
    const { id, raw } = deliveries.get(req) ?? (await readDelivery(req, []));
    if (id === null || !routinesPolicy().publicWebhooks) return ok(rep);
    const r = await getRoutineInternal(base, id);
    const secret = r ? await getRoutineWebhookSecret(base, id) : null;
    if (!r || !r.enabled || !r.webhook_enabled || !secret) return ok(rep);
    const ip = clientHost(req);
    const [authenticated, kind] = authenticate(req, secret, raw);
    if (!authenticated) {
      log.warn(`[webhooks] secret invalide routine=${id} ip=${ip} (${kind})`);
      return ok(rep);
    }
    if (compteSuspendu(await ligneUtilisateur(base, r.owner_user_id))) return ok(rep);
    let event = (
      header(req, "x-gitea-event") ||
      header(req, "x-github-event") ||
      header(req, "x-webhook-event")
    )
      .trim()
      .toLowerCase();
    const payload = readPayload(raw);
    if (payload === null) {
      log.warn(`[webhooks] payload nested too deep routine=${id} ip=${ip}`);
      return rep.code(400).send(TOO_DEEP);
    }
    const eventField = payload["event"];
    if (!event && typeof eventField === "string") event = eventField.trim().toLowerCase();
    const refusal = filterRefusal(r, event, payload);
    if (refusal !== null) return ok(rep, { filtered: true, reason: refusal });
    const deliveryId = (
      header(req, "x-gitea-delivery") ||
      header(req, "x-github-delivery") ||
      header(req, "x-webhook-delivery")
    ).trim();
    const context = eventSummary(event, payload);
    if (deliveryId && !(await recordWebhookDelivery(base, deliveryId, id)))
      return ok(rep, { duplicate: true });
    let runId: number | null;
    try {
      runId = await scheduler.launchRun(r, { trigger: "webhook", context });
    } catch (e) {
      if (estErreurAnnulation(e)) throw e;
      if (deliveryId) await forgetWebhookDelivery(base, deliveryId, id);
      const exc = e instanceof Error ? `${e.name}(${JSON.stringify(e.message)})` : String(e);
      log.warn(
        `[webhooks] routine=${id} : lancement échoué (${exc}) — dédup retirée, l'émetteur peut retenter`,
      );
      return rep.code(503).send({ ok: false, error: "lancement temporairement impossible, retentez" });
    }
    if (runId === null) return ok(rep, { skipped: true });
    log.info(`[webhooks] routine=${id} run=${runId} event=${event || "?"} ip=${ip}`);
    return ok(rep, { run_id: runId });
  }

  return {
    nom: "webhooks",
    contexte: (app) => {
      app.setErrorHandler((err, req, rep) => {
        if (err instanceof WebhookReply) return rep.code(err.status).send(err.body);
        const status = (err as { statusCode?: unknown } | null)?.statusCode;
        if (err instanceof HttpError || err instanceof ErreurValidation) throw err;
        if (typeof status === "number" && status >= 400 && status < 500) throw err;
        log.error({ err: err }, `500 sur ${req.method} ${req.url.split("?", 1)[0] ?? ""}`);
        return rep.code(500).type("text/plain; charset=utf-8").send("Internal Server Error");
      });
      app.addHook("preParsing", async (req, _rep, payload) => {
        if (req.routeOptions.url !== ROUTE_PATH) return payload;
        const { raw } = await readDelivery(req, payload);
        const stream = Readable.from([raw], { objectMode: false }) as Readable & {
          receivedEncodedLength?: number;
        };
        stream.receivedEncodedLength = raw.length;
        return stream;
      });
    },
    routes: [{ methode: "POST", chemin: ROUTE_PATH, processus: ["main"], acces: "public", traiter: deliver }],
  };
}

export const module: CoreModule = {
  name: "webhooks",
  routes: (ctx) => createWebhooksFamily({ base: ctx.base, scheduler: ctx.scheduler }),
};
