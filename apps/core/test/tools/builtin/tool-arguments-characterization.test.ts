// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/tool-arguments-characterization.test.ts — how the built-in tools of the core read the arguments a model gives them, through the dispatch path (argument text → `openNativeRound` → `executeToolBatch` → handler): per argument, form → what the tool did with it, or its refusal. */
import "../../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { executeSingleToolCall, openNativeRound } from "../../../src/loop/dispatch-outils";
import { executeToolBatch } from "../../../src/loop/execution-outils";
import type { OptionsRun } from "../../../src/loop/orchestrateur";
import { RunContext, RunRecord } from "../../../src/loop/run";
import { LiveText } from "../../../src/loop/texte-direct";
import { getRoutine } from "../../../src/routines/magasin";
import { invalidateSkillsScanCache } from "../../../src/skills/bibliotheque";
import { installerPortsSkills } from "../../../src/skills/routes";
import { buildAgentBuiltinTool } from "../../../src/tools/builtin/agent-save";
import { buildImageBuiltinTool } from "../../../src/tools/builtin/image";
import { buildQuestionBuiltinTool } from "../../../src/tools/builtin/question";
import { buildRoutineBuiltinTool } from "../../../src/tools/builtin/routine";
import { buildTaskBuiltinTool } from "../../../src/tools/builtin/task";
import { lireArgsTache } from "../../../src/tools/builtin/task/arguments";
import type { OutilIntegre } from "../../../src/tools/catalogue";
import { ingestTools, reinitialiserRegistre } from "../../../src/tools/categories";
import { installerManifesteMcp } from "../../../src/tools/ports";
import { ecrireArbre, poserEnv } from "../../skills/arbre";

const engine = vi.hoisted(() => ({ requests: [] as Dict[] }));
vi.mock("../../../src/images/service", () => ({
  capabilities: async () => ({}),
  buildRequest: async (_cfg: unknown, prompt: unknown, opts: Dict, _caps: unknown, source: unknown) => {
    engine.requests.push({ prompt, ...opts, source: source === null ? null : String(source) });
    return {};
  },
  generateAndStore: async () => ({ refs: [], meta: {} }),
  ProgressTracker: class {
    event(): Dict {
      return { type: "image_progress" };
    }
  },
}));
vi.mock("../../../src/images/magasin", async (original) => {
  const m = await original<Record<string, unknown>>();
  const known = "a".repeat(32);
  return {
    ...m,
    readBytes: async (_b: unknown, _u: unknown, id: unknown) => (id === known ? Buffer.from("png") : null),
  };
});
vi.mock("../../../src/images/config", async (original) => {
  const m = await original<{ getImageConfig(view: unknown): unknown }>();
  const image = { enabled: true, url: "http://127.0.0.1:1", max_n: 4, tool_max_calls: 1000 };
  return { ...m, getImageConfig: () => m.getImageConfig({ image }) };
});

function runContext(handlers: ReadonlyMap<string, OutilIntegre["handler"]>): RunContext {
  return new RunContext({
    onEvent: null,
    username: "alice",
    model: "m",
    chatId: "c1",
    userId: 7,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
    slot: null,
    compressionEnabled: false,
    compactionMaxRounds: null,
    priority: "high",
    liveShell: true,
    startTime: 0,
    modelHasVision: false,
    chatKeySuffix: "c1",
    runLogTok: "tok",
    toolsPayload: [],
    toolCfgMap: new Map(),
    builtinHandlers: new Map(handlers),
    toolsPayloadChars: 0,
    maxIter: 10,
    effectiveIterBudget: 10,
    hardIterCap: 20,
  });
}

/** One native call of a built-in tool with `json` as its argument text; the result as the model gets it (decoded when it is JSON). */
async function dispatch(tools: Record<string, OutilIntegre>, name: string, json: string): Promise<unknown> {
  const handlers = new Map(Object.entries(tools).map(([k, v]) => [k, v.handler] as const));
  const prepared = await openNativeRound(runContext(handlers), new RunRecord(), [], {
    live: new LiveText(null),
    msg: {},
    toolCalls: [{ id: "c1", function: { name, arguments: json } }],
    iterClean: "",
    iteration: 0,
  });
  const results = await executeToolBatch(prepared, {
    executeSingle: (n, a, r) => executeSingleToolCall(n, a, new Map(), handlers, r),
    recordMetric: () => undefined,
    isToolFailure: () => false,
    onEvent: null,
    username: "alice",
    chatId: "c1",
    onCancelSnapshot: async () => undefined,
    iteration: 0,
  });
  const text = results.get(0) ?? "";
  return text.startsWith("{") ? JSON.parse(text) : text;
}

