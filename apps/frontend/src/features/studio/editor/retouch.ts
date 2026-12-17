// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/retouch.ts — settings of the open retouch before "Apply" (crop frame and ratio, straighten angle, colour adjustments, smaller size), the operation they make, and the label of an applied one. */
import { ref, shallowRef } from "vue";
import type { Ref } from "vue";

import { t } from "../../../platform/i18n";
import {
  cropRatioValue,
  downscaledSize,
  fitRatio,
  fullRect,
  isFullRect,
  percentSize,
  resizeCrop,
  roundRect,
} from "./geometry";
import type { CropRatio, Rect, Size } from "./geometry";
import { NEUTRAL_ADJUSTMENTS, isNeutral } from "./operations";
import type { Adjustments, EditOperation } from "./operations";

export type RetouchTool = "crop" | "rotate" | "adjust" | "resize";

export const RETOUCH_TOOLS: readonly RetouchTool[] = ["crop", "rotate", "adjust", "resize"];

const sameSize = (a: Size, b: Size): boolean => a.width === b.width && a.height === b.height;

/** `size`: the image after the applied retouches, which every setting refers to. */
export function createRetouchDraft(size: Readonly<Ref<Size>>) {
  const cropRatio = ref<CropRatio>("free");
  const cropRect = shallowRef<Rect>(fullRect(size.value));
  const straighten = ref(0);
  const adjustments = shallowRef<Adjustments>(NEUTRAL_ADJUSTMENTS);
  const resize = shallowRef<Size>(size.value);
  const resizeLinked = ref(true);

  /** The change the tool's settings make; `null` while they leave the image as it is. */
  function operationFor(tool: RetouchTool): EditOperation | null {
    const s = size.value;
    switch (tool) {
      case "crop":
        return isFullRect(cropRect.value, s) ? null : { kind: "crop", rect: roundRect(cropRect.value, s) };
      case "rotate":
        return straighten.value === 0 ? null : { kind: "straighten", degrees: straighten.value };
      case "adjust":
        return isNeutral(adjustments.value) ? null : { kind: "adjust", adjustments: adjustments.value };
      case "resize":
        return sameSize(resize.value, s) ? null : { kind: "resize", size: resize.value };
      default: {
        const unknown: never = tool;
        throw new Error(`[studio] unknown retouch tool: ${String(unknown)}`);
      }
    }
  }

  function resetTool(tool: RetouchTool): void {
    if (tool === "crop") {
      cropRatio.value = "free";
      cropRect.value = fullRect(size.value);
    } else if (tool === "rotate") straighten.value = 0;
    else if (tool === "adjust") adjustments.value = NEUTRAL_ADJUSTMENTS;
    else {
      resize.value = size.value;
      resizeLinked.value = true;
    }
  }

  function resetAll(): void {
    for (const tool of RETOUCH_TOOLS) resetTool(tool);
  }

  function chooseCropRatio(ratio: CropRatio): void {
    cropRatio.value = ratio;
    cropRect.value = fitRatio(size.value, cropRatioValue(ratio, size.value));
  }

  function setCropSide(side: "width" | "height", value: number): void {
    if (!Number.isFinite(value) || value < 1) return;
    const ratio = cropRatioValue(cropRatio.value, size.value);
    cropRect.value = resizeCrop(cropRect.value, side, value, ratio, size.value);
  }

  function setResizeSide(side: "width" | "height", value: number): void {
    if (Number.isFinite(value))
      resize.value = downscaledSize(size.value, side, value, resizeLinked.value, resize.value);
  }

  function setResizePercent(percent: number): void {
    resize.value = percentSize(size.value, percent);
  }

  function toggleResizeLink(): void {
    resizeLinked.value = !resizeLinked.value;
    if (resizeLinked.value) setResizeSide("width", resize.value.width);
  }

  return {
    cropRatio,
    cropRect,
    straighten,
    adjustments,
    resize,
    resizeLinked,
    operationFor,
    resetTool,
    resetAll,
    chooseCropRatio,
    setCropSide,
    setResizeSide,
    setResizePercent,
    toggleResizeLink,
  };
}

/** One line of the "Changes" list. */
export function changeLabel(op: EditOperation): string {
  switch (op.kind) {
    case "crop":
      return t("studio:editor.change.crop", { width: op.rect.width, height: op.rect.height });
    case "rotate":
      return t(op.turn === 1 ? "studio:editor.change.rotate_right" : "studio:editor.change.rotate_left");
    case "flip":
      return t(op.axis === "horizontal" ? "studio:editor.change.mirror" : "studio:editor.change.flip");
    case "straighten":
      return t("studio:editor.change.straighten", { degrees: op.degrees });
    case "adjust":
      return t("studio:editor.change.adjust");
    case "resize":
      return t("studio:editor.change.resize", { width: op.size.width, height: op.size.height });
    default: {
      const unknown: never = op;
      throw new Error(`[studio] unknown edit operation: ${JSON.stringify(unknown)}`);
    }
  }
}
