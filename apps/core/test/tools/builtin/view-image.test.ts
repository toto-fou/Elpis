// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/view-image.test.ts — `view_image`: a sandbox file, a page capture, an image of the conversation or an attachment shown to the model by the loop; its refusals; offered to every run. */
import "../../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { saveImages } from "../../../src/images/magasin";
import { CycleGuard, NATIF, openNativeRound, runToolBatch, TEXTE } from "../../../src/loop/dispatch-outils";
import type { ChannelSpec } from "../../../src/loop/dispatch-outils";
import { runChatMultiMcp } from "../../../src/loop/orchestrateur";
import { installImageViewer } from "../../../src/loop/ports";
import { RunContext, RunRecord } from "../../../src/loop/run";
import type { LoopDeps } from "../../../src/loop/run";
import { LiveText } from "../../../src/loop/texte-direct";
import { buildViewImageTool, VIEW_IMAGE } from "../../../src/tools/builtin/view-image";
import { collectMcpTools } from "../../../src/tools/catalogue";
import { jpeg, lireJpeg, png } from "../../images/fabrique";
import { FauxToolhost, JETON, monterBanc } from "../../relay/aides";
import type { Banc } from "../../relay/aides";

const seen = vi.hoisted(() => ({ tools: [] as unknown[] }));
vi.mock("../../../src/llm/sante", async (orig) => ({
  ...(await orig<object>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("../../../src/loop/flux-llm", async (orig) => ({
  ...(await orig<object>()),
  llamaChatWithToolsStream: async (_m: unknown, tools: unknown) => {
    seen.tools.push(tools);
    return { choices: [{ message: { role: "assistant", content: "Done." }, finish_reason: "stop" }] };
  },
}));

const DEPS: LoopDeps = {
  stream: async () => ({}),
  recordMetric: () => undefined,
  llamaChat: async () => ["", {}],
};
const RED = [200, 20, 20, 255] as const;
const dataUrl = (image: Buffer): string => `data:image/png;base64,${image.toString("base64")}`;

let bench: Banc;
let host: FauxToolhost;
let folder: string;
let restore: () => void;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "elpis-view-image-"));
  restore = overrideConfig({ DB_PATH: join(folder, "user_db", "app.db") });
  host = await new FauxToolhost().demarrer();
  bench = await monterBanc();
  bench.manifeste({ main: { url: host.url, token: JETON } });
});
afterAll(async () => {
  await bench.fermer();
  await host.arreter();
  restore();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  host.traitements.clear();
  host.requetes.length = 0;
});
afterEach(() => installImageViewer(null));

/** Serves `image` at `path` of the tool host, to account 1 only. */
function serve(path: string, image: Buffer): void {
  host.traitements.set(path, (_req, res, request) => {
    res.writeHead(request.identite?.user_id === 1 ? 200 : 403);
    res.end(image);
  });
}

/** One call of the tool inside a round: its result, and the messages the model then reads. */
async function view(
  args: Dict,
  o: { messages?: Dict[]; channel?: ChannelSpec; sees?: boolean; userId?: number } = {},
): Promise<{ result: Dict; frames: Dict[] }> {
  const tools = buildViewImageTool({
    base: bench.base.base,
    userId: o.userId ?? 1,
    chatId: "c1",
    messages: o.messages ?? [],
  });
  const ctx = new RunContext({
    onEvent: null,
    username: "alice",
    model: "m",
    chatId: "c1",
    userId: null,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
    compressionEnabled: false,
    compactionMaxRounds: null,
    priority: "high",
    liveShell: true,
    startTime: 0,
    modelHasVision: o.sees ?? true,
    chatKeySuffix: "c1",
    runLogTok: "tok",
    toolsPayload: [],
    toolCfgMap: new Map(),
    builtinHandlers: new Map(Object.entries(tools).map(([k, v]) => [k, v.handler])),
    toolsPayloadChars: 0,
    maxIter: 10,
    effectiveIterBudget: 10,
    hardIterCap: 20,
  });
  const messages: Dict[] = [];
  const rec = new RunRecord();
  const prepared = await openNativeRound(ctx, rec, messages, {
    live: new LiveText(null),
    msg: {},
    toolCalls: [{ id: "v1", function: { name: VIEW_IMAGE, arguments: JSON.stringify(args) } }],
    iterClean: "",
    iteration: 0,
  });
  await runToolBatch(o.channel ?? NATIF, ctx, rec, DEPS, messages, prepared, {
    iteration: 0,
    cycle: new CycleGuard(),
  });
  const result = JSON.parse(String(messages.find((m) => m["role"] === "tool")?.["content"])) as Dict;
  // What is shown is never kept with the conversation's tool history.
  expect(JSON.stringify(rec.runToolHistory)).not.toContain("data:image");
  return { result, frames: messages.filter((m) => m["role"] === "user") };
}

/** The picture of the only frame. */
function shown(frames: Dict[]) {
  expect(frames).toHaveLength(1);
  const [text, image] = frames[0]?.["content"] as [Dict, { image_url: { url: string } }];
  const url = image.image_url.url;
  expect(url.startsWith("data:image/jpeg;base64,")).toBe(true);
  return { caption: text["text"], ...lireJpeg(Buffer.from(url.split(",")[1] ?? "", "base64")) };
}

