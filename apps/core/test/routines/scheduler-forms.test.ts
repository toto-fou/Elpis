// SPDX-License-Identifier: MIT
/** apps/core/test/routines/scheduler-forms.test.ts — what the scheduler reads from the environment, the MCP entries of the account and its routine, what a webhook payload and a stored filter may hold, and the loop's figures: per form, the outcome. */
import { randomBytes } from "node:crypto";

import { parseStoredSettings } from "@elpis/auth";
import { pyJsonLoads } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl, oublierVerdictsUrl } from "@elpis/mcp";
import { configurerCoffre } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OptionsRun } from "../../src/loop/orchestrateur";
import type { SortieRun } from "../../src/loop/sortie";
import {
  createRoutine,
  getRoutineInternal,
  getRun,
  listRuns,
  setRoutineWebhook,
} from "../../src/routines/magasin";
import * as P from "../../src/routines/planificateur";
import { creerFamilleWebhooks } from "../../src/routines/routes-webhooks";
import { brancheDe, resumeEvenement } from "../../src/routines/webhooks";
import { appTest } from "../aides";

configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** `REGLAGES` as a fresh load of the module computes them with `name` set to `form`. */
async function reglagesWith(name: string, form: string): Promise<typeof P.REGLAGES> {
  vi.resetModules();
  const before = process.env[name];
  process.env[name] = form;
  try {
    return (await import("../../src/routines/planificateur")).REGLAGES;
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

describe("settings read from the environment", () => {
  it("ROUTINES_PER_USER_CAP: form → cap (default 5, minimum 1)", async () => {
    const forms: [string, number][] = [
      ["7", 7],
      [" 7 ", 7],
      ["abc", 5],
      ["", 5],
      ["1_0", 10],
      ["5.0", 5],
      ["-3", 1],
      ["0", 1],
      ["٣", 3],
      ["+4", 4],
      ["0x10", 5],
    ];
    const got: number[] = [];
    for (const [form] of forms) got.push((await reglagesWith("ROUTINES_PER_USER_CAP", form)).perUserCap);
    expect(got).toEqual(forms.map(([, cap]) => cap));
  });

  it("ROUTINES_RUN_RETRY_BACKOFF_S: form → seconds (default 3, minimum 0)", async () => {
    const forms: [string, string][] = [
      ["2.5", "2.5"],
      ["nan", "NaN"],
      ["inf", "Infinity"],
      ["-inf", "0"],
      ["-1", "0"],
      ["", "3"],
      ["abc", "3"],
      ["1_0.5", "10.5"],
      ["1e999", "Infinity"],
      ["  4  ", "4"],
      [".5", "0.5"],
      ["1e-3", "0.001"],
      ["0", "0"],
    ];
    const got: string[] = [];
    for (const [form] of forms)
      got.push(String((await reglagesWith("ROUTINES_RUN_RETRY_BACKOFF_S", form)).runRetryBackoffS));
    expect(got).toEqual(forms.map(([, s]) => s));
  });
});

describe("MCP servers of the snapshot against the entries of the account", () => {
  let t: BaseDeTest;

  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    brancherGardeUrl(async () => null);
    oublierVerdictsUrl();
  });
  afterEach(async () => {
    brancherGardeUrl(null);
    oublierVerdictsUrl();
    await t.fermer();
  });

  const entry = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: "h1",
    name: "Wiki",
    type: "http",
    url: "http://wiki.example.com/mcp",
    ...extra,
  });
  const account = (servers: unknown[], visible: unknown[] = []) =>
    parseStoredSettings({ mcp_servers: servers, shared_mcp_visible: visible }).settings;

  it("snapshot form × account entries → ids of the servers kept", async () => {
    const cases: [string, unknown, ReturnType<typeof account>, unknown][] = [
      ["snapshot string", "abc", account([entry()]), []],
      ["snapshot dict", { id: "h1" }, account([entry()]), []],
      ["snapshot null", null, account([entry()]), []],
      ["snapshot number", 5, account([entry()]), "throws"],
      ["id", [{ id: "h1" }], account([entry()]), ["h1"]],
      ["id as number on both sides", [{ id: 5 }], account([entry({ id: 5 })]), [5]],
      ["id as number against a text id", [{ id: 5 }], account([entry({ id: "5" })]), ["5"]],
      ["url", [{ url: "http://wiki.example.com/mcp" }], account([entry()]), ["h1"]],
      ["url as number", [{ url: 5 }], account([entry({ url: 5 })]), ["h1"]],
      ["name", [{ name: "Wiki" }], account([entry()]), ["h1"]],
      ["name as number", [{ name: 5 }], account([entry({ name: 5 })]), ["h1"]],
      ["empty id then name", [{ id: "", name: "Wiki" }], account([entry()]), ["h1"]],
      ["unknown id then url", [{ id: "zz", url: "http://wiki.example.com/mcp" }], account([entry()]), ["h1"]],
      ["account id as number", [{ id: "h1" }], account([entry({ id: 7 })]), []],
      ["account entries that are no object", [{ id: "h1" }], account(["x", 5, null, entry()]), ["h1"]],
      ["entries that are no object", [null, 5, "x", [], { id: "h1" }], account([entry()]), ["h1"]],
      ["shared id, visibility as number", [{ id: "shared:3" }], account([], [3]), []],
      ["manifest as number", [{ manifest: 5 }], account([]), []],
    ];
    const got: unknown[] = [];
    for (const [, snapshot, settings] of cases) {
      try {
        const kept = await P.rehydrateMcpSecrets(t.base, snapshot, settings, false, 1);
        got.push(kept.map((c) => c["id"] ?? c["name"]));
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        got.push("throws");
      }
    }
    expect(got).toEqual(cases.map(([, , , expected]) => expected));
  });
});