/** The arguments of a native call of `task` as the dispatch decodes them. */
async function decodedArguments(json: string): Promise<Dict> {
  const prepared = await openNativeRound(runContext(new Map()), new RunRecord(), [], {
    live: new LiveText(null),
    msg: {},
    toolCalls: [{ id: "c1", function: { name: "task", arguments: json } }],
    iterClean: "",
    iteration: 0,
  });
  return prepared[0]?.["final_args"] as Dict;
}

let t: BaseDeTest;
let root: string;
let uid = 0;
const restore: (() => void)[] = [];

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
    ["bob", "s", "h", 0, 0],
  );
  uid = (await t.base.get<{ id: number }>("SELECT id FROM users WHERE username='bob'"))?.id ?? 0;
  root = mkdtempSync(join(tmpdir(), "elpis-tool-arguments-"));
  await ecrireArbre(join(root, "global"), {
    "deploy.md": "---\nname: deploy\ndescription: Deploy\n---\nShip\n",
  });
  restore.push(
    poserEnv({ APP_SKILLS_DIR: join(root, "global"), SKILLS_LOCK_PATH: join(root, ".skills.lock") }),
    surchargerConfig({ USER_SKILLS_DIR: join(root, "user_skills"), SANDBOX_DIR: join(root, "sb") }),
    poserEnv({ ELPIS_TASK_RESUME_DIR: join(root, "resume") }),
  );
  reinitialiserCaches();
  invalidateSkillsScanCache();
  installerPortsSkills(t.base);
  installerManifesteMcp({ defaultOnCategories: () => [] });
  reinitialiserRegistre({ cheminCache: join(root, "cache.json") });
  const category = (name: string): Dict => ({ category: { name } });
  ingestTools([
    { name: "read_file", meta: category("fs") },
    { name: "web_search", meta: category("browser") },
    { name: "execute_shell", meta: category("shell") },
  ]);
});

afterAll(async () => {
  for (const r of restore.splice(0).reverse()) r();
  installerManifesteMcp(null);
  invalidateSkillsScanCache();
  await t.fermer();
  rmSync(root, { recursive: true, force: true });
});

const OK_IMAGE = { ok: true, images: [], note: "Displayed to the user under your message." };

describe("generate_image", () => {
  /** What the engine was asked for (prompt, size, count, edited image), or the refusal. */
  async function image(json: string): Promise<unknown> {
    engine.requests.length = 0;
    const tools = buildImageBuiltinTool({
      base: t.base,
      userId: uid,
      chatId: "c1",
      onEvent: null,
      sink: {},
      prefs: {},
    });
    const r = await dispatch(tools, "generate_image", json);
    if (JSON.stringify(r) !== JSON.stringify(OK_IMAGE)) return r;
    return engine.requests[0];
  }
  const asked = (prompt: string, o: { size?: string; n?: number; source?: string | null } = {}): Dict => ({
    prompt,
    size: o.size ?? "1024x1024",
    n: o.n ?? 1,
    source: o.source ?? null,
  });

  it("prompt: text trimmed; anything else spelled as Python would, null or absent empty", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"prompt": "a cat"}', asked("a cat")],
      ['{"prompt": "  a cat  "}', asked("a cat")],
      ['{"prompt": 5}', asked("5")],
      ['{"prompt": true}', asked("True")],
      ['{"prompt": ["a"]}', asked("['a']")],
      ['{"prompt": {"a": 1}}', asked("{'a': 1}")],
      ['{"prompt": null}', asked("")],
      ["{}", asked("")],
      ['{"prompt": "x", "extra": 1}', asked("x")],
    ];
    for (const [json, expected] of table) expect(await image(json), json).toStrictEqual(expected);
  });

  it("n: read as Python's int(), anything unreadable or not positive is 1, capped by the engine's maximum", async () => {
    const table: readonly (readonly [string, number])[] = [
      ["2", 2],
      ['"2"', 2],
      ['" 3 "', 3],
      ["2.0", 2],
      ["2.7", 2],
      ['"2.5"', 1],
      ['"deux"', 1],
      ['"1_000"', 4],
      ['"\\u0663"', 3],
      ["true", 1],
      ["false", 1],
      ["0", 1],
      ["-1", 1],
      ["99", 4],
      ["null", 1],
      ["[2]", 1],
    ];
    for (const [form, n] of table)
      expect(await image(`{"prompt": "x", "n": ${form}}`), form).toStrictEqual(asked("x", { n }));
  });

  it("aspect_ratio: one of the listed ratios exactly, anything else is 1:1", async () => {
    const table: readonly (readonly [string, string])[] = [
      ['"16:9"', "1024x576"],
      ['"16/9"', "1024x1024"],
      ['"landscape"', "1024x1024"],
      ['" 16:9"', "1024x1024"],
      ["null", "1024x1024"],
      ["5", "1024x1024"],
    ];
    for (const [form, size] of table)
      expect(await image(`{"prompt": "x", "aspect_ratio": ${form}}`), form).toStrictEqual(
        asked("x", { size }),
      );
  });

  it("ref_image_id: an image id of the account; empty, 0 and null mean none; any other value is refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`"${"a".repeat(32)}"`, asked("x", { source: "png" })],
      [`"${"b".repeat(32)}"`, { ok: false, error: "Image to modify not found or expired." }],
      ['"zz"', { ok: false, error: "Unknown ref_image_id." }],
      ["5", { ok: false, error: "Unknown ref_image_id." }],
      ['""', asked("x")],
      ["0", asked("x")],
      ["null", asked("x")],
    ];
    for (const [form, expected] of table)
      expect(await image(`{"prompt": "x", "ref_image_id": ${form}}`), form).toStrictEqual(expected);
  });
});

