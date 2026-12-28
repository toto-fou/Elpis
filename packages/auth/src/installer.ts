// SPDX-License-Identifier: MIT
/** packages/auth/src/installer.ts — Fastify hooks: CSRF then session on entry, cookie reissued or cleared on exit. */
import { HttpError } from "@elpis/common";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { enteteCookie, enteteEffacement, lireSession, signerSession, valeurCookie } from "./cookie";
import { cheminSansCookie, estInterSite, METHODES_MUTANTES, PREFIXES_EXEMPTES_CSRF } from "./csrf";
import { maintenant, signalerRefus } from "./garde";
import type { DependancesAuth } from "./garde";
import { Session } from "./session";

function ajouterVary(reponse: FastifyReply): void {
  const avant = String(reponse.getHeader("vary") ?? "");
  const valeurs = avant
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (!valeurs.some((v) => v.toLowerCase() === "cookie"))
    void reponse.header("vary", [...valeurs, "Cookie"].join(", "));
}

/** Extension point of the core (`entetesFlux`) that replays `onSend` before a hijacked stream; created by the first to need it. */
const PREPARATIONS_FLUX = "preparationsFlux";

/** Browsers hold a `SameSite` cookie back from the requests of a foreign page, unless it leads the person here; Safari does not for the isolated page of a web preview. */
const isHeldBack = ({ headers }: FastifyRequest, sameSite: string): boolean =>
  sameSite !== "none" &&
  headers["sec-fetch-site"] === "cross-site" &&
  headers["sec-fetch-dest"] !== "document";

/** Sets the CSRF guard and the session (cookie attributes read once); before the routes are mounted. */
export function installerAuth(app: FastifyInstance, dep: DependancesAuth): void {
  const a = dep.attributsCookie();
  app.decorateRequest("session", null as unknown as Session);
  app.decorateRequest("sessionInitialeVide", true);

  app.addHook("onRequest", async (requete: FastifyRequest) => {
    if (!METHODES_MUTANTES.has(requete.method)) return;
    const url = requete.url.split("?")[0] ?? "";
    if (PREFIXES_EXEMPTES_CSRF.some((p) => url.startsWith(p))) return;
    if (!valeurCookie(requete.headers.cookie, a.cookie_name) && !cheminSansCookie(url)) return;
    if (estInterSite(requete.headers, requete.host)) {
      requete.log.warn(
        `[csrf] ${requete.method} ${url} refused, origin=${String(requete.headers.origin)} ` +
          `sec-fetch-site=${String(requete.headers["sec-fetch-site"])}`,
      );
      // Account aimed at, read from the signed cookie without the database: the request is refused anyway.
      const brut = valeurCookie(requete.headers.cookie, a.cookie_name);
      const uid =
        brut === undefined ? null : lireSession(brut, dep.secret(), a.max_age, maintenant(dep))?.["user_id"];
      if (typeof uid === "number" && Number.isSafeInteger(uid))
        requete.utilisateur = { id: uid, username: null };
      signalerRefus(dep, requete, "csrf", {
        origin: String(requete.headers.origin ?? "").slice(0, 200),
        sec_fetch_site: String(requete.headers["sec-fetch-site"] ?? "").slice(0, 40),
      });
      throw new HttpError(403, "Cross-site request refused.");
    }
  });

  app.addHook("onRequest", async (requete: FastifyRequest) => {
    const brut = isHeldBack(requete, a.same_site)
      ? undefined
      : valeurCookie(requete.headers.cookie, a.cookie_name);
    const donnees = brut === undefined ? null : lireSession(brut, dep.secret(), a.max_age, maintenant(dep));
    requete.session = new Session(donnees ?? {});
    requete.sessionInitialeVide = donnees === null;
  });

  const preparees = new WeakSet<FastifyRequest>();
  const preparer = (requete: FastifyRequest, reponse: FastifyReply): void => {
    const s = requete.session as Session | null;
    if (!s || preparees.has(requete)) return;
    preparees.add(requete);
    if (s.lue) ajouterVary(reponse);
    if (s.modifiee && !s.vide) {
      void reponse.header(
        "set-cookie",
        enteteCookie(a, signerSession(s.contenu(), dep.secret(), maintenant(dep))),
      );
    } else if (s.modifiee && !requete.sessionInitialeVide) {
      void reponse.header("set-cookie", enteteEffacement(a));
    }
  };
  app.addHook("onSend", async (requete: FastifyRequest, reponse: FastifyReply, charge: unknown) => {
    preparer(requete, reponse);
    return charge;
  });
  if (!app.hasDecorator(PREPARATIONS_FLUX)) app.decorate(PREPARATIONS_FLUX, [] as (typeof preparer)[]);
  app.getDecorator<(typeof preparer)[]>(PREPARATIONS_FLUX).push(preparer);
}
