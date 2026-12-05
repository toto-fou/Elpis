// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/tool-arguments-characterization.test.ts — how the built-in tools of the core read the arguments a model gives them, through the dispatch path (argument text → `openNativeRound` → `executeToolBatch` → handler): per argument, form → what the tool did with it, or its refusal. */
import "../../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getUserSettings, mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ATTENTE_DEFAUT_S, ATTENTE_MAX_S, TASK_CHILD_TIMEOUT_S } from "../../../src/llm/constantes";
import { executeSingleToolCall, openNativeRound } from "../../../src/loop/dispatch-outils";
import { executeToolBatch } from "../../../src/loop/execution-outils";
import type { RappelsOutil } from "../../../src/loop/execution-outils";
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
import { reserveSouple } from "../../../src/tools/builtin/task/echeances";
import { CUSTOM_PROMPT_MAX } from "../../../src/tools/builtin/task/fiche-agent";
import { FOND } from "../../../src/tools/builtin/task/fond";
import type { EnFond } from "../../../src/tools/builtin/task/fond";
import { cle } from "../../../src/tools/builtin/task/registre";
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
  const m = await original<{ getImageConfig(file: unknown): unknown }>();
  const { configFileOf } = await import("@elpis/config");
  const image = { enabled: true, url: "http://127.0.0.1:1", max_n: 4, tool_max_calls: 1000 };
  return { ...m, getImageConfig: () => m.getImageConfig(configFileOf({ image })) };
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
async function dispatch(
  tools: Record<string, OutilIntegre>,
  name: string,
  json: string,
  call: RappelsOutil = {},
): Promise<unknown> {
  const handlers = new Map(Object.entries(tools).map(([k, v]) => [k, v.handler] as const));
  const prepared = await openNativeRound(runContext(handlers), new RunRecord(), [], {
    live: new LiveText(null),
    msg: {},
    toolCalls: [{ id: "c1", function: { name, arguments: json } }],
    iterClean: "",
    iteration: 0,
  });
  const results = await executeToolBatch(prepared, {
    executeSingle: (n, a, r) => executeSingleToolCall(n, a, new Map(), handlers, { ...r, ...call }),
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
    { name: "read_file", _meta: category("fs") },
    { name: "web_search", _meta: category("browser") },
    { name: "execute_shell", _meta: category("shell") },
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

/** The correction a tool gives for arguments its schema refuses. */
const corrected = (tool: string, message: string): Dict => ({
  ok: false,
  error: "invalid_argument",
  message: `${tool}: ${message}`,
  fix: `Call ${tool} again with these arguments corrected.`,
});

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

  const fix = (message: string): Dict => corrected("generate_image", message);

  // Retired: a non-text prompt spelled as Python would, null or absent read as an empty prompt.
  it("prompt: text, trimmed; anything else refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"prompt": "a cat"}', asked("a cat")],
      ['{"prompt": "  a cat  "}', asked("a cat")],
      ['{"prompt": ""}', asked("")],
      ['{"prompt": 5}', fix("prompt: expected text, got 5")],
      ['{"prompt": true}', fix("prompt: expected text, got true")],
      ['{"prompt": ["a"]}', fix('prompt: expected text, got ["a"]')],
      ['{"prompt": {"a": 1}}', fix('prompt: expected text, got {"a":1}')],
      ['{"prompt": null}', fix("prompt: expected text, got null")],
      ["{}", fix("prompt: required")],
      ['{"prompt": "x", "extra": 1}', asked("x")],
    ];
    for (const [json, expected] of table) expect(await image(json), json).toStrictEqual(expected);
  });

  // Retired (decision 4): an unreadable count, a fraction, "1_000", other digits and booleans read as some count.
  it("n: an integer (lax forms), null or absent 1; not positive is 1, capped by the engine's maximum; anything else refused", async () => {
    const notInteger = (got: string): Dict => fix(`n: expected an integer, got ${got}`);
    const table: readonly (readonly [string | null, number | Dict])[] = [
      [null, 1],
      ["2", 2],
      ['"2"', 2],
      ['" 3 "', 3],
      ["2.0", 2],
      ['"2.0"', 2],
      ["2.7", notInteger("2.7")],
      ['"2.5"', notInteger('"2.5"')],
      ['"deux"', notInteger('"deux"')],
      ['"1_000"', notInteger('"1_000"')],
      ['"\\u0663"', notInteger('"\u0663"')],
      ["true", notInteger("true")],
      ["false", notInteger("false")],
      ["0", 1],
      ["-1", 1],
      ["99", 4],
      ["null", 1],
      ['""', notInteger('""')],
      ["[2]", notInteger("[2]")],
    ];
    for (const [form, n] of table) {
      const json = form === null ? '{"prompt": "x"}' : `{"prompt": "x", "n": ${form}}`;
      expect(await image(json), json).toStrictEqual(typeof n === "number" ? asked("x", { n }) : n);
    }
  });

  // Retired: a ratio not listed read as 1:1.
  it("aspect_ratio: one of the listed ratios exactly, null or absent 1:1, anything else refused", async () => {
    const notRatio = (got: string): Dict =>
      fix(
        `aspect_ratio: expected one of "1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21", got ${got}`,
      );
    const table: readonly (readonly [string | null, string | Dict])[] = [
      [null, "1024x1024"],
      ['"1:1"', "1024x1024"],
      ['"16:9"', "1024x576"],
      ['"16/9"', notRatio('"16/9"')],
      ['"landscape"', notRatio('"landscape"')],
      ['" 16:9"', notRatio('" 16:9"')],
      ['""', notRatio('""')],
      ["null", "1024x1024"],
      ["5", notRatio("5")],
    ];
    for (const [form, size] of table) {
      const json = form === null ? '{"prompt": "x"}' : `{"prompt": "x", "aspect_ratio": ${form}}`;
      expect(await image(json), json).toStrictEqual(typeof size === "string" ? asked("x", { size }) : size);
    }
  });

  // Retired: 0 and false read as no image.
  it("ref_image_id: text, an image id of the account; empty and null mean none; anything else refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`"${"a".repeat(32)}"`, asked("x", { source: "png" })],
      [`"${"b".repeat(32)}"`, { ok: false, error: "Image to modify not found or expired." }],
      ['"zz"', { ok: false, error: "Unknown ref_image_id." }],
      ["5", fix("ref_image_id: expected text, got 5")],
      ['""', asked("x")],
      ["0", fix("ref_image_id: expected text, got 0")],
      ["false", fix("ref_image_id: expected text, got false")],
      ["null", asked("x")],
    ];
    for (const [form, expected] of table)
      expect(await image(`{"prompt": "x", "ref_image_id": ${form}}`), form).toStrictEqual(expected);
  });
});