describe("ask_user", () => {
  const shownTo = (count: number): Dict => ({
    ok: true,
    displayed: true,
    count,
    note:
      "Questionnaire displayed to the user above their prompt bar. End your turn NOW with one short sentence " +
      "(e.g. « Answer the questionnaire below 👇 ») without repeating the questions; the answers arrive in the next " +
      "user message.",
    warning: null,
  });
  const REJECTED = {
    ok: false,
    error: "ask_user_rejected",
    message: "no valid question",
    fix: 'Pass questions=[{"q": "…", "options": ["…"], "multi": false}, …] (1 to 8 questions, non-empty q).',
    next_action: null,
    retryable: null,
  };

  it("questions: a list, a JSON list written as text or a single object; options likewise; q or question", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"questions": [{"q": "A?", "options": ["x", "y"], "multi": true}]}', shownTo(1)],
      ['{"questions": "[{\\"q\\": \\"A?\\"}]"}', shownTo(1)],
      ['{"questions": {"q": "A?"}}', shownTo(1)],
      ['{"questions": [{"question": "B?"}]}', shownTo(1)],
      ['{"questions": [{"q": 5}]}', shownTo(1)],
      ['{"questions": [{"q": "A?", "options": "x"}]}', shownTo(1)],
      ['{"questions": [{"q": "A?", "options": "[\\"x\\", \\"y\\"]"}]}', shownTo(1)],
      ['{"questions": [{"q": "A?", "options": [5, null, "\\"z\\""]}]}', shownTo(1)],
      ['{"questions": [{"q": "A?", "multi": "false"}]}', shownTo(1)],
      ['{"questions": [{"q": "A?"}], "extra": 1}', shownTo(1)],
      ['{"questions": "A?"}', REJECTED],
      ['{"questions": []}', REJECTED],
      ['{"questions": null}', REJECTED],
      ["{}", REJECTED],
    ];
    for (const [json, expected] of table)
      expect(await dispatch(buildQuestionBuiltinTool(), "ask_user", json), json).toStrictEqual(expected);
  });
});

