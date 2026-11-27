// SPDX-License-Identifier: MIT
/** packages/browser/test/service-schemas.test.ts — the schemas of what the package reads from outside: 10,000 seeded arbitrary values per parse function (result agrees with an independent description of the shape, never a throw, input never mutated), plus the forms that stopped being read. */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal, journalStderr } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { recordAction } from "../src/ax-actions";
import { axNodeRowSchema, parseRows } from "../src/ax-rows-schema";
import { axExtractNodesFromInspect, ClientNavigateur, screenshotResult } from "../src/client";
import {
  parseAncestors,
  parseInspection,
  parsePageState,
  parseScreenshotReply,
  parseServiceError,
  parseSnapshot,
} from "../src/service-reply-schema";
import {
  extractPwScreenshotUrl,
  getPwSessionOwner,
  trackPwSessionOwnership,
  unregisterPwSessionOwner,
} from "../src/session";
import {
  parseChatMessageText,
  parsePwToolResult,
  parseSessionArgs,
  parseVerb,
} from "../src/tool-call-schema";
import { jugeRelaisBac } from "../src/url";
import { urlCouranteDeSession } from "../src/url-session";

// ── Seeded generator ──

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const pick = <T>(r: Rng, l: readonly T[]): T => l[Math.floor(r() * l.length)] as T;
const TEXTES = [
  "",
  "abc",
  " go ",
  "http://a.example/",
  "shot_abcdef012345_4.png",
  "button",
  "7",
  "__proto__",
  "\u0000",
];
const NOMBRES = [0, 1, -1, 7, 1.5, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY, -0];

