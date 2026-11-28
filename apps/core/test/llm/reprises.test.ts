// SPDX-License-Identifier: MIT
/** apps/core/test/llm/reprises.test.ts — taxonomie des pannes LLM, messages, Retry-After et dates HTTP, attentes annulables et pause entre tentatives. */
import "./environnement-fournisseurs";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ErreurPython } from "@elpis/common";

import { lireVecteurs } from "../vecteurs-moteur";
import { FauxServeur } from "./faux-serveur";
import { moteurFrais, urlLlama } from "./moteur-frais";
import type { Moteur } from "./moteur-frais";

interface Description {
  fatale: boolean;
  chargement: boolean;
  famille: string;
  message_utilisateur: string;
  fournisseur: string;
  detail: string;
  detail_3: string;
  corps_lu: string;
}

interface VecteursReprises {
  messages_famille: Record<string, string>;
  http: ({ code: number; corps: string } & Description)[];
  transport: ({ type: string } & Description)[];
  autres: ({ cas: string } & Description)[];
  llm_failure: { message: string; kind: string; detail: string };
  retry_after: { en_tetes: Record<string, string> | null; secondes: number | null }[];
  backoff: { tentative: number; base: number | null; plafond: number | null; max: number }[];
  fournisseur: ({
    statut: unknown;
    corps: unknown;
    url: string | null;
    message_demande: string;
    code: number;
    texte: string;
    url_requete: string;
    message: string;
  } & Description)[];
}

/** Dates from the Python parity vectors that the strict parser reads the same way: [text, epoch seconds] ; `null` = impossible or malformed, so the backoff applies. */
const AGREED_DATES: [string, number | null][] = [
  ["Wed, 21 Oct 2015 07:28:00 GMT", 1445412480.0],
  ["Sunday, 06-Nov-94 08:49:37 GMT", 784111777.0],
  ["Sun Nov  6 08:49:37 1994", 784111777.0],
  ["Mon, 32 Jan 2024 00:00:00 GMT", null],
  ["Wed, 29 Feb 2023 00:00:00 GMT", null],
  ["Fri, 15 Mar 2024 12:00:00 +2500", null],
  ["2015-10-21T07:28:00Z", null],
  ["", null],
  ["   ", null],
  ["Wed, 21 Oct 2015 24:00:00 GMT", null],
  ["Wed, 21 Oct ²015 07:28:00 GMT", null],
  ["Wed, 21 Octobre 2015 07:28:00 GMT", null],
];

/** Python-vector dates that are not one of the three RFC 9110 forms (numeric or named zones, RFC 2822 variants, odd spacing): the strict parser returns null so the backoff applies. */
const NOT_HTTP_DATES = new Set([
  "Wed, 21 Oct 2015 07:28:00 +0200",
  "21 Oct 2015 07:28:00 -0000",
  "Thu, 01 Jan 1970 00:00:00 UT",
  "Sun, 06 Nov 1994 08:49:37 EST",
  "Tue, 29 Feb 2024 23:59:59 PDT",
  "1 jan 2030 10:00 +0130",
  "01 January 2031 10:00:05",
  "Sat, 16 Mar 24 12:00:00 Z",
  "Sat, 16 Mar 69 12:00:00 Z",
  "Sat, 16 Mar 68 12:00:00 Z",
  "Wed,21 Oct 2015 07:28:00 GMT",
  "Wed, 21 Oct 2015 7.28.00 GMT",
  "Wed, 21 Oct 2015 07:28 GMT",
  "oct 21 2015 07:28:00 GMT",
  "Wed, 21 Oct 2015, 07:28:00, GMT",
]);

const V = lireVecteurs<VecteursReprises>("moteur-reprises");
let m: Moteur;
let s: FauxServeur;

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  m = await moteurFrais(urlLlama(s.url));
});

afterAll(async () => {
  await m.fermer();
  await s.arreter();
});

afterEach(() => {
  vi.restoreAllMocks();
  m.reprises.forgetLlmSuccess();
});

function erreurHttp(code: number, corps: string, entetes: Record<string, string> | null = null) {
  const requete = { method: "POST", url: "http://moteur.invalid/v1/chat/completions" };
  const reponse = new m.client.ReponseHttp({
    statusCode: code,
    request: requete,
    text: corps,
    headers: entetes,
  });
  return new m.client.HTTPStatusError(`HTTP ${code}`, { request: requete, response: reponse });
}