describe("task and its channel", () => {
  const children: Dict[] = [];
  const runner = async (o: OptionsRun): Promise<[string, Dict[], Dict]> => {
    const last = (o.messages as Dict[]).at(-1);
    children.push({
      brief: String(last?.["content"] ?? "")
        .split("\n")
        .at(-1),
    });
    return ["Status: done\nfinished", [], {}];
  };
  const tools = (): Record<string, OutilIntegre> =>
    buildTaskBuiltinTool({
      username: "alice",
      chatId: "c1",
      model: "m",
      samplingOverride: null,
      isCancelled: null,
      onEvent: null,
      usageSink: {},
      runner,
    });
  async function task(json: string): Promise<unknown> {
    children.length = 0;
    const r = await dispatch(tools(), "task", json);
    if (typeof r !== "string") return r;
    return { launched: r.startsWith("<task ") ? "foreground" : r.slice(0, 40), child: children[0] ?? null };
  }
  const refusal = (error: string, message: string, fix: string): Dict => ({ ok: false, error, message, fix });

  it("text fields spelled as Python would; an exact agent type; booleans and max_seconds checked by hand", async () => {
    const unknownAgent = (name: string): Dict => ({
      ok: false,
      error: "unknown_agent",
      message: `'${name}' is not a valid subagent_type`,
      fix: "pick one of the listed agent types",
      valid_choices: ["explore", "implement", "verify", "web", "pr"],
    });
    const launched = (brief: string): Dict => ({ launched: "foreground", child: { brief } });
    const table: readonly (readonly [string, unknown])[] = [
      ['{"subagent_type": "explore", "prompt": "x", "description": "d"}', launched("x")],
      ['{"subagent_type": "explore", "prompt": 5}', launched("5")],
      ['{"subagent_type": "explore", "prompt": true}', launched("True")],
      ['{"subagent_type": "explore", "prompt": "x", "extra": 1}', launched("x")],
      ['{"subagent_type": "explore", "prompt": "x", "background": "true"}', launched("x")],
      ['{"subagent_type": "explore", "prompt": "x", "read_only": null}', launched("x")],
      ['{"subagent_type": "Explore", "prompt": "x"}', unknownAgent("Explore")],
      ['{"subagent_type": 5, "prompt": "x"}', unknownAgent("5")],
      ['{"prompt": "x"}', unknownAgent("")],
      [
        '{"subagent_type": "explore", "prompt": "  "}',
        refusal("empty_prompt", "the task prompt is empty", "pass a complete, autonomous brief in `prompt`"),
      ],
      [
        '{"subagent_type": "explore"}',
        refusal("empty_prompt", "the task prompt is empty", "pass a complete, autonomous brief in `prompt`"),
      ],
      [
        '{"subagent_type": "explore", "prompt": "x", "task_id": 12}',
        refusal(
          "unknown_task_id",
          "no resumable agent '12' on this server (expired or never existed)",
          "omit task_id and start a fresh agent with a complete, autonomous brief",
        ),
      ],
      [
        '{"subagent_type": "explore", "prompt": "x", "read_only": "true"}',
        refusal("bad_args", "read_only must be a boolean", "pass read_only=true or omit it"),
      ],
      [
        '{"subagent_type": "explore", "prompt": "x", "max_seconds": 10}',
        refusal("bad_args", "max_seconds must be an integer of at least 30", "pass 30..3600 or omit it"),
      ],
      [
        '{"subagent_type": "explore", "prompt": "x", "max_seconds": 60.0}',
        refusal("bad_args", "max_seconds must be an integer of at least 30", "pass 30..3600 or omit it"),
      ],
    ];
    for (const [json, expected] of table) expect(await task(json), json).toStrictEqual(expected);
  });

  it('read_only, inherit and max_seconds as the launch reads them (decoded in "valeurs" mode)', async () => {
    const ok = (o: { inherit?: boolean; readOnly?: boolean; maxSeconds?: number | null } = {}): Dict => ({
      inherit: o.inherit ?? false,
      readOnly: o.readOnly ?? false,
      maxSeconds: o.maxSeconds ?? null,
    });
    const notBoolean = (k: string): Dict => ({
      erreur: `${k} must be a boolean`,
      fix: `pass ${k}=true or omit it`,
    });
    const badSeconds = {
      erreur: "max_seconds must be an integer of at least 30",
      fix: "pass 30..3600 or omit it",
    };
    const table: readonly (readonly [string, unknown])[] = [
      ['{"read_only": true}', ok({ readOnly: true })],
      ['{"read_only": false}', ok()],
      ['{"read_only": null}', ok()],
      ['{"read_only": "true"}', notBoolean("read_only")],
      ['{"read_only": 1}', notBoolean("read_only")],
      ['{"read_only": ""}', notBoolean("read_only")],
      ['{"inherit": true}', ok({ inherit: true })],
      ['{"inherit": "yes"}', notBoolean("inherit")],
      ['{"max_seconds": 30}', ok({ maxSeconds: 30 })],
      ['{"max_seconds": "120"}', ok({ maxSeconds: 120 })],
      ['{"max_seconds": " 120 "}', ok({ maxSeconds: 120 })],
      ['{"max_seconds": 100000}', ok({ maxSeconds: 3600 })],
      ['{"max_seconds": ""}', ok()],
      ['{"max_seconds": null}', ok()],
      ['{"max_seconds": 29}', badSeconds],
      ['{"max_seconds": 60.5}', badSeconds],
      ['{"max_seconds": 60.0}', badSeconds],
      ['{"max_seconds": "120.0"}', badSeconds],
      ['{"max_seconds": "abc"}', badSeconds],
      ['{"max_seconds": true}', badSeconds],
    ];
    for (const [json, expected] of table)
      expect(lireArgsTache(await decodedArguments(json), { maxSecondsCap: 3600 }), json).toStrictEqual(
        expected,
      );
  });

  it("task_status, task_wait, task_send: task_id spelled as Python would, absent is empty", async () => {
    const unknown = (id: string): Dict =>
      refusal(
        "unknown_task_id",
        `no background sub-agent '${id}' in this conversation on this server`,
        "use the task_id returned by task(background=true)",
      );
    const table: readonly (readonly [string, string, unknown])[] = [
      ["task_status", '{"task_id": "t9"}', unknown("t9")],
      ["task_status", '{"task_id": 9}', unknown("9")],
      ["task_status", "{}", unknown("")],
      ["task_wait", '{"task_id": "t9", "timeout_s": "5"}', unknown("t9")],
      ["task_send", '{"task_id": "t9", "message": "m"}', unknown("t9")],
    ];
    for (const [name, json, expected] of table)
      expect(await dispatch(tools(), name, json), `${name} ${json}`).toStrictEqual(expected);
  });
});

