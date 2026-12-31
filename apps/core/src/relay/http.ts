// SPDX-License-Identifier: MIT
/** apps/core/src/relay/http.ts — streaming HTTP relay to the tool host (`_relay_http`): bodies never buffered, backpressure on both sides. */
import type { ServerResponse } from "node:http";

import type { FastifyReply, FastifyRequest } from "fastify";
import { request } from "undici";
import type { Dispatcher } from "undici";

import type { Journal } from "../journal";
import { ENREGISTRES_PAR_MAIN, entetesReponse, entetesRequete, urlAmont } from "./chemins";
import type { SandboxHost } from "./hotes";
import { announceNetworkProfile } from "../sandbox";
import { enregistrerChoixBac, entetesRelais } from "./identite";
import { corpsRelaye, decouperCible, entetesFlux } from "@elpis/http";
import { percentDecode } from "@elpis/common";

const MESSAGE_INJOIGNABLE =
  "The tool host is not responding. Check that it is running and that mcp.json points to it.";
const MESSAGE_INACHEVE = "The tool host did not finish responding.";
const METHODES_AVEC_CORPS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SESSION_EXPIREE_SSE = "data: [SESSION_EXPIRED]\n\n";

export interface ContexteHttp {
  readonly agent: Dispatcher;
  readonly journal: Journal;
  /** Long streams (SSE) in progress, ended cleanly when the process stops. */
  readonly flux: Set<() => void>;
  readonly arret?: AbortSignal | undefined;
  /** `SESSION_RECHECK_S`: period of session revalidation during a relayed SSE stream. */
  readonly revalidationMs: number;
}

/** Is the browser session still valid? (`undefined`: stream never revalidated, the case of a preview). */
export type Revalidation = (() => Promise<boolean>) | undefined;

/** A refusal of the relay: `{"detail": …}` as JSON. */
export function refuser(reponse: FastifyReply, statut: number, detail: string): FastifyReply {
  return reponse.code(statut).type("application/json; charset=utf-8").send(JSON.stringify({ detail }));
}

export function decrire(erreur: unknown): string {
  if (erreur instanceof Error) {
    const code = (erreur as { code?: unknown }).code;
    return `${erreur.name}${typeof code === "string" ? ` ${code}` : ""}: ${erreur.message}`;
  }
  return String(erreur);
}

/** Successful POST of `ENREGISTRES_PAR_MAIN`: response read in full, choice recorded by main (whether or not the browser has left) and applied by the host, then returned as is. */
async function rendreApresEnregistrement(
  reponse: FastifyReply,
  hote: SandboxHost,
  amont: Dispatcher.ResponseData,
  entetesAmont: Map<string, string[]>,
  uid: number,
  url: URL,
  ctx: ContexteHttp,
): Promise<unknown> {
  let corps: Buffer;
  try {
    corps = Buffer.from(await amont.body.arrayBuffer());
  } catch (e) {
    ctx.journal.warn(`upstream response interrupted (${url.href}): ${decrire(e)}`);
    if (!reponse.raw.destroyed) return refuser(reponse, 502, MESSAGE_INACHEVE);
    reponse.hijack();
    return undefined;
  } finally {
    amont.body.destroy();
  }
  if (!(entetesAmont.get("content-encoding") ?? []).join(", ")) {
    await enregistrerChoixBac(uid, corps, ctx.journal);
    await announceNetworkProfile(hote, uid);
  }
  if (reponse.raw.destroyed) {
    reponse.hijack();
    return undefined;
  }
  for (const [nom, valeurs] of entetesAmont)
    void reponse.header(nom, valeurs.length === 1 ? valeurs[0] : valeurs);
  reponse.hijack();
  reponse.raw.writeHead(200, entetesFlux(reponse));
  reponse.raw.end(corps);
  return undefined;
}

export function drainOuFermeture(flux: ServerResponse): Promise<void> {
  return new Promise((fin) => {
    const finir = (): void => {
      flux.off("drain", finir);
      flux.off("close", finir);
      fin();
    };
    flux.once("drain", finir);
    flux.once("close", finir);
  });
}

