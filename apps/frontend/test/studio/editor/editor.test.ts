// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/editor.test.ts — editor state: tools per engine, undo and redo, apply, save a version, leave with changes, AI edit by instruction and zone, keep and run again. */
import type { StoredImage } from "@elpis/contracts";
import { effectScope, shallowRef, watch } from "vue";
import type { EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  availableTools,
  createImageEditor,
  variantChoices,
} from "../../../src/features/studio/editor/editor";
import type { EditorTool, ReadyImageStatus } from "../../../src/features/studio/editor/editor";
import { CropError } from "../../../src/features/common/crop-dom";
import type * as CropDom from "../../../src/features/common/crop-dom";
import { faireClient, json, vider } from "../../aides";
import {
  decodedImage,
  fakeHost,
  imageBytes,
  installCanvas,
  ndjson,
  readyStatus,
  storedImage,
} from "./fixtures";

let decode: typeof decodedImage = decodedImage;
vi.mock("../../../src/features/common/crop-dom", async (original) => ({
  ...(await original<typeof CropDom>()),
  decodeImage: (file: Blob) => decode(file),
}));

type Routes = Parameters<typeof faireClient>[0];

let canvas: ReturnType<typeof installCanvas>;
let scope: EffectScope | null = null;
beforeEach(() => {
  canvas = installCanvas();
  decode = decodedImage;
});
afterEach(() => {
  scope?.stop();
  scope = null;
  canvas.restore();
  vi.restoreAllMocks();
});

const DONE = (ids: readonly string[]): string =>
  JSON.stringify({
    event: "done",
    images: ids.map((id) => storedImage(id, { source: "edited", parent_id: "img" })),
  });

async function open(
  routes: Routes = {},
  opts: {
    tool?: EditorTool;
    edit?: boolean;
    mask?: boolean;
    status?: ReadyImageStatus;
    confirm?: (title: string) => boolean;
  } = {},
) {
  const client = faireClient({
    "GET /api/images/img": imageBytes(),
    "GET /api/images/v1": imageBytes("v1"),
    "GET /api/images/v2": imageBytes("v2"),
    "GET /api/images/v9": imageBytes("v9"),
    ...routes,
  });
  const kit = fakeHost(client.http, opts.confirm);
  const closed = vi.fn();
  const saved: StoredImage[] = [];
  scope = effectScope();
  const editor = scope.run(() =>
    createImageEditor(kit.host, {
      image: storedImage("img"),
      status: opts.status ?? readyStatus({ edit: opts.edit ?? true, mask: opts.mask ?? true }),
      initialTool: opts.tool,
      onClose: closed,
      onSaved: (i) => saved.push(i),
    }),
  );
  if (!editor) throw new Error("editor scope stopped");
  await vider();
  return { editor, closed, saved, calls: client.appels, ...kit };
}

const sent = (calls: { url: string; init: RequestInit | undefined }[]): string[] =>
  calls.map((c) => `${c.init?.method ?? "GET"} ${c.url}`);
/** The calls that change something: what a test of a run or a keep is about. */
const writes = (calls: Parameters<typeof sent>[0]): string[] =>
  sent(calls).filter((c) => !c.startsWith("GET "));

