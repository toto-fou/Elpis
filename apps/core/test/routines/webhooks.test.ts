// SPDX-License-Identifier: MIT
/** apps/core/test/routines/webhooks.test.ts — routine webhook delivery replayed against the recording: signatures, tokens, undifferentiated replies, filters, dedup, 503, 413, rate; event summary; streamed bodies. */
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { configurerCoffre } from "@elpis/security";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWebhooksFamily } from "../../src/routines/routes-webhooks";
import { installerCrochetJournal } from "../../src/journal";
import { createRoutine, markRunCancelled, setRoutineWebhook } from "../../src/routines/store";
import { Scheduler } from "../../src/routines/scheduler";
import { branchOf, RateLimiter, eventSummary } from "../../src/routines/webhooks";
import { appTest } from "../aides";

/** Vault key of the test (encrypted webhook secrets), never the system's. */
configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

/** The payload as the webhook route reads it: a JSON object, else `{}`. */
function readPayload(text: string): Dict {
  try {
    const v: unknown = JSON.parse(text);
    return estDict(v) ? v : {};
  } catch (e) {
    if (e instanceof SyntaxError) return {};
    throw e;
  }
}

type Body = string | { hex: string } | { repete: [string, number] } | null;
type RequestSpec = [string, [string, string][], Body];
type Step = RequestSpec | ["RAFALE", number, string] | ["AVANCER", number];

const V = JSON.parse(readFileSync(new URL("../vecteurs/routes-webhooks.json", import.meta.url), "utf-8")) as {
  resumes: [string, string][];
  resultats_resumes: { resume: string; branche: string | null }[];
  routines: [string, string, boolean, boolean, boolean, Dict | null][];
  gardes: number[];
  en_panne: number[];
  t0: number;
  pas: number;
  etapes: Step[];
  reponses: { statut: number; corps: string }[];
  lancements: [number, string, string][];
  livraisons: [string, number][];
  runs: [number, number, string, string][];
};

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const fakeLeader = { held: false, tryAcquire: async () => false, release: async () => undefined };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("résumé d'événement et branche (enregistrement)", () => {
  it.each(V.resumes.map((r, i) => [i, ...r] as const))("cas %i", (i, event, text) => {
    const payload = readPayload(text);
    expect({ resume: eventSummary(event, payload), branche: branchOf(event, payload) }).toEqual(
      V.resultats_resumes[i],
    );
  });
});

interface Bench {
  t: BaseDeTest;
  app: FastifyInstance;
  secrets: Map<number, string>;
  launches: [number, string, string][];
}

/** Bench routines, secrets drawn here, launches traced; runs ended at once except for guarded routines. */
async function setUpBench(engine: "sqlite" | "postgres"): Promise<Bench> {
  const t = ouvrirBaseDeTest(engine);
  await initDb(t.base);
  const ids: Record<string, number> = {};
  for (const name of ["alice", "bob"])
    ids[name] = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
      [name, "s", "h", 0, 0],
    );
  vi.setSystemTime((V.t0 - 1000) * 1000);
  const secrets = new Map<number, string>();
  for (const [name, title, active, webhook, withSecret, filter] of V.routines) {
    const uid = ids[name] as number;
    const rid = await createRoutine(t.base, uid, {
      name: title,
      cron_expr: "",
      model: null,
      system_prompt: "",
      task_prompt: "t",
      mcp_servers: [],
      enabled: active,
    });
    const secret = withSecret ? randomBytes(32).toString("hex") : undefined;
    if (secret !== undefined) secrets.set(rid, secret);
    await setRoutineWebhook(t.base, rid, uid, {
      enabled: webhook,
      ...(secret === undefined ? {} : { secret }),
      ...(filter === null ? {} : { filter }),
    });
  }
  const scheduler = new Scheduler({ base: t.base, leader: fakeLeader });
  vi.spyOn(scheduler, "executeRun").mockResolvedValue(undefined);
  const original = scheduler.launchRun.bind(scheduler);
  const launches: [number, string, string][] = [];
  vi.spyOn(scheduler, "launchRun").mockImplementation(async (r, o) => {
    const rid = r["id"] as number;
    launches.push([rid, o.trigger, o.context ?? ""]);
    if (V.en_panne.includes(rid)) throw new Error("base verrouillée");
    const runId = await original(r, o);
    if (runId !== null && !V.gardes.includes(rid)) await markRunCancelled(t.base, runId, 0);
    return runId;
  });
  const app = await appTest({ familles: [createWebhooksFamily({ base: t.base, scheduler })] });
  return { t, app, secrets, launches };
}

