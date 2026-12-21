// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/git-panel.test.ts — Git panel of a repo stopped in an operation: its title, what can be continued or aborted, the choice made for each file. */
import { afterEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";

import GitPanel from "../../src/components/editor/GitPanel.vue";
import { EDITOR_KEY } from "../../src/features/editor/domain";
import { installI18n } from "../../src/platform/i18n";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

/** The panel on a repo in the given state, and the calls its buttons make. */
async function panel(status: object, more: object = {}) {
  const calls: unknown[][] = [];
  const state: Record<string, unknown> = reactive({
    explorerTab: "git",
    gitRepos: [{ path: "p", name: "p", branch: "main" }],
    gitCurrentRepo: "p",
    gitBranches: { local: ["main"], remote: [], current: "main" },
    gitStatus: {
      is_repo: true,
      branch: "main",
      ahead: 0,
      behind: 0,
      staged: [],
      modified: [],
      untracked: [],
      conflicted: [],
      operation: null,
      remote_url: "",
      ...status,
    },
    gitCommitMsg: "",
    gitCommitSuggesting: false,
    gitLoading: false,
    gitSectionOpen: { changes: true, tree: false, log: false, creds: false },
    gitTree: [],
    gitLog: [],
    gitDiffData: null,
    gitCredUser: "",
    gitCredToken: "",
    gitCredOrigin: "https://forge.lan",
    gitError: "",
    showGitRepoMenu: false,
    showGitBranchMenu: false,
    showGitMoreMenu: false,
    ...more,
  });
  const ed = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key.startsWith("__v") || key === "then") return undefined;
      return (...args: unknown[]) => void calls.push([key, ...args]);
    },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(GitPanel) });
  installI18n(app);
  app.provide(EDITOR_KEY, ed as never);
  app.mount(host);
  await nextTick();
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  return { host, calls, button };
}

const conflicted = [{ path: "a/f.txt", status: "UU" }];

describe("Git panel of a repo stopped in an operation", () => {
  it("files in conflict: the choice per file, continuing waits for them", async () => {
    const { host, calls, button } = await panel({ operation: "rebase", conflicted });
    expect(host.textContent).toContain("Rebase en cours");
    expect(button("Continuer")?.disabled).toBe(true);
    expect(button("Abandonner")?.disabled).toBe(false);
    button("Garder")?.click();
    button("Prendre")?.click();
    host.querySelector<HTMLButtonElement>('button[title^="Marquer résolu"]')?.click();
    expect(calls).toEqual([
      ["gitMergeResolve", "current", ["a/f.txt"]],
      ["gitMergeResolve", "incoming", ["a/f.txt"]],
      ["gitStage", ["a/f.txt"]],
    ]);
  });

  it("nothing left in conflict: continued or aborted", async () => {
    const { host, calls, button } = await panel({ operation: "merge" });
    expect(host.textContent).toContain("Merge en cours");
    button("Continuer")?.click();
    button("Abandonner")?.click();
    expect(calls).toEqual([["gitContinue"], ["gitAbort"]]);
  });

  it("a stash has nothing to continue", async () => {
    const { host, button } = await panel({ operation: "stash", conflicted });
    expect(host.textContent).toContain("Stash en conflit");
    expect([button("Continuer"), button("Abandonner")?.disabled]).toEqual([undefined, false]);
  });

  it("conflicts of another origin: resolved one by one, never aborted", async () => {
    const { host, button } = await panel({ conflicted });
    expect(host.textContent).toContain("En conflit");
    expect([button("Continuer"), button("Abandonner")]).toEqual([undefined, undefined]);
    expect(button("Garder")).toBeDefined();
  });

  it("nothing in progress: no section", async () => {
    const { host, button } = await panel({});
    expect(host.textContent).toContain("Aucune modification");
    expect([button("Abandonner"), button("Garder")]).toEqual([undefined, undefined]);
  });
});

it("branch menu: a remote branch keeps its full name, and is followed", async () => {
  const gitBranches = { current: "main", local: ["main", "dev"], remote: ["origin/feat/x", "up/main"] };
  const { calls, button } = await panel({}, { showGitBranchMenu: true, gitBranches });
  button("dev")?.click();
  button("up/main")?.click();
  expect(calls).toEqual([
    ["gitCheckout", "dev"],
    ["gitCheckout", "up/main", { track: true }],
  ]);
});

it("a nested repository is listed under its name, and a list cut short is said", async () => {
  const { host } = await panel({ untracked: [{ path: "libs/nested/" }], truncated: true });
  expect(host.textContent).toContain("nested");
  expect(host.textContent).toContain("Trop de changements");
});
