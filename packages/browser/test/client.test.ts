// SPDX-License-Identifier: MIT
/** packages/browser/test/client.test.ts — client du service navigateur : vecteurs Python (fonctions pures, points d'entrée), transport contre un faux service sur un socket unix, propriétaire imposé. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pyJsonLoads } from "@elpis/common";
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
const v = pyJsonLoads(VECTOR_TEXT) as {
  budget: number;
  timeout: number;
  erreurs: { msg: unknown; kw: Dict; valeur: Dict }[];
  dsl: { target: string; parse: Dict; selecteur: string; by: Dict }[];
  waits: { v: unknown; valeur: Dict }[];
  clamps: { v: unknown; defaut?: number; valeur: number }[];
  firsts: { v: unknown[]; valeur: string }[];
  merges: { v: unknown[]; valeur: string }[];
  targets: { target: string; selector: string; valeur: string }[];
  verbes: { outil: string; args: unknown; valeur: string }[];
  locateurs: { kw: Locateur; valeur: [Dict, Dict] }[];
  captures: { r: unknown; kw: { full_page?: unknown; target?: string }; valeur: unknown }[];
  inspections: { r: unknown; valeur: Dict[] }[];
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
/** Transport rows read as plain JSON values, as the client reads replies: `1.0` reads 1, an integer beyond 2^53 its nearest double. */
const transportRows = (JSON.parse(VECTOR_TEXT) as typeof v).transport;

/** Recorded clip rows retired with the native measure of the budget. */
const BUDGET_MOVED_CLIPS: ReadonlySet<number> = new Set([1]);

/** The parser's wording for an unreadable reply is not compared (the recording holds Python's): only that there is one. */
function withoutParserMessage(r: unknown): unknown {
  if (r === null || typeof r !== "object" || Array.isArray(r) || (r as Dict)["error"] !== "invalid_response")
    return r;
  const { message, ...rest } = r as Dict;
  expect(typeof message === "string" && message !== "").toBe(true);
  return rest;
}

/** Écart voulu (ecarts-python.md de la v0.1.2, « Outils web ») : code fixe à la place du slug Python d'un message porteur de données. */
const CODES_TS: Readonly<Record<string, string>> = {
  playwright_error_500: "service_error",
  playwright_error_503: "service_error",
  expecting_value_line_1_column_1_char_0: "invalid_response",
  navigation_chou_e_vers_x_net_err_name: "navigation_failed",
  timeout_0_3s: "timeout",
};

/** Écart voulu (ecarts-python.md de la v0.1.2, « Outils web ») : un `|` qui n'annonce pas une clé reste dans la valeur (le Python coupait toute cible sur `|`). */
const DSL_TS: Readonly<Record<string, { parse: Dict; selecteur: string; by: Dict }>> = {
  "text=a|b": {
    parse: { text: "a|b" },
    selecteur: "a|b",
    by: {
      by_role: null,
      by_name: null,
      by_text: "a|b",
      by_label: null,
      by_placeholder: null,
      by_test_id: null,
      by_css: null,
      by_xpath: null,
      by_alt: null,
      by_title: null,
      ref: null,
      nth: null,
    },
  },
};

/** Résultat Python attendu ramené à l'écart voulu du TS (codes d'erreur). */
function versTs(r: unknown): unknown {
  if (r === null || typeof r !== "object" || Array.isArray(r)) return r;
  const e = (r as Dict)["error"];
  return typeof e === "string" && Object.hasOwn(CODES_TS, e) ? { ...(r as Dict), error: CODES_TS[e] } : r;
}

/** Retired rows: the recorded `partial` text is Python's repr of the clipped result, which the model reads and nothing parses; it is now JSON text, so only its presence as a JSON text is compared. */
function withoutPartial(r: unknown): unknown {
  if (r === null || typeof r !== "object" || Array.isArray(r) || !("partial" in r)) return r;
  const { partial, ...rest } = r as Dict;
  expect(typeof partial === "string" && partial.startsWith("{")).toBe(true);
  return rest;
}