function bytesOf(body: Body): Buffer | null {
  if (body === null) return null;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if ("hex" in body) return Buffer.from(body.hex, "hex");
  return Buffer.from(body.repete[0].repeat(body.repete[1]), "utf8");
}

function fill(text: string, raw: Buffer | null, secrets: Map<number, string>): string {
  let s = text;
  for (const [rid, secret] of secrets) {
    const sig = createHmac("sha256", secret)
      .update(raw ?? Buffer.alloc(0))
      .digest("hex");
    s = s
      .replaceAll(`{sig:${rid}}`, sig)
      .replaceAll(`{SIG:${rid}}`, sig.toUpperCase())
      .replaceAll(`{secret:${rid}}`, secret);
  }
  return s.replaceAll("{faux}", "0".repeat(64));
}

describe.each(ENGINES)("livraison rejouée (%s)", (engine) => {
  it("réponses, lancements, dédup et runs enregistrés ; aucun secret dans une réponse", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const bench = await setUpBench(engine);
    try {
      let jump = 0;
      for (const [i, step] of V.etapes.entries()) {
        vi.setSystemTime((V.t0 + V.pas * i + jump) * 1000);
        if (step[0] === "AVANCER") {
          jump += step[1] as number;
          continue;
        }
        if (step[0] === "RAFALE") {
          const [, n, url] = step as ["RAFALE", number, string];
          const counts: Record<string, number> = {};
          for (let k = 0; k < n; k++) {
            const r = await bench.app.inject({ method: "POST", url });
            counts[String(r.statusCode)] = (counts[String(r.statusCode)] ?? 0) + 1;
          }
          expect({ statut: 0, corps: JSON.stringify(counts) }).toEqual(V.reponses[i]);
          continue;
        }
        const [path, headers, requestBody] = step as RequestSpec;
        const raw = bytesOf(requestBody);
        const r = await bench.app.inject({
          method: "POST",
          url: fill(path, raw, bench.secrets),
          headers: Object.fromEntries(headers.map(([k, v]) => [k, fill(v, raw, bench.secrets)])),
          ...(raw === null ? {} : { payload: raw }),
        });
        const label = `étape ${i} : ${path}`;
        for (const secret of bench.secrets.values()) expect(r.body, label).not.toContain(secret);
        expect({ statut: r.statusCode, corps: r.body }, label).toEqual(V.reponses[i]);
      }
      expect(bench.launches).toEqual(V.lancements);
      const livraisons = await bench.t.base.valeurs(
        "SELECT delivery_id, routine_id FROM editor_webhook_deliveries ORDER BY routine_id, delivery_id",
      );
      expect(livraisons.map(([d, r]) => [d, Number(r)])).toEqual(V.livraisons);
      const runs = await bench.t.base.valeurs(
        'SELECT id, routine_id, status, "trigger" FROM editor_routine_runs ORDER BY id',
      );
      expect(runs.map(([a, b, c, d]) => [Number(a), Number(b), c, d])).toEqual(V.runs);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  }, 120_000);
});

