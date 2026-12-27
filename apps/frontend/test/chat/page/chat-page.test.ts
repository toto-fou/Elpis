// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/chat-page.test.ts — chat page: injected domains (a missing one is reported, missing keys are listed), search, published welcome host, "/" menu, sending. */
/* eslint-disable vue/one-component-per-file -- probe component of the injection test */
import { createApp, defineComponent, h, nextTick, reactive } from "vue";
import type { App, Component, InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChatWelcome from "../../../src/components/chat/page/ChatWelcome.vue";
import SendButtons from "../../../src/components/chat/page/SendButtons.vue";
import SlashMenu from "../../../src/components/chat/page/SlashMenu.vue";
import MessageSearch from "../../../src/components/chat/page/MessageSearch.vue";
import { DOMAIN_KEYS } from "../../../src/features/chat/page/keys";
import {
  COMPOSER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  HEADER_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
  missingKeys,
  useDomain,
} from "../../../src/features/chat/page/domains";

let app: App | null = null;
const calls: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  calls.length = 0;
  document.body.innerHTML = "";
});

/** Test domain: reactive state, every unknown method is recorded. */
function state<T extends object>(values: Record<string, unknown>): T {
  const target = reactive({ ...values });
  return new Proxy(target, {
    set(c, key: string, value: unknown) {
      (c as Record<string, unknown>)[key] = value;
      return true;
    },
    get(c, key: string) {
      if (key in c) return (c as Record<string, unknown>)[key];
      return (...args: unknown[]) => {
        calls.push([key, ...args]);
        return undefined;
      };
    },
  }) as unknown as T;
}

function mount(
  component: Component,
  provided: [InjectionKey<object>, object][],
  props: Record<string, unknown> = {},
): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(component, props) });
  for (const [key, value] of provided) app.provide(key, value);
  app.mount(host);
  return host;
}

describe("injected domains", () => {
  it("fails the mount when a domain is not provided, and lists the keys missing from the root", () => {
    const Probe = defineComponent({
      setup() {
        useDomain(HEADER_DOMAIN_KEY);
        return () => null;
      },
    });
    const a = createApp(Probe);
    a.config.warnHandler = () => {};
    let error = "";
    a.config.errorHandler = (e) => {
      error = String(e);
    };
    a.mount(document.createElement("div"));
    a.unmount();
    expect(error).toContain("chat domain not provided");
    const root = Object.fromEntries(Object.keys(DOMAIN_KEYS.header ?? {}).map((k) => [k, 1]));
    delete root.openHelp;
    const missing = missingKeys(root);
    expect(missing.header).toEqual(["openHelp"]);
    expect(Object.keys(DOMAIN_KEYS.list ?? {})).toEqual(
      expect.arrayContaining(["visibleMessages", "settings"]),
    );
  });
});

describe("chat", () => {
  it("closes and empties the search with Escape, shows its count; the welcome publishes the host of the scene", async () => {
    const chat = state<Record<string, unknown>>({
      messageSearchActive: true,
      messageSearch: "abc",
      messageSearchQ: "abc",
      messageSearchCount: 2,
      mascotVisible: true,
      welcomeConfig: null,
      user: { username: "alice" },
      messages: [],
    });
    const host = mount(MessageSearch, [[CHAT_DOMAIN_KEY as InjectionKey<object>, chat]]);
    expect(host.textContent).toContain("2 résultat(s)");
    (host.querySelector("input") as HTMLInputElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape" }),
    );
    expect([chat.messageSearchActive, chat.messageSearch]).toEqual([false, ""]);
    app?.unmount();
    const published: (HTMLElement | null)[] = [];
    const h2 = mount(ChatWelcome, [[CHAT_DOMAIN_KEY as InjectionKey<object>, chat]], {
      onHost: (el: HTMLElement | null) => published.push(el),
    });
    await nextTick();
    expect(h2.querySelector("h2")?.textContent?.trim()).toBeTruthy();
    expect(published.at(-1)?.classList.contains("accueil")).toBe(true);
    app?.unmount();
    app = null;
    expect(published.at(-1)).toBeNull();
  });
});

