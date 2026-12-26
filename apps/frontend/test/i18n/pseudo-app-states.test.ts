// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-app-states.test.ts — states of the real pages that a plain visit does not reach, and the few widgets mounted alone, in en-XA. */
import { defineComponent, h } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ProviderRightsSection from "../../src/components/admin/ProviderRightsSection.vue";
import TestSteps from "../../src/components/admin/TestSteps.vue";
import McpStatus from "../../src/components/settings/McpStatus.vue";
import StudioRunning from "../../src/components/studio/StudioRunning.vue";
import ZoneLayer from "../../src/components/studio/editor/ZoneLayer.vue";
import ContextGauge from "../../src/components/chat/page/ContextGauge.vue";
import OfficeGrid from "../../src/components/editor/OfficeGrid.vue";
import TreeItem from "../../src/components/editor/TreeItem.vue";
import { installConsolePage } from "../../src/app/page";
import AppConsole from "../../src/components/root/AppConsole.vue";
import App from "../../src/components/root/App.vue";
import { provideImageEditor } from "../../src/features/studio/editor/domain";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { STUDIO_KEY } from "../../src/features/studio/domain";
import { CONTEXT_DISPLAYS } from "../../src/features/settings/chat-display";
import { changeLanguage } from "../../src/platform/i18n";
import { demonter, etat, monter } from "../chat/page/montage";
import { decodedImage } from "../studio/editor/fixtures";
import { image, readyStatus } from "../studio/fixtures";
import { DATA } from "./fake-server";
import { closeRoot, mountRoot, settle } from "./fake-root";
import type { Root } from "./fake-root";
import type * as CropDom from "../../src/features/common/crop-dom";
import type * as Loader from "../../src/features/editor/loader";
import { APP_DATA, explore, unmarked } from "./pseudo";

// Monaco needs a real browser: the editor stays on its loading state.
vi.mock("../../src/features/editor/loader", async (original) => ({
  ...(await original<typeof Loader>()),
  loadMonaco: () => new Promise(() => {}),
}));

vi.mock("../../src/features/common/crop-dom", async (original) => ({
  ...(await original<typeof CropDom>()),
  decodeImage: (file: Blob) => decodedImage(file),
}));

let page: Root | null = null;
beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  if (page) await closeRoot(page);
  page = null;
  demonter();
});

/** Unmarked texts after each step, read without clicking around: a click elsewhere would close what the step opened. */
async function states(steps: (() => unknown)[], rounds = 0): Promise<string[]> {
  const found = new Set<string>();
  for (const step of steps) {
    void step();
    await settle();
    await explore([...APP_DATA, "Prompt "], settle, found, rounds);
  }
  return [...found];
}

const rightClick = (selector: string) => () =>
  document.querySelector(selector)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

describe("pseudo-language, console states", () => {
  beforeEach(() => installConsolePage());
  it("sign-in provider drawer, its steps and its trials", async () => {
    page = await mountRoot(AppConsole, { items: 1, flag: true });
    const { root } = page;
    const steps = ["ok", "warn", "fail"].map((level) => ({ id: DATA, level, label: DATA, detail: DATA }));
    const found = await states(
      [
        () => root.goAdminPage("oidc"),
        () => root.authNew(),
        () => {
          root.authCheck = { ok: false, steps };
          root.authTrialSteps = steps;
        },
      ],
      2,
    );
    expect(found).toEqual([]);
  });

  it("network profiles and the model rights of a group", async () => {
    page = await mountRoot(AppConsole, { items: 1, flag: true });
    const { root } = page;
    const found = await states(
      [() => root.goAdminPage("sandbox-network"), () => root.goAdminPage("groups")],
      2,
    );
    expect(found).toEqual([]);
  });
});

