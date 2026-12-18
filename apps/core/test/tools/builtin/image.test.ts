// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/image.test.ts — `generate_image` against a fake sd-server: square images, an edit in its source's format, per-turn limits, refusals, and the tool inside a chat turn. */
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
import { buildImageBuiltinTool } from "../../../src/tools/builtin/image";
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
    reply(rep, 200, { model: { stem: "flux" }, current_mode: "img_gen", limits: { max_batch_count: 8 } }),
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
  configure();
  sd.requetes.length = 0;
});

/** The tool built for one turn, its calls answered as objects, its events and its sink. */
function turnTool() {
  const events: Dict[] = [];
  const sink: Dict = {};
  const tool = buildImageBuiltinTool({
    base: t.base,
    userId: 1,
    chatId: "c1",
    onEvent: (ev) => void events.push({ ...ev }),
    sink,
  })["generate_image"];
  const call = async (args: Dict): Promise<Dict> => JSON.parse(String(await tool?.handler(args))) as Dict;
  return { tool, call, events, sink };
}

describe("generate_image", () => {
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
    const [wide] = await saveImages(t.base, 1, "c1", "a red car", {
      model: "flux",
      params: {},
      results: [
        {
          data: png(1024, 576, [200, 20, 20, 255]),
          mime: "image/png",
          width: 1024,
          height: 576,
          seed: null,
          revisedPrompt: "",
          extra: {},
        },
      ],
      keep: 50,
    });
    const { call, sink } = turnTool();
    await call({ prompt: "Paint the car blue", ref_image_id: wide?.id });
    expect(submissions()).toMatchObject([{ width: 1024, height: 576 }]);
    const [blue] = sink["images"] as { id: string }[];
    expect((await readSource(t.base, 1, blue?.id))?.requests).toEqual(["a red car", "Paint the car blue"]);
  });

  it("per-turn limits: calls and images counted, a failed call gives its images back", async () => {
    configure({ tool_max_calls: 3, max_n: 2 });
    const { call } = turnTool();
    expect(await call({ prompt: " ", n: 2 })).toMatchObject({ ok: false });
    expect(await call({ prompt: "a cat", n: 5 })).toMatchObject({ ok: true });
    expect(submissions()).toMatchObject([{ batch_count: 2 }]);
    expect(String((await call({ prompt: "a dog" }))["error"])).toContain("at most 2 images per turn");
    expect(String((await call({ prompt: "a bird" }))["error"])).toContain("at most 3 image generations");
  });

  it("refused: an unknown or malformed source, an engine turned off during the turn; no tool without an engine", async () => {
    const { call, events } = turnTool();
    expect(await call({ prompt: "x", ref_image_id: "zz" })).toEqual({
      ok: false,
      error: "Unknown ref_image_id.",
    });
    expect(await call({ prompt: "x", ref_image_id: "b".repeat(32) })).toEqual({
      ok: false,
      error: "Image to modify not found or expired.",
    });
    expect(events.map((e) => e["type"])).toEqual(["image_error", "image_error"]);
    configure({ enabled: false });
    expect(await call({ prompt: "x" })).toEqual({ ok: false, error: "Image engine disabled." });
    expect(turnTool().tool).toBeUndefined();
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
    expect(offered).toContain("generate_image");
    expect(events.filter((e) => e["source"] === "tool").map((e) => e["type"])).toEqual([
      "image_progress",
      "image",
    ]);
    const answer = ((await getChat(t.base, 1, "fox"))?.["messages"] as Dict[]).at(-1);
    expect(answer?.["tool_images"]).toHaveLength(1);
    expect(submissions()[0]?.["prompt"]).toBe("a red fox");
  });
});