describe("ask_user", () => {
  const shown = (count: number, warning: string | null = null): Dict => ({
    ok: true,
    displayed: true,
    count,
    note:
      "Questionnaire displayed to the user above their prompt bar. End your turn NOW with one short sentence " +
      "(e.g. « Answer the questionnaire below 👇 ») without repeating the questions; the answers arrive in the next " +
      "user message.",
    warning:
      warning === null
        ? null
        : `Input clipped before display — ${warning}. Only what is listed in \`count\` was actually shown.`,
  });
  const REJECTED = {
    ok: false,
    error: "ask_user_rejected",
    message: "no valid question",
    fix: 'Pass questions=[{"q": "…", "options": ["…"], "multi": false}, …] (1 to 8 questions, non-empty q).',
    next_action: null,
    retryable: null,
  };
  const ask = (args: unknown): Promise<unknown> =>
    dispatch(buildQuestionBuiltinTool(), "ask_user", JSON.stringify(args));

  // Changed: a null or absent list gets the schema's correction; unknown arguments stay ignored (the interface shows the call's questions).
  it("questions: a list, a JSON list written as text or a single object; options likewise; q or question", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"questions": [{"q": "A?", "options": ["x", "y"], "multi": true}]}', shown(1)],
      ['{"questions": "[{\\"q\\": \\"A?\\"}]"}', shown(1)],
      ['{"questions": " [{\\"q\\": \\"A?\\"}] "}', shown(1)],
      ['{"questions": {"q": "A?"}}', shown(1)],
      ['{"questions": [{"question": "B?"}]}', shown(1)],
      ['{"questions": [{"q": "", "question": "B?"}]}', shown(1)],
      ['{"questions": [{"q": 5}]}', shown(1)],
      ['{"questions": [{"q": "A?"}, "B?", 5, null]}', shown(1)],
      ['{"questions": [{"q": "A?", "options": "x"}]}', shown(1)],
      ['{"questions": [{"q": "A?", "options": "[\\"x\\", \\"y\\"]"}]}', shown(1)],
      ['{"questions": [{"q": "A?", "options": [5, null, "\\"z\\""]}]}', shown(1)],
      ['{"questions": [{"q": "A?", "options": null}]}', shown(1)],
      ['{"questions": [{"q": "A?", "multi": "false"}]}', shown(1)],
      ['{"questions": [{"q": "A?", "multi": null}]}', shown(1)],
      ['{"questions": [{"q": "A?"}], "extra": 1}', shown(1)],
      ['{"questions": [{"q": "  "}]}', REJECTED],
      ['{"questions": ["A?"]}', REJECTED],
      ['{"questions": "A?"}', REJECTED],
      ['{"questions": "[1"}', REJECTED],
      ['{"questions": "  "}', REJECTED],
      ['{"questions": 5}', REJECTED],
      ['{"questions": []}', REJECTED],
      ['{"questions": null}', corrected("ask_user", "questions: expected a list, got null")],
      ["{}", corrected("ask_user", "questions: required")],
    ];
    for (const [json, expected] of table)
      expect(await dispatch(buildQuestionBuiltinTool(), "ask_user", json), json).toStrictEqual(expected);
  });

  it("bounds: what exceeds them is dropped and named in the warning (multi is read, not part of the result)", async () => {
    const q = (text: string, o: Dict = {}): Dict => ({ q: text, ...o });
    expect(await ask({ questions: Array.from({ length: 9 }, (_, i) => q(`Q${i}?`)) })).toStrictEqual(
      shown(8, "1 question(s) dropped (max 8)"),
    );
    expect(await ask({ questions: [q("A".repeat(301))] })).toStrictEqual(
      shown(1, "question text cut at 300 chars"),
    );
    const options = Array.from({ length: 13 }, (_, i) => `o${i}`);
    expect(await ask({ questions: [q("A?", { options })] })).toStrictEqual(
      shown(1, '1 option(s) dropped on "A?" (max 12)'),
    );
    expect(await ask({ questions: [q("A?", { options: ["o".repeat(500)] })] })).toStrictEqual(shown(1));
  });
});

