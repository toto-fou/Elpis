// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/closed-panels.test.ts — closed panels out of reach of the Tab key (MCP panel not rendered, editor inert), active once open; MCP panel: categories, their tools, desktop machine. */
import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import EditorPage from "../../src/components/editor/EditorPage.vue";
import McpPanel from "../../src/components/settings/McpPanel.vue";
import { EDITOR_KEY } from "../../src/features/editor/domain";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { demonter, etat, monter } from "../chat/page/montage";

vi.mock("../../src/components/editor/EditorToolbar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/EditorBanners.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/EditorExplorer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/EditorArea.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/TerminalPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/StatusBar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/QuickOpen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/TabMenu.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/editor/ShortcutsHelp.vue", () => ({ default: { render: () => null } }));

afterEach(demonter);

describe("closed panels", () => {
  it("MCP panel: not rendered while closed, shown once open", async () => {
    const domain = etat({
      settings: { enable_mcp: true },
      showMcpPanel: false,
      mcpUserCategories: [],
      manifestServers: [],
      pinnedServers: [],
    });
    const host = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, domain]]);
    const panel = host.querySelector(".elpis-slide-panel") as HTMLElement;
    expect(panel.style.display).toBe("none");
    domain["showMcpPanel"] = true;
    await nextTick();
    expect(panel.style.display).not.toBe("none");
  });

  it("editor: inert while closed, active once open", async () => {
    const editor = etat({
      showEditor: false,
      settings: { enable_editor: true, editor_ratio: 50 },
      editorFullscreen: false,
      editorUi: "skin",
      showExplorer: false,
      activeTabPath: "",
      tabCtxMenu: { open: false, x: 0, y: 0, path: "" },
    });
    const host = monter(EditorPage, [[EDITOR_KEY, editor]]);
    const root = host.querySelector("[data-editor-root]") as HTMLElement;
    expect(root.hasAttribute("inert")).toBe(true);
    editor["showEditor"] = true;
    await nextTick();
    expect(root.hasAttribute("inert")).toBe(false);
  });
});

describe("MCP panel: categories", () => {
  it("the name and the switch turn a category on, whose tile keeps its color; the AX map comes with the browser", async () => {
    const localTools: Record<string, boolean> = { browser: false, fs: false };
    const domain = etat({
      settings: { enable_mcp: true },
      showMcpPanel: true,
      mcpUserCategories: [
        { name: "browser", label: "Navigateur", tools: [] },
        { name: "fs", label: "Fichiers", color: "orange", tools: [] },
      ],
      manifestServers: [],
      pinnedServers: [],
      localTools,
      openToolCats: {},
    });
    const host = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, domain]]);
    const switches = [...host.querySelectorAll<HTMLInputElement>('[role="switch"]')];
    const axMaps = (): number =>
      host.querySelectorAll('button[title="Voir la cartographie AX Memory"]').length;
    expect(switches.map((s) => s.getAttribute("aria-label"))).toEqual(["Navigateur", "Fichiers"]);
    expect(axMaps()).toBe(0);
    expect(host.querySelectorAll(".elpis-panel-tile.text-orange-600")).toHaveLength(1);
    host.querySelector<HTMLElement>(`label[for="${switches[0]!.id}"]`)!.click();
    await nextTick();
    expect([localTools, axMaps()]).toEqual([{ browser: true, fs: false }, 1]);
    switches[1]!.click();
    await nextTick();
    expect([localTools, axMaps()]).toEqual([{ browser: true, fs: true }, 1]);
  });

  it("a box for all the tools and one for each send the tools to keep; the row counts them", async () => {
    const domain = etat({
      settings: { enable_mcp: true },
      showMcpPanel: true,
      mcpUserCategories: [{ name: "fs", label: "Fichiers", tools: [{ name: "read" }, { name: "write" }] }],
      manifestServers: [],
      pinnedServers: [],
      localTools: { fs: true },
      openToolCats: { fs: true },
      kept: ["read"],
      activeTools: () => domain["kept"],
      setActiveTools: (_cat: unknown, names: string[]) => void (domain["kept"] = names),
    });
    const host = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, domain]]);
    const boxes = [...host.querySelectorAll<HTMLInputElement>('[role="group"] input')];
    const state = (): unknown[] => [
      boxes.map((b) => (b.indeterminate ? "some" : b.checked)),
      host.querySelector("[aria-expanded]")?.textContent?.trim(),
    ];
    expect(state()).toEqual([["some", true, false], "1/2"]);
    for (const [box, kept, shown] of [
      [2, ["read", "write"], [[true, true, true], ""]],
      [1, ["write"], [["some", false, true], "1/2"]],
      [0, ["read", "write"], [[true, true, true], ""]],
      [0, [], [[false, false, false], "0/2"]],
    ] as const) {
      boxes[box]!.click();
      await nextTick();
      expect([domain["kept"], state()]).toEqual([kept, shown]);
    }
  });
});

describe("MCP panel: desktop machine", () => {
  it("loads the machines on focus and sends the one chosen", async () => {
    const calls: string[] = [];
    const domain = etat({
      settings: { enable_mcp: true },
      showMcpPanel: true,
      mcpUserCategories: [{ name: "desktop", label: "Bureau", tools: [] }],
      manifestServers: [],
      pinnedServers: [],
      localTools: { desktop: true },
      openToolCats: {},
      desktopTargets: [{ name: "vm1", os: "windows", default: true }],
      desktopActiveTarget: "",
      ensureDesktopTargets: () => void calls.push("ensure"),
      setDesktopActiveTarget: (name: string) => void calls.push(`set ${name}`),
    });
    const host = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, domain]]);
    const select = host.querySelector("select") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual(["(défaut)", "vm1 (windows)"]);
    select.dispatchEvent(new FocusEvent("focus"));
    select.value = "vm1";
    select.dispatchEvent(new Event("change"));
    await nextTick();
    expect(domain["desktopActiveTarget"]).toBe("vm1");
    expect(calls).toEqual(["ensure", "set vm1"]);
  });
});