function decrire(e: unknown): Description {
  const r = m.reprises;
  return {
    fatale: r.llmErrorIsFatal(e),
    chargement: r.llmErrorIsLoading(e),
    famille: r.llmErrorKind(e),
    message_utilisateur: r.llmErrorUserMessage(e),
    fournisseur: r.providerMessage(e),
    detail: r.llmErrorDetail(e),
    detail_3: r.llmErrorDetail(e, 3),
    corps_lu: r.errorBodyText(e),
  };
}

function sansCles<T extends object>(o: T, cles: string[]): Description {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !cles.includes(k))) as unknown as Description;
}

describe("vecteurs Python", () => {
  it("messages par famille", () => {
    expect(m.reprises.KIND_MESSAGES).toEqual(V.messages_famille);
  });

  it("erreurs HTTP : fatale, chargement, famille, message, message du fournisseur, détail, corps", () => {
    // Retired: a provider message that is not text, shown through its Python spelling, a body that is the bare literal NaN or Infinity, and a status that is not a number.
    const nonText = (corps: string): boolean => {
      try {
        const body = JSON.parse(corps) as Record<string, unknown> | null;
        const error = body?.["error"] as Record<string, unknown> | null | undefined;
        return [error?.["message"], error?.["detail"], body?.["message"], body?.["detail"]].some(
          (v) => v !== undefined && v !== null && typeof v !== "string",
        );
      } catch (e) {
        if (e instanceof SyntaxError) return false;
        throw e;
      }
    };
    for (const c of V.http.filter(
      (r) => Number.isFinite(r.code) && !nonText(r.corps) && !/^\s*-?(NaN|Infinity)\s*$/.test(r.corps),
    ))
      expect(decrire(erreurHttp(c.code, c.corps)), `${c.code} ${c.corps.slice(0, 60)}`).toEqual(
        sansCles(c, ["code", "corps"]),
      );
  });

  it("pannes de transport et erreurs étrangères", () => {
    const classes: Record<string, new (message: string) => Error> = {
      ConnectError: m.client.ConnectError,
      ConnectTimeout: m.client.ConnectTimeout,
      ReadTimeout: m.client.ReadTimeout,
      WriteTimeout: m.client.WriteTimeout,
      PoolTimeout: m.client.PoolTimeout,
      RemoteProtocolError: m.client.RemoteProtocolError,
      ReadError: m.client.ReadError,
    };
    for (const c of V.transport) {
      const Classe = classes[c.type];
      expect(Classe, c.type).toBeDefined();
      if (Classe) expect(decrire(new Classe("panne de transport")), c.type).toEqual(sansCles(c, ["type"]));
    }
    const autres: Record<string, unknown> = {
      aucune: null,
      runtime: Object.assign(new Error("boum"), { name: "RuntimeError" }),
      valeur: new ErreurPython("ValueError", "x".repeat(400)),
    };
    for (const c of V.autres) expect(decrire(autres[c.cas]), c.cas).toEqual(sansCles(c, ["cas"]));
  });

  it("LLMFailure : message actionnable, famille, détail avec le nombre de tentatives", () => {
    const corps = V.http.find((c) => c.corps.includes("exceeds the available context size"))?.corps ?? "";
    const e = new m.reprises.LLMFailure(erreurHttp(400, corps), { attempts: 2 });
    expect({ message: e.message, kind: e.kind, detail: e.detail }).toEqual(V.llm_failure);
  });

  it("Retry-After (secondes, millisecondes, illisible) borné à 60 s", () => {
    const unusable = new Map<string, number | null>([
      [JSON.stringify({ "retry-after": "-3" }), null],
      [JSON.stringify({ "retry-after": "nan" }), null],
      [JSON.stringify({ "retry-after": "inf" }), null],
      [JSON.stringify({ "retry-after": "1_0" }), null],
      [JSON.stringify({ "retry-after-ms": "abc", "retry-after": "5" }), 5],
    ]);
    for (const c of V.retry_after) {
      const e = c.en_tetes === null ? new m.client.ReadTimeout("") : erreurHttp(429, "", c.en_tetes);
      const key = JSON.stringify(c.en_tetes);
      expect(m.reprises.retryAfterSeconds(e), key).toBe(unusable.has(key) ? unusable.get(key) : c.secondes);
    }
    const dans30s = new Date(Date.now() + 30_000).toUTCString();
    const delai = m.reprises.retryAfterSeconds(erreurHttp(429, "", { "retry-after": dans30s }));
    expect(delai).toBeGreaterThan(28);
    expect(delai).toBeLessThanOrEqual(30);
  });

  it("Retry-After as an HTTP date: IMF-fixdate, RFC 850 and asctime, capped; unreadable = null", () => {
    const delay = (raw: string, epoch: number) =>
      m.reprises.retryAfterSeconds(erreurHttp(429, "", { "retry-after": raw }), () => epoch);
    expect(delay("Sun, 06 Nov 1994 08:49:37 GMT", 784111777 - 10)).toBe(10);
    expect(delay("Sunday, 06-Nov-94 08:49:37 GMT", 784111777 - 7)).toBe(7);
    expect(delay("Sun Nov  6 08:49:37 1994", 784111777 - 3)).toBe(3);
    expect(delay("Sun, 06 Nov 1994 08:49:37 GMT", 784111777 - 500)).toBe(60);
    expect(delay("Sun, 06 Nov 1994 08:49:37 GMT", 784111777 + 500)).toBe(0);
    expect(delay("not a date", 0)).toBeNull();
    expect(delay("", 0)).toBeNull();
  });

  it("strict HTTP-date parsing agrees with the Python vectors except where Python was lenient", () => {
    const rows: string[] = [];
    for (const [raw, epoch] of AGREED_DATES) {
      const delay = m.reprises.retryAfterSeconds(
        erreurHttp(429, "", { "retry-after": raw }),
        () => (epoch ?? 5) - 5,
      );
      if (delay !== (epoch === null ? null : 5))
        rows.push(`${JSON.stringify(raw)} epoch=${epoch} delay=${delay}`);
    }
    for (const raw of NOT_HTTP_DATES) {
      const delay = m.reprises.retryAfterSeconds(erreurHttp(429, "", { "retry-after": raw }), () => 0);
      if (delay !== null) rows.push(`${JSON.stringify(raw)} should be rejected, got ${delay}`);
    }
    expect(rows).toEqual([]);
  });

  it("non-ASCII digits are not HTTP-dates (they cannot even travel in a header, so the parser is called directly)", () => {
    for (const raw of [
      "Wed, 21 Oct \u0662\u0660\u0661\u0665 07:28:00 GMT",
      "Wed, \u06621 Oct 2015 07:28:00 GMT",
    ])
      expect(m.reprises.parseHttpDate(raw, 0), raw).toBeNull();
  });

  it("zone-less HTTP-dates (asctime) are read as GMT whatever the host time zone", () => {
    const previous = process.env["TZ"];
    try {
      for (const tz of ["Pacific/Auckland", "America/Los_Angeles", "UTC"]) {
        process.env["TZ"] = tz;
        const raw = "Sun Nov  6 08:49:37 1994";
        const delay = m.reprises.retryAfterSeconds(
          erreurHttp(429, "", { "retry-after": raw }),
          () => 784111777 - 5,
        );
        expect(delay, tz).toBe(5);
      }
    } finally {
      if (previous === undefined) delete process.env["TZ"];
      else process.env["TZ"] = previous;
    }
  });

  it("rejects merged headers, partial dates, rollover and 24:00:00 so the backoff applies", () => {
    for (const raw of [
      "5, 10",
      "1 2",
      "2025-01-01",
      "Mon, 31 Feb 2025 00:00:00 GMT",
      "Wed, 21 Oct 2015 24:00:00 GMT",
      "Wed, 21 Oct 2015 07:28:00 EST",
      "Wed, 21 Oct 2015 07:28:00 +01:00",
      "Wed, 21 Oct 2015 07:28:00",
    ])
      expect(
        m.reprises.retryAfterSeconds(erreurHttp(429, "", { "retry-after": raw }), () => 0),
        raw,
      ).toBeNull();
  });

  it("RFC 850 two-digit years more than 50 years ahead mean the previous century", () => {
    const at = (year: number) => Date.UTC(year, 0, 1) / 1000;
    const raw = "Sunday, 06-Nov-94 08:49:37 GMT";
    // now = 2026: 94 -> 2094 is > 2076, so 1994
    expect(m.reprises.parseHttpDate(raw, at(2026))).toBe(Date.UTC(1994, 10, 6, 8, 49, 37) / 1000);
    // now = 2060: 94 -> 2094 is within 50 years
    expect(m.reprises.parseHttpDate(raw, at(2060))).toBe(Date.UTC(2094, 10, 6, 8, 49, 37) / 1000);
  });

  it("backoff à gigue complète : plafond min(cap, base·2^tentative)", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    for (const c of V.backoff)
      expect(
        m.reprises.backoffDelay(c.tentative, { base: c.base ?? undefined, cap: c.plafond ?? undefined }),
        JSON.stringify(c),
      ).toBe(c.max);
  });

  it("provider message: a null field is absent, a list or an object is shown as compact JSON", () => {
    const shown = (body: unknown): string =>
      m.reprises.providerMessage(erreurHttp(422, JSON.stringify(body)));
    expect(shown({ error: { message: "bad tool schema", detail: null } })).toBe("bad tool schema");
    expect(shown({ error: { message: null, detail: "from detail" } })).toBe("from detail");
    expect(shown({ message: { detail: [{ loc: ["body"], msg: "field required" }] } })).toBe(
      '{"detail":[{"loc":["body"],"msg":"field required"}]}',
    );
    expect(shown({ detail: [{ loc: ["body"], msg: "field required" }] })).toBe(
      '[{"loc":["body"],"msg":"field required"}]',
    );
    expect(shown({ error: 42, message: "top level" })).toBe("top level");
    expect(shown({ error: null })).toBe("");
  });

  it("erreur du fournisseur remise en forme HTTP (URL par défaut)", () => {
    // Retired rows: a status that is text or absent, a body that is not text (the callers pass a number and a string).
    for (const c of V.fournisseur.filter(
      (r) => typeof r.statut === "number" && r.statut > 0 && typeof r.corps === "string",
    )) {
      const e = m.reprises.providerHttpError(Number(c.statut), String(c.corps), {
        message: c.message_demande,
        ...(c.url !== null ? { url: c.url } : {}),
      });
      const ctx = JSON.stringify([c.statut, c.url]);
      expect(e.response.statusCode, ctx).toBe(c.code);
      expect(e.response.text, ctx).toBe(c.texte);
      expect(e.request.url, ctx).toBe(c.url_requete);
      expect(e.message, ctx).toBe(c.message);
      expect(decrire(e), ctx).toEqual(
        sansCles(c, ["statut", "corps", "url", "message_demande", "code", "texte", "url_requete", "message"]),
      );
    }
  });
});