describe("tools", () => {
  it("retouches always, AI tools only when the engine announces them", () => {
    expect(availableTools(readyStatus())).toEqual(["crop", "rotate", "adjust", "resize"]);
    expect(availableTools(readyStatus({ edit: true }))).toEqual([
      "crop",
      "rotate",
      "adjust",
      "resize",
      "instruction",
    ]);
    expect(availableTools(readyStatus({ mask: true }))).toEqual([
      "crop",
      "rotate",
      "adjust",
      "resize",
      "zone",
    ]);
  });

  it("AI tools join an open editor once the engine has answered", () => {
    const status = shallowRef(readyStatus());
    const host = fakeHost(faireClient({ "GET /api/images/img": imageBytes() }).http).host;
    scope = effectScope();
    const editor = scope.run(() =>
      createImageEditor(host, {
        image: storedImage("img"),
        get status() {
          return status.value;
        },
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    expect(editor?.tools.value).not.toContain("instruction");
    status.value = readyStatus({ edit: true });
    expect(editor?.tools.value).toContain("instruction");
  });

  it("variants offered: 1, 2 and 4 within the engine's maximum", () => {
    expect(variantChoices(4)).toEqual([1, 2, 4]);
    expect(variantChoices(3)).toEqual([1, 2]);
    expect(variantChoices(0)).toEqual([1]);
  });

  it("an image the browser cannot decode is said so, with no tool usable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    decode = () => Promise.reject(new CropError("Image illisible."));
    const { editor } = await open();
    expect(editor.load.value).toEqual({ state: "failed", message: "Image impossible à ouvrir" });
    expect(editor.canEdit.value).toBe(false);
  });

  it("an AI tool asked for but not announced opens the crop instead", async () => {
    const { editor } = await open({}, { tool: "zone", mask: false });
    expect(editor.tool.value).toBe("crop");
  });

  it("the image loads from its URL", async () => {
    const { editor, calls } = await open();
    expect(sent(calls)).toEqual(["GET /api/images/img"]);
    expect(editor.load.value).toEqual({ state: "ready" });
    expect(editor.size.value).toEqual({ width: 40, height: 20 });
  });
});

describe("retouches and history", () => {
  it("rotations change the size; undo and redo walk back and forth; a new step forgets the redo", async () => {
    const { editor } = await open();
    editor.rotate(1);
    expect(editor.size.value).toEqual({ width: 20, height: 40 });
    editor.undoStep();
    expect(editor.size.value).toEqual({ width: 40, height: 20 });
    editor.redoStep();
    expect(editor.size.value).toEqual({ width: 20, height: 40 });
    editor.undoStep();
    editor.flip("horizontal");
    expect(editor.history.value.undone).toEqual([]);
    expect(editor.changes.value).toEqual(["Miroir"]);
  });

  it("a pending change is applied by Apply, by another tool, and undone first by Undo", async () => {
    const { editor } = await open();
    editor.chooseCropRatio("1:1");
    expect(editor.pending.value).toEqual({ kind: "crop", rect: { x: 10, y: 0, width: 20, height: 20 } });
    editor.undoStep();
    expect(editor.pending.value).toBeNull();
    expect(editor.history.value.done).toEqual([]);
    editor.chooseCropRatio("1:1");
    editor.apply();
    expect(editor.size.value).toEqual({ width: 20, height: 20 });
    editor.selectTool("adjust");
    editor.adjustments.value = { brightness: 20, contrast: 0, saturation: 0 };
    editor.selectTool("resize");
    expect(editor.changes.value).toEqual(["Recadrée en 20 × 20", "Couleurs ajustées"]);
  });

  it("the resize stays a downscale with linked sides", async () => {
    const { editor } = await open();
    editor.selectTool("resize");
    editor.setResizeSide("width", 10);
    expect(editor.resize.value).toEqual({ width: 10, height: 5 });
    editor.setResizePercent(50);
    expect(editor.resize.value).toEqual({ width: 20, height: 10 });
    editor.setResizeSide("height", 500);
    expect(editor.resize.value).toEqual({ width: 40, height: 20 });
    expect(editor.pending.value).toBeNull();
  });
});

describe("saving a version", () => {
  it("exports the full result as PNG with the edited image as parent, then edits the saved version", async () => {
    const version = storedImage("v-new", { width: 20, height: 40, source: "edited", parent_id: "img" });
    const { editor, saved, calls } = await open({ "POST /api/images": json(version) });
    editor.rotate(1);
    expect(await editor.save()).toBe(true);
    const post = calls.find((c) => c.init?.method === "POST");
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({
      image: "data:image/png;base64,20x40",
      parent_id: "img",
    });
    expect(saved.map((i) => i.id)).toEqual(["v-new"]);
    expect(editor.image.value.id).toBe("v-new");
    expect(editor.history.value.done).toEqual([]);
    expect(editor.dirty.value).toBe(false);
    expect(editor.notice.value).toEqual({ kind: "info", text: "Version enregistrée" });
  });

  it("a refused save keeps the retouches and says why", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { editor, saved } = await open({ "POST /api/images": json({ detail: "Image trop lourde" }, 413) });
    editor.rotate(-1);
    expect(await editor.save()).toBe(false);
    expect(saved).toEqual([]);
    expect(editor.history.value.done).toHaveLength(1);
    expect(editor.notice.value).toEqual({ kind: "error", text: "Image trop lourde" });
  });
});

describe("leaving", () => {
  it("without changes, leaves at once", async () => {
    const { editor, closed, confirmations } = await open();
    await editor.requestLeave();
    expect(confirmations).toEqual([]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("with changes, asks first; declined, stays", async () => {
    const { editor, closed, confirmations } = await open({}, { confirm: () => false });
    editor.rotate(1);
    await editor.requestLeave();
    expect(confirmations).toEqual(["Quitter sans enregistrer ?"]);
    expect(closed).not.toHaveBeenCalled();
  });

  it("a pending change alone counts as a change", async () => {
    const { editor, closed } = await open({}, { confirm: () => true });
    editor.straighten.value = 3;
    editor.selectTool("rotate");
    expect(editor.dirty.value).toBe(true);
    await editor.requestLeave();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("Escape ends the comparison first, then asks to leave", async () => {
    const { editor, closed } = await open();
    editor.compare.value = true;
    expect(editor.escape()).toBe(true);
    expect(editor.compare.value).toBe(false);
    expect(closed).not.toHaveBeenCalled();
    editor.escape();
    await vider();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("AI edit", () => {
  it("instruction: runs on the current image, shows progress, then the variants", async () => {
    const { editor, calls } = await open({
      "POST /api/images/img/edit": ndjson([
        JSON.stringify({ event: "queued", position: 3 }),
        DONE(["v1", "v2"]),
      ]),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "  add lanterns ";
    editor.variantCount.value = 2;
    await editor.createVariants();
    const post = calls.find((c) => c.url.endsWith("/edit"));
    expect(JSON.parse(String(post?.init?.body))).toEqual({ prompt: "add lanterns", n: 2 });
    const run = editor.ai.run.value;
    expect(run.phase === "done" && run.variants.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(editor.dirty.value).toBe(true);
  });

  it("enhance: sent with the chat's model, on when the account asks for it; an instruction not rewritten is said so", async () => {
    const enhancing = readyStatus({ edit: true });
    const status = { ...enhancing, enhance_enabled: true, prefs: { ...enhancing.prefs, enhance: true } };
    const { editor, calls } = await open(
      {
        "POST /api/images/img/edit": ndjson([
          JSON.stringify({ event: "progress", status: "enhancing", pct: null }),
          DONE(["v1"]),
        ]),
      },
      { status },
    );
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    expect(editor.enhance.value).toBe(true);
    const phases: string[] = [];
    const stop = watch(editor.ai.run, (r) => void phases.push(r.phase), { flush: "sync" });
    await editor.createVariants();
    stop();
    const post = calls.find((c) => c.url.endsWith("/edit"));
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({
      enhance: { model: "qwen", connector_id: "7" },
    });
    expect(phases).toEqual(["queued", "enhancing", "done"]);
    expect(editor.ai.run.value).toMatchObject({ phase: "done", sentAsTyped: true });
  });

  it("unsaved retouches are saved as a version first, once confirmed; declined, nothing is sent", async () => {
    const declined = await open({}, { confirm: () => false });
    declined.editor.rotate(1);
    declined.editor.selectTool("instruction");
    declined.editor.instruction.value = "add lanterns";
    await declined.editor.createVariants();
    expect(declined.confirmations).toEqual(["Enregistrer d’abord ?"]);
    expect(sent(declined.calls)).toEqual(["GET /api/images/img"]);
    scope?.stop();

    const version = storedImage("v-new", { width: 20, height: 40 });
    const accepted = await open({
      "POST /api/images": json(version),
      "POST /api/images/v-new/edit": ndjson([DONE(["v1"])]),
    });
    accepted.editor.rotate(1);
    accepted.editor.selectTool("instruction");
    accepted.editor.instruction.value = "add lanterns";
    await accepted.editor.createVariants();
    expect(writes(accepted.calls)).toEqual(["POST /api/images", "POST /api/images/v-new/edit"]);
  });

  it("zone: sends a mask at the image's resolution; nothing without a zone", async () => {
    const { editor, calls } = await open({ "POST /api/images/img/edit": ndjson([DONE(["v1"])]) });
    editor.selectTool("zone");
    editor.zonePrompt.value = "a fountain";
    await editor.createVariants();
    expect(calls.some((c) => c.url.endsWith("/edit"))).toBe(false);
    editor.zone.value = [{ kind: "rectangle", rect: { x: 10, y: 5, width: 10, height: 10 } }];
    await editor.createVariants();
    expect(JSON.parse(String(calls.find((c) => c.url.endsWith("/edit"))?.init?.body))).toEqual({
      prompt: "a fountain",
      n: 2,
      mask: "data:image/png;base64,40x20",
    });
    const mask = canvas.record.written.at(-1);
    expect(mask?.length).toBe(40 * 20 * 4);
    expect(mask?.[(10 * 40 + 15) * 4]).toBe(255);
    expect(mask?.[(10 * 40 + 35) * 4]).toBe(0);
  });

  it("an unreadable line ends the run with an error shown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { editor } = await open({ "POST /api/images/img/edit": ndjson(["<html>", DONE(["v1"])]) });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    expect(editor.ai.run.value).toEqual({
      phase: "failed",
      tool: "instruction",
      message: "Réponse illisible du serveur",
    });
  });

  it("keep: the chosen variant is kept and edited, the others deleted, the page told", async () => {
    const kept = storedImage("v2", { source: "edited", parent_id: "img" });
    const { editor, calls, saved } = await open({
      "POST /api/images/img/edit": ndjson([DONE(["v1", "v2", "v3"])]),
      "POST /api/images/v2/keep": json(kept),
      "DELETE /api/images/v1": json({ ok: true }),
      "DELETE /api/images/v3": json({ ok: true }),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    editor.view.pick(1);
    await editor.keepVariant();
    expect(writes(calls).slice(1).sort()).toEqual([
      "DELETE /api/images/v1",
      "DELETE /api/images/v3",
      "POST /api/images/v2/keep",
    ]);
    // Kept before its picture was shown: the bytes asked for the scene serve the editor too.
    expect(sent(calls).filter((c) => c === "GET /api/images/v2")).toHaveLength(1);
    expect(saved.map((i) => i.id)).toEqual(["v2"]);
    expect(editor.image.value.id).toBe("v2");
    expect(editor.ai.run.value).toEqual({ phase: "idle" });
    expect(editor.dirty.value).toBe(false);
  });

  it("keeping the variant on the scene takes its picture as it is, with no loading state between", async () => {
    const { editor } = await open({
      "POST /api/images/img/edit": ndjson([DONE(["v1"])]),
      "POST /api/images/v1/keep": json(storedImage("v1", { source: "edited", parent_id: "img" })),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    await vider();
    const states: string[] = [];
    scope?.run(() => watch(editor.load, (l) => states.push(l.state), { flush: "sync" }));
    await editor.keepVariant();
    expect(editor.image.value.id).toBe("v1");
    expect(states).toEqual(["ready"]);
  });

  it("run again: the variants not kept are deleted, the instruction is sent as it reads", async () => {
    const { editor, calls } = await open({
      "POST /api/images/img/edit": [ndjson([DONE(["v1"])]), ndjson([DONE(["v9"])])],
      "DELETE /api/images/v1": json({ ok: true }),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    editor.instruction.value = "add red lanterns";
    await editor.createVariants();
    const runs = calls.filter((c) => c.url.endsWith("/edit"));
    expect(JSON.parse(String(runs[1]?.init?.body))).toMatchObject({ prompt: "add red lanterns" });
    expect(writes(calls)).toEqual([
      "POST /api/images/img/edit",
      "DELETE /api/images/v1",
      "POST /api/images/img/edit",
    ]);
    const run = editor.ai.run.value;
    expect(run.phase === "done" && run.variants[0]?.id).toBe("v9");
  });

  it("run again after a retouch: saved first, then run on that version", async () => {
    const { editor, calls, confirmations } = await open({
      "POST /api/images/img/edit": ndjson([DONE(["v1"])]),
      "POST /api/images": json(storedImage("v-new", { width: 20, height: 40 })),
      "POST /api/images/v-new/edit": ndjson([DONE(["v9"])]),
      "DELETE /api/images/v1": json({ ok: true }),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    editor.rotate(1);
    await editor.createVariants();
    expect(confirmations).toEqual(["Enregistrer d’abord ?"]);
    expect(writes(calls).slice(1)).toEqual([
      "POST /api/images",
      "DELETE /api/images/v1",
      "POST /api/images/v-new/edit",
    ]);
  });

  it("running the other AI tool deletes the variants left in the first", async () => {
    const { editor, calls } = await open({
      "POST /api/images/img/edit": [ndjson([DONE(["v1"])]), ndjson([DONE(["v9"])])],
      "DELETE /api/images/v1": json({ ok: true }),
    });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    editor.selectTool("zone");
    editor.zonePrompt.value = "a fountain";
    editor.zone.value = [{ kind: "rectangle", rect: { x: 10, y: 5, width: 10, height: 10 } }];
    await editor.createVariants();
    expect(sent(calls)).toContain("DELETE /api/images/v1");
  });

  it("a slow variant does not take the scene back from the one picked after it", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    decode = async (file) => {
      const picture = await decodedImage(file);
      if ((await file.text()).startsWith("v1")) await held;
      return picture;
    };
    const { editor } = await open({ "POST /api/images/img/edit": ndjson([DONE(["v1", "v2"])]) });
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    await vider();
    editor.view.pick(1);
    await vider();
    expect(editor.view.shown.value?.id).toBe("v2");
    release();
    await vider();
    expect(editor.view.shown.value?.id).toBe("v2");
  });

  it("leaving with variants not kept deletes them", async () => {
    const { editor, calls, closed } = await open(
      {
        "POST /api/images/img/edit": ndjson([DONE(["v1"])]),
        "DELETE /api/images/v1": json({ ok: true }),
      },
      { confirm: () => true },
    );
    editor.selectTool("instruction");
    editor.instruction.value = "add lanterns";
    await editor.createVariants();
    await editor.requestLeave();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(writes(calls).at(-1)).toBe("DELETE /api/images/v1");
  });
});
