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
      ['{"prompt": ""}', asked("")],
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
    const table: readonly (readonly [string | null, number])[] = [
      [null, 1],
      ["2", 2],
      ['"2"', 2],
      ['" 3 "', 3],
      ["2.0", 2],
      ['"2.0"', 1],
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
      ['""', 1],
      ["[2]", 1],
    ];
    for (const [form, n] of table) {
      const json = form === null ? '{"prompt": "x"}' : `{"prompt": "x", "n": ${form}}`;
      expect(await image(json), json).toStrictEqual(asked("x", { n }));
    }
  });

  it("aspect_ratio: one of the listed ratios exactly, anything else is 1:1", async () => {
    const table: readonly (readonly [string | null, string])[] = [
      [null, "1024x1024"],
      ['"1:1"', "1024x1024"],
      ['"16:9"', "1024x576"],
      ['"16/9"', "1024x1024"],
      ['"landscape"', "1024x1024"],
      ['" 16:9"', "1024x1024"],
      ['""', "1024x1024"],
      ["null", "1024x1024"],
      ["5", "1024x1024"],
    ];
    for (const [form, size] of table) {
      const json = form === null ? '{"prompt": "x"}' : `{"prompt": "x", "aspect_ratio": ${form}}`;
      expect(await image(json), json).toStrictEqual(asked("x", { size }));
    }
  });

  it("ref_image_id: an image id of the account; empty, 0, false and null mean none; any other value is refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`"${"a".repeat(32)}"`, asked("x", { source: "png" })],
      [`"${"b".repeat(32)}"`, { ok: false, error: "Image to modify not found or expired." }],
      ['"zz"', { ok: false, error: "Unknown ref_image_id." }],
      ["5", { ok: false, error: "Unknown ref_image_id." }],
      ['""', asked("x")],
      ["0", asked("x")],
      ["false", asked("x")],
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
      ['{"questions": null}', REJECTED],
      ["{}", REJECTED],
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
      shown(1, "1 option(s) dropped on 'A?' (max 12)"),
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
  const notBoolean = (k: string): Dict =>
    refusal("bad_args", `${k} must be a boolean`, `pass ${k}=true or omit it`);
  const BAD_SECONDS = refusal(
    "bad_args",
    "max_seconds must be an integer of at least 30",
    `pass 30..${TASK_CHILD_TIMEOUT_S} or omit it`,
  );
  const ARGS = '"subagent_type": "implement", "prompt": "x", "description": "d"';

  it("description, prompt, subagent_type, task_id: text fields spelled as Python would, trimmed; an exact agent type", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`{${ARGS}}`, launched()],
      ['{"subagent_type": "implement", "prompt": "x"}', launched({ label: "implement" })],
      ['{"subagent_type": "implement", "prompt": "x", "description": 5}', launched({ label: "5" })],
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
      ['{"subagent_type": "implement", "prompt": 5, "description": "d"}', launched({ brief: "5" })],
      ['{"subagent_type": "implement", "prompt": true, "description": "d"}', launched({ brief: "True" })],
      ['{"subagent_type": "implement", "prompt": ["x"], "description": "d"}', launched({ brief: "['x']" })],
      ['{"subagent_type": "implement", "prompt": "  "}', EMPTY_PROMPT],
      ['{"subagent_type": "implement", "prompt": null}', EMPTY_PROMPT],
      ['{"subagent_type": "implement"}', EMPTY_PROMPT],
      ['{"subagent_type": " implement ", "prompt": "x", "description": "d"}', launched()],
      ['{"subagent_type": "Implement", "prompt": "x"}', unknownAgent("Implement")],
      ['{"subagent_type": 5, "prompt": "x"}', unknownAgent("5")],
      ['{"subagent_type": null, "prompt": "x"}', unknownAgent("")],
      ['{"prompt": "x"}', unknownAgent("")],
      [`{${ARGS}, "task_id": ""}`, launched()],
      [`{${ARGS}, "task_id": null}`, launched()],
      [
        `{${ARGS}, "task_id": 12}`,
        refusal(
          "unknown_task_id",
          "no resumable agent '12' on this server (expired or never existed)",
          "omit task_id and start a fresh agent with a complete, autonomous brief",
        ),
      ],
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

  it("read_only and inherit: strict booleans or null; background: only the JSON true", async () => {
    const NO_BACKGROUND = refusal(
      "not_available_here",
      "background sub-agents need a saved conversation with an active top-level turn (not a routine or webhook)",
      "run the agent without background=true",
    );
    const table: readonly (readonly [string, unknown])[] = [
      [`{${ARGS}, "read_only": true}`, launched({ readOnly: true })],
      [`{${ARGS}, "read_only": false}`, launched()],
      [`{${ARGS}, "read_only": null}`, launched()],
      [`{${ARGS}, "read_only": "true"}`, notBoolean("read_only")],
      [`{${ARGS}, "read_only": 1}`, notBoolean("read_only")],
      [`{${ARGS}, "read_only": ""}`, notBoolean("read_only")],
      [`{${ARGS}, "inherit": true}`, launched({ inherited: true })],
      [`{${ARGS}, "inherit": false}`, launched()],
      [`{${ARGS}, "inherit": null}`, launched()],
      [`{${ARGS}, "inherit": "yes"}`, notBoolean("inherit")],
      [`{${ARGS}, "inherit": 1}`, notBoolean("inherit")],
      [`{${ARGS}, "background": true}`, NO_BACKGROUND],
      [`{${ARGS}, "background": false}`, launched()],
      [`{${ARGS}, "background": null}`, launched()],
      [`{${ARGS}, "background": "true"}`, launched()],
      [`{${ARGS}, "background": 1}`, launched()],
      [`{${ARGS}, "background": "yes"}`, launched()],
    ];
    for (const [json, expected] of table) expect(await task(json), json).toStrictEqual(expected);
  });

  it("max_seconds: a JSON number or ASCII digits, an integer of at least 30, capped; empty or null is the default", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["30", launched({ workS: work(30) })],
      ["60", launched({ workS: work(60) })],
      ['"120"', launched({ workS: work(120) })],
      ['" 120 "', launched({ workS: work(120) })],
      ["100000", launched({ workS: work(TASK_CHILD_TIMEOUT_S) })],
      ['""', launched()],
      ["null", launched()],
      ["29", BAD_SECONDS],
      ["60.5", BAD_SECONDS],
      ["60.0", BAD_SECONDS],
      ['"120.0"', BAD_SECONDS],
      ['"+120"', BAD_SECONDS],
      ['"abc"', BAD_SECONDS],
      ["true", BAD_SECONDS],
      ["12345678901234567890", BAD_SECONDS],
    ];
    for (const [form, expected] of table)
      expect(await task(`{${ARGS}, "max_seconds": ${form}}`), form).toStrictEqual(expected);
  });

  describe("channel tools on a sub-agent running in the background", () => {
    const entries: EnFond[] = [];
    /** A running background sub-agent `tb` of this conversation, which never ends by itself. */
    function running(): EnFond {
      const e: EnFond = {
        uid: 7,
        username: "alice",
        chatId: "c1",
        jobId: "j1",
        taskId: "tb",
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
      FOND.set(cle("alice", "tb"), e);
      entries.push(e);
      return e;
    }
    afterEach(() => {
      FOND.delete(cle("alice", "tb"));
      entries.length = 0;
      vi.useRealTimers();
    });
    const unknown = (id: string): Dict =>
      refusal(
        "unknown_task_id",
        `no background sub-agent '${id}' in this conversation on this server`,
        "use the task_id returned by task(background=true)",
      );

    it("task_id: text spelled as Python would and trimmed, absent or null is empty", async () => {
      running();
      const table: readonly (readonly [string, string, unknown])[] = [
        ["task_status", '{"task_id": "tb"}', "running"],
        ["task_status", '{"task_id": " tb "}', "running"],
        ["task_status", '{"task_id": "t9"}', unknown("t9")],
        ["task_status", '{"task_id": 9}', unknown("9")],
        ["task_status", '{"task_id": null}', unknown("")],
        ["task_status", "{}", unknown("")],
        ["task_status", '{"task_id": "tb", "extra": 1}', "running"],
        ["task_wait", '{"task_id": "t9", "timeout_s": "5"}', unknown("t9")],
        ["task_wait", "{}", unknown("")],
        ["task_send", '{"task_id": "t9", "message": "m"}', unknown("t9")],
        ["task_send", '{"message": "m"}', unknown("")],
      ];
      for (const [name, json, expected] of table) {
        const r = (await dispatch(tools(), name, json)) as Dict;
        expect(r["ok"] === true ? r["state"] : r, `${name} ${json}`).toStrictEqual(expected);
      }
    });

    it("task_wait timeout_s: a JSON number cut to an integer and clamped to 1..max; anything else is the default", async () => {
      const table: readonly (readonly [string | null, number])[] = [
        [null, ATTENTE_DEFAUT_S],
        ["5", 5],
        ["2.7", 2],
        ["5.0", ATTENTE_DEFAUT_S],
        ['"5"', ATTENTE_DEFAUT_S],
        ["0", 1],
        ["-3", 1],
        ["99999", ATTENTE_MAX_S],
        ["null", ATTENTE_DEFAUT_S],
        ['"abc"', ATTENTE_DEFAUT_S],
        ["true", ATTENTE_DEFAUT_S],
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
        const note = String((result as Dict)["note"] ?? "");
        expect(/^still running after (\d+) s/u.exec(note)?.[1], json).toBe(String(seconds));
      }
    });

    it("task_send message: text spelled as Python would and trimmed; wrap_up: only the JSON true", async () => {
      const EMPTY = refusal("empty_message", "message is empty", "write the instruction in message");
      const TOO_LONG = refusal(
        "message_too_long",
        "message is longer than 4000 characters",
        "shorten it, or write the details to a file under /work and name that file",
      );
      const table: readonly (readonly [string, unknown])[] = [
        ['"message": "m"', { wrapUp: false, queued: ["m"] }],
        ['"message": " m "', { wrapUp: false, queued: ["m"] }],
        ['"message": 5', { wrapUp: false, queued: ["5"] }],
        ['"message": true', { wrapUp: false, queued: ["True"] }],
        ['"message": "  "', EMPTY],
        ['"message": null', EMPTY],
        ['"extra": 1', EMPTY],
        [`"message": "${"a".repeat(4001)}"`, TOO_LONG],
        ['"message": "m", "wrap_up": true', { wrapUp: true, queued: ["m"] }],
        ['"message": "m", "wrap_up": false', { wrapUp: false, queued: ["m"] }],
        ['"message": "m", "wrap_up": "true"', { wrapUp: false, queued: ["m"] }],
        ['"message": "m", "wrap_up": 1', { wrapUp: false, queued: ["m"] }],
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

  it("strict types, null for absent, notify_on and categories trimmed and case-folded, unknown arguments refused", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["", stored()],
      [', "thinking_mode": true', stored({ thinking_mode: true })],
      [', "thinking_mode": false', stored()],
      [', "thinking_mode": null', stored()],
      [', "thinking_mode": "true"', invalid("thinking_mode must be a boolean")],
      [', "thinking_mode": "false"', invalid("thinking_mode must be a boolean")],
      [', "thinking_mode": 1', invalid("thinking_mode must be a boolean")],
      [', "thinking_mode": 0', invalid("thinking_mode must be a boolean")],
      [', "notify_on": "error"', stored({ notify_on: "error" })],
      [', "notify_on": "ERROR"', stored({ notify_on: "error" })],
      [', "notify_on": " none "', stored({ notify_on: "none" })],
      [', "notify_on": null', stored()],
      [', "notify_on": "bogus"', invalid("notify_on invalid (all | error | none)")],
      [', "notify_on": ""', invalid("notify_on invalid (all | error | none)")],
      [', "notify_on": 5', invalid("notify_on invalid (all | error | none)")],
      [', "skills": ["deploy"]', stored({ skills: ["deploy"] })],
      [', "skills": [" deploy ", "deploy"]', stored({ skills: ["deploy"] })],
      [', "skills": []', stored()],
      [', "skills": null', stored()],
      [', "skills": "deploy"', invalid("skills must be a list of identifiers")],
      [', "skills": [5]', invalid("skills: non-empty string identifiers expected")],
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
      [', "tool_categories": "fs"', invalid("tool_categories must be a list")],
      [
        ', "tool_categories": [5]',
        invalid("tool_categories: unknown category 5 (valid values: browser, fs, shell)"),
      ],
      [
        ', "tool_categories": ["nope"]',
        invalid("tool_categories: unknown category nope (valid values: browser, fs, shell)"),
      ],
      [', "system_prompt": "S"', stored({ system_prompt: "S" })],
      [', "system_prompt": null', stored()],
      [', "system_prompt": 5', invalid("system_prompt must be a string")],
      [
        `, "system_prompt": "${"s".repeat(200_001)}"`,
        invalid("system_prompt too long (max 200000 characters)"),
      ],
      [', "extra": 1', invalid("unexpected argument(s): extra")],
      [', "cron": "0 8 * * 1", "extra": 1', invalid("unexpected argument(s): cron, extra")],
      [', "_username": "eve"', stored()],
    ];
    for (const [extra, expected] of table)
      expect(await routine(`{${BASE}${extra}}`), extra.slice(0, 60) || "base").toStrictEqual(expected);
  });

  it("name, task_prompt, cron_expr: text, the two last required non-blank; cron checked; name trimmed and cut", async () => {
    const PROMPT = '"task_prompt": "Summarise."';
    const CRON = '"cron_expr": "0 8 * * 1"';
    const table: readonly (readonly [string, unknown])[] = [
      [`{"name": " Weekly ", ${PROMPT}, ${CRON}}`, stored()],
      [`{"name": "${"n".repeat(250)}", ${PROMPT}, ${CRON}}`, stored({ name: "n".repeat(200) })],
      [`{"name": 5, ${PROMPT}, ${CRON}}`, invalid("name must be a string")],
      [`{"name": "  ", ${PROMPT}, ${CRON}}`, invalid("Name required")],
      [`{"name": null, ${PROMPT}, ${CRON}}`, invalid("Name required")],
      [`{${PROMPT}, ${CRON}}`, invalid("Name required")],
      [`{"name": "Weekly", "task_prompt": 5, ${CRON}}`, invalid("task_prompt must be a string")],
      [`{"name": "Weekly", "task_prompt": "  ", ${CRON}}`, invalid("task_prompt required")],
      [`{"name": "Weekly", "task_prompt": null, ${CRON}}`, invalid("task_prompt required")],
      [`{"name": "Weekly", ${CRON}}`, invalid("task_prompt required")],
      [
        `{"name": "Weekly", "task_prompt": "${"p".repeat(200_001)}", ${CRON}}`,
        invalid("task_prompt too long (max 200000 characters)"),
      ],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": " 0 8 * * 1 "}`, stored()],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": 5}`, invalid("cron_expr must be a string")],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": "  "}`, invalid("cron_expr required")],
      [`{"name": "Weekly", ${PROMPT}, "cron_expr": null}`, invalid("cron_expr required")],
      [`{"name": "Weekly", ${PROMPT}}`, invalid("cron_expr required")],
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

  it("strict booleans, integer and enum; lists of text trimmed, categories case-folded", async () => {
    const table: readonly (readonly [string, (name: string) => unknown])[] = [
      [', "read_only": true', (k) => card(k, { read_only: true })],
      [', "read_only": false', (k) => card(k, { read_only: false })],
      [', "read_only": null', (k) => card(k)],
      [', "read_only": "true"', () => invalid("read_only must be a boolean")],
      [', "read_only": 1', () => invalid("read_only must be a boolean")],
      [', "replace": "true"', () => invalid("replace must be a boolean")],
      [', "replace": 1', () => invalid("replace must be a boolean")],
      [', "replace": true', (k) => card(k)],
      [', "max_iters": 12', (k) => card(k, { max_iters: 12 })],
      [', "max_iters": null', (k) => card(k)],
      [', "max_iters": "12"', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 12.0', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 1.5', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 0', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": 201', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "max_iters": true', () => invalid("max_iters must be an integer from 1 to 200")],
      [', "thinking": "on"', (k) => card(k, { thinking: "on" })],
      [', "thinking": "inherit"', (k) => card(k, { thinking: "inherit" })],
      [', "thinking": null', (k) => card(k)],
      [', "thinking": "ON"', () => invalid("thinking must be one of off, on, inherit")],
      [', "thinking": 5', () => invalid("thinking must be one of off, on, inherit")],
      [', "tool_categories": ["FS"]', (k) => card(k, { tool_categories: ["fs"] })],
      [', "tool_categories": [" shell "]', (k) => card(k, { tool_categories: ["shell"] })],
      [', "tool_categories": ["fs", "fs"]', (k) => card(k, { tool_categories: ["fs"] })],
      [', "tool_categories": null', (k) => card(k)],
      [', "tool_categories": "fs"', () => invalid("tool_categories must be a list of strings")],
      [', "tool_categories": [5]', () => invalid("tool_categories must be a list of strings")],
      [
        ', "tool_categories": ["nope"]',
        () => invalid("unknown tool category 'nope' (valid: browser, fs, shell)"),
      ],
      [', "mcp_server_ids": ["m1"]', (k) => card(k, { tool_categories: [], mcp_server_ids: ["m1"] })],
      [', "mcp_server_ids": null', (k) => card(k)],
      [', "mcp_server_ids": "m1"', () => invalid("mcp_server_ids must be a list of strings")],
      [', "mcp_server_ids": [5]', () => invalid("mcp_server_ids must be a list of strings")],
      [', "mcp_server_ids": ["zz"]', () => invalid("unknown MCP server id 'zz' (valid: m1 (Jira))")],
      [', "extra": 1', () => invalid("unexpected argument(s): extra")],
    ];
    for (const [extra, expected] of table) {
      const name = `a${n++}`;
      expect(await agent(`{"name": "${name}", ${CARD}${extra}}`), extra).toStrictEqual(expected(name));
    }
  });

  it("name, description, prompt: through String() and trimmed, the name case-folded and checked", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      [`{"name": 5, ${CARD}}`, card("5")],
      [`{"name": " AB ", ${CARD}}`, card("ab")],
      [`{"name": "Revue SQL", ${CARD}}`, badName("revue sql")],
      [`{"name": null, ${CARD}}`, badName("")],
      [`{${CARD}}`, badName("")],
      [`{"name": "explore", ${CARD}}`, invalid("'explore' is a built-in agent name: choose another name")],
      ['{"name": "zz", "description": 5, "prompt": "x"}', card("zz", { description: "5", prompt: "x" })],
      ['{"name": "zz", "description": " d ", "prompt": "x"}', card("zz", { description: "d", prompt: "x" })],
      ['{"name": "zz", "description": "  ", "prompt": "x"}', invalid("description is required")],
      ['{"name": "zz", "description": null, "prompt": "x"}', invalid("description is required")],
      ['{"name": "zz", "prompt": "x"}', invalid("description is required")],
      ['{"name": "zz", "description": "d", "prompt": ["x"]}', card("zz", { description: "d", prompt: "x" })],
      ['{"name": "zz", "description": "d", "prompt": 5}', card("zz", { description: "d", prompt: "5" })],
      ['{"name": "zz", "description": "d", "prompt": null}', invalid("prompt is required")],
      ['{"name": "zz", "description": "d"}', invalid("prompt is required")],
      [
        `{"name": "zz", "description": "d", "prompt": "${"p".repeat(CUSTOM_PROMPT_MAX + 1)}"}`,
        invalid(`prompt too long (${CUSTOM_PROMPT_MAX} characters at most)`),
      ],
    ];
    for (const [json, expected] of table)
      expect(await agent(json), json.slice(0, 80)).toStrictEqual(expected);
  });

  it("replace on an agent of the same name: only the JSON true overwrites it", async () => {
    const EXISTS = { ok: false, error: "agent_exists", message: "the user already has an agent named 'dup'" };
    const table: readonly (readonly [string, unknown])[] = [
      ["true", true],
      ["false", EXISTS],
      ["null", EXISTS],
      ["absent", EXISTS],
      ['"true"', invalid("replace must be a boolean")],
      ["1", invalid("replace must be a boolean")],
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