describe("attentes et pause entre tentatives", () => {
  it("sommeil découpé : l'annulation coupe dans la tranche (drapeau ou signal)", async () => {
    let stop = false;
    setTimeout(() => (stop = true), 30);
    const t0 = performance.now();
    await expect(m.reprises.cancelAwareSleep(5, () => stop)).rejects.toBeInstanceOf(m.client.CancelledError);
    expect(performance.now() - t0).toBeLessThan(1000);
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 30);
    await expect(m.reprises.cancelAwareSleep(5, null, ctl.signal)).rejects.toBeInstanceOf(
      m.client.CancelledError,
    );
    await m.reprises.cancelAwareSleep(0.05, null);
  });

  it("attente de /health : 503 puis 200, échéance, annulation", async () => {
    let n = 0;
    s.route("GET /health", (_q, rep) => {
      rep.writeHead(n++ < 2 ? 503 : 200);
      rep.end();
    });
    expect(await m.reprises.waitLlamaReady(5, { pollS: 0.01 })).toBe(true);
    expect(n).toBe(3);
    expect(await m.reprises.waitLlamaReady(0.05, { probe: () => Promise.resolve(503), pollS: 0.01 })).toBe(
      false,
    );
    expect(
      await m.reprises.waitLlamaReady(1, { probe: () => Promise.reject(new Error("x")), pollS: 0.3 }),
    ).toBe(false);
    await expect(m.reprises.waitLlamaReady(5, { isCancelled: () => true })).rejects.toBeInstanceOf(
      m.client.CancelledError,
    );
  });

  it("503 ou redémarrage d'un llama.cpp : attendre /health avant de retenter ; ailleurs Retry-After puis backoff", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const attentes: unknown[] = [];
    const attendrePret = (maxWaitS?: number | null) => {
      attentes.push(maxWaitS);
      return Promise.resolve(true);
    };
    await m.reprises.retryPause(erreurHttp(503, ""), 0, { attendrePret });
    expect(attentes).toHaveLength(1);
    await m.reprises.retryPause(new m.client.ConnectError("x"), 0, { attendrePret });
    expect(attentes).toHaveLength(1);
    m.reprises.noteLlmSuccess();
    expect(m.reprises.engineWasAlive()).toBe(true);
    await m.reprises.retryPause(new m.client.ConnectError("x"), 0, { attendrePret });
    expect(attentes).toHaveLength(2);
    const distant = new m.cible.LlmTarget({ isDefault: false, providerType: "openai", baseUrl: "http://x" });
    await m.cible.useLlmTarget(distant, () =>
      m.reprises.retryPause(erreurHttp(503, ""), 0, { attendrePret }),
    );
    expect(attentes).toHaveLength(2);
    const t0 = performance.now();
    await m.reprises.retryPause(erreurHttp(429, "", { "retry-after-ms": "120" }), 0);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(100);
    const eng = new m.moteurs.EngineRef({ key: "conn:4", baseRoot: "http://x" });
    expect(m.moteurs.useEngine(eng, () => m.reprises.engineWasAlive())).toBe(false);
  });
});
