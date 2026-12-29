// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/list-failures.test.ts — skills, prompts, templates, file tree and model connectors: a failed load is shown once, and not when the null answer only means the session ended. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createComposer } from "../../../src/features/chat/composer/composer";
import { createCatalogue } from "../../../src/features/chat/composer/catalogue";
import { createTemplates } from "../../../src/features/chat/composer/templates";
import { clientSurFetch, json, sessionDeTest } from "../../aides";
import { mountSlash } from "./slash-fixture";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

type Answer = "500" | "null";
const answer = (a: Answer): Promise<Response | null> => Promise.resolve(a === "null" ? null : json({}, 500));

/** The three lists of the "/" and "+" menus, on a server that never gives them. */
async function preload(a: Answer, connected: boolean): Promise<string[]> {
  const toasts: string[] = [];
  const ctx = {
    http: clientSurFetch(() => answer(a), sessionDeTest(connected)),
    showToast: (m: string) => void toasts.push(m),
  };
  const { loadTemplates } = createTemplates(
    Vue,
    { inputRef: Vue.ref<HTMLTextAreaElement | null>(null), inputMessage: Vue.ref("") },
    ctx,
  );
  createCatalogue({ ...ctx, loadTemplates }).preloadCatalogue();
  await Vue.nextTick();
  await new Promise((r) => setTimeout(r, 0));
  return toasts;
}

describe("skills, prompts and templates lists", () => {
  it.each<Answer>(["500", "null"])("shows one message per list when the server answers %s", async (a) => {
    const toasts = await preload(a, true);
    expect(toasts).toHaveLength(3);
    expect(toasts.join("|")).toContain("La liste des skills n'a pas pu être chargée");
    expect(toasts.join("|")).toContain("La liste des prompts n'a pas pu être chargée");
    expect(toasts.join("|")).toContain("La liste des templates n'a pas pu être chargée");
    expect(toasts.every((t) => t.includes("demandez à votre administrateur"))).toBe(true);
  });

  it("stays silent when the user is gone (401 or logout)", async () => {
    expect(await preload("null", false)).toEqual([]);
  });
});

describe("file tree for mentions", () => {
  function mountComposer(connected: boolean) {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const inputRef = Vue.ref<HTMLTextAreaElement | null>(ta);
    const inputMessage = Vue.ref("");
    const toasts: string[] = [];
    const c = createComposer(
      { ref: Vue.ref, nextTick: Vue.nextTick, reactive: Vue.reactive },
      { inputRef, inputMessage, attachedFiles: Vue.ref([]) },
      {
        http: clientSurFetch(() => null, sessionDeTest(connected)),
        showToast: (m: string) => void toasts.push(m),
        sendMessage: () => undefined,
        letOpen: () => true,
        openRefusal: () => "",
        slash: () => mountSlash().context,
      },
    );
    const type = async (text: string): Promise<void> => {
      inputMessage.value = text;
      ta.value = text;
      ta.setSelectionRange(text.length, text.length);
      await c.handleInputInput();
    };
    return { type, toasts };
  }

  it("shows a message while logged in, none once the user is gone", async () => {
    const connected = mountComposer(true);
    await connected.type("@a");
    expect(connected.toasts).toEqual(["Erreur réseau"]);
    const gone = mountComposer(false);
    await gone.type("@a");
    expect(gone.toasts).toEqual([]);
  });
});
