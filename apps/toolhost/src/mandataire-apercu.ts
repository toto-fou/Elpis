// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mandataire-apercu.ts — aperçu d'un serveur lancé dans le conteneur du compte (routes_lifecycle.py `_preview_proxy`) : `/api/sandbox/preview/{port}/…` et `/api/sandbox/pvs/{token}/{port}/…`. */
import path from "node:path";
import { Readable } from "node:stream";

import type { IpConteneurApercu } from "@elpis/sandbox";

import { HttpError } from "@elpis/common";
import { config } from "@elpis/config";
import {
  cheminDecode,
  corpsLu,
  decouperCible,
  installerCorpsBorne,
  intParam,
  parseInput,
  premierEntete,
} from "@elpis/http";
import type { Translate } from "@elpis/i18n";
import { createServerTranslator } from "@elpis/i18n/server";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Client } from "undici";
import type { Dispatcher } from "undici";
import { z } from "zod";

import { exigerJetonCanonique } from "./apercu-fichiers";
import type { Famille } from "./app";
import type { Journal } from "./journal";

interface ContexteMandataire {
  readonly journal: Journal;
  readonly ipConteneur: IpConteneurApercu;
}

const CHEMIN_PREVIEW = "/api/sandbox/preview/:port/*";
const CHEMIN_PVS = "/api/sandbox/pvs/:token/:port/*";
// `{x}` = `[^/]+`, `{path:path}` = `.*` without DOTALL, `$` accepted before a final newline.
const MOTIF_PREVIEW = /^\/api\/sandbox\/preview\/([^/]+)\/([^\n]*)\n?$/u;
const MOTIF_PVS = /^\/api\/sandbox\/pvs\/([^/]+)\/([^/]+)\/([^\n]*)\n?$/u;

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "content-length",
]);
// Act at network level on the app's real origin, out of reach of `CSP: sandbox` (session fixation…); the last five are extra hardening.
const RETIRES_DE_LA_REPONSE = new Set([
  "set-cookie",
  "set-cookie2",
  "clear-site-data",
  "strict-transport-security",
  "public-key-pins",
  "content-security-policy",
  "content-security-policy-report-only",
  "report-to",
  "reporting-endpoints",
  "access-control-allow-origin",
  "access-control-allow-credentials",
  "service-worker-allowed",
  "alt-svc",
  "accept-ch",
  "critical-ch",
  "set-login",
  "nel",
]);
const TRANSMIS = ["accept", "accept-language", "content-type", "range", "if-none-match", "if-modified-since"];
export const CORPS_MAX = 10 * 1024 * 1024;
// Characters left as is when quoting a path or query (unreserved plus path/query-safe, `%` included).
const A_CODER_CHEMIN = /[^\x21\x24-\x3b\x3d\x40-\x5f\x61-\x7a\x7c\x7e]/gu;
const A_CODER_REQUETE = /[^\x21\x24-\x3b\x3d\x3f-\x7e]/gu;

interface Segments {
  readonly jeton: string | null;
  readonly port: number;
  readonly chemin: string;
}

interface Demande extends Segments {
  readonly uid: number;
  readonly ip: string | null;
}

const demandes = new WeakMap<FastifyRequest, Promise<Demande>>();

function encoder(texte: string, motif: RegExp): string {
  return texte.replace(motif, (c) =>
    [...Buffer.from(c, "utf8")].map((o) => `%${o.toString(16).toUpperCase().padStart(2, "0")}`).join(""),
  );
}

/** Path segments `.` and `..` removed. */
function sansPoints(chemin: string): string {
  const parties = chemin.split("/");
  if (!parties.includes(".") && !parties.includes("..")) return chemin;
  const sortie: string[] = [];
  for (const p of parties) {
    if (p === "..") {
      if (sortie.length > 0 && !(sortie.length === 1 && sortie[0] === "")) sortie.pop();
    } else if (p !== ".") sortie.push(p);
  }
  return sortie.join("/");
}