describe("livraison : cas hors enregistrement", () => {
  it("corps en flux sans longueur annoncée : coupé à 1 Mio (413), sinon lu en entier", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const send = (taille: number) =>
        bench.app.inject({
          method: "POST",
          url: "/api/webhooks/routines/1",
          headers: { "x-gitea-signature": "0".repeat(64) },
          payload: Readable.from([Buffer.alloc(taille - 10, 0x78), Buffer.alloc(10, 0x78)]),
        });
      const tooLarge = await send(1024 * 1024 + 1);
      expect([tooLarge.statusCode, tooLarge.json()]).toEqual([
        413,
        { ok: false, error: "payload too large" },
      ]);
      const exact = await send(1024 * 1024);
      expect([exact.statusCode, exact.json()]).toEqual([202, { ok: true }]);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("type de contenu multipart : octets bruts signés comme les autres", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const raw = Buffer.from('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\n');
      const sig = createHmac("sha256", bench.secrets.get(1) as string)
        .update(raw)
        .digest("hex");
      const r = await bench.app.inject({
        method: "POST",
        url: "/api/webhooks/routines/1",
        headers: { "x-gitea-signature": sig, "content-type": "multipart/form-data; boundary=x" },
        payload: raw,
      });
      expect([r.statusCode, r.json()]).toEqual([202, { ok: true, run_id: 1 }]);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("blank commit message: delivery accepted without a last-commit line, the redelivery is a duplicate", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const raw = Buffer.from(JSON.stringify({ head_commit: { message: "  " } }));
      const sig = createHmac("sha256", bench.secrets.get(1) as string)
        .update(raw)
        .digest("hex");
      const deliver = () =>
        bench.app.inject({
          method: "POST",
          url: "/api/webhooks/routines/1",
          headers: { "x-gitea-signature": sig, "x-gitea-delivery": "d-x" },
          payload: raw,
        });
      const [first, second] = [await deliver(), await deliver()];
      expect([first.statusCode, second.statusCode, second.json()]).toEqual([
        202,
        202,
        { ok: true, duplicate: true },
      ]);
      expect(bench.launches.map(([, , context]) => context)).toEqual(["- type: unknown"]);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("panne (500) d'une livraison par jeton de requête : journalisée sans la requête ni le secret", async () => {
    const bench = await setUpBench("sqlite");
    const lines: string[] = [];
    installerCrochetJournal((_niveau, message) => void lines.push(message));
    try {
      const secret = bench.secrets.get(1) as string;
      vi.spyOn(bench.t.base, "get").mockRejectedValueOnce(new Error("disk I/O error"));
      const r = await bench.app.inject({
        method: "POST",
        url: `/api/webhooks/routines/1?token=${secret}`,
        payload: "{}",
      });
      expect([r.statusCode, r.body]).toEqual([500, "Internal Server Error"]);
      expect(lines.some((l) => l.includes("500 on POST /api/webhooks/routines/1\n"))).toBe(true);
      expect(lines.some((l) => l.includes(secret))).toBe(false);
    } finally {
      installerCrochetJournal(null);
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("a payload nested deeper than 1000 levels is a sender's mistake: 400 at any depth, nothing launched", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const secret = bench.secrets.get(1) as string;
      const deliver = (payload: string) =>
        bench.app.inject({ method: "POST", url: `/api/webhooks/routines/1?token=${secret}`, payload });
      const objects = (n: number): string => `${'{"a":'.repeat(n)}1${"}".repeat(n)}`;
      for (const n of [4_500, 10_000]) {
        const r = await deliver(objects(n));
        expect([n, r.statusCode, r.json()]).toEqual([
          n,
          400,
          { ok: false, error: "payload nested too deep" },
        ]);
      }
      const arrays = await deliver(`${"[".repeat(10_000)}${"]".repeat(10_000)}`);
      expect([arrays.statusCode, arrays.json()]).toEqual([
        400,
        { ok: false, error: "payload nested too deep" },
      ]);
      expect(bench.launches).toEqual([]);
      const limit = await deliver(objects(1_000));
      expect(limit.statusCode).toBe(202);
      expect(bench.launches.map(([rid, trigger]) => [rid, trigger])).toEqual([[1, "webhook"]]);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("a body nested past any parser limit is text that is not JSON: read as `{}`, the run starts", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const secret = bench.secrets.get(1) as string;
      const r = await bench.app.inject({
        method: "POST",
        url: `/api/webhooks/routines/1?token=${secret}`,
        payload: "[".repeat(20_000),
      });
      expect([r.statusCode, JSON.parse(r.body)]).toMatchObject([202, { ok: true }]);
      expect(bench.launches).toEqual([[1, "webhook", "- type: unknown"]]);
    } finally {
      await bench.app.close();
      await bench.t.fermer();
    }
  });

  it("débit par IP : 120 par fenêtre glissante de 60 s, IP indépendantes, IP inactives purgées", () => {
    const l = new RateLimiter();
    for (let k = 0; k < 120; k++) expect(l.isLimited("a", 1000)).toBe(false);
    expect([
      l.isLimited("a", 1000),
      l.isLimited("b", 1000),
      l.isLimited("a", 1060),
      l.isLimited("a", 1060.01),
    ]).toEqual([true, false, true, false]);
    for (let k = 0; k < 1100; k++) l.isLimited(`ip-${k}`, 2000 + k * 0.01);
    expect(l.isLimited("a", 2100)).toBe(false);
  });
});

describe("webhook payload fields of another type read as absent", () => {
  const summary = (event: string, text: string): [string, string | null] => {
    const payload = readPayload(text);
    return [eventSummary(event, payload), branchOf(event, payload)];
  };
  const pr = (extra: string): string => `{"pull_request":{${extra}},"action":"opened"}`;

  it("pull request number and action: form → line", () => {
    const forms: [string, string][] = [
      [pr('"number":1.0,"title":"T"'), "- type: push\n- pull request #1: T\n- action: opened"],
      [pr('"number":12,"title":"T"'), "- type: push\n- pull request #12: T\n- action: opened"],
      [pr('"number":null,"title":"T"'), "- type: push\n- pull request #?: T\n- action: opened"],
      [pr('"number":true,"title":"T"'), "- type: push\n- pull request #?: T\n- action: opened"],
      [pr('"number":"7","title":"T"'), "- type: push\n- pull request #7: T\n- action: opened"],
      ['{"pull_request":{"number":12,"title":"T"},"action":5}', "- type: push\n- pull request #12: T"],
      ['{"pull_request":{"number":12,"title":"T"},"action":true}', "- type: push\n- pull request #12: T"],
      ['{"pull_request":{"number":12,"title":"T"},"action":""}', "- type: push\n- pull request #12: T"],
    ];
    expect(forms.map(([text]) => summary("push", text))).toEqual(forms.map(([, line]) => [line, null]));
  });

  it("last commit message: form → line", () => {
    const forms: [string, string][] = [
      ['"first\\nsecond"', "- type: push\n- last commit: first"],
      ['""', "- type: push"],
      ["5", "- type: push"],
      ["true", "- type: push"],
      ["null", "- type: push"],
      ['["x"]', "- type: push"],
      ['"  \\n x"', "- type: push\n- last commit: x"],
    ];
    expect(forms.map(([m]) => summary("push", `{"head_commit":{"message":${m}}}`))).toEqual(
      forms.map(([, line]) => [line, null]),
    );
    expect(summary("push", '{"head_commit":{"message":"   "}}')).toEqual(["- type: push", null]);
  });

  it("repository, ref, author and base branch: form → summary and branch", () => {
    const forms: [string, [string, string | null]][] = [
      ['{"ref":"refs/heads/a","repository":{"full_name":5}}', ["- type: push\n- ref: refs/heads/a", "a"]],
      [
        '{"ref":"refs/heads/a","repository":{"full_name":"o/r"},"pusher":{"login":7},"sender":{"login":"s"}}',
        ["- type: push\n- repository: o/r\n- ref: refs/heads/a\n- author: s", "a"],
      ],
      ['{"ref":["a"],"pusher":"x"}', ["- type: push", null]],
      ['{"ref":"x","pull_request":[1]}', ["- type: push\n- ref: x", "x"]],
      ['{"ref":"x","pull_request":"str"}', ["- type: push\n- ref: x", "x"]],
      ['{"ref":"x","pull_request":{"base":"main"}}', ["- type: push\n- ref: x\n- pull request #?: ", null]],
      [
        '{"ref":"x","pull_request":{"base":{"ref":5}}}',
        ["- type: push\n- ref: x\n- pull request #?: ", null],
      ],
      [
        '{"ref":"refs/heads/__proto__","constructor":1}',
        ["- type: push\n- ref: refs/heads/__proto__", "__proto__"],
      ],
    ];
    expect(forms.map(([text]) => summary("push", text))).toEqual(forms.map(([, out]) => out));
  });
});
