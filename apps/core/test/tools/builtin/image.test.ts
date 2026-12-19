// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/image.test.ts — `generate_image` and `edit_image` against a fake sd-server: square images, an edit of any image in its own format, per-turn limits, refusals, and the tools inside a chat turn. */
import "../../moteur-environnement";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ouvrirTour } from "../../../src/chat/routes";
import { getChat } from "../../../src/chat/stockage";
import { readSource, saveImages } from "../../../src/images/magasin";
import { forgetCapabilities } from "../../../src/images/service";
import { brancherLlm } from "../../../src/llm/branchement";
import { buildImageBuiltinTools } from "../../../src/tools/builtin/image";
import { viderAdmissionPourTests } from "../../../src/turn/admission";
import { viderEtatPourTests } from "../../../src/turn/etat";
import { reglerExecutionPourTests, runTurn } from "../../../src/turn/execution";
import { reglerJournalPourTests } from "../../../src/turn/journal-run";
import { png } from "../../images/fabrique";
import { FauxMoteur } from "../../images/faux-moteur";

const RESULT = png(64, 64, [10, 120, 220, 255]).toString("base64");

let sd: FauxMoteur;
let t: BaseDeTest;
let folder: string;
let restore: () => void;
let features: Dict = {};

const reply = (rep: ServerResponse, status: number, body: unknown): void => {
  rep.writeHead(status, { "content-type": "application/json" });
  rep.end(JSON.stringify(body));
};
const submissions = (): Dict[] =>
  sd.sur("/sdcpp/v1/img_gen").map((r) => JSON.parse(r.corps.toString()) as Dict);

