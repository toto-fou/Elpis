// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/stylesheets.test.ts — hand-written sheets: no comment closed by mistake (a path with "*\/"), balanced braces; otherwise the browser would swallow the next rules. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";
import { readSheet } from "./sheet";

const CSS = join(import.meta.dirname, "../../css");
const SKINS = readdirSync(join(CSS, "skins"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(join(CSS, "skins", d.name))
      .filter((f) => f.endsWith(".css"))
      .map((f) => join("skins", d.name, f)),
  );
const SHEETS = ["style.css", "editeur.css", ...SKINS];

describe("style sheets", () => {
  it("covers the sheets of the skins", () => {
    expect(SKINS).toContain(join("skins", "elpis", "skin.css"));
    expect(SKINS).toContain(join("skins", "ardoise", "editeur.css"));
  });

  it.each(SHEETS)("%s : comments closed once, braces balanced", (sheet) => {
    const bare = readSheet(join(CSS, sheet)).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(bare).not.toContain("*/");
    expect(bare).not.toContain("/*");
    expect(bare.split("{").length).toBe(bare.split("}").length);
  });

  it.each(SKINS)("%s : every url() leads to a shipped file, never to a server", (sheet) => {
    const bare = readFileSync(join(CSS, sheet), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of bare.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      const target = m[1] ?? "";
      if (target.startsWith("data:")) continue;
      expect(target, sheet).not.toMatch(/^(?:[a-z]+:)?\/\//i);
      expect(existsSync(join(CSS, dirname(sheet), target.replace(/#.*/, ""))), `${sheet} : ${target}`).toBe(
        true,
      );
    }
  });

  it.each(SKINS.filter((n) => !n.endsWith("polices.css")))(
    "%s : no font here, an export must import again",
    (sheet) => {
      expect(readFileSync(join(CSS, sheet), "utf8")).not.toContain("@font-face");
    },
  );

  it("a menu or a window fading out no longer takes clicks", () => {
    const bare = readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    for (const name of [".popover-leave-active", ".modal-leave-active"]) {
      const rule = rules.find(
        (m) =>
          (m[1] ?? "").split(",").some((s) => s.trim() === name) && /pointer-events:\s*none/.test(m[2] ?? ""),
      );
      expect(rule, name).toBeDefined();
    }
  });

  it("the rule of the SSO OpenID Connect status card stays on that card: no console card header is targeted by its position", () => {
    const bare = readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...bare.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) =>
      (m[1] ?? "").split(",").map((x) => x.trim()),
    );
    expect(selectors.filter((x) => /\.adm-card__head:(?:first|last|only)-child/.test(x))).toEqual([]);
    expect(selectors).toContain("#ent-etat > .adm-card__head");
  });

  it("the guard sees a path that closes a comment", () => {
    const bare = "/* skins/*/skin.css stays */ a{}".replace(/\/\*[\s\S]*?\*\//g, "");
    expect(bare).toContain("*/");
  });
});
