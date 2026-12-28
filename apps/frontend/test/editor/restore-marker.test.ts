// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/restore-marker.test.ts — the server's « restore interrupted » marker has a consumer in the editor: read, exported, relayed to the template, dismissible from the banner. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { effectScope, ref } from "vue";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditor } from "../../src/features/editor/editor";
import { clientSurFetch, json } from "../aides";

const SRC = join(import.meta.dirname, "../../src");
const read = (...p: string[]): string => readFileSync(join(SRC, ...p), "utf8");

describe("interrupted restore marker", () => {
  it("the files module reads it, lets it be dismissed and exports it", () => {
    const js = read("features", "editor", "files.ts");
    expect(js).toContain("last_restore_incomplete");
    expect(js).toContain("restore-marker");
    const surface = js.split("// -- Public surface").at(-1) ?? "";
    for (const name of ["restoreIncomplete", "dismissRestoreIncomplete", "restoreIncompleteWhen"]) {
      expect(js, `${name} missing from the module`).toMatch(new RegExp(`\\b${name}\\b`));
      expect(surface, `${name} not exported`).toContain(name);
    }
  });

  it("the editor relays it to the template", async () => {
    const marker = { snap_id: "s1", ts: 1_700_000_000 };
    const scope = effectScope();
    const ed = scope.run(() =>
      setupEditor(
        new SessionManager(),
        { user: ref({ id: 1, username: "a" }), settings: ref({}) },
        {
          showToast: () => {},
          http: clientSurFetch(() => json({ items: [], max: 10, last_restore_incomplete: marker })),
          openConfirm: () => Promise.resolve(true),
          openPrompt: () => Promise.resolve(null),
          showSidebar: ref(true),
        },
      ),
    )!;
    await ed.loadSnapshots();
    expect(ed.restoreIncomplete.value).toEqual(marker);
    expect(ed.restoreIncompleteWhen()).not.toBe("");
    await ed.dismissRestoreIncomplete();
    expect(ed.restoreIncomplete.value).toBeNull();
    scope.stop();
  });

  it("the template shows a dismissible banner", () => {
    const html = read("components", "editor", "EditorMenu.vue");
    expect(html).toContain('v-if="ed.restoreIncomplete"');
    expect(html).toContain("ed.dismissRestoreIncomplete()");
  });
});
