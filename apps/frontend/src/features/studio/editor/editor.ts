// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/editor.ts — state of the image editor: the image, applied retouches with undo and redo, the open tool's pending change, zone, AI edits, saving a version, leaving. */
import type { ImageStatusResponse, StoredImage } from "@elpis/contracts";
import { computed, markRaw, ref, shallowRef } from "vue";

import { failureMessage } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import type { Dimensions } from "../../common/crop";
import { createAiEdits } from "./ai";
import type { AiTool } from "./ai";
import { fetchImageBytes, saveVersion } from "./api";
import { encodePixels, pngDataUrl, renderOperations } from "./canvas";
import type { ImageEditorHost } from "./domain";
import { sameDimensions } from "./geometry";
import { emptyHistory, record, redo, undo } from "./history";
import { sizeAfter } from "./operations";
import type { EditOperation } from "./operations";
import { loadPicture } from "./picture";
import { RETOUCH_TOOLS, changeLabel, createRetouchDraft } from "./retouch";
import type { RetouchTool } from "./retouch";
import { createVariantView } from "./variant-view";
import { hasZone, scaleZone, zoneMaskPixels } from "./zone";
import type { ZoneMode, ZoneShape } from "./zone";

export type ReadyImageStatus = Extract<ImageStatusResponse, { ready: true }>;
export type EditorTool = RetouchTool | AiTool;

type LoadState =
  | { readonly state: "loading" }
  | { readonly state: "ready" }
  | { readonly state: "failed"; readonly message: string };

interface EditorOptions {
  readonly image: StoredImage;
  /** Read again when the engine's own answer replaces what was known of it: the tools follow. */
  readonly status: ReadyImageStatus;
  readonly initialTool?: EditorTool | undefined;
  readonly onClose: () => void;
  readonly onSaved: (image: StoredImage) => void;
}

const VARIANT_CHOICES = [1, 2, 4] as const;

/** Retouches always; "Instruction" and "Zone" only when the engine announces them. */
export function availableTools(status: ReadyImageStatus): EditorTool[] {
  const ai: AiTool[] = [];
  if (status.features.edit) ai.push("instruction");
  if (status.features.mask) ai.push("zone");
  return [...RETOUCH_TOOLS, ...ai];
}

export function variantChoices(maxN: number): number[] {
  const allowed = VARIANT_CHOICES.filter((n) => n <= maxN);
  return allowed.length ? allowed : [1];
}

