// SPDX-License-Identifier: MIT
/** apps/frontend/test/common/crop-dom.test.ts — the weight bound of a decoded file: the crop's by default, the caller's otherwise. */
import { describe, expect, it, vi } from "vitest";

import { CropError, decodeImage } from "../../src/features/common/crop-dom";
import { t } from "../../src/platform/i18n";

describe("decodeImage", () => {
  it("refuses a file over the crop's bound before decoding it; a caller may lift the bound", async () => {
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
    HTMLImageElement.prototype.decode = () => Promise.reject(new Error("not an image"));
    const heavy = { size: 45 * 1024 * 1024 } as Blob;
    await expect(decodeImage(heavy)).rejects.toThrow(new CropError(t("common:crop.errors.too_large")));
    await expect(decodeImage(heavy, Infinity)).rejects.toThrow(t("common:crop.errors.unreadable"));
    vi.unstubAllGlobals();
  });
});
