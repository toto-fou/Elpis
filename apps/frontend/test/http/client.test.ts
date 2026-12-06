// SPDX-License-Identifier: MIT
/** apps/frontend/test/http/client.test.ts — `ApiResult` : statuts, décodage des erreurs, payload invalide, génération de session, aucun rejeu. */
import { schemaReponseMoi } from "@elpis/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import {
  decoderErreur,
  estAmbigu,
  messageEchec,
  messageErreur,
  valeurOuNull,
} from "../../src/platform/http/resultat";
import { abandon, COMPTE_A, COMPTE_B, faireClient, fetchManuel, json, texte } from "../aides";

const MOI = {
  logged_in: true,
  id: 1,
  username: "alice",
  is_admin: false,
  role: "user",
  avatar: null,
  password_managed: false,
};

function client(rep: Response | Error) {
  const session = new GestionnaireSession();
  session.ouvrir(COMPTE_A);
  const f = vi.fn((_u: string, _i?: RequestInit) =>
    rep instanceof Error ? Promise.reject(rep) : Promise.resolve(rep),
  );
  return { session, http: new ClientHttp(session, f), f };
}

describe("classement des réponses", () => {
  it("succès validé par le schéma, credentials same-origin", async () => {
    const { http, f } = client(json(MOI));
    const r = await http.requete("/api/me-lite", {}, { schema: schemaReponseMoi });
    expect(r).toMatchObject({ type: "ok", statut: 200, valeur: MOI });
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: "same-origin" });
  });

  it("payload invalide : forme inattendue ou JSON illisible, jamais accepté", async () => {
    const a = await client(json({ logged_in: "oui" })).http.requete("/x", {}, { schema: schemaReponseMoi });
    expect(a.type).toBe("invalide");
    const b = await client(texte("<html>", 200)).http.requete("/x", {}, { schema: schemaReponseMoi });
    expect(b).toMatchObject({ type: "invalide", raison: "JSON illisible" });
    expect(valeurOuNull(b)).toBeNull();
  });

  it("204 sans schéma : ok sans valeur", async () => {
    const r = await client(new Response(null, { status: 204 })).http.requete("/api/auth/check");
    expect(r).toMatchObject({ type: "ok", statut: 204, valeur: undefined });
  });

  it("401 : expiration, la session se ferme", async () => {
    const { http, session } = client(json({ detail: "not logged in" }, 401));
    expect(await http.requete("/x")).toEqual({ type: "expiration", statut: 401 });
    expect(session.etat).toMatchObject({ statut: "deconnecte", raison: "expiration" });
  });

  it("401 de la connexion (sans401) : refus de requête, session intacte", async () => {
    const { http, session } = client(json({ detail: "Identifiants invalides" }, 401));
    const r = await http.requete("/api/login-lite", { method: "POST" }, { sans401: true });
    expect(r).toMatchObject({ type: "requete", statut: 401, erreur: { detail: "Identifiants invalides" } });
    expect(session.etat.statut).toBe("connecte");
  });

  it("403 : refus, pas une expiration", async () => {
    const { http, session } = client(json({ detail: "Accès administrateur requis" }, 403));
    const r = await http.requete("/x");
    expect(r).toMatchObject({
      type: "refus",
      motDePasseAChanger: false,
      erreur: { detail: "Accès administrateur requis" },
    });
    expect(session.etat.statut).toBe("connecte");
    expect(messageErreur(r)).toBe("Accès administrateur requis");
  });

  it("403 must_change_password : la session passe en changement forcé", async () => {
    const { http, session } = client(json({ detail: "must_change_password" }, 403));
    expect(await http.requete("/x")).toMatchObject({ type: "refus", motDePasseAChanger: true });
    expect(session.etat.statut).toBe("mot_de_passe_a_changer");
  });

  it("409 conflit avec ses champs annexes", async () => {
    const r = await client(json({ detail: "modifié ailleurs", conflicts: ["a"] }, 409)).http.requete("/x");
    expect(r).toMatchObject({
      type: "conflit",
      erreur: { detail: "modifié ailleurs", brut: { conflicts: ["a"] } },
    });
  });

  it("500 en texte brut : erreur serveur sans détail décodé", async () => {
    const r = await client(texte("Internal Server Error", 500)).http.requete("/x");
    expect(r).toMatchObject({
      type: "serveur",
      statut: 500,
      erreur: { detail: null, brut: "Internal Server Error" },
    });
    expect(estAmbigu(r)).toBe(true);
    expect(messageErreur(r)).toBe(
      "Le serveur a rencontré un problème. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
  });

  it("panne réseau : ni expiration ni rejeu", async () => {
    const { http, session, f } = client(new TypeError("Failed to fetch"));
    const r = await http.requete("/api/chat/cancel", { method: "POST" });
    expect(r).toEqual({ type: "reseau", raison: "Failed to fetch" });
    expect(session.etat.statut).toBe("connecte");
    expect(f).toHaveBeenCalledTimes(1);
    expect(estAmbigu(r)).toBe(true);
  });

  it("annulation par l'appelant", async () => {
    expect(await client(abandon()).http.requete("/x")).toEqual({ type: "annulation" });
  });
});

