// SPDX-License-Identifier: MIT
/** tools/demo/engine.mts — fake llama-server / OpenAI engine: replays the scenario of a scene word by word, without a model. */
import { appendFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

import type { Page } from "playwright-core";

import type { InstanceOptions } from "./instance.mts";
import { readLanguage, type Lang } from "./language.mts";

export interface Step {
  thinking?: string;
  tool?: { name: string; args: Record<string, unknown> };
  text?: string;
}

/** A turn: the user message that starts it (an excerpt) and the steps of the answer. */
export interface Turn {
  prompt: string;
  steps: Step[];
}

export interface Scenario {
  title: string;
  turns: Turn[];
}

interface Message {
  role: string;
  content?: unknown;
}

/** A scene: what its instance starts with, what the engine answers, what is played on the page. */
export interface Scene extends InstanceOptions {
  scenario: Scenario;
  /** Before the capture starts. */
  before?(page: Page): Promise<void>;
  play(page: Page): Promise<void>;
}

export interface SceneModule {
  scene(lang: Lang): Scene;
}

export const MODEL = "team-coder-32b";
const N_CTX = 131_072;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function textOf(m: Message): string {
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) return m.content.map((p) => (p as { text?: string }).text ?? "").join(" ");
  return "";
}

/** Current step: the turn whose prompt is in the last user message, then as many steps passed as tool results since. */
export function currentStep(scenario: Scenario, messages: Message[]): Step {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  const userText = textOf(messages[lastUser] ?? { role: "" });
  const turn = scenario.turns.find((t) => userText.includes(t.prompt)) ?? scenario.turns[0]!;
  const after = messages.slice(lastUser + 1);
  const n = after.filter((m) => m.role === "tool").length;
  const step = turn.steps[Math.min(n, turn.steps.length - 1)]!;
  if (!step.text?.includes("{{chart}}")) return step;
  const ref = after
    .map(textOf)
    .join("\n")
    .match(/!([0-9a-f]{8,})/)?.[0];
  return { ...step, text: step.text.replace("{{chart}}", ref ?? "") };
}

function json(res: ServerResponse, obj: unknown, status = 200): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const m of req) chunks.push(m as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Words with their space, for a stream that looks like tokens. */
const words = (t: string) => t.match(/\S+\s*|\s+/g) ?? [];

async function stream(res: ServerResponse, step: Step, promptTokens: number): Promise<void> {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "close",
  });
  const send = (delta: unknown, end: string | null = null, extra: object = {}) =>
    res.write(
      `data: ${JSON.stringify({ id: "cmpl-demo", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL, choices: [{ index: 0, delta, finish_reason: end }], ...extra })}\n\n`,
    );
  await wait(200);
  send({ role: "assistant" });
  let n = 0;
  for (const m of words(step.thinking ?? "")) {
    send({ reasoning_content: m });
    n++;
    await wait(28);
  }
  let end = "stop";
  if (step.tool) {
    await wait(200);
    send({
      tool_calls: [
        {
          index: 0,
          id: `call_demo_${Date.now()}`,
          type: "function",
          function: { name: step.tool.name, arguments: "" },
        },
      ],
    });
    const raw = JSON.stringify(step.tool.args);
    // The text written (new_str, content) goes slowly: the editor shows it as it streams.
    const m = /"(new_str|content)":"/.exec(raw);
    const visible = /(^|_)(edit|write)_file$/.test(step.tool.name) && m ? m.index + m[0].length : raw.length;
    for (let i = 0; i < raw.length;) {
      const slow = i >= visible;
      const size = slow ? 3 : 24;
      send({ tool_calls: [{ index: 0, function: { arguments: raw.slice(i, i + size) } }] });
      i += size;
      n++;
      await wait(slow ? 14 : 8);
    }
    end = "tool_calls";
  } else {
    for (const m of words(step.text ?? "")) {
      send({ content: m });
      n++;
      await wait(22 + Math.floor(Math.random() * 14));
    }
  }
  const ms = n * 30;
  send({}, end, {
    usage: { prompt_tokens: promptTokens, completion_tokens: n, total_tokens: promptTokens + n },
    timings: {
      prompt_n: promptTokens,
      predicted_n: n,
      prompt_ms: promptTokens / 2.5,
      predicted_ms: ms,
      predicted_per_second: (n * 1000) / ms,
      prompt_per_second: 2500,
      cache_n: 0,
    },
  });
  res.end("data: [DONE]\n\n");
}

export function startEngine(port: number, scenario: Scenario, log?: string): void {
  createServer(async (req, res) => {
    const route = (req.url ?? "/").split("?")[0];
    if (req.method === "GET") {
      if (route === "/health" || route === "/v1/health") return json(res, { status: "ok" });
      if (route === "/props")
        return json(res, {
          role: "single-model",
          total_slots: 2,
          model_alias: MODEL,
          model_path: `/models/${MODEL}.gguf`,
          default_generation_settings: { n_ctx: N_CTX, model: MODEL, params: { temperature: 0.7 } },
          modalities: { vision: false, audio: false },
          build_info: "demo",
          chat_template: "",
          chat_template_caps: {},
        });
      if (route === "/slots")
        return json(
          res,
          [0, 1].map((id) => ({ id, id_task: -1, n_ctx: N_CTX, is_processing: false })),
        );
      if (route === "/v1/models" || route === "/models")
        return json(res, {
          object: "list",
          data: [
            {
              id: MODEL,
              object: "model",
              created: 0,
              owned_by: "demo",
              status: { value: "loaded" },
              meta: { n_ctx_train: N_CTX },
            },
          ],
          models: [{ name: MODEL, model: MODEL }],
        });
      return json(res, { error: { message: "not found", code: 404 } }, 404);
    }
    const body = await readBody(req);
    const messages = (body["messages"] as Message[] | undefined) ?? [];
    const tools = (body["tools"] as unknown[] | undefined) ?? [];
    if (log)
      appendFileSync(
        log,
        JSON.stringify({
          p: route,
          stream: body["stream"],
          tools: tools.map((t) => (t as { function?: { name?: string } }).function?.name),
          roles: messages.map((m) => m.role),
          last: textOf(messages.at(-1) ?? { role: "" }).slice(0, 300),
        }) + "\n",
      );
    if (route === "/tokenize")
      return json(res, {
        tokens: [...Array(Math.ceil(JSON.stringify(body["content"] ?? "").length / 4)).keys()],
      });
    if (route === "/apply-template") return json(res, { prompt: messages.map(textOf).join("\n") });
    if (route !== "/v1/chat/completions" && route !== "/chat/completions")
      return json(res, { error: { message: "not found", code: 404 } }, 404);
    const promptTokens = 1800 + Math.ceil(messages.map(textOf).join("").length / 4);
    // Side request (title of the chat): without tools.
    const step: Step = tools.length === 0 ? { text: scenario.title } : currentStep(scenario, messages);
    if (body["stream"]) return stream(res, step, promptTokens);
    return json(res, {
      id: "cmpl-demo",
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: MODEL,
      choices: [
        { index: 0, message: { role: "assistant", content: step.text ?? "" }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: promptTokens, completion_tokens: 8, total_tokens: promptTokens + 8 },
    });
  }).listen(port, "127.0.0.1");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [port, file, lang, log] = process.argv.slice(2) as [string, string, string, string?];
  const { scene } = (await import(pathToFileURL(file).href)) as SceneModule;
  startEngine(Number(port), scene(readLanguage(lang)).scenario, log);
  console.log(`demo engine on 127.0.0.1:${port} (${file}, ${lang})`);
}
