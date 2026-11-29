// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/list-failures.test.ts — skills, prompts, templates, file tree and model connectors: a failed load is shown once, and not when the null answer only means the session ended. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerComposeur } from "../../../src/features/chat/composer/composeur";
import { creerMenuSlash } from "../../../src/features/chat/composer/slash";
import { creerTemplates } from "../../../src/features/chat/composer/templates";
import { json } from "../../aides";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

type Answer = "500" | "null";
const answer = (a: Answer): Promise<Response | null> => Promise.resolve(a === "null" ? null : json({}, 500));

function mount(a: Answer, user: { value: { id: number } | null }) {
  const ta = document.createElement("textarea");
  document.body.appendChild(ta);
  const inputRef = Vue.ref<HTMLTextAreaElement | null>(ta);
  const inputMessage = Vue.ref("");
  const toasts: string[] = [];
  const ctx = {
    fetchAuth: () => answer(a),
    showToast: (m: string) => void toasts.push(m),
    readUser: () => user.value,
  };
  const templates = creerTemplates(Vue, { inputRef, inputMessage }, ctx);
  const menu = creerMenuSlash(Vue, { inputRef, inputMessage, templates }, ctx);
  const flush = async (): Promise<void> => {
    await Vue.nextTick();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { menu, templates, toasts, flush, inputRef, inputMessage };
}

describe("skills, prompts and templates lists", () => {
  it.each<Answer>(["500", "null"])("shows one message per list when the server answers %s", async (a) => {
    const m = mount(a, { value: { id: 1 } });
    m.menu.prechargerCatalogue();
    await m.flush();
    expect(m.toasts).toHaveLength(3);
    expect(m.toasts.join("|")).toContain("La liste des skills n'a pas pu être chargée");
    expect(m.toasts.join("|")).toContain("La liste des prompts n'a pas pu être chargée");
    expect(m.toasts.join("|")).toContain("La liste des gabarits n'a pas pu être chargée");
    expect(m.toasts.every((t) => t.includes("demandez à votre administrateur"))).toBe(true);
  });

  it("stays silent when the user is gone (401 or logout)", async () => {
    const m = mount("null", { value: null });
    m.menu.prechargerCatalogue();
    await m.flush();
    expect(m.toasts).toEqual([]);
  });
});

describe("file tree for mentions", () => {
  function mountComposer(user: { value: { id: number } | null }) {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const inputRef = Vue.ref<HTMLTextAreaElement | null>(ta);
    const inputMessage = Vue.ref("");
    const toasts: string[] = [];
    const c = creerComposeur(
      { ref: Vue.ref, nextTick: Vue.nextTick, computed: Vue.computed, reactive: Vue.reactive },
      { inputRef, inputMessage, attachedFiles: Vue.ref([]), isStreaming: Vue.ref(false) },
      {
        fetchAuth: () => Promise.resolve(null),
        showToast: (m: string) => void toasts.push(m),
        readUser: () => user.value,
        sendMessage: () => undefined,
      },
    );
    const taper = async (texte: string): Promise<void> => {
      inputMessage.value = texte;
      ta.value = texte;
      ta.setSelectionRange(texte.length, texte.length);
      await (c.handleInputInput as () => Promise<void>)();
    };
    return { taper, toasts };
  }

  it("shows a message while logged in, none once the user is gone", async () => {
    const connecte = mountComposer({ value: { id: 1 } });
    await connecte.taper("@a");
    expect(connecte.toasts).toEqual([
      expect.stringContaining("La liste des fichiers n'a pas pu être chargée"),
    ]);
    const parti = mountComposer({ value: null });
    await parti.taper("@a");
    expect(parti.toasts).toEqual([]);
  });
});