describe("décodage des erreurs", () => {
  it("422 de validation : liste lisible", () => {
    const corps = JSON.stringify({
      detail: [{ type: "missing", loc: ["body", "chat_id"], msg: "Field required", input: null }],
    });
    const d = decoderErreur(corps, "application/json");
    expect(d.detail).toBe("body.chat_id : Field required");
    expect(d.validation).toHaveLength(1);
  });

  it("detail non texte ou corps non JSON : detail null", () => {
    expect(decoderErreur(JSON.stringify({ detail: { code: 3 } }), "application/json").detail).toBeNull();
    expect(decoderErreur("{oups", "application/json").detail).toBeNull();
    expect(decoderErreur("texte", null)).toEqual({ detail: null, brut: "texte", validation: null });
  });

  it("422 texte simple (HTTPException) reste une ErreurApi", () => {
    expect(decoderErreur(JSON.stringify({ detail: "titre vide" }), "application/json")).toMatchObject({
      detail: "titre vide",
      validation: null,
    });
  });
});

describe("génération de session", () => {
  it("réponse tardive après déconnexion : périmée, rien n'est réinjecté", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const m = fetchManuel();
    const http = new ClientHttp(session, m.fetch);
    const p = http.requete("/api/me-lite", {}, { schema: schemaReponseMoi });
    session.fermer("deconnexion");
    m.appels[0]?.repondre(json(MOI));
    expect(await p).toEqual({ type: "perime" });
  });

  it("401 tardif d'un ancien compte : la session du nouveau compte reste ouverte", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const m = fetchManuel();
    const http = new ClientHttp(session, m.fetch);
    const p = http.requete("/x");
    session.fermer("deconnexion");
    session.ouvrir(COMPTE_B);
    m.appels[0]?.repondre(json({ detail: "not logged in" }, 401));
    expect(await p).toEqual({ type: "perime" });
    expect(session.compte?.id).toBe(2);
  });

  it("401 concurrents : une seule fin de session", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const fins: string[] = [];
    session.surChangement((e) => fins.push(e.statut));
    const m = fetchManuel();
    const http = new ClientHttp(session, m.fetch);
    const ps = [http.requete("/a"), http.requete("/b"), http.requete("/c")];
    for (const a of m.appels) a.repondre(json({ detail: "not logged in" }, 401));
    const rs = await Promise.all(ps);
    expect(fins).toEqual(["deconnecte"]);
    expect(rs.map((r) => r.type).sort()).toEqual(["expiration", "perime", "perime"]);
  });

  it("a network failure or an abort of a session that has ended is stale, not a network error", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const m = fetchManuel();
    const http = new ClientHttp(session, m.fetch);
    const lost = http.requete("/a");
    const aborted = http.requete("/b");
    session.fermer("deconnexion");
    m.appels[0]?.echouer(new TypeError("Failed to fetch"));
    m.appels[1]?.echouer(abandon());
    expect(await lost).toEqual({ type: "perime" });
    expect(await aborted).toEqual({ type: "perime" });
  });

  it("a body read that fails after the session ended is stale", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    let fail: (e: unknown) => void = () => {};
    const rep = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>((_ok, ko) => (fail = ko)),
    };
    const http = new ClientHttp(session, () => Promise.resolve(rep as unknown as Response));
    const p = http.texte("/x");
    await new Promise((r) => setTimeout(r, 0));
    session.fermer("deconnexion");
    fail(new TypeError("network error"));
    expect(await p).toEqual({ type: "perime" });
  });

  it("corps lu après une fin de session : périmé", async () => {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    let lire: (t: string) => void = () => {};
    const rep = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>((r) => (lire = r)),
    };
    const http = new ClientHttp(session, () => Promise.resolve(rep as unknown as Response));
    const p = http.requete("/x", {}, { schema: schemaReponseMoi });
    await new Promise((r) => setTimeout(r, 0));
    session.fermer("expiration");
    lire(JSON.stringify(MOI));
    expect(await p).toEqual({ type: "perime" });
  });
});

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

