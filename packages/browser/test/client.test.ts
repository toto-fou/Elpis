// SPDX-License-Identifier: MIT
/** packages/browser/test/client.test.ts — client du service navigateur : vecteurs enregistrés (fonctions pures, points d'entrée), transport contre un faux service sur un socket unix, propriétaire imposé. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import {
  avecProprietaire,
  axExtractNodesFromInspect,
  classerErreur,
  budgetResultat,
  buildLocatorPayload,
  clampItems,
  ClientNavigateur,
  clipResult,
  dslToByKw,
  dslToSelector,
  echapperDsl,
  encoderParams,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  POINTS_D_ENTREE,
  pwVerb,
  refusSessionDAutrui,
  screenshotResult,
  waitPayload,
} from "../src/client";
import type { Locateur } from "../src/client";
import { registerPwSessionOwner, unregisterPwSessionOwner } from "../src/session";

interface Appel {
  m: string;
  e: string;
  json?: unknown;
  params?: Dict;
  timeout?: number;
  ferme?: boolean;
}
interface Recu {
  methode: string;
  chemin: string;
  query: [string, string][];
  json: unknown;
  type: string | null;
}
const VECTOR_TEXT = readFileSync(new URL("./vecteurs/navigateur_client.json", import.meta.url), "utf-8");
const v = JSON.parse(VECTOR_TEXT) as {
  budget: number;
  timeout: number;
  erreurs: { msg: string; kw: Dict; valeur: Dict }[];
  dsl: { target: string; parse: Dict; selecteur: string; by: Dict }[];
  waits: { v: string; valeur: Dict }[];
  clamps: { v: number; defaut?: number; valeur: number }[];
  firsts: { v: unknown[]; valeur: string }[];
  merges: { v: unknown[]; valeur: string }[];
  targets: { target: string; selector: string; valeur: string }[];
  verbes: { outil: string; args: unknown; valeur: string }[];
  locateurs: { kw: Locateur; valeur: [Dict, Dict] }[];
  captures: { r: unknown; kw: { full_page?: unknown; target?: string }; valeur: unknown }[];
  inspections: { r: unknown; valeur: Dict[] | null }[];
  clips: { obj: unknown; valeur: unknown }[];
  proprietaires: {
    owner: string;
    methode: string;
    json: unknown;
    params: Dict | null;
    valeur: [unknown, Dict | null];
  }[];
  points_d_entree: [string, string][];
  params: { params: Dict; valeur: string }[];
  script: Record<string, [number, string, string, number]>;
  transport: Record<"req" | "req_status", { appel: Appel; resultat: unknown; recu: Recu[] }[]>;
};
/** The parser's wording for an unreadable reply depends on the Node version and is not compared: only that there is one. */
function withoutParserMessage(r: unknown): unknown {
  if (r === null || typeof r !== "object" || Array.isArray(r) || (r as Dict)["error"] !== "invalid_response")
    return r;
  const { message, ...rest } = r as Dict;
  expect(typeof message === "string" && message !== "").toBe(true);
  return rest;
}

