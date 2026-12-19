// SPDX-License-Identifier: MIT
/** apps/frontend/test/templates/fill.test.ts — window that fills in a template: start values, preview, required fields, clipboard the browser refuses, trial that inserts nothing. */
import * as Vue from "vue";
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import TemplateFill from "../../src/components/chat/modals/TemplateFill.vue";
import { createTemplates } from "../../src/features/chat/composer/templates";
import { MODALS_DOMAIN_KEY } from "../../src/features/chat/modals/domain";
import type { ChatModalsDomain } from "../../src/features/chat/modals/domain";
import { faireClient } from "../aides";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mount(readText?: () => Promise<string>) {
  vi.stubGlobal("navigator", { clipboard: readText ? { readText } : undefined });
  const composer = document.createElement("textarea");
  composer.value = "Hi. ";
  composer.setSelectionRange(4, 4);
  document.body.appendChild(composer);
  const inputMessage = Vue.ref("Hi. ");
  const { http } = faireClient({});
  const openSettingsTab = vi.fn();
  const templates = createTemplates(
    Vue,
    { inputRef: Vue.ref(composer), inputMessage },
    { http, showToast: () => undefined, userName: "Paul", openSettingsTab },
  );
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(TemplateFill) });
  app.provide(MODALS_DOMAIN_KEY, reactive({ ...templates }) as unknown as ChatModalsDomain);
  app.mount(host);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await nextTick();
  };
  const text = (sel: string): string =>
    (host.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
  const set = async (name: string, value: string): Promise<void> => {
    const el = host.querySelector<HTMLInputElement>(`#tpl-f-${name}`);
    if (!el) throw new Error(`missing field ${name}`);
    el.value = value;
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input"));
    await nextTick();
  };
  const open = (): boolean => !!host.querySelector("[data-template-fill]:not(.modal-leave-active)");
  return { ...templates, templates, host, inputMessage, composer, settle, text, set, open, openSettingsTab };
}

const CONTENT =
  'To {{client_name | required}}, in {{tone | select:options=["a","b"]:default="b"}} on {{date}} by {{utilisateur}} {{x y}}';

describe("fill window", () => {
  it("shows the final text while it is filled in, then inserts it", async () => {
    const m = mount();
    await m.openTemplate({ name: "t", title: "Letter", content: CONTENT });
    await m.settle();
    expect(m.open()).toBe(true);
    expect(m.host.querySelectorAll("[data-template-field]")).toHaveLength(2);
    expect(m.text("#tpl-fill-title")).toBe("Letter");
    expect(m.text("[data-template-preview]")).toMatch(
      /^To client name, in b on \d{4}-\d\d-\d\d by Paul \{\{x y\}\}$/,
    );
    m.submitTemplateFill();
    await m.settle();
    expect(m.text("[data-template-error]")).toBe("À remplir : client name");
    await m.set("client_name", "Anne");
    expect(m.host.querySelector("[data-template-error]")).toBeNull();
    await m.set("tone", "a");
    expect(m.text("[data-template-preview]")).toMatch(/^To Anne, in a on/);
    m.submitTemplateFill();
    await m.settle();
    expect(m.open()).toBe(false);
    expect(m.inputMessage.value).toMatch(/^Hi\. To Anne, in a on \S+ by Paul \{\{x y\}\}$/);
  });

  it("a list copied several times, as in a template already saved, asks for each choice", async () => {
    const m = mount();
    const list = '{{step | select:options=["read","fix","test"]}}';
    await m.openTemplate({ name: "flow", content: `1. ${list}\n2. ${list}\n3. ${list}` });
    await m.settle();
    expect([...m.host.querySelectorAll("label")].map((x) => x.textContent?.trim())).toEqual([
      "step",
      "step 2",
      "step 3",
    ]);
    await m.set("step", "test");
    await m.set("step_3", "fix");
    m.submitTemplateFill();
    expect(m.inputMessage.value).toBe("Hi. 1. test\n2. read\n3. fix");
  });

  it("a template without a field goes straight to the message", async () => {
    const m = mount();
    await m.openTemplate({ name: "t", content: "Thanks, {{utilisateur}}." });
    await m.settle();
    expect(m.open()).toBe(false);
    expect(m.inputMessage.value).toBe("Hi. Thanks, Paul.");
  });

  it("a list without choices and a default that is not a choice stay usable", async () => {
    const m = mount();
    await m.openTemplate({
      name: "t",
      content: '{{a | select}} {{b | select:options=["x","y"]:default="z"}} {{c | select:default="foo"}}',
    });
    await m.settle();
    expect(m.host.querySelector("#tpl-f-a")?.tagName).toBe("INPUT");
    expect(m.templateFill.values).toEqual({ a: "", b: "z", c: "foo" });
    expect(m.host.querySelector<HTMLSelectElement>("#tpl-f-b")?.value).toBe("z");
  });

  it("uses the clipboard, or asks to paste it when the browser refuses", async () => {
    const granted = mount(() => Promise.resolve("copied"));
    await granted.openTemplate({ name: "t", content: "Read: {{presse_papier}}" });
    await granted.settle();
    expect(granted.inputMessage.value).toBe("Hi. Read: copied");
    app?.unmount();
    const refused = mount(() => Promise.reject(new Error("denied")));
    await refused.openTemplate({ name: "t", content: "Read: {{presse_papier}}" });
    await refused.settle();
    expect(refused.text("label")).toBe("Presse-papiers");
    await refused.set("presse_papier", "pasted");
    expect(refused.text("[data-template-preview]")).toBe("Read: pasted");
    refused.submitTemplateFill();
    expect(refused.inputMessage.value).toBe("Hi. Read: pasted");
  });

  it("a trial shows the window even without a field, and never touches the message", async () => {
    const m = mount();
    await m.openTemplate({ name: "", title: "", content: "Hello {{utilisateur}}" }, true);
    await m.settle();
    expect(m.open()).toBe(true);
    expect(m.text("#tpl-fill-title")).toBe("Nouveau template");
    expect(m.host.querySelector("[data-template-insert]")).toBeNull();
    expect(m.text("[data-template-preview]")).toBe("Hello Paul");
    m.submitTemplateFill();
    await m.settle();
    expect(m.open()).toBe(false);
    expect(m.inputMessage.value).toBe("Hi. ");
    expect(document.activeElement).not.toBe(m.composer);
  });

  it("« + » opens the template form", async () => {
    const m = mount();
    expect(await m.runTemplateByName("+")).toEqual({ ok: true, silent: true });
    expect(m.openSettingsTab).toHaveBeenCalledWith("prompts:templates");
  });
});