describe("view_image", () => {
  it("a sandbox file, by any writing of its path, is read on the tool host and shown after the result", async () => {
    serve("/api/sandbox/serve/out/mon%20plan.png", png(80, 40, RED));
    for (const image of ["/work/out/mon plan.png", "out/mon plan.png", "./out/mon plan.png"]) {
      const { result, frames } = await view({ image });
      expect(result).toEqual({ ok: true, width: 80, height: 40, note: "Shown to you below." });
      expect(shown(frames)).toMatchObject({
        caption: `Image you asked to see: ${image}`,
        largeur: 80,
        hauteur: 40,
      });
    }
    // Read as the assistant, kept out of what its rules close.
    expect(new Set(host.requetes.map((r) => r.url))).toEqual(
      new Set(["/api/sandbox/serve/out/mon%20plan.png?assistant"]),
    );
  });

  it("the pages of a document, with what is wrong on them; a refusal of the host is told", async () => {
    const answer = {
      ok: true,
      image: png(90, 60, RED).toString("base64"),
      pages: 3,
      shown: "1-3",
      alerts: ["page 2 is empty"],
    };
    serve("/api/sandbox/office/look", Buffer.from(JSON.stringify(answer)));
    const { result, frames } = await view({ image: "out/plan.docx", pages: "1-3" });
    expect(result).toMatchObject({ ok: true, pages: 3, shown: "1-3", to_check: ["page 2 is empty"] });
    expect(shown(frames)).toMatchObject({ caption: "Pages 1-3 of out/plan.docx", largeur: 90 });
    serve("/api/sandbox/office/look", Buffer.from(JSON.stringify({ ok: false, error: "file not found" })));
    const refused = await view({ image: "out/none.pdf" });
    expect(refused).toMatchObject({
      result: { ok: false, error: "out/none.pdf: file not found" },
      frames: [],
    });
  });

  it("a page capture, by the address pw_page returned", async () => {
    serve("/api/playwright/screenshot/shot_s_1.png", png(64, 64, RED));
    const { frames } = await view({ image: "/api/playwright/screenshot/shot_s_1.png" });
    expect(shown(frames)).toMatchObject({ largeur: 64, hauteur: 64 });
  });

  it("a large image is reduced, and the result says how to see a detail", async () => {
    serve("/api/sandbox/serve/page.jpg", jpeg(400, 3136, RED));
    const { result, frames } = await view({ image: "page.jpg" });
    expect(result).toMatchObject({ width: 400, height: 3136 });
    expect(result["note"]).toContain("crop it to a new file");
    expect(shown(frames)).toMatchObject({ largeur: 200, hauteur: 1568 });
  });

  it("no name: the image attached to the question, else the latest of the conversation, else an earlier attachment", async () => {
    const question = (image: Buffer | null): Dict => ({
      role: "user",
      content: [
        { type: "text", text: "look" },
        ...(image === null ? [] : [{ type: "image_url", image_url: { url: dataUrl(image) } }]),
      ],
    });
    const earlier = question(png(10, 10, RED));
    expect(shown((await view({}, { messages: [earlier, question(null)] })).frames).largeur).toBe(10);
    await saveImages(bench.base.base, 1, "c1", "a car", {
      model: "flux",
      params: {},
      results: [
        {
          data: png(20, 20, RED),
          mime: "image/png",
          width: 20,
          height: 20,
          seed: null,
          revisedPrompt: "",
          extra: {},
        },
      ],
      keep: 50,
    });
    expect(
      shown((await view({ image: "last" }, { messages: [earlier, question(null)] })).frames).largeur,
    ).toBe(20);
    const attached = { messages: [earlier, question(png(30, 30, RED))] };
    expect(shown((await view({}, attached)).frames).largeur).toBe(30);
  });

  it("refused in words the model can act on, nothing shown", async () => {
    host.traitements.set("/api/sandbox/serve/absent.png", (_req, res) => void res.writeHead(404).end());
    serve("/api/sandbox/serve/notes.png", Buffer.from("not an image"));
    serve("/api/sandbox/serve/mine.png", png(8, 8, RED));
    const error = async (image: string, o = {}): Promise<unknown> => {
      const { result, frames } = await view({ image }, o);
      expect(frames).toEqual([]);
      expect(result["ok"]).toBe(false);
      return result["error"];
    };
    expect(await error("absent.png")).toBe("File not found, unreadable or too large: absent.png");
    expect(await error("notes.png")).toBe("Image: PNG, JPEG, WEBP only.");
    expect(await error("../etc/passwd")).toBe("Not a file of the sandbox: ../etc/passwd");
    expect(await error("/etc/passwd")).toBe("Not a file of the sandbox: /etc/passwd");
    expect(await error("/api/playwright/screenshot/../../sandbox/me")).toContain("File not found");
    expect(await error("mine.png", { userId: 2 })).toContain("File not found");
    expect(host.requetes.every((r) => r.url.startsWith("/api/sandbox/serve/"))).toBe(true);
    for (const blind of [{ sees: false }, { channel: TEXTE }])
      expect(await error("mine.png", blind)).toContain("not known to see images");
  });

  it("only reads: Manual mode runs it without a card", async () => {
    const tool = buildViewImageTool({ base: bench.base.base, userId: 1, chatId: "c1", messages: [] });
    const { readOnlyTools } = await collectMcpTools([], tool, null);
    expect([...readOnlyTools]).toEqual([VIEW_IMAGE]);
  });

  it("offered to every run of an account, unless refused by name", async () => {
    installImageViewer((run) => buildViewImageTool({ base: bench.base.base, ...run }));
    const offered = async (o: { userId: number | null; denyToolNames?: string[] }): Promise<string[]> => {
      seen.tools.length = 0;
      await runChatMultiMcp({ messages: [{ role: "user", content: "hi" }], chatId: "c1", model: "m", ...o });
      const tools = (seen.tools[0] ?? []) as { function: { name: string } }[];
      return tools.map((tool) => tool.function.name);
    };
    expect(await offered({ userId: 1 })).toEqual([VIEW_IMAGE]);
    expect(await offered({ userId: 1, denyToolNames: [VIEW_IMAGE] })).toEqual([]);
    expect(await offered({ userId: null })).toEqual([]);
  });
});