describe("recorded vectors of the browser client", () => {
  it("_err : code dérivé du message, message, correctif (indice ou fix) ; code fixe pour un message porteur de données (écart)", () => {
    for (const c of v.erreurs) {
      const { hint, ...reste } = c.kw;
      expect(errPw(c.msg, hint === undefined ? "" : (hint as string | null), reste), c.msg).toEqual(c.valeur);
    }
  });

  it("codes fixes sans donnée : action et condition inconnues, délai, message ANSI nettoyé", () => {
    expect(errPw("unknown action 'bof'")["error"]).toBe("unknown_action");
    expect(errPw("action='voler' unknown")["error"]).toBe("unknown_action");
    expect(errPw("condition='bof' unknown")["error"]).toBe("unknown_condition");
    expect(errPw("Timeout (10s)")["error"]).toBe("timeout");
    expect(errPw("target or selector required for a condition wait")["error"]).toBe("target_required");
    expect(errPw("x", "", { message: "\u001b[2m- waiting\u001b[22m" })["message"]).toBe("- waiting");
    expect(errPw("path requires site= and to_path=")["error"]).toBe("path_requires_site_and_to_path");
  });

  it("DSL des cibles : analyse, sélecteur unique, paramètres by_*", () => {
    for (const c0 of v.dsl) {
      const c = c0;
      expect(parseTargetDsl(c.target), c.target).toEqual(c.parse);
      expect(dslToSelector(c.target), c.target).toBe(c.selecteur);
      expect(dslToByKw(c.target), c.target).toEqual(c.by);
    }
  });

  it("DSL : un | dans une valeur ne coupe plus la cible, \\| l'y garde toujours ; cible générée relue telle quelle (écart)", () => {
    expect(parseTargetDsl('css=a:has-text("Docs | Produit")')).toEqual({
      css: 'a:has-text("Docs | Produit")',
    });
    expect(parseTargetDsl("role=link|name=Accueil | Contact|nth=1")).toEqual({
      role: "link",
      name: "Accueil | Contact",
      nth: 1,
    });
    expect(parseTargetDsl("css=[lang|=fr]")).toEqual({ css: "[lang|=fr]" });
    expect(parseTargetDsl("text=a\\|name=b")).toEqual({ text: "a|name=b" });
    const nom = "Trier | name=prix";
    expect(echapperDsl(nom)).toBe("Trier \\| name=prix");
    expect(parseTargetDsl(`role=button|name=${echapperDsl(nom)}`)).toEqual({ role: "button", name: nom });
    expect(echapperDsl("Docs | Produit")).toBe("Docs | Produit");
    expect(dslToSelector('css=a:has-text("Docs | Produit")')).toBe('a:has-text("Docs | Produit")');
    expect(mergeTarget("", "[lang|=fr]")).toBe("css=[lang|=fr]");
  });

  it("attente, bornes, synonymes, cible fusionnée, verbe", () => {
    for (const c of v.waits) expect(waitPayload(c.v), JSON.stringify(c.v)).toEqual(c.valeur);
    for (const c of v.clamps) expect(clampItems(c.v, c.defaut ?? 25), JSON.stringify(c.v)).toBe(c.valeur);
    for (const c of v.firsts) expect(first(...c.v)).toBe(c.valeur);
    for (const c of v.merges) expect(mergeValue(...c.v)).toBe(c.valeur);
    for (const c of v.targets) expect(mergeTarget(c.target, c.selector)).toBe(c.valeur);
    for (const c of v.verbes) expect(pwVerb(c.outil, c.args)).toBe(c.valeur);
  });

  it("charge du locateur, capture d'écran, nœuds AX", () => {
    for (const c of v.locateurs) expect(buildLocatorPayload(c.kw), JSON.stringify(c.kw)).toEqual(c.valeur);
    for (const c of v.captures)
      expect(
        screenshotResult(c.r, {
          fullPage: typeof c.kw.full_page === "boolean" ? c.kw.full_page : undefined,
          target: c.kw.target,
        }),
        JSON.stringify(c.r),
      ).toEqual(c.valeur);
    // None of the recorded shapes of an inspection is a service reply (no `interactives`): none is readable.
    for (const c of v.inspections)
      expect(axExtractNodesFromInspect(c.r), JSON.stringify(c.r)).toEqual(c.valeur);
  });

  it(`résultats rognés au budget (${v.budget} caractères JSON), enveloppe partielle au-delà du double`, () => {
    v.clips.forEach((c, i) => expect(clipResult(c.obj), String(i)).toEqual(c.valeur));
  });

  it("clipResult measures the result as JSON text: non-ASCII text counts one character, the partial text is that JSON", () => {
    const fits = { ok: true, text: "é".repeat(budgetResultat() - 30) };
    expect(clipResult(fits)).toBe(fits);
    const items = Array.from({ length: 60 }, (_, i) => ({ id: 2 ** 53 + i, text: "é".repeat(1900) }));
    const r = clipResult({ ok: true, items }) as { _truncated?: boolean; partial?: string };
    expect(r._truncated).toBe(true);
    expect(r.partial?.startsWith('{"ok":true,"items":[{"id":9007199254740992,"text":"é')).toBe(true);
    expect(r.partial).toHaveLength(budgetResultat());
  });

  it("clipResult measures a long field in UTF-16 units and cuts it outside a surrogate pair", () => {
    const champ = "😀".repeat(1500); // 3000 units: over the 2000 cap although only 1500 code points
    const r = clipResult({ texte: champ, bourrage: "x".repeat(budgetResultat()) }, 2000) as { texte: string };
    expect(r.texte).toBe(
      "😀".repeat(1000) +
        "\n…[field truncated: 1000 characters omitted out of 3000 — narrow the query (range, filter) to see the rest]",
    );
    const impair = clipResult({ texte: "a" + champ, bourrage: "x".repeat(budgetResultat()) }, 2000) as {
      texte: string;
    };
    expect(impair.texte).toContain(
      "a" + "😀".repeat(999) + "\n…[field truncated: 1002 characters omitted out of 3001",
    );
  });

  it("paramètres de requête encodés comme requests (urlencode doseq, quote_plus, None omis)", () => {
    for (const c of v.params) expect(encoderParams(c.params), JSON.stringify(c.params)).toBe(c.valeur);
  });

  it("points d'entrée : la liste du paquet est celle enregistrée", () => {
    expect(POINTS_D_ENTREE.map(([m, e]) => [m, e])).toEqual(v.points_d_entree);
  });

  it("propriétaire : ajouté au corps (POST) ou aux paramètres (GET) ; IMPOSÉ quand l'appelant en donne un autre", () => {
    for (const c of v.proprietaires) {
      expect(avecProprietaire(c.owner, c.json, c.params, c.methode), JSON.stringify(c)).toEqual(c.valeur);
    }
  });
});