function configure(image: Dict = {}): void {
  writeFileSync(
    join(folder, "config.json"),
    JSON.stringify({ image: { enabled: true, url: sd.url, provider: "sdcpp", max_n: 4, ...image } }),
  );
  invalidateConfigCache();
  forgetCapabilities();
}

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "elpis-image-tool-"));
  restore = surchargerConfig({
    DB_PATH: join(folder, "user_db", "app.db"),
    CONFIG_JSON_PATH: join(folder, "config.json"),
  });
  reglerJournalPourTests({ dossier: join(folder, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  brancherLlm(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice','s','h',0,0)",
  );
  sd = await FauxMoteur.demarrer();
  sd.route("GET /sdcpp/v1/capabilities", (_r, rep) =>
    reply(rep, 200, {
      model: { stem: "flux" },
      current_mode: "img_gen",
      limits: { max_batch_count: 8 },
      features_by_mode: { img_gen: features },
    }),
  );
  sd.route("POST /sdcpp/v1/img_gen", (_r, rep) => reply(rep, 202, { id: "job1", status: "queued" }));
  sd.route("GET /sdcpp/v1/jobs/job1", (_r, rep) => {
    const n = Number(submissions().at(-1)?.["batch_count"] ?? 1);
    reply(rep, 200, { status: "completed", result: { images: Array.from({ length: n }, () => RESULT) } });
  });
});
afterAll(async () => {
  await sd.arreter();
  reglerExecutionPourTests(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  viderAdmissionPourTests();
  await t.fermer();
  restore();
  invalidateConfigCache();
  forgetCapabilities();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  features = {};
  configure();
  sd.requetes.length = 0;
});

/** The tools built for one turn, their calls answered as objects, their events and their sink. */
function turnTool(messages: Dict[] = [], chatId = "c1") {
  const events: Dict[] = [];
  const sink: Dict = {};
  const tools = buildImageBuiltinTools({
    base: t.base,
    userId: 1,
    chatId,
    onEvent: (ev) => void events.push({ ...ev }),
    sink,
    messages,
  });
  const run = async (name: string, args: Dict): Promise<Dict> =>
    JSON.parse(String(await tools[name]?.handler(args))) as Dict;
  return {
    tools,
    call: (args: Dict) => run("generate_image", args),
    edit: (args: Dict) => run("edit_image", args),
    events,
    sink,
  };
}

/** An image of the store, `width × height`, made in conversation `chatId`. */
async function stored(chatId: string, prompt: string, width: number, height: number): Promise<string> {
  const [image] = await saveImages(t.base, 1, chatId, prompt, {
    model: "flux",
    params: {},
    results: [
      {
        data: png(width, height, [200, 20, 20, 255]),
        mime: "image/png",
        width,
        height,
        seed: null,
        revisedPrompt: "",
        extra: {},
      },
    ],
    keep: 50,
  });
  return String(image?.id);
}

describe("generate_image and edit_image", () => {
  it("a new image is square, at the administrator's size, whatever format the call asks for", async () => {
    configure({ default_side: 768 });
    const { call, events, sink } = turnTool();
    expect(await call({ prompt: "a lighthouse", aspect_ratio: "16:9", n: 2 })).toMatchObject({ ok: true });
    expect(submissions()).toMatchObject([
      { prompt: "a lighthouse", width: 768, height: 768, batch_count: 2 },
    ]);
    expect(sink["images"]).toHaveLength(2);
    expect(events.map((e) => [e["type"], e["source"]])).toEqual([
      ["image_progress", "tool"],
      ["image", "tool"],
    ]);
  });

  it("an engine with fixed sizes gets its square one", async () => {
    configure({ size_policy: "fixed", sizes: ["1536x1024", "1024x1024", "1024x1536"] });
    await turnTool().call({ prompt: "a cat" });
    expect(submissions()).toMatchObject([{ width: 1024, height: 1024 }]);
  });

  it("an edit keeps its source's format, and the new image the requests of its source", async () => {
    const wide = await stored("other", "a red car", 1024, 576);
    const { edit, sink } = turnTool();
    await edit({ prompt: "Paint the car blue", image: wide });
    expect(submissions()).toMatchObject([{ width: 1024, height: 576 }]);
    const [blue] = sink["images"] as { id: string }[];
    expect((await readSource(t.base, 1, blue?.id))?.requests).toEqual(["a red car", "Paint the car blue"]);
  });

  it("the engine gets the image itself as a reference when it announces it, whatever the console's edit mode", async () => {
    const id = await stored("ref", "a red car", 64, 64);
    await turnTool().edit({ prompt: "blue", image: id });
    expect(submissions()[0]).toHaveProperty("init_image");
    features = { ref_images: true };
    configure();
    await turnTool().edit({ prompt: "blue", image: id });
    expect(submissions()[1]?.["ref_images"]).toHaveLength(1);
    expect(submissions()[1]).not.toHaveProperty("init_image");
  });

  it("no image named: the latest one of the conversation, then the one this turn just made; the one attached to the question first", async () => {
    await stored("chain", "a red car", 1024, 576);
    await stored("elsewhere", "a dog", 256, 256);
    const { edit, sink } = turnTool([], "chain");
    await edit({ prompt: "Paint the car blue" });
    await edit({ prompt: "Add snow", image: "last" });
    expect(submissions()).toMatchObject([
      { width: 1024, height: 576 },
      { width: 64, height: 64 },
    ]);
    const second = (sink["images"] as { id: string }[])[1];
    expect((await readSource(t.base, 1, second?.id))?.requests).toEqual([
      "a red car",
      "Paint the car blue",
      "Add snow",
    ]);
    const photo = `data:image/png;base64,${png(512, 256, [0, 90, 0, 255]).toString("base64")}`;
    const question = { role: "user", content: [{ type: "image_url", image_url: { url: photo } }] };
    const turn = turnTool([question], "chain");
    await turn.edit({ prompt: "Make it night" });
    await turn.edit({ prompt: "Add a moon" });
    expect(submissions().slice(2)).toMatchObject([
      { width: 512, height: 256 },
      { width: 64, height: 64 },
    ]);
  });

  it("per-turn limits: calls and images counted, a failed call gives its images back", async () => {
    configure({ tool_max_calls: 3, max_n: 2 });
    const { call } = turnTool();
    expect(await call({ prompt: " ", n: 2 })).toMatchObject({ ok: false });
    expect(await call({ prompt: "a cat", n: 5 })).toMatchObject({ ok: true });
    expect(submissions()).toMatchObject([{ batch_count: 2 }]);
    expect(String((await call({ prompt: "a dog" }))["error"])).toContain("at most 2 new images per turn");
    expect(String((await call({ prompt: "a bird" }))["error"])).toContain("at most 3 image calls");
  });

  it("refused: an unknown or malformed source, an engine turned off during the turn; no tool without an engine", async () => {
    const { call, edit, events } = turnTool();
    expect(await edit({ prompt: "x", image: "../zz" })).toEqual({
      ok: false,
      error: "Not a file of the sandbox: ../zz",
    });
    expect(await edit({ prompt: "x", image: "b".repeat(32) })).toEqual({
      ok: false,
      error: "Image not found or expired.",
    });
    expect(events.map((e) => e["type"])).toEqual(["image_error", "image_error"]);
    configure({ enabled: false });
    expect(await call({ prompt: "x" })).toEqual({ ok: false, error: "Image engine disabled." });
    expect(turnTool().tools).toEqual({});
    expect(submissions()).toHaveLength(0);
  });

  it("inside a chat turn: offered, called, the images set on the message (tool_images)", async () => {
    let offered: string[] = [];
    reglerExecutionPourTests({
      etatFile: async () => ({ kind: "ready" }),
      contexteModele: async () => 0,
      titre: async () => null,
      boucle: async (o) => {
        const tools = new Map(
          o.builtinTools instanceof Map ? o.builtinTools : Object.entries(o.builtinTools ?? {}),
        );
        offered = [...tools.keys()];
        await tools.get("generate_image")?.handler({ prompt: "a red fox" });
        return ["Here it is.", [], {}];
      },
    });
    const turn = await ouvrirTour({ base: t.base }, 1, {
      chat_id: "fox",
      messages: [{ role: "user", content: "draw a fox" }],
    });
    const events: Dict[] = [];
    for await (const ev of runTurn(
      { base: t.base },
      turn.plan,
      turn.res,
      turn.base,
      new AbortController().signal,
    ))
      events.push(ev);
    expect(offered).toEqual(expect.arrayContaining(["generate_image", "edit_image"]));
    expect(events.filter((e) => e["source"] === "tool").map((e) => e["type"])).toEqual([
      "image_progress",
      "image",
    ]);
    const answer = ((await getChat(t.base, 1, "fox"))?.["messages"] as Dict[]).at(-1);
    expect(answer?.["tool_images"]).toHaveLength(1);
    expect(submissions()[0]?.["prompt"]).toBe("a red fox");
  });
});
