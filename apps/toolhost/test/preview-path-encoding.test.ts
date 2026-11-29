// SPDX-License-Identifier: MIT
/** apps/toolhost/test/preview-path-encoding.test.ts — the folder of a preview resolver is one path segment: every reserved character, `!'()*` included, is percent-encoded, so rewritten references stay intact. */
import { describe, expect, it } from "vitest";

import { resolverBase, rewriteCss, rewriteHtml, splitResolver } from "../src/apercu-reecriture";

const BASE = resolverBase("/api/sandbox/pv/t", "/Mes (copie)/it's!*");

describe("preview resolver folder", () => {
  it("a folder holding ! ' ( ) *, a space and a slash forms one encoded segment", () => {
    expect(resolverBase("/api/sandbox/pv/t", "/a!'()* b/c/")).toBe(
      "/api/sandbox/pv/t~r/da%21%27%28%29%2A%20b%2Fc/",
    );
  });

  it("the encoded folder reads back as the same folder", () => {
    const reste = `${BASE}x.css`.split("~r/")[1] ?? "";
    expect(splitResolver(reste)).toEqual(["Mes (copie)/it's!*", "x.css"]);
  });

  it("a rewritten CSS url, import and attribute carry no raw quote or parenthesis from the folder", () => {
    const folder = BASE.slice(BASE.indexOf("~r/d"));
    expect(rewriteCss("a{background:url(/i.png)}", BASE)).toBe(`a{background:url(${BASE}i.png)}`);
    expect(rewriteCss("@import '/s.css';", BASE)).toBe(`@import '${BASE}s.css';`);
    expect(rewriteHtml('<img src="/a.png">', BASE)).toContain(`src="${BASE}a.png"`);
    expect(folder).not.toMatch(/['()*!]/u);
  });
});