/** An arbitrary JSON-like value (also bigint, undefined, own `__proto__` keys). */
function arb(r: Rng, depth = 0): unknown {
  const k = Math.floor(r() * (depth > 2 ? 7 : 10));
  if (k === 0) return null;
  if (k === 1) return undefined;
  if (k === 2) return r() < 0.5;
  if (k === 3) return pick(r, NOMBRES);
  if (k === 4) return pick(r, TEXTES);
  if (k === 5) return BigInt(Math.floor(r() * 1e6));
  if (k === 6) return pick(r, TEXTES);
  if (k === 7) return Array.from({ length: Math.floor(r() * 4) }, () => arb(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 4); i > 0; i--)
    Object.defineProperty(o, pick(r, ["a", "error", "url", "__proto__", "constructor"]), {
      value: arb(r, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return o;
}

/** An object whose keys take a good value half of the time, an arbitrary one otherwise. */
function shaped(r: Rng, bons: Record<string, () => unknown>): unknown {
  const o: Record<string, unknown> = {};
  for (const [k, bon] of Object.entries(bons)) {
    const t = r();
    if (t < 0.45) o[k] = bon();
    else if (t < 0.6) o[k] = arb(r, 1);
  }
  return o;
}
const quelconque = (r: Rng, bons: Record<string, () => unknown>): unknown =>
  r() < 0.15 ? arb(r) : shaped(r, bons);

const estObjet = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const texteOuAbsent = (v: unknown): boolean => v === undefined || typeof v === "string";
const entierPositif = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const quatreTextes = (n: unknown): boolean =>
  estObjet(n) && ["role", "type", "name", "text"].every((k) => typeof n[k] === "string");

let avertissements: string[] = [];
beforeEach(() => {
  avertissements = [];
  brancherJournal((d) => ({
    ...journalStderr(d),
    warn: (...a: unknown[]) => avertissements.push(a.join(" ")),
  }));
});
afterEach(() => brancherJournal(null));

const N = 10_000;

/** Runs `n` seeded values: the parse never throws, leaves its input alone, and agrees with `oracle` about whether it matches. */
function preuve<T>(
  nom: string,
  generer: (r: Rng) => unknown,
  lire: (v: unknown) => T,
  oracle: (v: unknown) => boolean,
  verifier?: (resultat: NonNullable<T>, v: unknown) => void,
): void {
  it(`${nom}: ${N} arbitrary values`, () => {
    const r = mulberry32(nom.length * 7919);
    let acceptes = 0;
    for (let i = 0; i < N; i++) {
      const v = generer(r);
      const avant = structuredClone(v);
      const sortie = lire(v);
      expect(v).toEqual(avant);
      const attendu = oracle(v);
      expect(sortie !== null && sortie !== undefined, `${nom} #${i}`).toBe(attendu);
      if (attendu) {
        acceptes++;
        verifier?.(sortie as NonNullable<T>, v);
      }
    }
    expect(acceptes, "the generator reaches the accepted shape").toBeGreaterThan(N / 100);
  });
}

describe("replies of the browser service", () => {
  preuve(
    "parseServiceError",
    (r) =>
      quelconque(r, {
        error: () => pick(r, TEXTES),
        code: () => pick(r, TEXTES),
        fix: () => pick(r, TEXTES),
        tab_hint: () => pick(r, TEXTES),
        active_tab: () => 1,
      }),
    parseServiceError,
    (v) =>
      estObjet(v) &&
      typeof v["error"] === "string" &&
      texteOuAbsent(v["code"]) &&
      texteOuAbsent(v["fix"]) &&
      texteOuAbsent(v["tab_hint"]),
    (s, v) => expect(s.raw).toBe(v),
  );
  preuve(
    "parsePageState",
    (r) =>
      quelconque(r, { error: () => pick(r, TEXTES), url: () => pick(r, TEXTES), page: () => ({ a: 1 }) }),
    parsePageState,
    (v) => estObjet(v) && texteOuAbsent(v["error"]) && texteOuAbsent(v["url"]),
    (s, v) => expect(s.raw).toBe(v),
  );
  preuve(
    "parseSnapshot",
    (r) => quelconque(r, { url: () => pick(r, TEXTES), title: () => "t" }),
    parseSnapshot,
    (v) => estObjet(v) && typeof v["url"] === "string",
  );
  preuve(
    "parseScreenshotReply",
    (r) =>
      quelconque(r, {
        error: () => pick(r, TEXTES),
        screenshot: () => pick(r, [...TEXTES, null]),
        screenshot_step: () => pick(r, [1, 2, 9, 0, -1]),
        elements: () => [{ a: 1 }],
      }),
    parseScreenshotReply,
    (v) =>
      estObjet(v) &&
      texteOuAbsent(v["error"]) &&
      (v["screenshot"] === undefined || v["screenshot"] === null || typeof v["screenshot"] === "string") &&
      (v["screenshot_step"] === undefined || entierPositif(v["screenshot_step"])) &&
      (v["elements"] === undefined || Array.isArray(v["elements"])),
  );
  preuve(
    "parseInspection",
    (r) =>
      quelconque(r, {
        interactives: () =>
          Array.from({ length: Math.floor(r() * 4) }, () =>
            quelconque(r, {
              role: () => pick(r, TEXTES),
              type: () => "t",
              name: () => pick(r, TEXTES),
              text: () => "x",
            }),
          ),
      }),
    parseInspection,
    (v) => estObjet(v) && Array.isArray(v["interactives"]) && v["interactives"].every(quatreTextes),
  );
  preuve(
    "parseAncestors",
    (r) =>
      r() < 0.2
        ? arb(r)
        : Array.from({ length: Math.floor(r() * 4) }, () =>
            quelconque(r, {
              tag: () => pick(r, TEXTES),
              role: () => pick(r, TEXTES),
              name: () => pick(r, TEXTES),
            }),
          ),
    parseAncestors,
    (v) =>
      Array.isArray(v) &&
      v.every((n) => estObjet(n) && ["tag", "role", "name"].every((k) => typeof n[k] === "string")),
  );

  it("readers built on them never throw and give the declared shapes", () => {
    const r = mulberry32(4242);
    for (let i = 0; i < N; i++) {
      const v = quelconque(r, {
        screenshot: () => "a.png",
        screenshot_step: () => 3,
        error: () => "x",
        elements: () => [1],
        interactives: () => [{ role: "a", type: "b", name: "", text: "t" }],
      });
      const nom = axExtractNodesFromInspect(v);
      for (const n of nom) expect(n.role !== "" && typeof n.name === "string").toBe(true);
      const s = screenshotResult(v);
      expect(s === v || (estObjet(s) && (s["ok"] === true || s["error"] === "invalid_response"))).toBe(true);
    }
  });
});

describe("tool calls and results", () => {
  it(`parseVerb: ${N} arbitrary values`, () => {
    const r = mulberry32(17);
    for (let i = 0; i < N; i++) {
      const v = quelconque(r, { action: () => pick(r, TEXTES), do: () => pick(r, TEXTES), op: () => null });
      const avant = structuredClone(v);
      const verbe = parseVerb(["action", "do"], v);
      expect(v).toEqual(avant);
      const o = estObjet(v) ? v : null;
      const conforme =
        o !== null &&
        ["action", "do"].every((k) => o[k] === undefined || o[k] === null || typeof o[k] === "string");
      const premier = conforme
        ? ["action", "do"].map((k) => o[k]).find((x) => typeof x === "string" && x.trim() !== "")
        : undefined;
      expect(verbe, `#${i}`).toBe(typeof premier === "string" ? premier.trim() : "");
    }
  });
  preuve(
    "parseSessionArgs",
    (r) => quelconque(r, { session_id: () => pick(r, TEXTES), sid: () => pick(r, [...TEXTES, null]) }),
    parseSessionArgs,
    (v) =>
      estObjet(v) &&
      [v["session_id"], v["sid"]].every((x) => x === undefined || x === null || typeof x === "string"),
  );
  preuve(
    "parsePwToolResult",
    (r) => {
      const v = quelconque(r, {
        session_id: () => pick(r, TEXTES),
        ok: () => r() < 0.5,
        error: () => pick(r, TEXTES),
        screenshot: () => pick(r, [...TEXTES, null]),
        screenshot_step: () => pick(r, [1, 5, 0, -2]),
        vision_screenshot: () => "v.jpg",
      });
      return r() < 0.1
        ? "{broken"
        : JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? Number(x) : x));
    },
    (v) => parsePwToolResult(v as string, "result"),
    (t) => {
      let d: unknown;
      try {
        d = JSON.parse(t as string);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return false;
      }
      return (
        estObjet(d) &&
        texteOuAbsent(d["session_id"]) &&
        (d["ok"] === undefined || typeof d["ok"] === "boolean") &&
        texteOuAbsent(d["error"]) &&
        (d["screenshot"] === undefined || d["screenshot"] === null || typeof d["screenshot"] === "string") &&
        (d["screenshot_step"] === undefined || entierPositif(d["screenshot_step"])) &&
        texteOuAbsent(d["vision_screenshot"])
      );
    },
  );
  it(`parseChatMessageText: ${N} arbitrary values`, () => {
    const r = mulberry32(31);
    for (let i = 0; i < N; i++) {
      const v = quelconque(r, { role: () => "tool", content: () => pick(r, [...TEXTES, null]) });
      const avant = structuredClone(v);
      const t = parseChatMessageText(v);
      expect(v).toEqual(avant);
      const message =
        estObjet(v) &&
        (v["content"] === undefined ||
          v["content"] === null ||
          typeof v["content"] === "string" ||
          Array.isArray(v["content"]));
      expect(t === undefined, `#${i}`).toBe(!message);
      if (estObjet(v) && typeof v["content"] === "string") expect(t).toBe(v["content"]);
    }
  });
  it("parseChatMessageText: text, parts or nothing; undefined when the value is not a message", () => {
    expect(parseChatMessageText({ content: "x" })).toBe("x");
    expect(parseChatMessageText({ content: [{ type: "image" }] })).toBeNull();
    expect(parseChatMessageText({})).toBeNull();
    for (const mauvais of [5, null, "x", [1], { content: 5 }])
      expect(parseChatMessageText(mauvais)).toBeUndefined();
  });
});

/** Like `shaped` but each key is good nine times out of ten (a whole valid row is then likely). */
function bien(r: Rng, bons: Record<string, () => unknown>): unknown {
  const o: Record<string, unknown> = {};
  for (const [k, bon] of Object.entries(bons)) if (r() < 0.95) o[k] = r() < 0.9 ? bon() : arb(r, 1);
  return o;
}

describe("AX rows", () => {
  const ligne = (r: Rng): unknown =>
    (r() < 0.5
      ? (b: Record<string, () => unknown>) => bien(r, b)
      : (b: Record<string, () => unknown>) => quelconque(r, b))({
      id: () => pick(r, [1, 2, 7]),
      path: () => pick(r, TEXTES),
      parent_id: () => pick(r, [1, null]),
      node_type: () => "element",
      region_tag: () => pick(r, [null, "main"]),
      role: () => "button",
      name: () => pick(r, TEXTES),
      node_key: () => "k",
      verified_count: () => pick(r, [0, 3]),
      last_ok: () => pick(r, [1.5, null]),
      stale: () => pick(r, [0, 1, 2, true]),
    });
  const oracle = (l: unknown): boolean =>
    estObjet(l) &&
    Number.isSafeInteger(l["id"]) &&
    typeof l["path"] === "string" &&
    (l["parent_id"] === null || Number.isSafeInteger(l["parent_id"])) &&
    ["node_type", "role", "name", "node_key"].every((k) => typeof l[k] === "string") &&
    (l["region_tag"] === null || typeof l["region_tag"] === "string") &&
    Number.isSafeInteger(l["verified_count"]) &&
    (l["last_ok"] === null || (typeof l["last_ok"] === "number" && Number.isFinite(l["last_ok"]))) &&
    (l["stale"] === 0 || l["stale"] === 1);
  it(`parseRows: ${N} arbitrary rows, a row that does not match is skipped and traced`, () => {
    const r = mulberry32(99);
    const lignes = Array.from({ length: N }, () => ligne(r));
    const avant = structuredClone(lignes);
    const sortie = parseRows(axNodeRowSchema, lignes, "[test] row");
    expect(lignes).toEqual(avant);
    expect(sortie.length).toBe(lignes.filter(oracle).length);
    expect(sortie.length).toBeGreaterThan(N / 100);
    for (const s of sortie) expect(typeof s.stale).toBe("boolean");
    expect(avertissements.length).toBeGreaterThan(0);
    expect(avertissements.join("\n")).not.toContain("__proto__");
  });
});

// ── Forms that stopped being read (each is listed in the lot report) ──

describe("forms that are no longer read", () => {
  let dossier = "";
  let serveur: Server;
  let socket = "";
  let rep = { statut: 200, texte: "{}" };
  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-nav-schemas-"));
    socket = join(dossier, "s.sock");
    serveur = createServer((_req, res) => {
      res.writeHead(rep.statut, { "content-type": "application/json" });
      res.end(rep.texte);
    });
    await new Promise<void>((fin) => serveur.listen(socket, fin));
    process.env["PW_OWNERS_DIR"] = join(dossier, "owners");
  });
  afterAll(async () => {
    serveur.closeAllConnections();
    await new Promise<void>((fin) => serveur.close(() => fin()));
    rmSync(dossier, { recursive: true, force: true });
    delete process.env["PW_OWNERS_DIR"];
  });
  const service = (): { socket: string; jeton: string } => ({ socket, jeton: "" });

  it("an error body that is not JSON gives the generic envelope and a warning that omits the body", async () => {
    rep = { statut: 500, texte: "{secret-body" };
    const r = await new ClientNavigateur({ owner: "alice", service: service(), delaiS: 5 }).req("GET", "/x");
    expect(r).toMatchObject({ ok: false, error: "service_error", message: "Playwright error (500)" });
    expect(avertissements).toHaveLength(1);
    expect(avertissements.join("\n")).not.toContain("secret-body");
  });

  it("an error body whose fields have another type is malformed: generic envelope, issue path traced, no value", async () => {
    rep = { statut: 500, texte: '{"error": "boom", "code": 7, "fix": "SECRET-TEXT"}' };
    const r = await new ClientNavigateur({ owner: "alice", service: service(), delaiS: 5 }).req("GET", "/x");
    expect(r).toMatchObject({ error: "service_error", message: "Playwright error (500)" });
    expect(avertissements.join("\n")).toContain("code");
    expect(avertissements.join("\n")).not.toContain("boom");
  });

  it("the session URL is the url of the snapshot; a current_url alone is not read", async () => {
    rep = { statut: 200, texte: '{"url": "http://a.example/"}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBe("http://a.example/");
    rep = { statut: 200, texte: '{"current_url": "http://c.example/"}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBeNull();
    rep = { statut: 200, texte: '{"url": ""}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBeNull();
  });

  it("a start result names its session by session_id only", async () => {
    await unregisterPwSessionOwner("SESSIONBBB1");
    await trackPwSessionOwnership("pw_session", { action: "start" }, '{"sid": "SESSIONBBB1"}', "alice");
    expect(await getPwSessionOwner("SESSIONBBB1")).toBeNull();
    await trackPwSessionOwnership(
      "pw_session",
      { action: "start" },
      '{"session_id": "SESSIONBBB1"}',
      "alice",
    );
    expect(await getPwSessionOwner("SESSIONBBB1")).toBe("alice");
    await unregisterPwSessionOwner("SESSIONBBB1");
  });

  it("a malformed session_id never falls back to sid", () => {
    const data = '{"screenshot_step": 3}';
    expect(extractPwScreenshotUrl("pw_page", { session_id: 5, sid: "abcdef012345" }, data, 1)).toBeNull();
    expect(extractPwScreenshotUrl("pw_page", { session_id: 0, sid: "abcdef012345" }, data, 1)).toBeNull();
    expect(
      extractPwScreenshotUrl("pw_page", { session_id: "", sid: "abcdef012345" }, data, 1),
    ).not.toBeNull();
    expect(
      extractPwScreenshotUrl("pw_page", { session_id: null, sid: "abcdef012345" }, data, 1),
    ).not.toBeNull();
  });

  it("an action whose ancestors are not a list of objects is not recorded", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      const a = {
        url: "https://s.example/p",
        role: "link",
        name: "Plat",
        result: { ok: true },
        locatorKw: { css: "a" },
      };
      expect(await recordAction(t.base, { ...a, ancestors: ["x", 5] })).toBeNull();
      expect(
        await recordAction(t.base, { ...a, ancestors: [{ tag: "nav", role: "navigation", name: "Menu" }] }),
      ).toBe("saved");
      expect(await recordAction(t.base, { ...a, ancestors: null })).toBe("saved");
    } finally {
      await t.fermer();
    }
  });

  it("a network profile whose mode is none of none, bridge, allowlist_ip is refused like none, with the same text", async () => {
    const juge = (mode: unknown): ReturnType<typeof jugeRelaisBac> =>
      jugeRelaisBac(() => ({ id: "web", mode, ips: [], domains: [], ports: [] }) as never, {
        allowlist: [],
        resoudre: async () => ["93.184.216.34"],
      });
    const refus = await juge("none")("example.org", 443);
    expect(refus.ok).toBe(false);
    for (const mode of ["BRIDGE", 5, null, undefined, ["bridge"], "open"])
      expect(await juge(mode)("example.org", 443)).toEqual(refus);
    expect((await juge("bridge")("example.org", 443)).ok).toBe(true);
  });
});