/** Target sent upstream for `http://ip:port/{path}?{query}` (`?` and `#` of the decoded path included); control character: invalid URL (500). */
export function cibleAmont(chemin: string, requete: string): string {
  const url = `/${chemin}${requete ? `?${requete}` : ""}`;
  const controle = /(?=\p{ASCII})\p{Cc}/u.exec(url);
  if (controle) {
    const point = (controle[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    throw new Error(`Invalid non-printable ASCII character in URL: U+${point}`);
  }
  const m = /^([^?#]*)(?:\?([^#]*))?/u.exec(url) as RegExpExecArray;
  const p = encoder(sansPoints(m[1] ?? ""), A_CODER_CHEMIN) || "/";
  return m[2] === undefined ? p : `${p}?${encoder(m[2], A_CODER_REQUETE)}`;
}

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });

/** Request query: URL rebuilt from the decoded path (a decoded `?` opens the query) then split (tabs and newlines removed, fragment cut). */
export function requeteStarlette(cheminDecode: string, brute: string): string {
  const requete = UTF8_STRICT.decode(Buffer.from(brute, "latin1"));
  const url = `${cheminDecode}${requete ? `?${requete}` : ""}`.replace(/[\t\r\n]/gu, "");
  const avant = url.split("#", 1)[0] ?? "";
  const i = avant.indexOf("?");
  return i < 0 ? "" : avant.slice(i + 1);
}

/** Port segment of a preview path: ASCII digits, a safe integer (422 otherwise). */
const portSchema = z.object({ port: intParam() });

/** Segments of the decoded path: an integer port (422), then a pvs token in the form main issues (403). */
function segments(requete: FastifyRequest): Segments {
  const decode = cheminDecode(requete);
  const pvs = MOTIF_PVS.exec(decode);
  const m = pvs ?? MOTIF_PREVIEW.exec(decode);
  if (m === null) throw new HttpError(404, "Not Found");
  const { port } = parseInput("path", portSchema, { port: pvs ? pvs[2] : m[1] });
  if (pvs) exigerJetonCanonique(pvs[1] ?? "");
  return {
    jeton: pvs ? (pvs[1] ?? "") : null,
    port,
    chemin: (pvs ? pvs[3] : m[2]) ?? "",
  };
}

async function resoudre(ctx: ContexteMandataire, requete: FastifyRequest): Promise<Demande> {
  const s = segments(requete);
  if (!(s.port >= 1 && s.port <= 65535)) throw new HttpError(400, "Invalid port");
  const uid = Math.trunc(requete.identite?.user_id ?? 0);
  return { ...s, uid, ip: await ctx.ipConteneur.ip(uid, requete.identite?.username ?? `user_${uid}`) };
}

/** Port, account and IP resolved once, before the body is read (422, 400, 409 come before 413). */
function demande(ctx: ContexteMandataire, requete: FastifyRequest): Promise<Demande> {
  let d = demandes.get(requete);
  if (d === undefined) {
    d = resoudre(ctx, requete);
    demandes.set(requete, d);
  }
  return d;
}

let translator: ((code: string) => Translate) | undefined;

/** `t` of the interface's language, sent by the relay and kept from the previewed server. */
function texts(requete: FastifyRequest): Translate {
  translator ??= createServerTranslator(path.join(config.PROJECT_ROOT, "packages", "i18n", "locales"), [
    "pages",
  ]);
  return translator(premierEntete(requete, "x-elpis-language") ?? "");
}

/** Short page, never cached; both texts are plain text. */
function page(
  reponse: FastifyReply,
  statut: number,
  titre: string,
  detail: string,
  cors: Record<string, string>,
): FastifyReply {
  return reponse
    .code(statut)
    .headers({ "cache-control": "no-store", ...cors })
    .type("text/html; charset=utf-8")
    .send(
      "<!doctype html><meta charset='utf-8'>" +
        '<body style="margin:0;display:flex;align-items:center;justify-content:center;' +
        "min-height:100vh;background:#f8fafc;color:#334155;" +
        'font:14px/1.6 system-ui,sans-serif">' +
        "<div style='max-width:420px;padding:24px;text-align:center'>" +
        `<div style='font-weight:600;margin-bottom:6px'>${titre}</div>` +
        `<div style='font-size:12.5px;color:#64748b'>${detail}</div>` +
        "</div></body>",
    );
}

/** Upstream headers relayed (duplicates joined), Location brought under the prefix, opaque origin imposed. */
function entetesRelayes(
  amont: Dispatcher.ResponseData["headers"],
  base: string,
  prefixe: string,
): Record<string, string> {
  const sortie: Record<string, string> = {};
  for (const [nom, brute] of Object.entries(amont)) {
    if (brute === undefined || HOP_BY_HOP.has(nom) || RETIRES_DE_LA_REPONSE.has(nom)) continue;
    let v = Array.isArray(brute) ? brute.join(", ") : brute;
    if (nom === "location") {
      if (v.startsWith(base)) v = prefixe + v.slice(base.length);
      else if (v.startsWith("/")) v = prefixe + v;
    }
    sortie[nom] = v;
  }
  sortie["content-security-policy"] = "sandbox allow-scripts allow-forms";
  sortie["x-content-type-options"] = "nosniff";
  sortie["cache-control"] = "no-store";
  sortie["x-robots-tag"] = "noindex";
  if ((sortie["content-type"] ?? "").includes("text/event-stream")) sortie["x-accel-buffering"] = "no";
  return sortie;
}

/** Corps de l'amont ; coupé en route (serveur arrêté, OOM…), le flux se termine proprement et la cause est journalisée. */
async function* relayer(corps: Readable, port: number, journal: Journal): AsyncGenerator<Buffer> {
  try {
    for await (const morceau of corps) yield morceau as Buffer;
  } catch (e) {
    journal.info(
      `[sandbox-preview] upstream stream interrupted (port ${port}): ${JSON.stringify(String(e))}`,
    );
  }
}

/** Request relayed to the container's server; non-ASCII header refused (500), upstream unreachable: IP forgotten (the container may have changed address) and 502 page; status Fastify refuses (outside 100-599): stream and client closed, 500. */
async function mandater(
  ctx: ContexteMandataire,
  requete: FastifyRequest,
  reponse: FastifyReply,
  d: Demande,
): Promise<FastifyReply> {
  const cors: Record<string, string> = d.jeton === null ? {} : { "access-control-allow-origin": "*" };
  if (!d.ip)
    return page(
      reponse,
      409,
      texts(requete)("pages:preview.unreachable.title"),
      texts(requete)("pages:preview.unreachable.text"),
      cors,
    );
  const prefixe =
    d.jeton === null ? `/api/sandbox/preview/${d.port}` : `/api/sandbox/pvs/${d.jeton}/${d.port}`;
  const base = `http://${d.ip}:${d.port}`;
  const transmis: Record<string, string> = { accept: "*/*", "accept-encoding": "gzip, deflate" };
  for (const nom of TRANSMIS) {
    const v = premierEntete(requete, nom);
    if (v) transmis[nom] = v;
  }
  const corps = requete.method === "POST" ? corpsLu(requete) : undefined;
  const brute = decouperCible(requete.originalUrl).requete;
  const cible = cibleAmont(d.chemin, requeteStarlette(cheminDecode(requete), brute));
  if (Object.values(transmis).some((v) => /\P{ASCII}/u.test(v))) throw new Error("header value is not ASCII");
  const client = new Client(base, { connect: { timeout: 3_000 }, headersTimeout: 30_000, bodyTimeout: 0 });
  let amont: Dispatcher.ResponseData;
  try {
    amont = await client.request({
      path: cible,
      method: requete.method as Dispatcher.HttpMethod,
      headers: transmis,
      ...(corps !== undefined ? { body: corps } : {}),
    });
  } catch (e) {
    void client.destroy();
    if ((e as { code?: unknown }).code === "UND_ERR_INVALID_ARG") throw e;
    ctx.ipConteneur.oublier(d.uid);
    return page(
      reponse,
      502,
      texts(requete)("pages:preview.no_server.title", { port: d.port }),
      texts(requete)("pages:preview.no_server.text"),
      cors,
    );
  }
  const flux = Readable.from(relayer(amont.body, d.port, ctx.journal), { objectMode: false });
  flux.once("close", () => {
    amont.body.on("error", () => undefined).destroy();
    void client.destroy();
  });
  try {
    return reponse
      .code(amont.statusCode)
      .headers({ ...entetesRelayes(amont.headers, base, prefixe), ...cors })
      .send(flux);
  } catch (e) {
    flux.destroy();
    throw e;
  }
}

async function traiter(
  ctx: ContexteMandataire,
  requete: FastifyRequest,
  reponse: FastifyReply,
): Promise<FastifyReply> {
  if (requete.method === "OPTIONS") {
    segments(requete);
    return reponse
      .code(204)
      .headers({
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD, POST",
        "access-control-allow-headers": (
          premierEntete(requete, "access-control-request-headers") ?? "content-type"
        ).slice(0, 500),
        "access-control-max-age": "600",
      })
      .send();
  }
  return mandater(ctx, requete, reponse, await demande(ctx, requete));
}

export function creerFamilleMandataireApercu(ctx: ContexteMandataire): Famille {
  return {
    nom: "mandataire-apercu",
    contexte: (app) =>
      installerCorpsBorne(app, (req) => {
        if (req.method === "OPTIONS") return { limite: 0, avant: () => false };
        if (req.method !== "POST") return null;
        return {
          limite: CORPS_MAX,
          message: "Request body too large",
          avant: async () => (await demande(ctx, req)).ip !== null,
        };
      }),
    routes: [
      {
        methode: ["GET", "HEAD", "POST"],
        chemin: CHEMIN_PREVIEW,
        processus: ["toolhost"],
        acces: "enveloppe",
        traiter: (req, rep) => traiter(ctx, req, rep),
      },
      {
        methode: ["GET", "HEAD", "POST", "OPTIONS"],
        chemin: CHEMIN_PVS,
        processus: ["toolhost"],
        acces: "enveloppe",
        traiter: (req, rep) => traiter(ctx, req, rep),
      },
    ],
  };
}