export function createImageEditor(host: ImageEditorHost, opts: EditorOptions) {
  const tools = computed(() => availableTools(opts.status));
  const choices = variantChoices(opts.status.max_n);
  const image = shallowRef(opts.image);
  const load = shallowRef<LoadState>({ state: "loading" });
  const base = shallowRef<CanvasImageSource | null>(null);
  const baseSize = shallowRef<Dimensions>({ width: opts.image.width, height: opts.image.height });
  const history = shallowRef(emptyHistory<EditOperation>());
  const committed = shallowRef<HTMLCanvasElement | null>(null);
  const size = computed(() => sizeAfter(history.value.done, baseSize.value));
  const tool = ref<EditorTool>(
    opts.initialTool && tools.value.includes(opts.initialTool) ? opts.initialTool : "crop",
  );
  const compare = ref(false);
  const saving = ref(false);
  const notice = shallowRef<{ readonly kind: "info" | "error"; readonly text: string } | null>(null);

  const draft = createRetouchDraft(size);

  const zoneMode = ref<ZoneMode>("brush");
  const brushSize = ref(40);
  const zone = shallowRef<readonly ZoneShape[]>([]);
  const instruction = ref("");
  const zonePrompt = ref("");
  const preferred = opts.status.prefs.n;
  const variantCount = ref(choices.filter((n) => n <= preferred).pop() ?? 1);
  const canEnhance = opts.status.enhance_enabled;
  const enhance = ref(canEnhance && opts.status.prefs.enhance);
  let disposed = false;
  let leaving = false;

  /** The open tool's change, not applied yet. */
  const pending = computed(() => {
    const open = tool.value;
    return open === "instruction" || open === "zone" ? null : draft.operationFor(open);
  });
  /** Drawn by the scene over the applied result; a crop shows as a frame instead. */
  const preview = computed(() => {
    const p = pending.value;
    return p && (p.kind === "straighten" || p.kind === "adjust") ? p : null;
  });
  const localChanges = computed(() => history.value.done.length > 0 || pending.value !== null);
  const changes = computed(() => history.value.done.map(changeLabel));

  function render(): void {
    const b = base.value;
    try {
      committed.value = b ? renderOperations(b, baseSize.value, history.value.done) : null;
    } catch (e) {
      log.error("[studio] editor render failed:", e);
      committed.value = null;
      load.value = { state: "failed", message: t("studio:editor.render_failed") };
    }
  }

  function afterHistory(): void {
    draft.resetAll();
    zone.value = [];
    notice.value = null;
    render();
  }

  /** Makes `next` the image being edited, its pixels from `picture`. */
  function setImage(next: StoredImage, picture: CanvasImageSource, dimensions: Dimensions): void {
    image.value = next;
    base.value = markRaw(picture);
    baseSize.value = dimensions;
    history.value = emptyHistory();
    load.value = { state: "ready" };
    afterHistory();
  }

  async function adopt(next: StoredImage, bytes = fetchImageBytes(host.http, next)): Promise<void> {
    load.value = { state: "loading" };
    const loaded = await loadPicture(next, bytes);
    if (disposed) return;
    if (loaded.type === "ok") setImage(next, loaded.picture.source, loaded.picture.dimensions);
    else if (loaded.type === "failed") load.value = { state: "failed", message: loaded.message };
  }

  const ai = createAiEdits({
    http: host.http,
    image: () => image.value,
    adopt: async (kept) => {
      const seen = view.shown.value;
      if (seen?.id === kept.id) setImage(kept, seen.picture.source, seen.picture.dimensions);
      else await adopt(kept, view.fetched(kept));
      opts.onSaved(kept);
      notice.value = { kind: "info", text: t("studio:editor.ai.kept") };
    },
  });

  const view = createVariantView({ http: host.http, ai, tool });

  function commit(op: EditOperation): void {
    history.value = record(history.value, op);
    afterHistory();
  }

  function applyPending(): void {
    const p = pending.value;
    if (p) commit(p);
  }

  const canEdit = computed(() => load.value.state === "ready" && !saving.value && !ai.keeping.value);

  function selectTool(next: EditorTool): void {
    if (next === tool.value || !tools.value.includes(next)) return;
    if (canEdit.value) applyPending();
    tool.value = next;
  }

  /** "Apply": the open tool's change joins the applied ones. */
  function apply(): void {
    if (canEdit.value) applyPending();
  }

  function undoStep(): void {
    if (!canEdit.value) return;
    if (pending.value) draft.resetAll();
    else if (history.value.done.length) {
      history.value = undo(history.value);
      afterHistory();
    }
  }

  function redoStep(): void {
    if (!canEdit.value || !history.value.undone.length) return;
    history.value = redo(history.value);
    afterHistory();
  }

  function rotate(turn: 1 | -1): void {
    if (!canEdit.value) return;
    applyPending();
    commit({ kind: "rotate", turn });
  }

  function flip(axis: "horizontal" | "vertical"): void {
    if (!canEdit.value) return;
    applyPending();
    commit({ kind: "flip", axis });
  }

  /** A zone tool or "Clear all": the zone is drawn on the current image, so the results step aside. */
  function chooseZoneMode(mode: ZoneMode): void {
    zoneMode.value = mode;
    view.setAside();
  }

  function clearZone(): void {
    zone.value = [];
    view.setAside();
  }

  /** "Reset": the open retouch's settings back to no change. */
  function resetTool(): void {
    const open = tool.value;
    if (open !== "instruction" && open !== "zone") draft.resetTool(open);
  }

  /** Exports the result at full resolution and saves it as a new version; it becomes the image being edited. */
  async function save(): Promise<boolean> {
    if (!canEdit.value) return false;
    applyPending();
    const result = committed.value;
    if (!history.value.done.length || !result) return false;
    saving.value = true;
    notice.value = null;
    try {
      let png: string;
      try {
        png = pngDataUrl(result);
      } catch (e) {
        log.error("[studio] version export failed:", e);
        notice.value = { kind: "error", text: t("studio:editor.save_failed") };
        return false;
      }
      const saved = await saveVersion(host.http, image.value, png);
      if (saved.type !== "ok") {
        const text = failureMessage(saved, t("studio:editor.save_failed"), { detail: true });
        if (text !== null) notice.value = { kind: "error", text };
        return false;
      }
      if (sameDimensions({ width: saved.value.width, height: saved.value.height }, size.value))
        setImage(saved.value, result, { width: result.width, height: result.height });
      else await adopt(saved.value);
      opts.onSaved(saved.value);
      notice.value = { kind: "info", text: t("studio:editor.saved") };
      return true;
    } finally {
      saving.value = false;
    }
  }

  /** "Create" and "Run again": the edit starts from a saved image, so unsaved retouches are saved as a version first. */
  async function createVariants(): Promise<void> {
    const aiTool = tool.value;
    if ((aiTool !== "instruction" && aiTool !== "zone") || !canEdit.value || ai.running.value) return;
    const prompt = (aiTool === "instruction" ? instruction : zonePrompt).value.trim();
    if (!prompt || (aiTool === "zone" && !hasZone(zone.value))) return;
    if (localChanges.value) {
      const confirmed = await host.openConfirm(
        t("studio:editor.ai.save_first_title"),
        t("studio:editor.ai.save_first_text"),
        false,
        t("studio:editor.ai.save_first_confirm"),
      );
      const shapes = zone.value;
      const drawnOn = size.value;
      if (!confirmed || !(await save())) return;
      zone.value = scaleZone(shapes, drawnOn, size.value);
    }
    let mask: string | undefined;
    if (aiTool === "zone") {
      const pixels = zoneMaskPixels(zone.value, size.value);
      if (!pixels) {
        notice.value = { kind: "error", text: t("studio:editor.zone.needed") };
        return;
      }
      mask = encodePixels(pixels, size.value);
    }
    await ai.start(aiTool, {
      prompt,
      n: variantCount.value,
      ...(mask === undefined ? {} : { mask }),
      ...(enhance.value ? { enhance: host.mainModel() } : {}),
    });
  }

  /** "Keep": the variant replaces the image being edited; unsaved retouches are lost, so it asks first. */
  async function keepVariant(): Promise<void> {
    if (history.value.done.length) {
      const confirmed = await host.openConfirm(
        t("studio:editor.ai.replace_title"),
        t("studio:editor.ai.replace_text"),
        true,
        t("studio:editor.ai.keep"),
      );
      if (!confirmed) return;
    }
    await ai.keep();
  }

  const dirty = computed(() => localChanges.value || ai.running.value || ai.hasVariants.value);

  /** The editor goes away: a running edit stops, variants not kept are deleted. */
  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    await ai.dispose();
  }

  /** Closes the editor, after a question when work would be lost; `false`: it stays. */
  async function requestLeave(): Promise<boolean> {
    if (leaving || disposed) return disposed;
    if (dirty.value) {
      leaving = true;
      const confirmed = await host
        .openConfirm(
          t("studio:editor.leave.title"),
          t("studio:editor.leave.text"),
          true,
          t("studio:editor.leave.confirm"),
        )
        .finally(() => {
          leaving = false;
        });
      if (!confirmed) return false;
    }
    opts.onClose();
    await dispose();
    return true;
  }

  /** Escape: ends the comparison first, then asks to leave. */
  function escape(): boolean {
    if (compare.value) compare.value = false;
    else void requestLeave();
    return true;
  }

  void adopt(opts.image);

  return {
    tools,
    choices,
    image,
    load,
    base,
    baseSize,
    committed,
    size,
    history,
    tool,
    compare,
    saving,
    notice,
    cropRatio: draft.cropRatio,
    cropRect: draft.cropRect,
    straighten: draft.straighten,
    adjustments: draft.adjustments,
    resize: draft.resize,
    resizeLinked: draft.resizeLinked,
    zoneMode,
    brushSize,
    zone,
    instruction,
    zonePrompt,
    variantCount,
    canEnhance,
    enhance,
    pending,
    preview,
    localChanges,
    changes,
    dirty,
    canEdit,
    ai,
    view,
    selectTool,
    chooseZoneMode,
    clearZone,
    undoStep,
    redoStep,
    rotate,
    flip,
    apply,
    chooseCropRatio: draft.chooseCropRatio,
    setCropSide: draft.setCropSide,
    setResizeSide: draft.setResizeSide,
    setResizePercent: draft.setResizePercent,
    toggleResizeLink: draft.toggleResizeLink,
    resetTool,
    save,
    createVariants,
    keepVariant,
    requestLeave,
    escape,
    dispose,
  };
}

export type ImageEditor = ReturnType<typeof createImageEditor>;
