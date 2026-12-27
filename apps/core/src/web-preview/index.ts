// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/index.ts — editor web preview (main only): address of the preview, ticket route, and its listener with the process. */
import type { Server } from "node:http";

import { metaSession, revaliderFlux } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { config, configFile, httpsEnabled, httpsPorts, sessionCookieAttrs } from "@elpis/config";
import { webPreviewBodySchema } from "@elpis/contracts";
import { parseBody } from "@elpis/http";
import { LANGUAGE_COOKIE } from "@elpis/i18n";
import { chargerConfigBac } from "@elpis/sandbox/shared";
import type { FastifyRequest } from "fastify";

import { requestAccountId } from "../accounts/routes";
import { memoKey } from "../core-module";
import type { CoreContext, CoreModule } from "../core-module";
import { hoteParDefaut } from "../ecoute";
import { COOKIE_LIAISON } from "../identity/oidc/flux";
import { AUCUN_HOTE, entetesRelais, identiteRelais, sandboxHostFor } from "../relay";
import { Grants } from "./grants";
import type { PageNetwork } from "./headers";
import { previewOrigin, requestOrigin } from "./origin";
import { CLAIM_PATH, createPreviewServer } from "./server";

const LISTEN_PORT = 8003;
const NO_NETWORK: PageNetwork = { mode: "none", ips: [], domains: [], ports: [] };

interface WebPreview {
  readonly grants: Grants;
  server: Server | null;
}

const PREVIEW = memoKey<WebPreview>("web-preview");
const previewOf = (ctx: CoreContext): WebPreview =>
  ctx.memo(PREVIEW, () => ({ grants: new Grants(), server: null }));

/** Network profile applied to the account's sandbox; an unknown one counts as no network. */
async function networkOf(uid: number): Promise<PageNetwork> {
  const id = (await identiteRelais(uid)).network_profile_id;
  return chargerConfigBac().network_profiles.find((p) => p.id === id) ?? NO_NETWORK;
}

function listenPort(): number {
  const port = Number(process.env["PREVIEW_PORT"] ?? LISTEN_PORT);
  if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  throw new Error("PREVIEW_PORT: expected a port number");
}

/** Origin of the preview for the page that asks. */
export function previewOriginFor(req: FastifyRequest): string {
  return previewOrigin(requestOrigin(req), {
    url: configFile().security.preview_url,
    https: httpsEnabled(),
    httpsPort: httpsPorts().preview,
    directPort: listenPort(),
  });
}

async function start(ctx: CoreContext): Promise<void> {
  const preview = previewOf(ctx);
  const server = createPreviewServer({
    grants: preview.grants,
    host: async (uid) => {
      const host = await sandboxHostFor(uid);
      if (host === null || !host.token) throw new Error(AUCUN_HOTE);
      return { url: host.url, headers: await entetesRelais(host, uid) };
    },
    network: networkOf,
    isReserved: (name) =>
      name === sessionCookieAttrs().cookie_name || name === COOKIE_LIAISON || name === LANGUAGE_COOKIE,
  });
  const host = hoteParDefaut(config.CONFIG_JSON_PATH, ctx.journal);
  // A port already taken leaves the application without its preview, not without itself.
  await new Promise<void>((done) => {
    server.once("error", (e) => {
      ctx.journal.error(`[preview] not listening on ${host}:${listenPort()}: ${e.message}`);
      done();
    });
    server.listen(listenPort(), host, () => {
      preview.server = server;
      ctx.journal.info(`[preview] listening on ${host}:${listenPort()}`);
      done();
    });
  });
}

export const module: CoreModule = {
  name: "web-preview",
  modes: ["main"],
  wire: {
    relay: (ctx) => {
      ctx.cycle.auDemarrage("web preview", () => start(ctx));
      ctx.cycle.signalArret.addEventListener("abort", () => previewOf(ctx).grants.close(), { once: true });
      ctx.cycle.alArret("web preview", () => {
        previewOf(ctx).server?.close();
        previewOf(ctx).server?.closeAllConnections();
      });
    },
  },
  routes: (ctx) => ({
    nom: "web-preview",
    routes: [
      {
        methode: "POST",
        chemin: "/api/web-preview/open",
        processus: ["main"],
        acces: "session",
        traiter: async (req, reply) => {
          const { port } = parseBody(req, webPreviewBodySchema);
          const preview = previewOf(ctx);
          if (preview.server === null)
            throw new HttpError(503, "The web preview is not running on this server.");
          const uid = requestAccountId(req);
          const embedder = requestOrigin(req);
          const origin = previewOriginFor(req);
          // On Elpis's own origin the page would act as the account.
          if (!embedder || !origin || origin === embedder)
            throw new HttpError(
              503,
              "The address of the web preview is not usable: check security.preview_url.",
            );
          const loginTs = req.session.get("_login_ts");
          const sid = req.session.get("_sid");
          const meta = metaSession(req.session);
          const isLive = (): Promise<boolean> => revaliderFlux(ctx.auth, uid, loginTs, sid, meta);
          const ticket = preview.grants.ticket({ uid, port, origin, embedder, isLive });
          void reply.header("cache-control", "no-store");
          return {
            origin,
            claim: origin + CLAIM_PATH,
            ticket,
            restricted: (await networkOf(uid)).mode !== "bridge",
          };
        },
      },
    ],
  }),
};