describe("textes d'échec (messageErreur)", () => {
  it("serveur, réponse inattendue et requête sans détail renvoient à l'administrateur, sans code HTTP", async () => {
    const { http } = faireClient({
      "/a": texte("boom", 502),
      "/b": json({ logged_in: "oui" }),
      "/c": json({}, 404),
      "/d": json({ detail: "Nom déjà pris" }, 400),
    });
    expect(messageErreur(await http.requete("/a"))).toBe("Le serveur a rencontré un problème. " + SUITE);
    expect(messageErreur(await http.requete("/b", {}, { schema: schemaReponseMoi }))).toBe(
      "Réponse inattendue du serveur. " + SUITE,
    );
    expect(messageErreur(await http.requete("/c"))).toBe("Requête refusée.");
    expect(messageErreur(await http.requete("/d"))).toBe("Nom déjà pris");
  });

  it("une vraie perte de réseau garde son message simple", async () => {
    const { http } = faireClient({ "/x": new TypeError("Failed to fetch") });
    expect(messageErreur(await http.requete("/x"))).toBe("Erreur réseau");
  });

  it("403 must_change_password: no screen text, the guard's card already shows", async () => {
    const { http } = faireClient({
      "/x": json({ detail: "must_change_password" }, 403),
      "/y": json({ detail: "Accès réservé" }, 403),
    });
    const r = await http.requete("/x");
    expect(r.type).toBe("refus");
    expect(messageEchec(r, "x", { detail: true })).toBeNull();
    expect(messageEchec(await http.requete("/y"), "x", { detail: true })).toBe("Accès réservé");
  });
});