describe("composer", () => {
  /** The "/" menu on its own, over the given view. */
  function slashMenu(view: { rows: Record<string, unknown>[] }) {
    const slashView = reactive({
      command: null,
      filter: "",
      index: 0,
      asking: false,
      keys: "Échap fermer",
      message: "",
      ...view,
    });
    const host = mount(SlashMenu, [
      [COMPOSER_DOMAIN_KEY as InjectionKey<object>, state({ slashView })],
      [PAGE_DOMAIN_KEY as InjectionKey<object>, state({ composeColRef: null })],
    ]);
    const rows = () => [...host.querySelectorAll<HTMLElement>("li[data-slash-row]")];
    /** Texts of the row, one per column. */
    const text = (el: Element | undefined): string =>
      [...(el?.children ?? [])]
        .map((x) => x.textContent?.trim())
        .filter(Boolean)
        .join(" ");
    return { slashView, host, rows, text, list: () => host.querySelector("#slash-list") as HTMLElement };
  }

  it("shows the commands of the / menu, chooses on click and keeps the active row visible", async () => {
    const command = (name: string, title: string, detail: string) => ({
      key: name,
      title,
      detail,
      icon: "ph-gear",
      command: { name },
      run: () => undefined,
    });
    const m = slashMenu({
      rows: [command("plan", "Mode plan", "Préparer"), command("help", "Aide", "Guide")],
    });
    // Only the active command says what it does.
    expect(m.rows().map(m.text)).toEqual(["/plan Mode plan Préparer", "/help Aide"]);
    Object.defineProperty(m.list(), "clientHeight", { value: 20 });
    Object.defineProperty(m.list(), "getBoundingClientRect", { value: () => new DOMRect(0, 0, 300, 20) });
    Object.defineProperty(m.rows()[1], "getBoundingClientRect", { value: () => new DOMRect(0, 40, 300, 20) });
    m.slashView.index = 1;
    await nextTick();
    await nextTick();
    expect(m.list().scrollTop).toBe(40);
    m.rows()[1]?.click();
    expect(calls.at(-1)).toEqual(["slashChoose", m.slashView.rows[1], "click"]);
    // The second click of a double click does not answer the question the first one asked.
    const count = calls.length;
    m.rows()[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    expect(calls).toHaveLength(count);
  });

  it("selects a row under a moving pointer only", () => {
    const m = slashMenu({ rows: [{ key: "a", title: "a" }] });
    m.rows()[0]?.dispatchEvent(new MouseEvent("mousemove"));
    expect(calls).toEqual([]);
    const move = new MouseEvent("mousemove");
    Object.defineProperty(move, "movementY", { value: 2 });
    m.rows()[0]?.dispatchEvent(move);
    expect(calls.map((c) => c[0])).toEqual(["slashSelect"]);
  });

  it("titles each group once, and shows the question and the refusal on their row", async () => {
    const m = slashMenu({
      rows: [
        { key: "a", title: "pytest", group: "Ici", question: "Arrêter « pytest » ?", note: "3 min" },
        { key: "b", title: "build", group: "Ici", refusal: "Hors génération", note: "4 min" },
        { key: "c", title: "serveur", group: "Ailleurs" },
      ],
    });
    const groups = [...m.host.querySelectorAll('[role="presentation"]')];
    expect(groups.map((g) => g.textContent?.trim())).toEqual(["Ici", "Ailleurs"]);
    expect(m.text(m.rows()[1])).toBe("build Hors génération");
    m.slashView.asking = true;
    await nextTick();
    expect(m.text(m.rows()[0])).toBe("Arrêter « pytest » ? Entrée pour confirmer");
  });

  it("draws a long list as it is reached, by the scroll or by the arrows", async () => {
    const m = slashMenu({
      rows: Array.from({ length: 200 }, (_, i) => ({ key: String(i), title: `s${i}` })),
    });
    expect(m.list().getAttribute("aria-label")).toBe("Commandes, 200 suggestions");
    expect(m.rows()).toHaveLength(40);
    Object.defineProperty(m.list(), "clientHeight", { value: 320 });
    m.list().scrollTop = 960;
    m.list().dispatchEvent(new Event("scroll"));
    await nextTick();
    expect(m.rows()).toHaveLength(80);
    m.slashView.index = 199;
    await nextTick();
    expect(m.rows()).toHaveLength(200);
    expect(m.rows()[199]?.getAttribute("aria-selected")).toBe("true");
  });

  it("stops during a stream, and cannot send without a text or an attachment", async () => {
    const comp = state<Record<string, unknown>>({
      isStreaming: true,
      inputMessage: "",
      attachedFiles: [],
      noEngineAllowed: false,
    });
    const host = mount(SendButtons, [[COMPOSER_DOMAIN_KEY as InjectionKey<object>, comp]]);
    expect(host.querySelector('button[title="Arrêter la génération"]')).not.toBeNull();
    comp.isStreaming = false;
    await nextTick();
    const send = host.querySelector('button[aria-label="Envoyer le message"]') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    comp.inputMessage = "Bonjour";
    await nextTick();
    expect(send.disabled).toBe(false);
  });

  it("sends once for a double click: the second one does not answer the question of the first", () => {
    const sendMessage = vi.fn();
    const comp = state<Record<string, unknown>>({
      inputMessage: "/jobs stop all",
      isStreaming: false,
      noEngineAllowed: false,
      attachedFiles: [],
      sendMessage,
    });
    const host = mount(SendButtons, [[COMPOSER_DOMAIN_KEY as InjectionKey<object>, comp]]);
    for (const detail of [1, 2])
      host.querySelector("[data-send]")?.dispatchEvent(new MouseEvent("click", { detail, bubbles: true }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
