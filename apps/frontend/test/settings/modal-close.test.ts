// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/modal-close.test.ts — one way to close a window: the header cross (Settings, MCP servers), no « Close » button at the bottom; the Settings status sits in the header. */
import { createApp, h, nextTick } from "vue";
import type { App, Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import McpManagerModal from "../../src/components/settings/McpManagerModal.vue";
import SettingsModal from "../../src/components/settings/SettingsModal.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { appels as calls, etat as fakeDomain } from "../chat/page/montage";

vi.mock("../../src/components/skills/SkillsTab.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ render: () => render("div") }) };
});

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  calls.length = 0;
  document.body.innerHTML = "";
});

function mount(component: Component, domain: object): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(component) });
  app.config.warnHandler = () => {};
  app.provide(SETTINGS_DOMAIN_KEY, domain as never);
  app.mount(host);
  return host;
}

const closeButtons = (host: HTMLElement): HTMLElement[] =>
  [...host.querySelectorAll<HTMLElement>("button")].filter((b) =>
    /^Fermer$/.test((b.textContent ?? "").trim()),
  );

describe("Settings", () => {
  it("the cross alone, a status in the header when there is something to say", async () => {
    const domain = fakeDomain<Record<string, unknown>>({
      showSettingsModal: true,
      settingsTab: "none",
      settingsDirty: false,
      memoryDirty: false,
      settings: {},
      user: { username: "alice", is_admin: false },
      features: {},
      avatarToCrop: null,
    });
    const host = mount(SettingsModal, domain);
    const dialog = document.querySelector('[role="dialog"][aria-label="Paramètres"]') as HTMLElement;
    expect(closeButtons(dialog)).toEqual([]);
    const cross = dialog.querySelector('button[aria-label="Fermer les paramètres"]') as HTMLButtonElement;
    expect(cross.title).toBe("Fermer");
    const status = dialog.querySelector('[role="status"][data-etat-parametres]') as HTMLElement;
    expect(status.textContent?.trim()).toBe("");
    expect(status.parentElement?.contains(cross)).toBe(true);
    domain["settingsDirty"] = true;
    await nextTick();
    expect(status.textContent?.trim()).toBe("Modifications non enregistrées");
    cross.click();
    expect(calls.map((c) => c[0])).toContain("closeSettings");
    expect(host).toBeTruthy();
  });
});

describe("MCP servers", () => {
  it("the cross alone, no Close button at the bottom", () => {
    const domain = fakeDomain<Record<string, unknown>>({
      showMcpManagerModal: true,
      settings: { mcp_servers: [] },
      user: { username: "alice", role: "user" },
      sharedMcpServers: [],
      mcpPersonalList: [],
      mcpSharedList: [],
      pinnedServers: [],
      mcpSearch: "",
      mcpSel: null,
      mcpForm: null,
      mcpTests: {},
    });
    mount(McpManagerModal, domain);
    const dialog = document.querySelector('[role="dialog"][aria-labelledby="mcp-titre"]') as HTMLElement;
    expect(dialog.querySelector("#mcp-titre")?.textContent?.trim()).toBe("Serveurs MCP");
    expect(closeButtons(dialog)).toEqual([]);
    const cross = dialog.querySelector('button[aria-label="Fermer"]') as HTMLButtonElement;
    expect(cross.title).toBe("Fermer");
    cross.click();
    expect(calls.map((c) => c[0])).toContain("closeMcpManager");
  });
});