describe("lecture texte, octets, réponse", () => {
  it("texte : corps brut et en-têtes de la réponse", async () => {
    const { http } = faireClient({
      "/f": new Response("contenu", { headers: { "X-Mtime": "12.5", "X-Sha256": "abc" } }),
    });
    const r = await http.texte("/f");
    expect(r).toMatchObject({ type: "ok", statut: 200, valeur: "contenu" });
    if (r.type === "ok") {
      expect(r.entetes.get("x-mtime")).toBe("12.5");
      expect(r.entetes.get("x-sha256")).toBe("abc");
    }
  });

  it("octets : blob et Content-Range", async () => {
    const { http } = faireClient({
      "/b": new Response(new Uint8Array([1, 2, 3]), {
        status: 206,
        headers: { "Content-Range": "bytes 0-2/10", "Content-Type": "application/octet-stream" },
      }),
    });
    const r = await http.octets("/b");
    expect(r.type).toBe("ok");
    if (r.type === "ok") {
      expect(r.statut).toBe(206);
      expect(new Uint8Array(await r.valeur.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      expect(r.entetes.get("content-range")).toBe("bytes 0-2/10");
    }
  });

  it("reponse : la Response non lue, lisible par morceaux", async () => {
    const { http } = faireClient({ "/s": new Response("abcdef") });
    const r = await http.reponse("/s");
    expect(r.type).toBe("ok");
    if (r.type !== "ok") return;
    const lecteur = r.valeur.body?.getReader();
    const { value } = (await lecteur?.read()) ?? {};
    expect(new TextDecoder().decode(value)).toBe("abcdef");
    await lecteur?.cancel();
  });

  it.each(["texte", "octets", "reponse"] as const)(
    "%s : mêmes classements d'échec que requete",
    async (m) => {
      const exp = faireClient({ "/x": json({ detail: "not logged in" }, 401) });
      expect(await exp.http[m]("/x")).toEqual({ type: "expiration", statut: 401 });
      expect(exp.session.etat).toMatchObject({ statut: "deconnecte", raison: "expiration" });
      const srv = faireClient({ "/x": texte("boom", 500) });
      expect(await srv.http[m]("/x")).toMatchObject({
        type: "serveur",
        statut: 500,
        erreur: { brut: "boom" },
      });
      expect(await faireClient({ "/x": new TypeError("down") }).http[m]("/x")).toMatchObject({
        type: "reseau",
      });
      expect(await faireClient({ "/x": abandon() }).http[m]("/x")).toEqual({ type: "annulation" });
    },
  );

  it("texte : réponse d'une session révolue périmée", async () => {
    const m = fetchManuel();
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const http = new ClientHttp(session, m.fetch);
    const p = http.texte("/x");
    session.fermer("deconnexion");
    m.appels[0]?.repondre(texte("tard", 200));
    expect(await p).toEqual({ type: "perime" });
  });
});

describe("option json", () => {
  it("sérialise le corps et pose l'en-tête, sans écraser un en-tête de l'appelant", async () => {
    const { http, appels } = faireClient({ "POST /api/x": json({}) });
    await http.requete("/api/x", { method: "POST" }, { json: { a: 1 } });
    const init = appels[0]?.init;
    expect(init?.body).toBe('{"a":1}');
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    await http.requete(
      "/api/x",
      { method: "POST", headers: { "Content-Type": "application/vnd.test+json", "X-A": "1" } },
      { json: [] },
    );
    const h2 = new Headers(appels[1]?.init?.headers);
    expect(h2.get("content-type")).toBe("application/vnd.test+json");
    expect(h2.get("x-a")).toBe("1");
  });

  it("sans l'option, le corps de l'appelant passe tel quel", async () => {
    const { http, appels } = faireClient({ "POST /api/y": json({}) });
    await http.requete("/api/y", { method: "POST", body: "brut" });
    expect(appels[0]?.init?.body).toBe("brut");
  });
});

describe("journalisation des échecs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("un HTTP non-ok est consigné avec sa route sans query, une fois par minute et par route", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { http } = faireClient({ "/api/journal-a": texte("boom", 500) });
    await http.requete("/api/journal-a?secret=1");
    await http.requete("/api/journal-a?secret=2");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("HTTP 500 from /api/journal-a");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret");
  });

  it("une réponse hors schéma est consignée avec la raison", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { http } = faireClient({ "/api/journal-b": json({ logged_in: "oui" }) });
    const r = await http.requete("/api/journal-b", {}, { schema: schemaReponseMoi });
    expect(r.type).toBe("invalide");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("does not match its schema");
  });

  it("un 401 ou un succès ne sont pas consignés", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await faireClient({ "/api/journal-c": json({ detail: "x" }, 401) }).http.requete("/api/journal-c");
    await faireClient({ "/api/journal-d": json({}) }).http.requete("/api/journal-d");
    expect(warn).not.toHaveBeenCalled();
  });
});
