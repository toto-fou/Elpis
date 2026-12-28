// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/index.ts — editor web preview (main only): the page around a view, and the views themselves, on Elpis's own address. */
import { join } from "node:path";

import { estInterSite, exigerUtilisateur, metaSession, revaliderFlux } from "@elpis/auth";
import { HttpError, warnThrottled } from "@elpis/common";
import { config } from "@elpis/config";
import { intParam, parseParams, textParam } from "@elpis/http";
import { chargerConfigBac, profilParId } from "@elpis/sandbox/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { requestAccountId } from "../accounts/routes";
import { memoKey } from "../core-module";
import type { CoreContext, CoreModule } from "../core-module";
import { currentLanguage } from "../language";
import { AUCUN_HOTE, entetesRelais, identiteRelais, sandboxHostFor } from "../relay";
import { escapeHtml } from "../web/html";
import { Pages } from "../web/pages";
import { frontEndNames } from "./headers";
import type { PageNetwork } from "./headers";
import { expired, noticePage, NOTICE_POLICY, wrapperPolicy } from "./page";
import { createRelay, FRAMES, readViewPath, WEB_VIEW } from "./relay";
import type { Relay } from "./relay";
import { Views } from "./views";
import type { Asker } from "./views";

const SWEEP_MS = 30_000;
/** Everything Elpis itself shows in a frame. */
const FRAMED = /^\/(?:webview|apercu-code|api\/sandbox\/(?:pv\/|office\/pdf\/)[^?]*)(?:\?|$)/u;

interface WebPreview {
  readonly views: Views;
  readonly pages: Pages;
  readonly relay: Relay;
}

/** Network profile applied to the account's sandbox; an unknown one counts as no network. */
async function readNetwork(uid: number): Promise<PageNetwork> {
  return profilParId(chargerConfigBac(), (await identiteRelais(uid)).network_profile_id);
}

function create(): WebPreview {
  const views = new Views();
  const pages = new Pages(join(config.PROJECT_ROOT, "apps", "frontend"), config.BUILD_ID);
  const relay = createRelay({
    views,
    host: async (uid) => {
      const host = await sandboxHostFor(uid);
      if (host === null || !host.token) throw new Error(AUCUN_HOTE);
      return { url: host.url, headers: await entetesRelais(host, uid) };
    },
    network: readNetwork,
    script: () => pages.code("webview-page"),
  });
  return { views, pages, relay };
}

const PREVIEW = memoKey<WebPreview>("web-preview");
const previewOf = (ctx: CoreContext): WebPreview => ctx.memo(PREVIEW, create);

const sessionId = (req: FastifyRequest): string => String(req.session.get("_sid") ?? "");

/** Account and session a request carries, trusted for nothing more than turning away somebody else. */
function askerOf(req: FastifyRequest): Asker | null {
  const uid = req.session.get("user_id");
  return typeof uid === "number" ? { uid, session: sessionId(req) } : null;
}

/** The frame around a view asks for it every minute with the session: a session refused, even for its idle time, ends the view. */
async function checkSession(ctx: CoreContext, req: FastifyRequest, id: string): Promise<void> {
  try {
    await exigerUtilisateur(req, ctx.auth);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    previewOf(ctx).views.end(id);
  }
}

/** Requests to a view are answered here; elsewhere, only what Elpis shows in a frame may be asked for by one. */
function answerViews(ctx: CoreContext, app: FastifyInstance): void {
  const { relay } = previewOf(ctx);
  app.addHook("onRequest", async (req, reply) => {
    const path = readViewPath(req.originalUrl);
    if (path === null) {
      const dest = String(req.headers["sec-fetch-dest"]);
      if (dest !== "document" && FRAMES.has(dest) && !FRAMED.test(req.originalUrl))
        throw new HttpError(403, "This address is not shown in a frame.");
      return;
    }
    void reply.hijack();
    const o = { ...path, host: req.host, asker: askerOf(req) };
    const isCheck = path.path === "" && req.method === "HEAD" && o.asker !== null;
    try {
      if (isCheck) await checkSession(ctx, req, path.id);
      await (req.ws ? relay.upgrade(req.raw, o) : relay.answer(req.raw, reply.raw, o));
    } catch (e) {
      warnThrottled("[preview] request refused", e);
      req.raw.socket.destroy();
    }
  });
}

/** Opened by the editor or by the person, never by another site: its address says which server and which page. */
async function showWrapper(
  ctx: CoreContext,
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  if (estInterSite(req.headers, req.host)) throw new HttpError(403, "Opened from another site.");
  const { port, path } = parseParams(req, {
    query: { port: intParam({ min: 1, max: 65_535 }), path: textParam().default("/") },
  }).query;
  const { views, pages } = previewOf(ctx);
  const uid = requestAccountId(req);
  const session = sessionId(req);
  const loginTs = req.session.get("_login_ts");
  const meta = metaSession(req.session);
  const id = views.open({
    uid,
    session,
    port,
    language: currentLanguage(),
    frontEnd: frontEndNames(req.headers),
    isLive: () => revaliderFlux(ctx.auth, uid, loginTs, session, meta),
  });
  const base = `${WEB_VIEW}/${id}`;
  const isRestricted = (await readNetwork(uid)).mode !== "bridge";
  const view = JSON.stringify({
    base,
    port,
    path: path.startsWith("/") ? path : "/",
    account: uid,
    isRestricted,
  });
  return reply
    .type("text/html; charset=utf-8")
    .headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy": wrapperPolicy({ host: req.host, base, port }),
    })
    .send(pages.rendre("webview.html", currentLanguage()).replace('"@view"', () => `"${escapeHtml(view)}"`));
}

export const module: CoreModule = {
  name: "web-preview",
  modes: ["main"],
  wire: {
    relay: (ctx) => {
      const { relay } = previewOf(ctx);
      let timer: NodeJS.Timeout | undefined;
      ctx.cycle.auDemarrage("web preview", () => {
        timer = setInterval(relay.sweep, SWEEP_MS).unref();
      });
      ctx.cycle.signalArret.addEventListener("abort", () => relay.close(), { once: true });
      ctx.cycle.alArret("web preview", () => clearInterval(timer));
    },
  },
  extensions: (ctx) => [(app) => answerViews(ctx, app)],
  routes: (ctx) => ({
    nom: "web-preview",
    contexte: (app) => {
      // Shown as a page, in the editor or alone in a tab.
      app.setErrorHandler((e, req, reply) => {
        if (!(e instanceof HttpError) || ![401, 403].includes(e.statusCode)) throw e;
        return reply
          .code(e.statusCode)
          .type("text/html; charset=utf-8")
          .headers({ "cache-control": "no-store", "content-security-policy": NOTICE_POLICY })
          .send(noticePage(...expired(req.headers.cookie)));
      });
    },
    routes: [
      {
        methode: "GET",
        chemin: WEB_VIEW,
        processus: ["main"],
        acces: "session",
        traiter: (req, reply) => showWrapper(ctx, req, reply),
      },
    ],
  }),
};