describe("routine_save", () => {
  const BASE = '"name": "Weekly", "task_prompt": "Summarise.", "cron_expr": "0 8 * * 1"';
  /** The stored routine's fields the arguments decide, or the refusal. */
  async function routine(json: string): Promise<unknown> {
    const r = (await dispatch(
      buildRoutineBuiltinTool({ base: t.base, userId: uid }),
      "routine_save",
      json,
    )) as Dict;
    if (typeof r["id"] !== "number") return r;
    const row = (await getRoutine(t.base, r["id"], uid)) as Dict | null;
    return {
      thinking_mode: row?.["thinking_mode"],
      notify_on: row?.["notify_on"],
      skills: row?.["skills"],
      system_prompt: row?.["system_prompt"],
      tool_categories: r["tool_categories"],
    };
  }
  const stored = (o: Dict = {}): Dict => ({
    thinking_mode: false,
    notify_on: "all",
    skills: [],
    system_prompt: "",
    tool_categories: [],
    ...o,
  });
  const invalid = (message: string): Dict => ({
    ok: false,
    error: "invalid_argument",
    message,
    retryable: true,
  });

  it("strict types, null for absent, notify_on and categories trimmed and case-folded, unknown arguments refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["", stored()],
      [', "thinking_mode": true', stored({ thinking_mode: true })],
      [', "thinking_mode": null', stored()],
      [', "thinking_mode": "true"', invalid("thinking_mode must be a boolean")],
      [', "thinking_mode": 1', invalid("thinking_mode must be a boolean")],
      [', "notify_on": "ERROR"', stored({ notify_on: "error" })],
      [', "notify_on": " none "', stored({ notify_on: "none" })],
      [', "notify_on": null', stored()],
      [', "notify_on": "bogus"', invalid("notify_on invalid (all | error | none)")],
      [', "skills": ["deploy"]', stored({ skills: ["deploy"] })],
      [', "skills": null', stored()],
      [', "skills": "deploy"', invalid("skills must be a list of identifiers")],
      [', "skills": [5]', invalid("skills: non-empty string identifiers expected")],
      [', "tool_categories": ["FS", " browser "]', stored({ tool_categories: ["fs", "browser"] })],
      [', "tool_categories": null', stored()],
      [', "tool_categories": "fs"', invalid("tool_categories must be a list")],
      [
        ', "tool_categories": [5]',
        invalid("tool_categories: unknown category 5 (valid values: browser, fs, shell)"),
      ],
      [', "system_prompt": null', stored()],
      [', "system_prompt": 5', invalid("system_prompt must be a string")],
      [', "extra": 1', invalid("unexpected argument(s): extra")],
      [', "_username": "eve"', stored()],
    ];
    for (const [extra, expected] of table)
      expect(await routine(`{${BASE}${extra}}`), extra || "base").toStrictEqual(expected);
    const required: readonly (readonly [string, unknown])[] = [
      ['{"name": 5, "task_prompt": "x", "cron_expr": "0 8 * * 1"}', invalid("name must be a string")],
      ['{"name": "n", "task_prompt": "x", "cron_expr": 5}', invalid("cron_expr must be a string")],
      ['{"name": "n", "task_prompt": "x"}', invalid("cron_expr required")],
      ['{"name": "n", "task_prompt": "  ", "cron_expr": "0 8 * * 1"}', invalid("task_prompt required")],
      [
        '{"name": "n", "task_prompt": "x", "cron_expr": "bad"}',
        invalid("Invalid cron expression (5 fields required: minute hour day-of-month month day-of-week)"),
      ],
    ];
    for (const [json, expected] of required) expect(await routine(json), json).toStrictEqual(expected);
  });
});

