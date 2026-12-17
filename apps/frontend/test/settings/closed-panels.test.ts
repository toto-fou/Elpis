// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/volets-fermes.test.ts — volets repliés hors de portée du Tab : MCP du composeur retiré du rendu, éditeur inerte ; rendus actifs à l'ouverture. */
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

describe("volets repliés", () => {
  it("volet MCP : hors du rendu fermé, affiché ouvert", async () => {
    const rg = etat({
      settings: { enable_mcp: true },
      showMcpPanel: false,
      mcpUserCategories: [],
      manifestServers: [],
      pinnedServers: [],
    });
    const hote = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, rg]]);
    const volet = hote.querySelector(".elpis-slide-panel") as HTMLElement;
    expect(volet.style.display).toBe("none");
    rg["showMcpPanel"] = true;
    await nextTick();
    expect(volet.style.display).not.toBe("none");
  });

  it("éditeur : inerte fermé, actif ouvert", async () => {
    const ed = etat({
      showEditor: false,
      settings: { enable_editor: true, editor_ratio: 50 },
      editorFullscreen: false,
      editorUi: "skin",
      showExplorer: false,
      activeTabPath: "",
      tabCtxMenu: { open: false, x: 0, y: 0, path: "" },
    });
    const hote = monter(EditorPage, [[EDITOR_KEY, ed]]);
    const racine = hote.querySelector("[data-editor-root]") as HTMLElement;
    expect(racine.hasAttribute("inert")).toBe(true);
    ed["showEditor"] = true;
    await nextTick();
    expect(racine.hasAttribute("inert")).toBe(false);
  });
});

describe("volet MCP : lignes de catégorie", () => {
  it("navigateur : ligne sans label, libellé qui bascule, bouton AX ; autres : ligne label", async () => {
    const rg = etat({
      settings: { enable_mcp: true },
      showMcpPanel: true,
      mcpUserCategories: [
        { name: "browser", label: "Navigateur", tools: [] },
        { name: "fs", label: "Fichiers", tools: [] },
      ],
      manifestServers: [],
      pinnedServers: [],
      localTools: { browser: false, fs: false },
      openToolCats: {},
    });
    const hote = monter(McpPanel, [[SETTINGS_DOMAIN_KEY, rg]]);
    const lignes = [...hote.querySelectorAll(".space-y-1\\.5 > *")] as HTMLElement[];
    expect(lignes.map((l) => l.tagName)).toEqual(["DIV", "LABEL"]);
    (lignes[0]?.querySelector(".flex-1") as HTMLElement).click();
    await nextTick();
    expect((rg["localTools"] as Record<string, boolean>)["browser"]).toBe(true);
    expect(hote.querySelectorAll('button[title="Voir la cartographie AX Memory"]')).toHaveLength(1);
    (lignes[1]?.querySelector(".flex-1") as HTMLElement).click();
    await nextTick();
    expect((rg["localTools"] as Record<string, boolean>)["fs"]).toBe(true);
    expect(hote.querySelectorAll('button[title="Voir la cartographie AX Memory"]')).toHaveLength(1);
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
