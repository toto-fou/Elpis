// SPDX-License-Identifier: MIT
/** apps/frontend/test/http/client.test.ts — `ApiResult` : statuts, décodage des erreurs, payload invalide, génération de session, aucun rejeu. */
import { schemaReponseMoi } from "@elpis/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import {
  decodeError,
  isUnconfirmed,
  failureMessage,
  legacyErrorMessage,
  valueOrNull,
} from "../../src/platform/http/result";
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
  const session = new SessionManager();
  session.open(COMPTE_A);
  const f = vi.fn((_u: string, _i?: RequestInit) =>
    rep instanceof Error ? Promise.reject(rep) : Promise.resolve(rep),
  );
  return { session, http: new HttpClient(session, f), f };
}

describe("classement des réponses", () => {
  it("succès validé par le schéma, credentials same-origin", async () => {
    const { http, f } = client(json(MOI));
    const r = await http.request("/api/me-lite", {}, { schema: schemaReponseMoi });
    expect(r).toMatchObject({ type: "ok", status: 200, value: MOI });
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: "same-origin" });
  });

  it("payload invalide : forme inattendue ou JSON illisible, jamais accepté", async () => {
    const a = await client(json({ logged_in: "oui" })).http.request("/x", {}, { schema: schemaReponseMoi });
    expect(a.type).toBe("invalid");
    const b = await client(texte("<html>", 200)).http.request("/x", {}, { schema: schemaReponseMoi });
    expect(b).toMatchObject({ type: "invalid", reason: "unreadable JSON" });
    expect(valueOrNull(b)).toBeNull();
  });

  it("204 sans schéma : ok sans valeur", async () => {
    const r = await client(new Response(null, { status: 204 })).http.request("/api/auth/check");
    expect(r).toMatchObject({ type: "ok", status: 204, value: undefined });
  });

  it("401 : expiration, la session se ferme", async () => {
    const { http, session } = client(json({ detail: "not logged in" }, 401));
    expect(await http.request("/x")).toEqual({ type: "expired", status: 401 });
    expect(session.state).toMatchObject({ status: "signed_out", reason: "expired" });
  });

  it("401 de la connexion (sans401) : refus de requête, session intacte", async () => {
    const { http, session } = client(json({ detail: "Identifiants invalides" }, 401));
    const r = await http.request("/api/login-lite", { method: "POST" }, { ignore401: true });
    expect(r).toMatchObject({ type: "rejected", status: 401, error: { detail: "Identifiants invalides" } });
    expect(session.state.status).toBe("signed_in");
  });

  it("403 : refus, pas une expiration", async () => {
    const { http, session } = client(json({ detail: "Accès administrateur requis" }, 403));
    const r = await http.request("/x");
    expect(r).toMatchObject({
      type: "forbidden",
      mustChangePassword: false,
      error: { detail: "Accès administrateur requis" },
    });
    expect(session.state.status).toBe("signed_in");
    expect(legacyErrorMessage(r)).toBe("Accès administrateur requis");
  });

  it("403 must_change_password : la session passe en changement forcé", async () => {
    const { http, session } = client(json({ detail: "must_change_password" }, 403));
    expect(await http.request("/x")).toMatchObject({ type: "forbidden", mustChangePassword: true });
    expect(session.state.status).toBe("password_change_required");
  });

  it("409 conflit avec ses champs annexes", async () => {
    const r = await client(json({ detail: "modifié ailleurs", conflicts: ["a"] }, 409)).http.request("/x");
    expect(r).toMatchObject({
      type: "conflict",
      error: { detail: "modifié ailleurs", raw: { conflicts: ["a"] } },
    });
  });

  it("500 en texte brut : erreur serveur sans détail décodé", async () => {
    const r = await client(texte("Internal Server Error", 500)).http.request("/x");
    expect(r).toMatchObject({
      type: "server",
      status: 500,
      error: { detail: null, raw: "Internal Server Error" },
    });
    expect(isUnconfirmed(r)).toBe(true);
    expect(legacyErrorMessage(r)).toBe(
      "Le serveur a rencontré un problème. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    );
  });

  it("panne réseau : ni expiration ni rejeu", async () => {
    const { http, session, f } = client(new TypeError("Failed to fetch"));
    const r = await http.request("/api/chat/cancel", { method: "POST" });
    expect(r).toEqual({ type: "network", reason: "Failed to fetch" });
    expect(session.state.status).toBe("signed_in");
    expect(f).toHaveBeenCalledTimes(1);
    expect(isUnconfirmed(r)).toBe(true);
  });

  it("annulation par l'appelant", async () => {
    expect(await client(abandon()).http.request("/x")).toEqual({ type: "aborted" });
  });
});

