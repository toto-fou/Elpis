// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/monaco-language.test.ts — every registry language that names a Monaco pack finds it among the packs the loader bundles. */
import { LANGUAGES } from "@elpis/i18n";
import { describe, expect, it } from "vitest";

import { MONACO_PACKS } from "../../src/features/editor/loader";

describe("Monaco language", () => {
  it("each registry pack is bundled", () => {
    const paths = Object.keys(MONACO_PACKS);
    for (const l of LANGUAGES.filter((x) => x.monaco))
      expect(
        paths.some((p) => p.endsWith(`/lang/${l.monaco}.js`)),
        l.code,
      ).toBe(true);
  });
});