describe("vecteurs Python de firefox_tools", () => {
  it("_err : code dérivé du message, message, correctif (indice ou fix) ; code fixe pour un message porteur de données (écart)", () => {
    for (const c of v.erreurs) {
      // Retired row: the vector's number message was turned into text by Python's str().
      if (typeof c.msg !== "string") continue;
      const { hint, ...reste } = c.kw;
      expect(errPw(c.msg, hint === undefined ? "" : (hint as string | null), reste), String(c.msg)).toEqual(
        versTs(c.valeur),
      );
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
      const c = { ...c0, ...DSL_TS[c0.target] };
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
    // Retired rows: a wait that is not text (`wait_after` is the text the model wrote) and an item cap that is not a number (the tool arguments give a whole number).
    for (const c of v.waits)
      if (typeof c.v === "string") expect(waitPayload(c.v), JSON.stringify(c.v)).toEqual(c.valeur);
    for (const c of v.clamps)
      if (typeof c.v === "number")
        expect(clampItems(c.v, c.defaut ?? 25), JSON.stringify(c.v)).toBe(c.valeur);
    for (const c of v.firsts) expect(first(...c.v)).toBe(c.valeur);
    for (const c of v.merges) expect(mergeValue(...c.v)).toBe(c.valeur);
    for (const c of v.targets) expect(mergeTarget(c.target, c.selector)).toBe(c.valeur);
    for (const c of v.verbes) expect(pwVerb(c.outil, c.args)).toBe(c.valeur);
  });

  it("charge du locateur, capture d'écran, nœuds AX", () => {
    for (const c of v.locateurs) expect(buildLocatorPayload(c.kw), JSON.stringify(c.kw)).toEqual(c.valeur);
    // Wanted deviations: a screenshot reply that is not a service reply gives the `invalid_response` envelope (cases 3 to 5 of the vectors), and none of the vector shapes of an inspection is a service reply (it has no `interactives`), so none is readable.
    const unreadable = {
      ok: false,
      error: "invalid_response",
      message: "The browser service sent a screenshot reply that could not be read.",
    };
    v.captures.forEach((c, i) =>
      expect(
        screenshotResult(c.r, {
          fullPage: typeof c.kw.full_page === "boolean" ? c.kw.full_page : undefined,
          target: c.kw.target,
        }),
        JSON.stringify(c.r),
      ).toEqual([3, 4, 5].includes(i) ? unreadable : c.valeur),
    );
    for (const c of v.inspections) expect(axExtractNodesFromInspect(c.r), JSON.stringify(c.r)).toBeNull();
  });

  it(`résultats rognés au budget (${v.budget} caractères JSON), enveloppe partielle au-delà du double`, () => {
    v.clips.forEach((c, i) => {
      // Retired rows: the budget counted Python's spelling (an é as six characters, spaced separators); measured as JSON text, these results clip differently.
      if (BUDGET_MOVED_CLIPS.has(i)) return;
      expect(withoutPartial(clipResult(c.obj)), String(i)).toEqual(withoutPartial(c.valeur));
    });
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

  /** The query is the platform's form encoding (`~` escaped, `*` kept; a boolean spelled `true`), the recorded one was Python's: the query now sent, by recorded query. A float wrapper is no parameter the tool host sends (its values are text and whole numbers): it is left out of that row. */
  const FORM_ENCODING: Readonly<Record<string, string>> = {
    "a=x+y%2Fz&%C3%A9=%C3%BC%26%3D%3F%23&n=1&f=1.5&f0=1.0&b=True":
      "a=x+y%2Fz&%C3%A9=%C3%BC%26%3D%3F%23&n=1&f=1.5&b=true",
    "l=1&l=a+b&t=~%2A%27%28%29%21.-_&vide=": "l=1&l=a+b&t=%7E*%27%28%29%21.-_&vide=",
  };

  it("paramètres de requête encodés comme requests (urlencode doseq, quote_plus, None omis)", () => {
    for (const c of v.params) {
      const params = Object.fromEntries(Object.entries(c.params).filter(([k]) => k !== "f0"));
      expect(encoderParams(params), JSON.stringify(c.params)).toBe(FORM_ENCODING[c.valeur] ?? c.valeur);
    }
  });

  it("points d'entrée : la liste du paquet est celle du source Python", () => {
    expect(POINTS_D_ENTREE.map(([m, e]) => [m, e])).toEqual(v.points_d_entree);
  });

  it("propriétaire : ajouté au corps (POST) ou aux paramètres (GET) ; IMPOSÉ quand l'appelant en donne un autre (écart)", () => {
    for (const c of v.proprietaires) {
      const attendu = c.valeur;
      const dejaLa =
        (c.methode === "GET" && c.params !== null && "owner" in c.params) ||
        (c.methode !== "GET" && typeof c.json === "object" && c.json !== null && "owner" in c.json);
      const r = avecProprietaire(c.owner, c.json, c.params, c.methode);
      if (!dejaLa) expect(r, JSON.stringify(c)).toEqual(attendu);
      else expect(c.methode === "GET" ? r[1]?.["owner"] : (r[0] as Dict)["owner"]).toBe(c.owner);
    }
  });
});

/** Réponses du service absentes des vecteurs Python : code stable hors 404 (écart voulu, ecarts-python.md de la v0.1.2 « Outils web »). */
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

/** Service absent : enveloppe du TS (écart voulu : le service est celui du bac, relancé au prochain outil). */
const SERVICE_ABSENT = {
  ok: false,
  error: "browser_service_unreachable",
  message: "The browser service of your sandbox did not answer.",
  fix: "Retry: the next pw_* call starts it again. If it keeps failing, tell the user to ask their administrator.",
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

  it("req : mêmes résultats et mêmes requêtes reçues que _req (propriétaire imposé)", async () => {
    for (const [i, c] of v.transport.req.entries()) {
      // Retired row: `/ok-gros` was clipped by the budget counted in Python's spelling (see BUDGET_MOVED_CLIPS).
      if (c.appel.e === "/ok-gros") continue;
      recu = [];
      const r = await client(c.appel).req(c.appel.m, c.appel.e, {
        json: c.appel.json,
        params: c.appel.params,
        timeout: c.appel.timeout,
      });
      expect(withoutParserMessage(withoutPartial(r)), JSON.stringify(c.appel)).toEqual(
        c.appel.ferme
          ? SERVICE_ABSENT
          : withoutParserMessage(withoutPartial(versTs(transportRows.req[i]?.resultat))),
      );
      // A boolean parameter is spelled `true` (Python spelled it `True`).
      const attendu = c.recu.map((x) =>
        typeof x.json === "object" && x.json !== null
          ? { ...x, json: { ...(x.json as Dict), owner: "alice" } }
          : Array.isArray(x.query)
            ? { ...x, query: x.query.map(([k, q]) => [k, k === "b" && q === "True" ? "true" : q]) }
            : x,
      );
      expect(recu, JSON.stringify(c.appel)).toEqual(attendu);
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
      expect(r, JSON.stringify(c.appel)).toEqual(transportRows.req_status[i]?.resultat);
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
    // A lone surrogate is sent as U+FFFD (the platform's form encoding); Python refused to encode it.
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

  it("code stable du service rendu à tout statut (écart : Python ne le lisait qu'en 404) ; sans code, code fixe sans donnée (écart) ; onglet actif rappelé (tab_hint)", async () => {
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