describe("pseudo-language, chat states", () => {
  it("project menu, studio tile menu, running creation and retouch tools", async () => {
    page = await mountRoot(App, { items: 1, flag: true }, { "GET /api/image/status": readyStatus() });
    const { root } = page;
    const found = await states([
      () => root.openProjectsPage(),
      rightClick("[data-project-card]"),
      () => root.openContextMenu(new MouseEvent("contextmenu"), "project", { id: 1 }),
      () => root.openStudio(),
      () => root.openContextMenu(new MouseEvent("contextmenu"), "image", { id: DATA }),
      () => root.openStudioEditor(image("a"), "adjust"),
      () => root.openStudioEditor(image("b"), "zone"),
      () => root.openStudioEditor(image("c"), "crop"),
    ]);
    expect(found).toEqual([]);
  });

  it("MCP server test result", async () => {
    page = await mountRoot(App, { items: 1, flag: true });
    const { root } = page;
    const found = await states([() => root.openMcpManager()], 2);
    expect(found).toEqual([]);
  }, 30000);

  it("context gauge, spreadsheet grid and file tree row", async () => {
    for (const shape of CONTEXT_DISPLAYS.slice(1)) {
      const props = { context: { pct: 93, part: 0.93, title: DATA }, shape };
      const host = monter(ContextGauge, [], { props });
      await settle();
      expect(unmarked(host, [DATA, "%"])).toEqual([]);
      demonter();
    }
    const sheets = [{ name: DATA, rows: 1, cols: 1, merges: [] }];
    const grid = monter(OfficeGrid, [], {
      props: { docKey: DATA, sheets, fetchChunk: () => Promise.reject(new Error(DATA)) },
    });
    await settle();
    expect(unmarked(grid, [DATA, "A"])).toEqual([]);
    demonter();
    const item = { name: DATA, path: DATA, type: "folder", children: [] };
    const row = monter(TreeItem, [], { props: { item } });
    await settle();
    expect(unmarked(row, [DATA])).toEqual([]);
  });

  it("provider rights, trial steps, server test state and running creation", async () => {
    page = await mountRoot(AppConsole, { items: 1, flag: true });
    const { root } = page;
    root.goAdminPage("oidc");
    await settle();
    root.authNew();
    await settle();
    root.authForm.roles_enabled = true;
    const rights = monter(ProviderRightsSection, [[ADMIN_KEY as InjectionKey<object>, root]]);
    await settle();
    expect(unmarked(rights, APP_DATA)).toEqual([]);
    demonter();
    const steps = ["ok", "warn", "fail"].map((level) => ({ id: DATA, level, label: DATA, detail: DATA }));
    const trial = monter(TestSteps, [], { props: { steps } });
    expect(unmarked(trial, APP_DATA)).toEqual([]);
    demonter();
    for (const test of [{ ok: null }, { ok: true, names: [DATA] }, { ok: false, names: [], error: DATA }]) {
      const settings = { mcpTests: { [DATA]: test } };
      const state = monter(McpStatus, [[SETTINGS_DOMAIN_KEY as InjectionKey<object>, settings]], {
        props: { id: DATA, long: true },
      });
      expect(unmarked(state, APP_DATA)).toEqual([]);
      demonter();
    }
    const creation = { kind: "image", size: null, elapsed: 3, phase: { phase: "running", percent: 40 } };
    const studio = etat({});
    const running = monter(StudioRunning, [[STUDIO_KEY as InjectionKey<object>, studio]], {
      props: { creation },
    });
    expect(unmarked(running, APP_DATA)).toEqual([]);
  });

  it("zone painted over the image", async () => {
    const editor = etat<Parameters<typeof provideImageEditor>[0]>({
      canEdit: true,
      size: { width: 40, height: 20 },
      zone: null,
      zoneMode: "rect",
    });
    const parent = defineComponent({
      setup() {
        provideImageEditor(editor);
        return () => h(ZoneLayer, { pixels: { width: 40, height: 20 } });
      },
    });
    const host = monter(parent, []);
    await settle();
    expect(unmarked(host, APP_DATA)).toEqual([]);
  });
});
