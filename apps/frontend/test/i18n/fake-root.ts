// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/fake-root.ts — mounts a real page root (chat or console) in en-XA on the fake backend. */
import { createApp } from "vue";
import type { App, Component } from "vue";
import { vi } from "vitest";

import { changeLanguage, installI18n } from "../../src/platform/i18n";
import { vider } from "../aides";
import { DATA, fakeServer } from "./fake-server";
import type { Answers, Fill } from "./fake-server";

export async function settle(): Promise<void> {
  await vider();
  await vi.dynamicImportSettled();
  for (let i = 0; i < 2; i++) await vider();
}

const ADMIN = { logged_in: true, id: 1, username: DATA, is_admin: true, role: "admin", avatar: null };

/** What the tests drive on a mounted root; the domain itself holds much more. */
export interface RootDomain {
  messages: Record<string, unknown>[];
  settings: Record<string, unknown>;
  currentChatId: string | null;
  promptsView: string;
  showEditor: boolean;
  showExplorer: boolean;
  adminTab: string;
  askUserPanel: unknown;
  authForm: { roles_enabled: boolean };
  authCheck: unknown;
  authTrialSteps: unknown[];
  goAdminPage(id: string): unknown;
  goAdminTab(id: string): unknown;
  authNew(): unknown;
  openSettingsTab(id: string): unknown;
  openProjectsPage(id?: number): unknown;
  openStudio(): unknown;
  openStudioEditor(image: unknown, tool?: string): unknown;
  openFile(path: string): unknown;
  openTemplate(template: unknown): unknown;
  openRoutinesPage(): unknown;
  openAgentsPage(): unknown;
  openMcpManager(): unknown;
  openContextMenu(event: Event, type: string, item: unknown): unknown;
}

export interface Root {
  app: App;
  root: RootDomain;
  errors: string[];
}

/** happy-dom draws nothing: every 2D context call is accepted and returns itself. */
export function stubCanvas(): void {
  const context: unknown = new Proxy(function () {}, {
    get: (_, key) =>
      key === "data" ? new Uint8ClampedArray(4) : key === Symbol.toPrimitive ? () => 0 : context,
    apply: () => context,
    set: () => true,
  });
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
}

/** Mounts the root signed in; `errors` receives what Vue reports while the page is used. */
export async function mountRoot(
  component: Component,
  fill: Fill,
  answers: Answers = {},
  failing = false,
): Promise<Root> {
  class Silent extends EventTarget {
    close(): void {}
  }
  globalThis.EventSource = Silent as unknown as typeof EventSource;
  // happy-dom rejects the promise of a cancelled animation, which the slides of the panels do not await there.
  globalThis.Animation.prototype.cancel = () => {};
  stubCanvas();
  answers = { "GET /api/me-lite": ADMIN, ...answers };
  fakeServer(fill, answers);
  await changeLanguage("en-XA");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const app = createApp(component);
  installI18n(app);
  const errors: string[] = [];
  app.config.errorHandler = (e) => errors.push(String(e));
  app.config.warnHandler = () => {};
  app.mount(host);
  await settle();
  await changeLanguage("en-XA");
  await settle();
  // The server starts failing once the page is up: what boot says would be in the instance language.
  if (failing) fakeServer(fill, answers, true);
  const instance = app._instance as unknown as { setupState: { r: RootDomain } };
  const root = instance.setupState.r;
  // Texts set once when a screen is built (the welcome canvas) were built before the switch: build the welcome again.
  root.messages = [{ role: "user", content: "zzdata" }];
  await settle();
  root.messages = [];
  await settle();
  return { app, root, errors };
}

/** Unmounts after the pending work, so that nothing runs once the environment is gone. */
export async function closeRoot(page: Root | null): Promise<void> {
  await settle();
  page?.app.unmount();
  document.body.innerHTML = "";
}
