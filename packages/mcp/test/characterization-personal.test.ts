// SPDX-License-Identifier: MIT
/** packages/mcp/test/characterization-personal.test.ts — what the account's stored personal MCP entries give: public view, connection configuration, merge on save and URL guard, for 2,000 seeded entries shaped like real ones (pinned by one hash) and for odd forms (form to outcome). */
import "./environnement";

import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

import type { Base } from "@elpis/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  brancherCoffreMcp,
  brancherGardeUrl,
  mergePersonalMcp,
  personalPublic,
  personalToConfig,
  prechaufferGardeUrl,
  resolveForAgents,
  secretsPerso,
  serveurDePortee,
  StdioRefused,
  UrlNotAllowed,
} from "../src";
import type { EtatSecrets, SecretsServeur } from "../src";
import { oublierVerdictsUrl } from "../src/serveurs";
import { coffreSimule } from "./aides";

const BASE = {} as Base;
const ACTOR = { userId: 1, username: null };
const sim = coffreSimule();

beforeAll(() => {
  brancherCoffreMcp(sim.coffre);
  brancherGardeUrl(async (url) => (url.includes("interne") ? "blocked_ip (10.0.0.1)" : null));
});
afterAll(() => {
  brancherGardeUrl(null);
  brancherCoffreMcp(null);
});

/** Seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MODES = ["", "bearer", "header", "basic", "raw"];
const TYPES = ["sse", "http", "stdio"];

async function entry(r: () => number, i: number): Promise<Record<string, unknown>> {
  const pick = <T>(l: readonly T[]): T => l[Math.floor(r() * l.length)] as T;
  const type = pick(TYPES);
  const id = r() < 0.2 ? 1000 + i : `s${i}`;
  const e: Record<string, unknown> = { id, name: `Server ${i}`, type };
  if (type === "stdio") e["command"] = `run-${i % 7}`;
  else e["url"] = r() < 0.15 ? `http://interne-${i}.lan/mcp` : `https://host${i % 50}.example/mcp`;
  if (r() < 0.6) e["visible"] = r() < 0.7;
  if (type !== "stdio") {
    const mode = pick(MODES);
    e["auth_mode"] = mode;
    e["auth_user"] = mode === "header" ? "X-Key" : mode === "basic" ? `user${i}` : "";
  }
  if (r() < 0.5) {
    const value: SecretsServeur = {
      auth: r() < 0.7 ? `tok${i}` : "",
      headers: r() < 0.5 && type !== "stdio" ? [{ name: "X-A", value: `a${i}` }] : [],
      env: type === "stdio" ? [{ name: "K", value: `v${i}` }] : [],
    };
    e["secret_id"] = await sim.coffre.ecrire(BASE, 1, serveurDePortee(id), value, null, ACTOR);
  }
  if (r() < 0.2) e["x_note"] = `note ${i}`;
  if (r() < 0.15 && type !== "stdio") e["authorization"] = `Bearer legacy${i}`;
  if (r() < 0.1 && type !== "stdio") e["headers"] = { "X-L": `l${i}` };
  if (r() < 0.1) e["secret_error"] = "undecryptable";
  return e;
}

async function outcomes(srv: Record<string, unknown>): Promise<unknown[]> {
  const etat: EtatSecrets = await secretsPerso(BASE, 1, srv);
  const out: unknown[] = [JSON.stringify(personalPublic(srv, etat)), etat.erreur];
  for (const confiance of [true, false]) {
    out.push(JSON.stringify(await personalToConfig(srv, { confiance, secrets: etat.valeur })));
    try {
      const m = await mergePersonalMcp([srv], [{ ...personalPublic(srv, etat), auth_secret: "" }], {
        confiance,
        secrets: new Map([[String(srv["id"]), etat]]),
      });
      out.push(JSON.stringify(m.map((f) => [f.entree, f.valeur, f.changee])));
    } catch (e) {
      out.push(
        e instanceof StdioRefused ? "stdio refused" : e instanceof UrlNotAllowed ? "url refused" : String(e),
      );
    }
  }
  return out;
}

describe("2,000 seeded real-shaped entries", () => {
  it("public view, configuration and merge hash to the pinned value", async () => {
    const r = rng(20261128);
    const hash = createHash("sha256");
    const settings: unknown[] = [];
    for (let i = 0; i < 2000; i++) {
      oublierVerdictsUrl();
      const srv = await entry(r, i);
      settings.push(srv);
      hash.update(JSON.stringify(await outcomes(srv)));
    }
    hash.update(
      JSON.stringify(
        (await resolveForAgents(BASE, { mcp_servers: settings }, { confiance: true, proprietaire: 1 }))
          .length,
      ),
    );
    const digest = hash.digest("hex");
    if (process.env["PROBE_OUT"]) appendFileSync(process.env["PROBE_OUT"], `PIN ${digest}\n`);
    expect(digest).toBe("cd8507388ce052d3e06289cadcf13b0f4187e55012c3d80288bbcabd930366e4");
  }, 120_000);
});

describe("odd forms", () => {
  const ODD: [string, unknown][] = [
    ["URL not text", { id: "a", type: "http", url: 5 }],
    ["unknown type", { id: "a", type: "ftp", url: "https://x.example/mcp" }],
    ["numeric id", { id: 7, type: "http", url: "https://x.example/mcp" }],
    ["id as a boolean", { id: true, type: "http", url: "https://x.example/mcp" }],
    ["visible as text", { id: "a", type: "http", url: "https://x.example/mcp", visible: "false" }],
    ["name as a number", { id: "a", name: 5, type: "http", url: "https://x.example/mcp" }],
    ["not an object", 5],
    ["a list", ["x"]],
    ["null", null],
  ];
  it.each(ODD)("%s", async (label, srv) => {
    const log: Record<string, unknown> = {};
    log["public"] = personalPublic(srv);
    log["config"] = await personalToConfig(srv, { confiance: false });
    log["configTrusted"] = await personalToConfig(srv, { confiance: true });
    if (process.env["PROBE_OUT"])
      appendFileSync(process.env["PROBE_OUT"], `ODD ${label}\t${JSON.stringify(log)}\n`);
    expect(JSON.stringify(log), label).toBe(ODD_OUTCOMES[label]);
  });

  it("a settings document that is not a list gives no server", async () => {
    for (const doc of [null, undefined, "x", 5, { a: 1 }])
      expect(await resolveForAgents(BASE, { mcp_servers: doc }, { confiance: true }), String(doc)).toEqual(
        [],
      );
  });

  it("the guard is asked for a received http entry whose address is new", async () => {
    oublierVerdictsUrl();
    await prechaufferGardeUrl([{ id: "n", type: "http", url: "https://new.example/mcp" }], []);
    await expect(
      mergePersonalMcp([], [{ id: "n", type: "http", url: "https://interne-1.lan/mcp" }], {
        confiance: false,
      }),
    ).rejects.toBeInstanceOf(UrlNotAllowed);
    await expect(
      mergePersonalMcp([], [{ id: "n", type: "stdio", command: "x" }], { confiance: false }),
    ).rejects.toBeInstanceOf(StdioRefused);
  });
});

const ODD_OUTCOMES: Record<string, string> = {
  "URL not text":
    '{"public":{"id":"a","type":"http","url":5,"has_auth":false,"headers":[],"env":[]},"config":{},"configTrusted":{}}',
  "unknown type":
    '{"public":{"id":"a","type":"ftp","url":"https://x.example/mcp","has_auth":false,"headers":[],"env":[]},"config":{"id":"a","type":"ftp","url":"https://x.example/mcp"},"configTrusted":{"id":"a","type":"ftp","url":"https://x.example/mcp"}}',
  "numeric id":
    '{"public":{"id":7,"type":"http","url":"https://x.example/mcp","has_auth":false,"headers":[],"env":[]},"config":{"id":7,"type":"http","url":"https://x.example/mcp"},"configTrusted":{"id":7,"type":"http","url":"https://x.example/mcp"}}',
  "id as a boolean":
    '{"public":{"id":true,"type":"http","url":"https://x.example/mcp","has_auth":false,"headers":[],"env":[]},"config":{},"configTrusted":{}}',
  "visible as text":
    '{"public":{"id":"a","type":"http","url":"https://x.example/mcp","visible":"false","has_auth":false,"headers":[],"env":[]},"config":{"id":"a","type":"http","url":"https://x.example/mcp"},"configTrusted":{"id":"a","type":"http","url":"https://x.example/mcp"}}',
  "name as a number":
    '{"public":{"id":"a","name":5,"type":"http","url":"https://x.example/mcp","has_auth":false,"headers":[],"env":[]},"config":{},"configTrusted":{}}',
  "not an object": '{"public":{},"config":{},"configTrusted":{}}',
  "a list": '{"public":{},"config":{},"configTrusted":{}}',
  null: '{"public":{},"config":{},"configTrusted":{}}',
};
