// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-app-views.test.ts — the other views of the real chat page in en-XA: settings, projects, studio, editor, templates. */
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/components/root/App.vue";
import type * as CropDom from "../../src/features/common/crop-dom";
import { decodedImage } from "../studio/editor/fixtures";
import { image, readyStatus } from "../studio/fixtures";
import { DATA } from "./fake-server";
import type { Answers } from "./fake-server";
import { closeRoot, mountRoot, settle } from "./fake-root";
import type { Root } from "./fake-root";
import type * as Loader from "../../src/features/editor/loader";
import { APP_DATA, explore } from "./pseudo";

vi.mock("../../src/features/common/crop-dom", async (original) => ({
  ...(await original<typeof CropDom>()),
  decodeImage: (file: Blob) => decodedImage(file),
}));

// Monaco needs a real browser: the editor stays on its loading state.
vi.mock("../../src/features/editor/loader", async (original) => ({
  ...(await original<typeof Loader>()),
  loadMonaco: () => new Promise(() => {}),
}));

let page: Root | null = null;
afterEach(async () => {
  await closeRoot(page);
  page = null;
});

const SECTIONS = [
  ...["profile", "usage", "appearance", "theme", "editeur", "mascotte", "language", "chat", "conversation"],
  ...[
    "affichage",
    "voix",
    "features",
    "modules",
    "images",
    "ai_models",
    "prompts",
    "skills",
    "global",
    "perso",
  ],
  ...["memory", "compaction", "connections", "connectors", "sandbox", "secrets", "models"],
];

async function views(
  items: number,
  open: ((r: Root["root"]) => unknown)[],
  failing = false,
  answers: Answers = {},
  rounds = 2,
): Promise<string[]> {
  page = await mountRoot(App, { items, flag: true }, answers, failing);
  const found = new Set<string>();
  const seen = new Set<string>();
  for (const step of open) {
    // Not awaited: opening a file waits for Monaco, which never comes.
    void step(page.root);
    await settle();
    await explore(APP_DATA, settle, found, rounds, seen);
  }
  return [...found];
}

describe("pseudo-language, views of the chat page", () => {
  for (const [name, items, failing] of [
    ["full", 1, false],
    ["empty", 0, false],
    ["failing", 0, true],
  ] as const) {
    it(`settings, ${name} server`, async () => {
      const open = SECTIONS.map((id) => (r: Root["root"]) => r.openSettingsTab(id));
      expect(await views(items, open, failing)).toEqual([]);
    }, 60000);

    it(`projects, ${name} server`, async () => {
      const open = [(r: Root["root"]) => r.openProjectsPage(), (r: Root["root"]) => r.openProjectsPage(1)];
      expect(await views(items, open, failing)).toEqual([]);
    }, 60000);

    it(`studio, ${name} server`, async () => {
      const open = [
        (r: Root["root"]) => r.openStudio(),
        (r: Root["root"]) => r.openStudioEditor(image("a", { prompt: DATA })),
      ];
      expect(await views(items, open, failing)).toEqual([]);
    }, 60000);

    it(`editor, templates and dialogs, ${name} server`, async () => {
      const open = [
        (r: Root["root"]) => (r.showEditor = true),
        (r: Root["root"]) => (r.showExplorer = true),
        (r: Root["root"]) => r.openFile(`${DATA}.xlsx`),
        (r: Root["root"]) => r.openFile(`${DATA}.md`),
        (r: Root["root"]) => r.openTemplate({ id: 1, title: DATA, content: `{{${DATA}}}` }),
        (r: Root["root"]) => r.openRoutinesPage(),
      ];
      expect(await views(items, open, failing)).toEqual([]);
    }, 60000);
  }

  // These tests read without clicking around: a click elsewhere would close what a step opened.
  const click = (selector: string) => () => document.querySelector<HTMLElement>(selector)?.click();
  const type = (selector: string, value: string) => () => {
    const field = document.querySelector<HTMLTextAreaElement>(selector);
    if (!field) return;
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new Event("input"));
  };

  it("template form: variable menu, variable settings and mistakes", async () => {
    const open = [
      (r: Root["root"]) => r.openSettingsTab("prompts"),
      (r: Root["root"]) => (r.promptsView = "templates"),
      click("[data-template-new]"),
      type("[data-template-content]", "{{"),
      type("[data-template-content]", `{{${DATA}}} {{`),
      click("[data-variable]"),
      click("[data-template-save]"),
    ];
    expect(await views(1, open, false, {}, 0)).toEqual([]);
  });

  it("project dialog: memory and folder", async () => {
    const open = [
      (r: Root["root"]) => r.openProjectsPage(1),
      click('[data-project-tab="memory"]'),
      click('[data-project-tab="folder"]'),
    ];
    expect(await views(1, open, false, {}, 0)).toEqual([]);
  });

  it("agents page and its panels", async () => {
    expect(await views(1, [(r: Root["root"]) => r.openAgentsPage()])).toEqual([]);
  });

  it("studio with a ready engine: creation, tile menu and editor tools", async () => {
    const open = [
      (r: Root["root"]) => r.openStudio(),
      (r: Root["root"]) => r.openStudioEditor(image("a", { prompt: DATA }), "instruction"),
    ];
    expect(await views(1, open, false, { "GET /api/image/status": readyStatus() })).toEqual([]);
  });
});