/** Relays the request (URL built from the raw path), then streams the response back; if the host cuts off, the response is cut without a final chunk. */
export async function relayerHttp(
  requete: FastifyRequest,
  reponse: FastifyReply,
  hote: SandboxHost,
  uid: number,
  ctx: ContexteHttp,
  apercu = false,
  revalider: Revalidation = undefined,
): Promise<unknown> {
  const { chemin, requete: query } = decouperCible(requete.originalUrl);
  const url = urlAmont(hote.url, chemin, query, apercu);
  if (url === null) return refuser(reponse, 400, "Path refused.");
  const entetes: Record<string, string> = {
    ...entetesRequete(requete.raw.rawHeaders),
    ...(await entetesRelais(hote, uid)),
  };
  if (requete.ip) entetes["x-forwarded-for"] = requete.ip;
  const brut = reponse.raw;
  const abandon = new AbortController();
  let enregistre = requete.method === "POST" && ENREGISTRES_PAR_MAIN.includes(percentDecode(chemin));
  const surFermeture = (): void => {
    if (!brut.writableFinished && !enregistre) abandon.abort();
  };
  brut.on("close", surFermeture);
  if (brut.destroyed) {
    brut.off("close", surFermeture);
    reponse.hijack();
    return undefined;
  }
  const corps = METHODES_AVEC_CORPS.has(requete.method) ? corpsRelaye(requete.raw) : null;
  let amont: Dispatcher.ResponseData;
  try {
    amont = await request(url, {
      dispatcher: ctx.agent,
      method: requete.method as Dispatcher.HttpMethod,
      headers: entetes,
      body: corps,
      signal: abandon.signal,
      responseHeaders: "raw",
    });
  } catch (e) {
    corps?.destroy();
    brut.off("close", surFermeture);
    if (abandon.signal.aborted || brut.destroyed) {
      reponse.hijack();
      return undefined;
    }
    ctx.journal.warn(`host ${hote.id} unreachable (${url.href}): ${decrire(e)}`);
    return refuser(reponse, 502, MESSAGE_INJOIGNABLE);
  }
  const entetesAmont = entetesReponse(amont.headers as unknown as string[]);
  if (enregistre && amont.statusCode === 200) {
    brut.off("close", surFermeture);
    return rendreApresEnregistrement(reponse, hote, amont, entetesAmont, uid, url, ctx).finally(() =>
      corps?.destroy(),
    );
  }
  enregistre = false;
  if (brut.destroyed) abandon.abort();
  for (const [nom, valeurs] of entetesAmont)
    void reponse.header(nom, valeurs.length === 1 ? valeurs[0] : valeurs);
  const evenements = (entetesAmont.get("content-type")?.[0] ?? "")
    .toLowerCase()
    .startsWith("text/event-stream");
  const revalidation = (entetesAmont.get("content-type") ?? []).join(", ").includes("text/event-stream")
    ? revalider
    : undefined;
  const terminal = percentDecode(chemin).startsWith("/api/terminal/");
  reponse.hijack();
  const finir = (): void => abandon.abort();
  if (evenements) {
    ctx.flux.add(finir);
    if (ctx.arret?.aborted) finir();
  }
  let coupe = false;
  let prochaine = performance.now() + ctx.revalidationMs;
  try {
    brut.writeHead(amont.statusCode, entetesFlux(reponse));
    brut.flushHeaders();
    for await (const morceau of amont.body) {
      if (brut.destroyed) break;
      if (!brut.write(morceau as Buffer)) await drainOuFermeture(brut);
      if (revalidation !== undefined && performance.now() >= prochaine) {
        prochaine = performance.now() + ctx.revalidationMs;
        if (!(await revalidation())) {
          if (terminal && !brut.destroyed) brut.write(SESSION_EXPIREE_SSE);
          break;
        }
      }
    }
  } catch (e) {
    coupe = !abandon.signal.aborted;
    if (coupe) ctx.journal.info(`upstream stream interrupted (${url.href}): ${decrire(e)}`);
  } finally {
    ctx.flux.delete(finir);
    brut.off("close", surFermeture);
    amont.body.destroy();
    corps?.destroy();
  }
  if (coupe) brut.destroy();
  else if (!brut.destroyed && !brut.writableEnded) brut.end();
  return undefined;
}