describe("webhook payload fields", () => {
  const summary = (event: string, text: string): [string, string | null] | "throws" => {
    const payload = pyJsonLoads(text) as Dict;
    try {
      return [resumeEvenement(event, payload), brancheDe(event, payload)];
    } catch {
      return "throws";
    }
  };
  const pr = (extra: string): string => `{"pull_request":{${extra}},"action":"opened"}`;

  it("pull request number and action: form → line", () => {
    const forms: [string, string][] = [
      [pr('"number":12,"title":"T"'), "- type: push\n- pull request #12: T\n- action: opened"],
      [pr('"number":null,"title":"T"'), "- type: push\n- pull request #None: T\n- action: opened"],
      [pr('"number":true,"title":"T"'), "- type: push\n- pull request #True: T\n- action: opened"],
      [pr('"number":"7","title":"T"'), "- type: push\n- pull request #7: T\n- action: opened"],
      [pr('"number":1.0,"title":"T"'), "- type: push\n- pull request #1.0: T\n- action: opened"],
      [
        '{"pull_request":{"number":12,"title":"T"},"action":5}',
        "- type: push\n- pull request #12: T\n- action: 5",
      ],
      [
        '{"pull_request":{"number":12,"title":"T"},"action":true}',
        "- type: push\n- pull request #12: T\n- action: True",
      ],
      ['{"pull_request":{"number":12,"title":"T"},"action":""}', "- type: push\n- pull request #12: T"],
    ];
    expect(forms.map(([text]) => summary("push", text))).toEqual(forms.map(([, line]) => [line, null]));
  });

  it("last commit message: form → line", () => {
    const forms: [string, string][] = [
      ['"first\\nsecond"', "- type: push\n- last commit: first"],
      ['""', "- type: push"],
      ["5", "- type: push\n- last commit: 5"],
      ["true", "- type: push\n- last commit: True"],
      ["null", "- type: push"],
      ['["x"]', "- type: push\n- last commit: ['x']"],
      ['"  \\n x"', "- type: push\n- last commit: x"],
    ];
    expect(forms.map(([m]) => summary("push", `{"head_commit":{"message":${m}}}`))).toEqual(
      forms.map(([, line]) => [line, null]),
    );
    expect(summary("push", '{"head_commit":{"message":"   "}}')).toBe("throws");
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

describe("stored webhook filter against a delivery", () => {
  it("filter form → answer of the delivery", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const uid = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('a','s','h',0,0)",
    );
    const planificateur = new P.Planificateur({
      base: t.base,
      meneur: { tenu: false, essayer: async () => false, rendre: async () => undefined },
    });
    vi.spyOn(planificateur, "lancerRun").mockResolvedValue(null);
    const app = await appTest({ familles: [creerFamilleWebhooks({ base: t.base, planificateur })] });
    const PASSES = [202, '{"ok":true,"skipped":true}'];
    const EVENT = [202, `{"ok":true,"filtered":true,"reason":"event 'push' hors filtre"}`];
    const SERVER_ERROR = [500, "Internal Server Error"];
    const forms: [unknown, unknown[]][] = [
      [{}, PASSES],
      [{ events: ["push"] }, PASSES],
      [{ events: ["Push "] }, PASSES],
      [{ events: [5] }, EVENT],
      [{ events: "push" }, EVENT],
      [{ events: 5 }, SERVER_ERROR],
      [{ events: null }, PASSES],
      [{ events: [] }, PASSES],
      [{ events: ["", "  "] }, PASSES],
      [{ events: [null, "push"] }, PASSES],
      [{ branch: "main" }, PASSES],
      [{ branch: " main " }, PASSES],
      [{ branch: 5 }, SERVER_ERROR],
      [{ branch: null }, PASSES],
      [{ branch: ["m"] }, SERVER_ERROR],
      [{ branch: true }, SERVER_ERROR],
      [{ repo: "o/r" }, PASSES],
      [{ repo: "O/R " }, PASSES],
      [{ repo: 5 }, SERVER_ERROR],
      [{ repo: false }, PASSES],
    ];
    const got: unknown[][] = [];
    try {
      for (const [filter] of forms) {
        const rid = await createRoutine(t.base, uid, {
          name: "r",
          cron_expr: "",
          model: null,
          system_prompt: "",
          task_prompt: "t",
          mcp_servers: [],
          enabled: true,
        });
        await setRoutineWebhook(t.base, rid, uid, { enabled: true, secret: "s" });
        await t.base.run("UPDATE editor_routines SET webhook_filter=? WHERE id=?", [
          JSON.stringify(filter),
          rid,
        ]);
        const r = await app.inject({
          method: "POST",
          url: `/api/webhooks/routines/${rid}?token=s`,
          headers: { "content-type": "application/json", "x-github-event": "push" },
          payload: JSON.stringify({ ref: "refs/heads/main", repository: { full_name: "o/r" } }),
        });
        got.push([r.statusCode, r.body]);
      }
    } finally {
      await app.close();
      await t.fermer();
    }
    expect(got).toEqual(forms.map(([, answer]) => answer));
  });
});

describe("figures of the loop written to the run", () => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES ('alice', 's', 'h', 0, 0)",
    );
  });
  afterEach(async () => {
    await t.fermer();
  });

  /** `[status, input_tokens, output_tokens, tool_limit_reached, error]` of a run whose loop reported these metrics. */
  async function outcome(metrics: Dict): Promise<unknown[]> {
    const rid = await createRoutine(t.base, 1, {
      name: "r",
      cron_expr: "",
      model: null,
      system_prompt: "",
      task_prompt: "t",
      mcp_servers: [],
    });
    const routine = await getRoutineInternal(t.base, rid);
    if (routine === null) throw new Error("routine not found");
    const runner = async (_o: OptionsRun): Promise<SortieRun> => ["ok", [], metrics];
    const planificateur = new P.Planificateur({
      base: t.base,
      meneur: { tenu: true, essayer: async () => true, rendre: async () => undefined },
      horloge: {
        dormir: (ms, signal) =>
          ms >= 60_000
            ? new Promise<void>((_ok, ko) =>
                signal?.addEventListener("abort", () => ko(signal.reason), { once: true }),
              )
            : Promise.resolve(),
      },
      runner,
      llmJoignable: async () => true,
    });
    const runId = await planificateur.lancerRun(routine, { trigger: "manual" });
    if (runId === null) throw new Error("run not admitted");
    await vi.waitFor(() => expect(planificateur.nombreRunsActifs()).toBe(0), { timeout: 5000, interval: 5 });
    const run = await getRun(t.base, runId, 1);
    return [
      run?.["status"],
      run?.["input_tokens"],
      run?.["output_tokens"],
      run?.["tool_limit_reached"],
      run?.["error"],
    ];
  }

  it("input_tokens form → run", async () => {
    const forms: [unknown, unknown[]][] = [
      [12, ["ok", 12, 0, 0, null]],
      ["12", ["ok", 12, 0, 0, null]],
      [-3, ["ok", 0, 0, 0, null]],
      [1.5, ["ok", 1, 0, 0, null]],
      [null, ["ok", 0, 0, 0, null]],
      [0, ["ok", 0, 0, 0, null]],
      [true, ["ok", 1, 0, 0, null]],
      [[], ["ok", 0, 0, 0, null]],
      [NaN, ["error", 0, 0, 0, "ValueError: cannot convert float NaN to integer"]],
      [Infinity, ["error", 0, 0, 0, "OverflowError: cannot convert float infinity to integer"]],
      ["abc", ["error", 0, 0, 0, "ValueError: invalid literal for int() with base 10: 'abc'"]],
    ];
    const got: unknown[][] = [];
    for (const [form] of forms) got.push(await outcome({ input_tokens: form }));
    expect(got).toEqual(forms.map(([, run]) => run));
  });

  it("tool_limit_reached and ended_with_error form → run", async () => {
    const forms: [Dict, unknown[]][] = [
      [{ tool_limit_reached: true }, ["ok", 0, 0, 1, null]],
      [{ tool_limit_reached: 1 }, ["ok", 0, 0, 1, null]],
      [{ tool_limit_reached: "x" }, ["ok", 0, 0, 1, null]],
      [{ tool_limit_reached: 0 }, ["ok", 0, 0, 0, null]],
      [{ tool_limit_reached: null }, ["ok", 0, 0, 0, null]],
      [
        { ended_with_error: true },
        ["error", 0, 0, 0, "génération interrompue (erreur LLM) — réponse partielle conservée"],
      ],
      [
        { ended_with_error: 1 },
        ["error", 0, 0, 0, "génération interrompue (erreur LLM) — réponse partielle conservée"],
      ],
      [
        { ended_with_error: "x" },
        ["error", 0, 0, 0, "génération interrompue (erreur LLM) — réponse partielle conservée"],
      ],
      [{ ended_with_error: 0 }, ["ok", 0, 0, 0, null]],
    ];
    const got: unknown[][] = [];
    for (const [form] of forms) got.push(await outcome(form));
    expect(got).toEqual(forms.map(([, run]) => run));
  });

  it("the list of runs of a routine reads back what was written", async () => {
    await outcome({ input_tokens: 4 });
    expect((await listRuns(t.base, 1, 1)).map((r) => r.input_tokens)).toEqual([4]);
  });
});