describe("décodage des erreurs", () => {
  it("422 de validation : liste lisible", () => {
    const corps = JSON.stringify({
      detail: [{ type: "missing", loc: ["body", "chat_id"], msg: "Field required", input: null }],
    });
    const d = decodeError(corps, "application/json");
    expect(d.detail).toBe("body.chat_id : Field required");
    expect(d.validation).toHaveLength(1);
  });

  it("detail non texte ou corps non JSON : detail null", () => {
    expect(decodeError(JSON.stringify({ detail: { code: 3 } }), "application/json").detail).toBeNull();
    expect(decodeError("{oups", "application/json").detail).toBeNull();
    expect(decodeError("texte", null)).toEqual({ detail: null, raw: "texte", validation: null });
  });

  it("422 texte simple (HTTPException) reste une ErreurApi", () => {
    expect(decodeError(JSON.stringify({ detail: "titre vide" }), "application/json")).toMatchObject({
      detail: "titre vide",
      validation: null,
    });
  });
});

describe("génération de session", () => {
  it("réponse tardive après déconnexion : périmée, rien n'est réinjecté", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    const m = fetchManuel();
    const http = new HttpClient(session, m.fetch);
    const p = http.request("/api/me-lite", {}, { schema: schemaReponseMoi });
    session.end("logout");
    m.appels[0]?.repondre(json(MOI));
    expect(await p).toEqual({ type: "stale" });
  });

  it("401 tardif d'un ancien compte : la session du nouveau compte reste ouverte", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    const m = fetchManuel();
    const http = new HttpClient(session, m.fetch);
    const p = http.request("/x");
    session.end("logout");
    session.open(COMPTE_B);
    m.appels[0]?.repondre(json({ detail: "not logged in" }, 401));
    expect(await p).toEqual({ type: "stale" });
    expect(session.account?.id).toBe(2);
  });

  it("401 concurrents : une seule fin de session", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    const fins: string[] = [];
    session.onChange((e) => fins.push(e.status));
    const m = fetchManuel();
    const http = new HttpClient(session, m.fetch);
    const ps = [http.request("/a"), http.request("/b"), http.request("/c")];
    for (const a of m.appels) a.repondre(json({ detail: "not logged in" }, 401));
    const rs = await Promise.all(ps);
    expect(fins).toEqual(["signed_out"]);
    expect(rs.map((r) => r.type).sort()).toEqual(["expired", "stale", "stale"]);
  });

  it("a network failure or an abort of a session that has ended is stale, not a network error", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    const m = fetchManuel();
    const http = new HttpClient(session, m.fetch);
    const lost = http.request("/a");
    const aborted = http.request("/b");
    session.end("logout");
    m.appels[0]?.echouer(new TypeError("Failed to fetch"));
    m.appels[1]?.echouer(abandon());
    expect(await lost).toEqual({ type: "stale" });
    expect(await aborted).toEqual({ type: "stale" });
  });

  it("a body read that fails after the session ended is stale", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    let fail: (e: unknown) => void = () => {};
    const rep = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>((_ok, ko) => (fail = ko)),
    };
    const http = new HttpClient(session, () => Promise.resolve(rep as unknown as Response));
    const p = http.text("/x");
    await new Promise((r) => setTimeout(r, 0));
    session.end("logout");
    fail(new TypeError("network error"));
    expect(await p).toEqual({ type: "stale" });
  });

  it("corps lu après une fin de session : périmé", async () => {
    const session = new SessionManager();
    session.open(COMPTE_A);
    let lire: (t: string) => void = () => {};
    const rep = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>((r) => (lire = r)),
    };
    const http = new HttpClient(session, () => Promise.resolve(rep as unknown as Response));
    const p = http.request("/x", {}, { schema: schemaReponseMoi });
    await new Promise((r) => setTimeout(r, 0));
    session.end("expired");
    lire(JSON.stringify(MOI));
    expect(await p).toEqual({ type: "stale" });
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
    expect(legacyErrorMessage(await http.request("/a"))).toBe("Le serveur a rencontré un problème. " + SUITE);
    expect(legacyErrorMessage(await http.request("/b", {}, { schema: schemaReponseMoi }))).toBe(
      "Réponse inattendue du serveur. " + SUITE,
    );
    expect(legacyErrorMessage(await http.request("/c"))).toBe("Requête refusée.");
    expect(legacyErrorMessage(await http.request("/d"))).toBe("Nom déjà pris");
  });

  it("une vraie perte de réseau garde son message simple", async () => {
    const { http } = faireClient({ "/x": new TypeError("Failed to fetch") });
    expect(legacyErrorMessage(await http.request("/x"))).toBe("Erreur réseau");
  });

  it("403 must_change_password: no screen text, the guard's card already shows", async () => {
    const { http } = faireClient({
      "/x": json({ detail: "must_change_password" }, 403),
      "/y": json({ detail: "Accès réservé" }, 403),
    });
    const r = await http.request("/x");
    expect(r.type).toBe("forbidden");
    expect(failureMessage(r, "x", { detail: true })).toBeNull();
    expect(failureMessage(await http.request("/y"), "x", { detail: true })).toBe("Accès réservé");
  });
});