describe("agent_save", () => {
  const CARD = '"description": "Reviews.", "prompt": "# Role\\nx"';
  let n = 0;
  /** The saved card's fields the arguments decide, or the refusal. */
  async function agent(json: string): Promise<unknown> {
    const tool = buildAgentBuiltinTool({
      base: t.base,
      userId: uid,
      serveurs: async () => [{ id: "m1", name: "Jira" }],
    });
    const r = (await dispatch(tool, "agent_save", json)) as Dict;
    if (r["ok"] !== true) return r;
    const saved = ((await getUserSettings(t.base, uid))["custom_agents"] as Dict[]).find(
      (e) => e["name"] === r["name"],
    );
    const { name: _name, description, prompt, ...rest } = saved ?? {};
    return { name: r["name"], description, prompt, ...rest };
  }
  const card = (name: string, o: Dict = {}): Dict => ({
    name,
    description: "Reviews.",
    prompt: "# Role\nx",
    tool_categories: ["fs", "shell", "git"],
    mcp_server_ids: [],
    enabled: false,
    ...o,
  });
  const invalid = (message: string): Dict => ({
    ok: false,
    error: "invalid_argument",
    message,
    retryable: true,
  });

  it("strict booleans, integer and enum; text fields through String(); categories trimmed and case-folded", async () => {
    const table: readonly (readonly [string, (name: string) => unknown])[] = [
      [', "read_only": true', (k) => card(k, { read_only: true })],
      [', "read_only": null', (k) => card(k)],
      [', "read_only": "true"', () => invalid("read_only must be a boolean")],
      [', "read_only": 1', () => invalid("read_only must be a boolean")],
      [', "replace": "true"', () => invalid("replace must be a boolean")],
      [', "max_iters": 12', (k) => card(k, { max_iters: 12 })],
      [', "max_iters": null', (k) => card(k)],
      [', "max_iters": "12"', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 12.0', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 1.5', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "thinking": "on"', (k) => card(k, { thinking: "on" })],
      [', "thinking": null', (k) => card(k)],
      [', "thinking": "ON"', () => invalid("thinking must be one of off, on, inherit")],
      [', "tool_categories": ["FS"]', (k) => card(k, { tool_categories: ["fs"] })],
      [', "tool_categories": [" shell "]', (k) => card(k, { tool_categories: ["shell"] })],
      [', "tool_categories": "fs"', () => invalid("tool_categories must be a list of strings")],
      [', "mcp_server_ids": ["m1"]', (k) => card(k, { tool_categories: [], mcp_server_ids: ["m1"] })],
      [', "mcp_server_ids": "m1"', () => invalid("mcp_server_ids must be a list of strings")],
      [', "extra": 1', () => invalid("unexpected argument(s): extra")],
    ];
    for (const [extra, expected] of table) {
      const name = `a${n++}`;
      expect(await agent(`{"name": "${name}", ${CARD}${extra}}`), extra).toStrictEqual(expected(name));
    }
    const fields: readonly (readonly [string, unknown])[] = [
      [`{"name": 5, ${CARD}}`, card("5")],
      ['{"name": "zz", "description": 5, "prompt": "x"}', card("zz", { description: "5", prompt: "x" })],
      [
        '{"name": "zz2", "description": "d", "prompt": ["x"]}',
        card("zz2", { description: "d", prompt: "x" }),
      ],
      ['{"name": "zz3", "description": "d"}', invalid("prompt is required")],
      [
        `{"name": "Revue SQL", ${CARD}}`,
        invalid(
          "invalid name 'revue sql': 1-32 characters a-z 0-9 - _, starting and ending with a letter or digit",
        ),
      ],
    ];
    for (const [json, expected] of fields) expect(await agent(json), json).toStrictEqual(expected);
  });
});