/** Replies of the service that are not in the recording: a stable code outside 404. */
const SCRIPT_TS: Record<string, [number, string, string, number]> = {
  "/nav-code": [
    502,
    "application/json",
    JSON.stringify({
      status: "nav_error",
      code: "navigation_failed",
      error: "Navigation to https://x.invalid/ failed: net::ERR_TUNNEL_CONNECTION_FAILED",
      fix: "The session and the current tab are intact.",
    }),
    0,
  ],
  "/refus-code": [
    403,
    "application/json",
    JSON.stringify({ code: "url_blocked", error: "Adresse refusée" }),
    0,
  ],
  "/onglet": [
    500,
    "application/json",
    JSON.stringify({
      error: "Timeout 300ms exceeded.",
      tab_hint: "Actions run on tab index 1.",
      active_tab: 1,
      total_tabs: 2,
    }),
    0,
  ],
};

describe("transport contre un faux service navigateur", () => {
  let serveur: Server;
  const dossier = mkdtempSync(join(tmpdir(), "elpis-pw-socket-"));
  const socket = join(dossier, "browser.sock");
  const ferme = join(dossier, "absent.sock");
  let recu: Recu[] = [];
  let bodies: string[] = [];
  let captures: [string, string | null, string | null][] = [];

  beforeAll(async () => {
    serveur = createServer((req, rep) => {
      const morceaux: Buffer[] = [];
      req.on("data", (d: Buffer) => morceaux.push(d));
      req.on("end", () => {
        const u = new URL(req.url ?? "/", "http://x");
        const corps = Buffer.concat(morceaux).toString("utf-8");
        bodies.push(corps);
        const entete = (nom: string): string | null => (req.headers[nom] as string | undefined) ?? null;
        captures.push([u.pathname, entete("x-elpis-captures"), entete("x-elpis-vision")]);
        recu.push({
          methode: req.method ?? "",
          chemin: u.pathname,
          query: [...u.searchParams],
          json: corps ? (JSON.parse(corps) as unknown) : null,
          type: req.headers["content-type"] ?? null,
        });
        const cle = u.pathname === "/smart_inspect" ? "/ok" : u.pathname;
        const [statut, type, texte, delai] = v.script[cle] ?? SCRIPT_TS[cle] ?? [500, "text/plain", "?", 0];
        setTimeout(() => {
          if (rep.destroyed) return;
          rep.writeHead(statut, { "content-type": type, "content-length": Buffer.byteLength(texte) });
          rep.end(texte);
        }, delai * 1000);
      });
    });
    await new Promise<void>((fin) => serveur.listen(socket, fin));
  });
  afterAll(async () => {
    serveur.closeAllConnections();
    await new Promise<void>((fin) => serveur.close(() => fin()));
    rmSync(dossier, { recursive: true, force: true });
  });

  const service = (absent = false): { socket: string; jeton: string } => ({
    socket: absent ? ferme : socket,
    jeton: "",
  });
  const client = (a: Appel): ClientNavigateur =>
    new ClientNavigateur({ owner: "alice", service: service(a.ferme), delaiS: v.timeout });

  it("req: an integer beyond 2^53 held as a bigint (a raw step of pw_chain) is sent with its digits", async () => {
    bodies = [];
    await client({ m: "POST", e: "/chain" }).req("POST", "/chain", {
      json: { session_id: "s", actions: [{ type: "scroll", amount: 12345678901234567890n }] },
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('"amount":12345678901234567890}');
  });

  it("req: the recorded results and the requests the service received (owner imposed)", async () => {
    for (const [i, c] of v.transport.req.entries()) {
      recu = [];
      const r = await client(c.appel).req(c.appel.m, c.appel.e, {
        json: c.appel.json,
        params: c.appel.params,
        timeout: c.appel.timeout,
      });
      expect(withoutParserMessage(r), JSON.stringify(c.appel)).toEqual(withoutParserMessage(c.resultat));
      expect(recu, JSON.stringify(c.appel)).toEqual(c.recu);
    }
  }, 30_000);

  it("req_status : statut et corps bruts, -1 sur échec de transport", async () => {
    for (const [i, c] of v.transport.req_status.entries()) {
      recu = [];
      const r = await client(c.appel).reqStatus(c.appel.m, c.appel.e, {
        json: c.appel.json,
        params: c.appel.params,
        timeout: c.appel.timeout,
      });
      expect(r, JSON.stringify(c.appel)).toEqual(c.resultat);
      expect(recu, JSON.stringify(c.appel)).toEqual(c.recu);
    }
  }, 30_000);

  it("finishAct joint l'instantané léger ; axGetCurrentUrl lit l'URL ; un service absent ne casse rien", async () => {
    const c = new ClientNavigateur({ owner: "alice", service: service() });
    recu = [];
    expect(await c.finishAct({ ok: true }, "s1", true, 500)).toEqual({
      ok: true,
      page_after: JSON.parse(v.script["/ok"]![2]) as unknown,
    });
    expect(recu[0]?.query).toEqual([
      ["session_id", "s1"],
      ["level", "lite"],
      ["viewport_only", "true"],
      ["max_items", "200"],
      ["skip_screenshot", "true"],
      ["owner", "alice"],
    ]);
    expect(await c.finishAct({ error: "x" }, "s1", true)).toEqual({ error: "x" });
    expect(await c.axGetCurrentUrl("s1")).toBe("http://a/");
    const absent = new ClientNavigateur({ owner: "alice", service: service(true) });
    expect(await absent.finishAct({ ok: true }, "s1", true)).toEqual({ ok: true });
    expect(await absent.axGetCurrentUrl("s1")).toBe("");
  });

  it("captures : en-tête sur chaque requête de l'outil sauf les annexes (page jointe, URL courante) ; vision sur la seule requête qui la réclame", async () => {
    const c = new ClientNavigateur({ owner: "alice", service: service(), captures: true, vision: true });
    captures = [];
    await c.req("POST", "/ok", { json: { session_id: "s1" } });
    await c.req("GET", "/smart_inspect", { params: { session_id: "s1" }, vision: true });
    await c.finishAct({ ok: true }, "s1", true);
    await c.axGetCurrentUrl("s1");
    expect(captures).toEqual([
      ["/ok", "1", null],
      ["/smart_inspect", "1", "1"],
      ["/smart_inspect", null, null],
      ["/smart_inspect", null, null],
    ]);
    const sans = new ClientNavigateur({ owner: "alice", service: service() });
    captures = [];
    await sans.req("GET", "/smart_inspect", { params: { session_id: "s1" }, vision: true });
    await sans.req("POST", "/ok", { json: { session_id: "s1" } });
    expect(captures).toEqual([
      ["/smart_inspect", null, null],
      ["/ok", null, null],
    ]);
  });

  it("relecture : paramètre illisible et délai nul rendent une enveloppe ; erreurs DNS et TLS rangées « service absent »", async () => {
    const c = new ClientNavigateur({ owner: "alice", service: service() });
    const illisible = (await c.req("GET", "/ok", { params: { filter: { a: 1 } } })) as Dict;
    expect(illisible["ok"]).toBe(false);
    expect((await c.reqStatus("GET", "/ok", { params: { filter: { a: 1 } } }))[0]).toBe(-1);
    // A lone surrogate is sent as U+FFFD (the platform's form encoding).
    expect(encoderParams({ filter: "\ud800" })).toBe("filter=%EF%BF%BD");
    const message =
      "Attempted to set connect timeout to 0, but the timeout cannot be set to a value less than or equal to 0.";
    expect((await c.req("GET", "/lent", { timeout: 0 })) as Dict).toMatchObject({ ok: false, message });
    expect(await c.reqStatus("GET", "/lent", { timeout: 0 })).toEqual([-1, { error: message }]);
    const avecCode = (code: string): Error => Object.assign(new Error(code), { code });
    for (const code of [
      "EAI_AGAIN",
      "ENOTFOUND",
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "CERT_HAS_EXPIRED",
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "ERR_SOCKET_CONNECTION_TIMEOUT",
    ])
      expect(classerErreur(avecCode(code)).genre, code).toBe("connexion");
    for (const code of ["ERR_INVALID_URL", "UND_ERR_INVALID_ARG"])
      expect(classerErreur(avecCode(code)).genre, code).toBe("autre");
    expect(classerErreur(avecCode("UND_ERR_HEADERS_TIMEOUT")).genre).toBe("delai");
  });

  it("code stable du service rendu à tout statut ; sans code, code fixe sans donnée ; onglet actif rappelé (tab_hint)", async () => {
    const c = new ClientNavigateur({ owner: "alice", service: service() });
    expect(await c.req("POST", "/nav-code", { json: { session_id: "s1" } })).toEqual({
      ok: false,
      error: "navigation_failed",
      message: "Navigation to https://x.invalid/ failed: net::ERR_TUNNEL_CONNECTION_FAILED",
      fix: "The session and the current tab are intact.",
    });
    expect(await c.req("POST", "/refus-code")).toEqual({
      ok: false,
      error: "url_blocked",
      message: "Adresse refusée",
    });
    expect(((await c.req("POST", "/nav")) as Dict)["error"]).toBe("navigation_failed");
    expect(await c.req("POST", "/onglet")).toEqual({
      ok: false,
      error: "timeout",
      message: "Timeout 300ms exceeded. [Actions run on tab index 1.]",
      active_tab: 1,
      total_tabs: 2,
    });
  });

  it("aucun client sans propriétaire", () => {
    expect(() => new ClientNavigateur({ owner: "", service: service() })).toThrow("sans propriétaire");
  });
});

describe("refus anticipés", () => {
  it("session d'un autre compte ou inconnue : refusée ; la sienne : acceptée ; sans identifiant : rien", async () => {
    const dossier = mkdtempSync(join(tmpdir(), "elpis-pw-client-"));
    const avant = process.env["PW_OWNERS_DIR"];
    process.env["PW_OWNERS_DIR"] = dossier;
    onTestFinished(() => {
      if (avant === undefined) delete process.env["PW_OWNERS_DIR"];
      else process.env["PW_OWNERS_DIR"] = avant;
      rmSync(dossier, { recursive: true, force: true });
    });
    await registerPwSessionOwner("sessAAAA1111", "alice");
    expect(await refusSessionDAutrui("sessAAAA1111", "alice")).toBeNull();
    expect((await refusSessionDAutrui("sessAAAA1111", "bob"))?.["message"]).toBe(
      "this browser session belongs to another user",
    );
    expect(await refusSessionDAutrui("sessZZZZ9999", "alice")).toEqual({
      ok: false,
      error: "not_your_session",
      message: "unknown browser session for this account",
      fix: "pw_session(action='start', url=…) opens (or finds) your own",
    });
    expect(await refusSessionDAutrui("", "alice")).toBeNull();
    await unregisterPwSessionOwner("sessAAAA1111");
  });
});