describe("lecture texte, octets, réponse", () => {
  it("texte : corps brut et en-têtes de la réponse", async () => {
    const { http } = faireClient({
      "/f": new Response("contenu", { headers: { "X-Mtime": "12.5", "X-Sha256": "abc" } }),
    });
    const r = await http.text("/f");
    expect(r).toMatchObject({ type: "ok", status: 200, value: "contenu" });
    if (r.type === "ok") {
      expect(r.headers.get("x-mtime")).toBe("12.5");
      expect(r.headers.get("x-sha256")).toBe("abc");
    }
  });

  it("octets : blob et Content-Range", async () => {
    const { http } = faireClient({
      "/b": new Response(new Uint8Array([1, 2, 3]), {
        status: 206,
        headers: { "Content-Range": "bytes 0-2/10", "Content-Type": "application/octet-stream" },
      }),
    });
    const r = await http.bytes("/b");
    expect(r.type).toBe("ok");
    if (r.type === "ok") {
      expect(r.status).toBe(206);
      expect(new Uint8Array(await r.value.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      expect(r.headers.get("content-range")).toBe("bytes 0-2/10");
    }
  });

  it("reponse : la Response non lue, lisible par morceaux", async () => {
    const { http } = faireClient({ "/s": new Response("abcdef") });
    const r = await http.response("/s");
    expect(r.type).toBe("ok");
    if (r.type !== "ok") return;
    const lecteur = r.value.body?.getReader();
    const { value } = (await lecteur?.read()) ?? {};
    expect(new TextDecoder().decode(value)).toBe("abcdef");
    await lecteur?.cancel();
  });

  it.each(["text", "bytes", "response"] as const)("%s : mêmes classements d'échec que request", async (m) => {
    const exp = faireClient({ "/x": json({ detail: "not logged in" }, 401) });
    expect(await exp.http[m]("/x")).toEqual({ type: "expired", status: 401 });
    expect(exp.session.state).toMatchObject({ status: "signed_out", reason: "expired" });
    const srv = faireClient({ "/x": texte("boom", 500) });
    expect(await srv.http[m]("/x")).toMatchObject({
      type: "server",
      status: 500,
      error: { raw: "boom" },
    });
    expect(await faireClient({ "/x": new TypeError("down") }).http[m]("/x")).toMatchObject({
      type: "network",
    });
    expect(await faireClient({ "/x": abandon() }).http[m]("/x")).toEqual({ type: "aborted" });
  });

  it("texte : réponse d'une session révolue périmée", async () => {
    const m = fetchManuel();
    const session = new SessionManager();
    session.open(COMPTE_A);
    const http = new HttpClient(session, m.fetch);
    const p = http.text("/x");
    session.end("logout");
    m.appels[0]?.repondre(texte("tard", 200));
    expect(await p).toEqual({ type: "stale" });
  });
});

describe("option json", () => {
  it("sérialise le corps et pose l'en-tête, sans écraser un en-tête de l'appelant", async () => {
    const { http, appels } = faireClient({ "POST /api/x": json({}) });
    await http.request("/api/x", { method: "POST" }, { json: { a: 1 } });
    const init = appels[0]?.init;
    expect(init?.body).toBe('{"a":1}');
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    await http.request(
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
    await http.request("/api/y", { method: "POST", body: "brut" });
    expect(appels[0]?.init?.body).toBe("brut");
  });
});

describe("journalisation des échecs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("un HTTP non-ok est consigné avec sa route sans query, une fois par minute et par route", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { http } = faireClient({ "/api/journal-a": texte("boom", 500) });
    await http.request("/api/journal-a?secret=1");
    await http.request("/api/journal-a?secret=2");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("HTTP 500 from /api/journal-a");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret");
  });

  it("une réponse hors schéma est consignée avec la raison", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { http } = faireClient({ "/api/journal-b": json({ logged_in: "oui" }) });
    const r = await http.request("/api/journal-b", {}, { schema: schemaReponseMoi });
    expect(r.type).toBe("invalid");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("does not match its schema");
  });

  it("un 401 ou un succès ne sont pas consignés", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await faireClient({ "/api/journal-c": json({ detail: "x" }, 401) }).http.request("/api/journal-c");
    await faireClient({ "/api/journal-d": json({}) }).http.request("/api/journal-d");
    expect(warn).not.toHaveBeenCalled();
  });
});
