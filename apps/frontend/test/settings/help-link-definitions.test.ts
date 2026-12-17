// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/help-link-definitions.test.ts — link definitions of the guide never open a section of their own. */
import { describe, expect, it } from "vitest";

import { splitGuide } from "../../src/features/settings/help-render";

describe("link definitions in the guide", () => {
  it("a definition before the first heading opens no section", () => {
    const sections = splitGuide("[r]: https://example.test/page\n\n## A\n\nSee [here][r].\n");
    expect(sections.map((s) => s.title)).toEqual(["A"]);
  });

  it("each section holds every definition once, the one it sits in included", () => {
    const sections = splitGuide(
      "## A\n\nSee [here][r].\n\n## B\n\nText.\n\n[r]: https://example.test/page\n",
    );
    expect(sections.map((s) => s.md.split("[r]:").length - 1)).toEqual([1, 1]);
  });
});