describe("task and its channel", () => {
  const children: Dict[] = [];
  let started = 0;
  const runner = async (o: OptionsRun): Promise<[string, Dict[], Dict]> => {
    const content = String((o.messages as Dict[]).at(-1)?.["content"] ?? "");
    children.push({
      brief: content.split("\n").at(-1),
      readOnly: o.subagent?.read_only,
      workS: Math.round(((o.echeanceMs ?? 0) - started) / 1000),
      inherited: content.includes("User request: the parent's request"),
    });
    return ["Status: done\nfinished", [], {}];
  };
  const tools = (usageSink: Dict = {}): Record<string, OutilIntegre> =>
    buildTaskBuiltinTool({
      username: "alice",
      chatId: "c1",
      model: "m",
      samplingOverride: null,
      isCancelled: null,
      onEvent: null,
      usageSink,
      runner,
    });
  const parent: RappelsOutil = {
    parent: () => ({ demande: "the parent's request", envoye: [], outilsDuTour: [] }),
  };
  /** What a `task` call launched (label, brief, read-only, working seconds before the soft deadline, inherited block), or its refusal. */
  async function task(json: string): Promise<unknown> {
    children.length = 0;
    const sink: Dict = {};
    started = performance.now();
    const r = await dispatch(tools(sink), "task", json, parent);
    if (typeof r !== "string") return r;
    const runs = Array.isArray(sink["runs"]) ? (sink["runs"] as Dict[]) : [];
    return {
      launched: r.startsWith("<task ") ? "foreground" : r.slice(0, 40),
      label: runs[0]?.["label"],
      child: children[0] ?? null,
    };
  }
  const refusal = (error: string, message: string, fix: string): Dict => ({ ok: false, error, message, fix });
  /** Seconds a child works before its soft deadline for a wall-clock budget of `s`. */
  const work = (s: number): number => s - reserveSouple(s);
  const launched = (
    o: { label?: string; brief?: string; readOnly?: boolean; workS?: number; inherited?: boolean } = {},
  ): Dict => ({
    launched: "foreground",
    label: o.label ?? "d",
    child: {
      brief: o.brief ?? "x",
      readOnly: o.readOnly ?? false,
      workS: o.workS ?? work(TASK_CHILD_TIMEOUT_S),
      inherited: o.inherited ?? false,
    },
  });
  const unknownAgent = (name: string): Dict => ({
    ok: false,
    error: "unknown_agent",
    message: `'${name}' is not a valid subagent_type`,
    fix: "pick one of the listed agent types",
    valid_choices: ["explore", "implement", "verify", "web", "pr"],
  });
  const EMPTY_PROMPT = refusal(
    "empty_prompt",
    "the task prompt is empty",
    "pass a complete, autonomous brief in `prompt`",
  );
  const fix = (message: string): Dict => corrected("task", message);
  const notBoolean = (k: string, got: string): Dict => fix(`${k}: expected true or false, got ${got}`);
  const badSeconds = (got: string): Dict =>
    fix(`max_seconds: expected an integer of at least 30, got ${got}`);
  const ARGS = '"subagent_type": "implement", "prompt": "x", "description": "d"';

  // Retired: a non-text value spelled as Python would; an absent or null prompt gets the schema's correction, not empty_prompt.
  it("description, prompt, subagent_type, task_id: text, trimmed (absent or null description and agent type empty); an exact agent type", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`{${ARGS}}`, launched()],
      ['{"subagent_type": "implement", "prompt": "x"}', launched({ label: "implement" })],
      [
        '{"subagent_type": "implement", "prompt": "x", "description": 5}',
        fix("description: expected text, got 5"),
      ],
      [
        '{"subagent_type": "implement", "prompt": "x", "description": "  "}',
        launched({ label: "implement" }),
      ],
      [
        '{"subagent_type": "implement", "prompt": "x", "description": null}',
        launched({ label: "implement" }),
      ],
      [
        `{"subagent_type": "implement", "prompt": "x", "description": "${"a".repeat(100)}"}`,
        launched({ label: "a".repeat(90) }),
      ],
      ['{"subagent_type": "implement", "prompt": " x ", "description": "d"}', launched()],
      [
        '{"subagent_type": "implement", "prompt": 5, "description": "d"}',
        fix("prompt: expected text, got 5"),
      ],
      [
        '{"subagent_type": "implement", "prompt": true, "description": "d"}',
        fix("prompt: expected text, got true"),
      ],
      [
        '{"subagent_type": "implement", "prompt": ["x"], "description": "d"}',
        fix('prompt: expected text, got ["x"]'),
      ],
      ['{"subagent_type": "implement", "prompt": "  "}', EMPTY_PROMPT],
      ['{"subagent_type": "implement", "prompt": null}', fix("prompt: expected text, got null")],
      ['{"subagent_type": "implement"}', fix("prompt: required")],
      ['{"subagent_type": " implement ", "prompt": "x", "description": "d"}', launched()],
      ['{"subagent_type": "Implement", "prompt": "x"}', unknownAgent("Implement")],
      ['{"subagent_type": 5, "prompt": "x"}', fix("subagent_type: expected text, got 5")],
      ['{"subagent_type": null, "prompt": "x"}', unknownAgent("")],
      ['{"prompt": "x"}', unknownAgent("")],
      [`{${ARGS}, "task_id": ""}`, launched()],
      [`{${ARGS}, "task_id": null}`, launched()],
      [`{${ARGS}, "task_id": 12}`, fix("task_id: expected text, got 12")],
      [
        `{${ARGS}, "task_id": " t1 "}`,
        refusal(
          "unknown_task_id",
          "no resumable agent 't1' on this server (expired or never existed)",
          "omit task_id and start a fresh agent with a complete, autonomous brief",
        ),
      ],
      [`{${ARGS}, "extra": 1}`, launched()],
    ];
    for (const [json, expected] of table) expect(await task(json), json).toStrictEqual(expected);
  });

  // Changed: read_only, inherit and background read the lax boolean words and 0/1 (background="true" starts a background run).
  it("read_only, inherit, background: true or false (lax forms), null or absent false; anything else refused", async () => {
    const NO_BACKGROUND = refusal(
      "not_available_here",
      "background sub-agents need a saved conversation with an active top-level turn (not a routine or webhook)",
      "run the agent without background=true",
    );
    const table: readonly (readonly [string, unknown])[] = [
      [`{${ARGS}, "read_only": true}`, launched({ readOnly: true })],
      [`{${ARGS}, "read_only": false}`, launched()],
      [`{${ARGS}, "read_only": null}`, launched()],
      [`{${ARGS}, "read_only": "true"}`, launched({ readOnly: true })],
      [`{${ARGS}, "read_only": 1}`, launched({ readOnly: true })],
      [`{${ARGS}, "read_only": ""}`, notBoolean("read_only", '""')],
      [`{${ARGS}, "inherit": true}`, launched({ inherited: true })],
      [`{${ARGS}, "inherit": false}`, launched()],
      [`{${ARGS}, "inherit": null}`, launched()],
      [`{${ARGS}, "inherit": "yes"}`, launched({ inherited: true })],
      [`{${ARGS}, "inherit": 1}`, launched({ inherited: true })],
      [`{${ARGS}, "inherit": "maybe"}`, notBoolean("inherit", '"maybe"')],
      [`{${ARGS}, "background": true}`, NO_BACKGROUND],
      [`{${ARGS}, "background": false}`, launched()],
      [`{${ARGS}, "background": null}`, launched()],
      [`{${ARGS}, "background": "true"}`, NO_BACKGROUND],
      [`{${ARGS}, "background": 1}`, NO_BACKGROUND],
      [`{${ARGS}, "background": "yes"}`, NO_BACKGROUND],
      [`{${ARGS}, "background": "maybe"}`, notBoolean("background", '"maybe"')],
    ];
    for (const [json, expected] of table) expect(await task(json), json).toStrictEqual(expected);
  });

  // Changed: 60.0, "120.0" and "+120" are read as integers.
  it("max_seconds: an integer of at least 30 (lax forms), capped; empty, null or absent is the default", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["30", launched({ workS: work(30) })],
      ["60", launched({ workS: work(60) })],
      ['"120"', launched({ workS: work(120) })],
      ['" 120 "', launched({ workS: work(120) })],
      ["100000", launched({ workS: work(TASK_CHILD_TIMEOUT_S) })],
      ['""', launched()],
      ["null", launched()],
      ["29", badSeconds("29")],
      ["60.5", badSeconds("60.5")],
      ["60.0", launched({ workS: work(60) })],
      ['"120.0"', launched({ workS: work(120) })],
      ['"+120"', launched({ workS: work(120) })],
      ['"abc"', badSeconds('"abc"')],
      ["true", badSeconds("true")],
      // Changed (F4.2b): the refusal names the digits as written (it named the nearest double).
      ["12345678901234567890", badSeconds("12345678901234567890")],
    ];
    for (const [form, expected] of table)
      expect(await task(`{${ARGS}, "max_seconds": ${form}}`), form).toStrictEqual(expected);
  });

  describe("channel tools on a sub-agent running in the background", () => {
    const entries: EnFond[] = [];
    /** A running background sub-agent `tb` of this conversation, which never ends by itself. */
    function running(owner: { username?: string; chatId?: string; taskId?: string } = {}): EnFond {
      const e: EnFond = {
        uid: 7,
        username: owner.username ?? "alice",
        chatId: owner.chatId ?? "c1",
        jobId: "j1",
        taskId: owner.taskId ?? "tb",
        agent: "explore",
        label: "l",
        debut: Date.now() / 1000,
        actif: true,
        lire: () => ({ state: "running" }),
        boite: [],
        conclusion: new AbortController(),
        recent: () => [],
        fin: new Promise<void>(() => undefined),
      };
      FOND.set(cle(e.username, e.taskId), e);
      entries.push(e);
      return e;
    }
    afterEach(() => {
      for (const e of entries) FOND.delete(cle(e.username, e.taskId));
      entries.length = 0;
      vi.useRealTimers();
    });
    const unknown = (id: string): Dict =>
      refusal(
        "unknown_task_id",
        `no background sub-agent '${id}' in this conversation on this server`,
        "use the task_id returned by task(background=true)",
      );

    it("a task_id of another chat of the same user, or of another user: unknown_task_id for each channel tool", async () => {
      running({ chatId: "c2", taskId: "tc" });
      running({ username: "bob", taskId: "tu" });
      for (const name of ["task_status", "task_wait", "task_send"])
        for (const id of ["tc", "tu"])
          expect(
            await dispatch(tools(), name, JSON.stringify({ task_id: id, message: "m", timeout_s: 1 })),
            `${name} ${id}`,
          ).toStrictEqual(unknown(id));
    });

    // Retired: a non-text task_id spelled as Python would, null or absent read as an empty id.
    it("task_id: text, trimmed; anything else refused", async () => {
      running();
      const table: readonly (readonly [string, string, unknown])[] = [
        ["task_status", '{"task_id": "tb"}', "running"],
        ["task_status", '{"task_id": " tb "}', "running"],
        ["task_status", '{"task_id": "t9"}', unknown("t9")],
        ["task_status", '{"task_id": 9}', corrected("task_status", "task_id: expected text, got 9")],
        ["task_status", '{"task_id": null}', corrected("task_status", "task_id: expected text, got null")],
        ["task_status", "{}", corrected("task_status", "task_id: required")],
        ["task_status", '{"task_id": "tb", "extra": 1}', "running"],
        ["task_wait", '{"task_id": "t9", "timeout_s": "5"}', unknown("t9")],
        ["task_wait", "{}", corrected("task_wait", "task_id: required")],
        ["task_send", '{"task_id": "t9", "message": "m"}', unknown("t9")],
        ["task_send", '{"message": "m"}', corrected("task_send", "task_id: required")],
      ];
      for (const [name, json, expected] of table) {
        const r = (await dispatch(tools(), name, json)) as Dict;
        expect(r["ok"] === true ? r["state"] : r, `${name} ${json}`).toStrictEqual(expected);
      }
    });

    // Changed: 5.0 and "5" are read as 5; a fraction, a word or a boolean is refused instead of the default.
    it("task_wait timeout_s: an integer (lax forms) clamped to 1..max, null or absent the default; anything else refused", async () => {
      const notInteger = (got: string): Dict =>
        corrected("task_wait", `timeout_s: expected an integer, got ${got}`);
      const table: readonly (readonly [string | null, number | Dict])[] = [
        [null, ATTENTE_DEFAUT_S],
        ["5", 5],
        ["2.7", notInteger("2.7")],
        ["5.0", 5],
        ['"5"', 5],
        ["0", 1],
        ["-3", 1],
        ["99999", ATTENTE_MAX_S],
        ["null", ATTENTE_DEFAUT_S],
        ['"abc"', notInteger('"abc"')],
        ["true", notInteger("true")],
      ];
      for (const [form, seconds] of table) {
        running();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const json = form === null ? '{"task_id": "tb"}' : `{"task_id": "tb", "timeout_s": ${form}}`;
        let result: unknown = undefined;
        const call = dispatch(tools(), "task_wait", json).then((r) => (result = r));
        for (let i = 0; i < 100 && result === undefined; i++) await vi.advanceTimersByTimeAsync(60_000);
        await call;
        vi.useRealTimers();
        if (typeof seconds !== "number") {
          expect(result, json).toStrictEqual(seconds);
          continue;
        }
        const note = String((result as Dict)["note"] ?? "");
        expect(/^still running after (\d+) s/u.exec(note)?.[1], json).toBe(String(seconds));
      }
    });

    // Changed: a non-text message is refused, an absent one is required; wrap_up reads the lax boolean words and 0/1.
    it("task_send message: text, trimmed; wrap_up: true or false (lax forms), null or absent false", async () => {
      const EMPTY = refusal("empty_message", "message is empty", "write the instruction in message");
      const TOO_LONG = refusal(
        "message_too_long",
        "message is longer than 4000 characters",
        "shorten it, or write the details to a file under /work and name that file",
      );
      const table: readonly (readonly [string, unknown])[] = [
        ['"message": "m"', { wrapUp: false, queued: ["m"] }],
        ['"message": " m "', { wrapUp: false, queued: ["m"] }],
        ['"message": 5', corrected("task_send", "message: expected text, got 5")],
        ['"message": true', corrected("task_send", "message: expected text, got true")],
        ['"message": "  "', EMPTY],
        ['"message": null', corrected("task_send", "message: expected text, got null")],
        ['"extra": 1', corrected("task_send", "message: required")],
        [`"message": "${"a".repeat(4001)}"`, TOO_LONG],
        ['"message": "m", "wrap_up": true', { wrapUp: true, queued: ["m"] }],
        ['"message": "m", "wrap_up": false', { wrapUp: false, queued: ["m"] }],
        ['"message": "m", "wrap_up": "true"', { wrapUp: true, queued: ["m"] }],
        ['"message": "m", "wrap_up": 1', { wrapUp: true, queued: ["m"] }],
        [
          '"message": "m", "wrap_up": "maybe"',
          corrected("task_send", 'wrap_up: expected true or false, got "maybe"'),
        ],
        ['"message": "m", "wrap_up": null', { wrapUp: false, queued: ["m"] }],
      ];
      for (const [extra, expected] of table) {
        const e = running();
        const r = (await dispatch(tools(), "task_send", `{"task_id": "tb", ${extra}}`)) as Dict;
        const seen =
          r["ok"] === true
            ? { wrapUp: e.conclusion.signal.aborted && r["wrap_up"], queued: [...e.boite] }
            : r;
        expect(seen, extra.slice(0, 60)).toStrictEqual(expected);
      }
    });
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
      name: row?.["name"],
      cron_expr: row?.["cron_expr"],
      thinking_mode: row?.["thinking_mode"],
      notify_on: row?.["notify_on"],
      skills: row?.["skills"],
      system_prompt: row?.["system_prompt"],
      tool_categories: r["tool_categories"],
    };
  }
  const stored = (o: Dict = {}): Dict => ({
    name: "Weekly",
    cron_expr: "0 8 * * 1",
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

  const fix = (message: string): Dict => corrected("routine_save", message);
  const UNKNOWN =
    "unknown argument (accepted: name, task_prompt, cron_expr, system_prompt, skills, tool_categories, thinking_mode, notify_on)";
  const notNotify = (got: string): Dict =>
    fix(`notify_on: expected one of "all", "error", "none", got ${got}`);

  // Changed: thinking_mode reads the lax boolean words and 0/1; notify_on is one of its values exactly; the schema's corrections.
  it("typed by the schema, null for absent; categories trimmed and case-folded; meaning checked by the shared validation", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["", stored()],
      [', "thinking_mode": true', stored({ thinking_mode: true })],
      [', "thinking_mode": false', stored()],
      [', "thinking_mode": null', stored()],
      [', "thinking_mode": "true"', stored({ thinking_mode: true })],
      [', "thinking_mode": "false"', stored()],
      [', "thinking_mode": 1', stored({ thinking_mode: true })],
      [', "thinking_mode": 0', stored()],
      [', "thinking_mode": "maybe"', fix('thinking_mode: expected true or false, got "maybe"')],
      [', "notify_on": "error"', stored({ notify_on: "error" })],
      [', "notify_on": "ERROR"', notNotify('"ERROR"')],
      [', "notify_on": " none "', notNotify('" none "')],
      [', "notify_on": null', stored()],
      [', "notify_on": "bogus"', notNotify('"bogus"')],
      [', "notify_on": ""', notNotify('""')],
      [', "notify_on": 5', notNotify("5")],
      [', "skills": ["deploy"]', stored({ skills: ["deploy"] })],
      [', "skills": [" deploy ", "deploy"]', stored({ skills: ["deploy"] })],
      [', "skills": []', stored()],
      [', "skills": null', stored()],
      [', "skills": "deploy"', fix('skills: expected a list, got "deploy"')],
      [', "skills": [5]', fix("skills.0: expected text, got 5")],
      [', "skills": [""]', invalid("skills: non-empty string identifiers expected")],
      [', "skills": ["nope"]', invalid("Skill not found: nope")],
      [
        `, "skills": ${JSON.stringify(Array.from({ length: 13 }, (_, i) => `s${i}`))}`,
        invalid("skills: at most 12 skills per routine"),
      ],
      [', "tool_categories": ["FS", " browser "]', stored({ tool_categories: ["fs", "browser"] })],
      [', "tool_categories": ["fs", "FS"]', stored({ tool_categories: ["fs"] })],
      [', "tool_categories": []', stored()],
      [', "tool_categories": null', stored()],
      [', "tool_categories": "fs"', fix('tool_categories: expected a list, got "fs"')],
      [', "tool_categories": [5]', fix("tool_categories.0: expected text, got 5")],
      [
        ', "tool_categories": ["nope"]',
        invalid("tool_categories: unknown category nope (valid values: browser, fs, shell)"),
      ],
      [', "system_prompt": "S"', stored({ system_prompt: "S" })],
      [', "system_prompt": null', stored()],
      [', "system_prompt": 5', fix("system_prompt: expected text, got 5")],
      [
        `, "system_prompt": "${"s".repeat(200_001)}"`,
        invalid("system_prompt too long (max 200000 characters)"),
      ],
      [', "extra": 1', fix(`extra: ${UNKNOWN}`)],
      [', "cron": "0 8 * * 1", "extra": 1', fix(`cron: unknown argument; extra: ${UNKNOWN}`)],
      [', "_username": "eve"', stored()],
    ];
    for (const [extra, expected] of table)
      expect(await routine(`{${BASE}${extra}}`), extra.slice(0, 60) || "base").toStrictEqual(expected);
  });

  // Changed: a non-text, null or absent value is the schema's correction.
  it("name, task_prompt, cron_expr: text, the two last required non-blank; cron checked; name trimmed and cut", async () => {
    const PROMPT = '"task_prompt": "Summarise."';
    const CRON = '"cron_expr": "0 8 * * 1"';
    const table: readonly (readonly [string, unknown])[] = [
      [`{"name": " Weekly ", ${PROMPT}, ${CRON}}`, stored()],
      [`{"name": "${"n".repeat(250)}", ${PROMPT}, ${CRON}}`, stored({ name: "n".repeat(200) })],
      [`{"name": 5, ${PROMPT}, ${CRON}}`, fix("name: expected text, got 5")],
      [`{"name": "  ", ${PROMPT}, ${CRON}}`, invalid("Name required")],
      [`{"name": null, ${PROMPT}, ${CRON}}`, fix("name: expected text, got null")],
      [`{${PROMPT}, ${CRON}}`, fix("name: required")],
      [`{"name": "Weekly", "task_prompt": 5, ${CRON}}`, fix("task_prompt: expected text, got 5")],
      [`{"name": "Weekly", "task_prompt": "  ", ${CRON}}`, invalid("task_prompt required")],
      [`{"name": "Weekly", "task_prompt": null, ${CRON}}`, fix("task_prompt: expected text, got null")],
      [`{"name": "Weekly", ${CRON}}`, fix("task_prompt: required")],
      [
        `{"name": "Weekly", "task_prompt": "${"p".repeat(200_001)}", ${CRON}}`,
        invalid("task_prompt too long (max 200000 characters)"),
      ],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": " 0 8 * * 1 "}`, stored()],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": 5}`, fix("cron_expr: expected text, got 5")],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": "  "}`, invalid("cron_expr required")],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": null}`, fix("cron_expr: expected text, got null")],
      [`{"name": "Weekly", ${PROMPT}}`, fix("cron_expr: required")],
      [
        `{"name": "Weekly", ${PROMPT}, "cron_expr": "bad"}`,
        invalid("Invalid cron expression (5 fields required: minute hour day-of-month month day-of-week)"),
      ],
    ];
    for (const [json, expected] of table)
      expect(await routine(json), json.slice(0, 80)).toStrictEqual(expected);
  });
});

