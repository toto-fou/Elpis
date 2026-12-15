// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/slash-routine.test.ts — commande /routine du menu « / » : ouvre le cadrage de l'assistant, le texte tapé préremplit l'objectif. */
import * as Vue from "vue";
import { describe, expect, it, vi } from "vitest";

import { createSlashMenu } from "../../src/features/chat/composer/slash";
import type { SlashContext } from "../../src/features/chat/composer/slash";
import { clientSurFetch } from "../aides";

function monter(avecAssistant = true) {
  const ta = document.createElement("textarea");
  document.body.appendChild(ta);
  const inputMessage = Vue.ref("");
  const openAssistant = vi.fn();
  const ctx: SlashContext = {
    http: clientSurFetch(() => null),
    showToast: () => undefined,
    ...(avecAssistant ? { openAssistant } : {}),
  };
  const menu = createSlashMenu(Vue, { inputRef: Vue.ref(ta), inputMessage }, ctx);
  return { menu, openAssistant };
}

describe("/routine", () => {
  it("ouvre le cadrage avec le texte comme objectif", async () => {
    const { menu, openAssistant } = monter();
    const hit = menu.slashResolve("/routine résumer les tickets chaque lundi");
    expect(hit?.cmd.name).toBe("routine");
    await menu.slashRun(hit);
    expect(openAssistant).toHaveBeenCalledWith("routine", { objectif: "résumer les tickets chaque lundi" });
  });

  it("sans texte : cadrage vide", async () => {
    const { menu, openAssistant } = monter();
    await menu.slashRun(menu.slashResolve("/routine"));
    expect(openAssistant).toHaveBeenCalledWith("routine", { objectif: "" });
  });
});
