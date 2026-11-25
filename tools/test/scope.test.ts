// SPDX-License-Identifier: MIT
/** tools/test/scope.test.ts — correspondance chemin → composant et verdict de tools/scope.mts. */
import { describe, expect, it } from "vitest";
import { composant, evaluer } from "../scope.mts";

describe("composant", () => {
  it.each([
    ["packages/db/src/x.ts", "db"],
    ["packages/contracts/src/rest/chats.ts", "contracts:chats"],
    ["apps/core/src/familles/chats.ts", "core:routes"],
    ["apps/core/src/auth/a.ts", "core:auth"],
    ["apps/toolhost/test/mcp/a.test.ts", "toolhost:mcp"],
    ["apps/core/src/main.ts", "core:infra"],
    ["frontend/src/features/chat/a.ts", "web:chat"],
    ["frontend/src/components/admin/A.vue", "web:admin"],
    ["frontend/test/auth/a.test.ts", "web:auth"],
    ["frontend/vite.config.mts", "web:infra"],
    ["install.sh", "installer"],
    ["deploy/x/y.py", "installer"],
    ["docs/a.md", "docs"],
    ["README.md", "docs"],
    ["browser-service/src/a.ts", "browser-service"],
  ])("%s -> %s", (chemin, attendu) => expect(composant(chemin)).toBe(attendu));

  it.each([
    "changes/fixed/a.md",
    "package-lock.json",
    "tools/demo/package-lock.json",
    "eslint-suppressions.json",
    ".git-blame-ignore-revs",
  ])("%s est libre", (chemin) => expect(composant(chemin)).toBeNull());
});

describe("evaluer", () => {
  const deux = ["packages/db/src/a.ts", "docs/a.md", "changes/fixed/x.md"];

  it("un seul composant passe, les fichiers libres ne comptent pas", () => {
    expect(evaluer(["packages/db/src/a.ts", "package-lock.json"], []).ok).toBe(true);
  });
  it("deux composants échouent sans entrée publique ni étiquette", () => {
    const r = evaluer(deux, []);
    expect(r.composants).toEqual(["db", "docs"]);
    expect(r.ok).toBe(false);
  });
  it("une étiquette ou une entrée publique rend le verdict bon", () => {
    expect(evaluer(deux, ["mechanical"]).ok).toBe(true);
    expect(evaluer(deux, ["cross-component"]).ok).toBe(true);
    expect(evaluer([...deux, "packages/db/src/index.ts"], []).ok).toBe(true);
    expect(evaluer(deux, ["autre"]).ok).toBe(false);
  });
});
