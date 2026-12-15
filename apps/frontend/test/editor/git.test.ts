// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/git.test.ts — Git de l'éditeur : réponse périmée d'un autre dépôt, authentification du push, onglets rechargés, diff d'un commit écrit par opérations d'édition. */
import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { replaceContent } from "../../src/features/editor/model-writing";
import type { Tab } from "../../src/features/editor/files";
import { setupEditorGit } from "../../src/features/editor/git";
import type { GitCallbacks } from "../../src/features/editor/git";
import { FakeModel } from "./fake-model";
import { clientSurFetch } from "../aides";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function mount(
  respond: (url: string, init?: RequestInit) => Promise<Response | null>,
  callbacks: GitCallbacks = {},
) {
  const toasts: string[] = [];
  const openTabs = ref<Tab[]>([]);
  const models: Record<string, FakeModel | undefined> = {};
  const originalFileContent: Record<string, string | undefined> = {};
  const readOnlyTabs = ref(new Set<string>());
  const api = setupEditorGit(
    { openTabs, models, originalFileContent, readOnlyTabs },
    {
      showToast: (m) => toasts.push(m),
      http: clientSurFetch(respond),
      openPrompt: () => Promise.resolve(""),
      openConfirm: () => Promise.resolve(true),
    },
    callbacks,
  );
  return { api, toasts, openTabs, models, originalFileContent, readOnlyTabs };
}

describe("Git de l'éditeur", () => {
  it("le statut d'un dépôt quitté pendant la requête est jeté", async () => {
    let release: (r: Response) => void = () => undefined;
    const v = mount((url) =>
      url.includes("repo=a")
        ? new Promise<Response>((r) => {
            release = r;
          })
        : Promise.resolve(
            json({
              is_repo: true,
              repo: "b",
              branch: "b",
              ahead: 0,
              behind: 0,
              remote_url: "",
              staged: [],
              modified: [],
              untracked: [],
              conflicted: [],
              truncated: false,
            }),
          ),
    );
    v.api.gitCurrentRepo.value = "a";
    const slow = v.api.gitRefresh();
    v.api.gitCurrentRepo.value = "b";
    await v.api.gitRefresh();
    release(
      json({
        is_repo: true,
        repo: "a",
        branch: "a",
        ahead: 0,
        behind: 0,
        remote_url: "",
        staged: [],
        modified: [],
        untracked: [],
        conflicted: [],
        truncated: false,
      }),
    );
    await slow;
    expect(v.api.gitStatus.value?.["branch"]).toBe("b");
  });

  it("push refusé pour authentification : fenêtre d'identifiants ; 409 du relais : simple erreur", async () => {
    let status = 400;
    const v = mount((url) =>
      Promise.resolve(url.includes("push") ? json({ detail: "Authentication failed" }, status) : json({})),
    );
    await v.api.gitPush(true);
    expect(v.api.showGitPushAuth.value).toBe(true);
    expect(v.toasts).toContain("Authentification requise");
    v.api.showGitPushAuth.value = false;
    status = 409;
    await v.api.gitPush();
    expect(v.api.showGitPushAuth.value).toBe(false);
    expect(v.toasts).toContain("Authentication failed");
    expect(v.api.gitLoading.value).toBe(false);
    // Ce que git dit vraiment dans le bac (il ne peut pas demander d'identifiants) ouvre aussi la fenêtre ; une sortie de progression avec « 403 » non.
    const sandbox = mount((url) =>
      Promise.resolve(
        url.includes("push")
          ? json({ detail: "fatal: could not read Username for 'https://h': terminal prompts disabled" }, 400)
          : json({}),
      ),
    );
    await sandbox.api.gitPush();
    expect(sandbox.api.showGitPushAuth.value).toBe(true);
    const progression = mount((url) =>
      Promise.resolve(
        url.includes("push")
          ? json({ detail: "remote: Counting objects: 403, done.\nerror: failed to push some refs" }, 400)
          : json({}),
      ),
    );
    await progression.api.gitPush();
    expect(progression.api.showGitPushAuth.value).toBe(false);
  });

  it("onglets du dépôt rechargés après un pull, onglets modifiés gardés puis vérifiés", async () => {
    const reread: string[] = [];
    let checked = 0;
    const v = mount(() => Promise.resolve(json({})), {
      _tabIsDirty: (p) => p === "d/b.py",
      reloadTab: (p) => {
        reread.push(p);
        return Promise.resolve(true);
      },
      checkDisk: () => checked++,
    });
    v.openTabs.value = [
      { path: "d/a.py", name: "a.py" },
      { path: "d/b.py", name: "b.py" },
      { path: "autre/c.py", name: "c.py" },
    ];
    v.api.gitCurrentRepo.value = "d";
    await v.api.gitPull();
    expect(reread).toEqual(["d/a.py"]);
    expect(checked).toBe(1);
    expect(v.toasts).toContain("Pull réussi");
  });

  it("diff d'un commit : contenu historique écrit par opérations d'édition (jamais setValue), onglet en lecture seule", async () => {
    const model = new FakeModel("ligne 1\nactuelle\nligne 3");
    let diffBefore: string | null = null;
    const v = mount(
      (url) =>
        Promise.resolve(
          json({
            content: url.includes(encodeURIComponent("h~1")) ? "avant" : "ligne 1\nhistorique\nligne 3",
          }),
        ),
      {
        _modelOk: () => true,
        showDiffForMessage: (_p, before) => {
          diffBefore = before;
        },
      },
    );
    v.models["f.py"] = model;
    await v.api.gitShowFileDiff("h", "f.py");
    expect(model.getValue()).toBe("ligne 1\nhistorique\nligne 3");
    expect(model.setValues).toBe(0);
    expect(model.operations).toBe(1);
    expect(v.readOnlyTabs.value.has("f.py")).toBe(true);
    expect(v.originalFileContent["f.py"]).toBe("ligne 1\nhistorique\nligne 3");
    expect(diffBefore).toBe("avant");
  });

  it("diff refusé sur un onglet modifié", async () => {
    const v = mount(() => Promise.resolve(json({})), { _tabIsDirty: () => true });
    await v.api.gitShowFileDiff("h", "f.py");
    expect(v.toasts[0]).toMatch(/Enregistrez d’abord f\.py/);
  });
});

describe("remplacerContenu", () => {
  it("édition minimale ; modèle libéré refusé ; texte identique sans opération", () => {
    const m = new FakeModel("a\nb\nc\n");
    expect(replaceContent(m, "a\nB\nc\nd\n")).toBe(true);
    expect(m.getValue()).toBe("a\nB\nc\nd\n");
    expect(m.setValues).toBe(0);
    const n = m.operations;
    expect(replaceContent(m, "a\nB\nc\nd\n")).toBe(true);
    expect(m.operations).toBe(n);
    m.released = true;
    expect(replaceContent(m, "x")).toBe(false);
  });
});