describe("agent_save", () => {
  const CARD = '"description": "Reviews.", "prompt": "# Role\\nx"';
  let n = 0;
  const tool = (): Record<string, OutilIntegre> =>
    buildAgentBuiltinTool({
      base: t.base,
      userId: uid,
      serveurs: async () => [{ id: "m1", name: "Jira" }],
    });
  /** The saved card's fields the arguments decide, or the refusal; the account starts with no agent. */
  async function agent(json: string): Promise<unknown> {
    await mergeUserSettings(t.base, uid, (s) => {
      s["custom_agents"] = [];
    });
    const r = (await dispatch(tool(), "agent_save", json)) as Dict;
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
  const badName = (name: string): Dict =>
    invalid(
      `invalid name '${name}': 1-32 characters a-z 0-9 - _, starting and ending with a letter or digit`,
    );

  const fix = (message: string): Dict => corrected("agent_save", message);
  const notIters = (got: string): Dict => fix(`max_iters: expected an integer from 1 to 200, got ${got}`);
  const notThinking = (got: string): Dict =>
    fix(`thinking: expected one of "off", "on", "inherit", got ${got}`);

  // Changed: read_only, replace and max_iters read their lax forms; the schema's corrections.
  it("booleans and integer (lax forms), exact enum; lists of text trimmed, categories case-folded", async () => {
    const table: readonly (readonly [string, (name: string) => unknown])[] = [
      [', "read_only": true', (k) => card(k, { read_only: true })],
      [', "read_only": false', (k) => card(k, { read_only: false })],
      [', "read_only": null', (k) => card(k)],
      [', "read_only": "true"', (k) => card(k, { read_only: true })],
      [', "read_only": 1', (k) => card(k, { read_only: true })],
      [', "read_only": "maybe"', () => fix('read_only: expected true or false, got "maybe"')],
      [', "replace": "true"', (k) => card(k)],
      [', "replace": 1', (k) => card(k)],
      [', "replace": true', (k) => card(k)],
      [', "max_iters": 12', (k) => card(k, { max_iters: 12 })],
      [', "max_iters": null', (k) => card(k)],
      [', "max_iters": "12"', (k) => card(k, { max_iters: 12 })],
      [', "max_iters": 12.0', (k) => card(k, { max_iters: 12 })],
      [', "max_iters": 1.5', () => notIters("1.5")],
      [', "max_iters": 0', () => notIters("0")],
      [', "max_iters": 201', () => notIters("201")],
      [', "max_iters": true', () => notIters("true")],
      [', "thinking": "on"', (k) => card(k, { thinking: "on" })],
      [', "thinking": "inherit"', (k) => card(k, { thinking: "inherit" })],
      [', "thinking": null', (k) => card(k)],
      [', "thinking": "ON"', () => notThinking('"ON"')],
      [', "thinking": 5', () => notThinking("5")],
      [', "tool_categories": ["FS"]', (k) => card(k, { tool_categories: ["fs"] })],
      [', "tool_categories": [" shell "]', (k) => card(k, { tool_categories: ["shell"] })],
      [', "tool_categories": ["fs", "fs"]', (k) => card(k, { tool_categories: ["fs"] })],
      [', "tool_categories": null', (k) => card(k)],
      [', "tool_categories": "fs"', () => fix('tool_categories: expected a list, got "fs"')],
      [', "tool_categories": [5]', () => fix("tool_categories.0: expected text, got 5")],
      [
        ', "tool_categories": ["nope"]',
        () => invalid("unknown tool category 'nope' (valid: browser, fs, shell)"),
      ],
      [', "mcp_server_ids": ["m1"]', (k) => card(k, { tool_categories: [], mcp_server_ids: ["m1"] })],
      [', "mcp_server_ids": null', (k) => card(k)],
      [', "mcp_server_ids": "m1"', () => fix('mcp_server_ids: expected a list, got "m1"')],
      [', "mcp_server_ids": [5]', () => fix("mcp_server_ids.0: expected text, got 5")],
      [', "mcp_server_ids": ["zz"]', () => invalid("unknown MCP server id 'zz' (valid: m1 (Jira))")],
      [
        ', "extra": 1',
        () =>
          fix(
            "extra: unknown argument (accepted: name, description, prompt, tool_categories, mcp_server_ids, read_only, max_iters, thinking, replace)",
          ),
      ],
    ];
    for (const [extra, expected] of table) {
      const name = `a${n++}`;
      expect(await agent(`{"name": "${name}", ${CARD}${extra}}`), extra).toStrictEqual(expected(name));
    }
  });

  // Retired: a non-text name, description or prompt spelled through String().
  it("name, description, prompt: text, trimmed, the name case-folded and checked", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`{"name": 5, ${CARD}}`, fix("name: expected text, got 5")],
      [`{"name": " AB ", ${CARD}}`, card("ab")],
      [`{"name": "Revue SQL", ${CARD}}`, badName("revue sql")],
      [`{"name": null, ${CARD}}`, fix("name: expected text, got null")],
      [`{${CARD}}`, fix("name: required")],
      [`{"name": "explore", ${CARD}}`, invalid("'explore' is a built-in agent name: choose another name")],
      ['{"name": "zz", "description": 5, "prompt": "x"}', fix("description: expected text, got 5")],
      ['{"name": "zz", "description": " d ", "prompt": "x"}', card("zz", { description: "d", prompt: "x" })],
      ['{"name": "zz", "description": "  ", "prompt": "x"}', invalid("description is required")],
      ['{"name": "zz", "description": null, "prompt": "x"}', fix("description: expected text, got null")],
      ['{"name": "zz", "prompt": "x"}', fix("description: required")],
      ['{"name": "zz", "description": "d", "prompt": ["x"]}', fix('prompt: expected text, got ["x"]')],
      ['{"name": "zz", "description": "d", "prompt": 5}', fix("prompt: expected text, got 5")],
      ['{"name": "zz", "description": "d", "prompt": null}', fix("prompt: expected text, got null")],
      ['{"name": "zz", "description": "d"}', fix("prompt: required")],
      [
        `{"name": "zz", "description": "d", "prompt": "${"p".repeat(CUSTOM_PROMPT_MAX + 1)}"}`,
        invalid(`prompt too long (${CUSTOM_PROMPT_MAX} characters at most)`),
      ],
    ];
    for (const [json, expected] of table)
      expect(await agent(json), json.slice(0, 80)).toStrictEqual(expected);
  });

  // Changed: replace reads the lax boolean words and 0/1 (the agent stays saved disabled).
  it("replace on an agent of the same name: true (lax forms) overwrites it", async () => {
    const EXISTS = { ok: false, error: "agent_exists", message: "the user already has an agent named 'dup'" };
    const table: readonly (readonly [string, unknown])[] = [
      ["true", true],
      ["false", EXISTS],
      ["null", EXISTS],
      ["absent", EXISTS],
      ['"true"', true],
      ["1", true],
      ['"maybe"', fix('replace: expected true or false, got "maybe"')],
    ];
    for (const [form, expected] of table) {
      await agent(`{"name": "dup", ${CARD}}`);
      const json =
        form === "absent" ? `{"name": "dup", ${CARD}}` : `{"name": "dup", ${CARD}, "replace": ${form}}`;
      const r = (await dispatch(tool(), "agent_save", json)) as Dict;
      expect(r["ok"] === true ? r["replaced"] : r, form).toStrictEqual(expected);
    }
  });
});
