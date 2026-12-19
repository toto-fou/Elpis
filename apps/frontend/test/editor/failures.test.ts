// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/failures.test.ts — échecs HTTP de l'éditeur par le client typé : un message par écran, le texte du serveur pour un refus, rien de plus après une fin de session, mutation en échec jamais présentée comme sans effet. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEditorState } from "../../src/features/editor/state";
import { setupEditorSandboxFs } from "../../src/features/editor/files";
import type { Tab, SearchResult } from "../../src/features/editor/files";
import { setupEditorGit } from "../../src/features/editor/git";
import { setupEditorFimAi } from "../../src/features/editor/ai";
import { setupEditorTabs } from "../../src/features/editor/open-tabs";
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";
import { faireClient, json, sessionDeTest } from "../aides";
import { FakeModel } from "./fake-model";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

type Replies = Parameters<typeof faireClient>[0];

function files(responses: Replies, session = sessionDeTest(), name: string | null = "neuf") {
  const toasts: Array<[string, string | undefined]> = [];
  const { http, appels: calls } = faireClient(responses, session);
  const refs = {
    sandboxFiles: ref<TreeNode[]>([]),
    sandboxQuota: ref<unknown>(null),
    isLoadingFiles: ref(false),
    sandboxSearch: ref("abc"),
    sandboxSearchMode: ref("name"),
    sandboxSearchResults: ref<SearchResult[]>([]),
    isSearchingSandbox: ref(false),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    openTabs: ref<Tab[]>([]),
    activeTabPath: ref<string | null>(null),
    models: {},
    originalFileContent: {},
    monacoRef: { instance: null },
    showHiddenFiles: ref(false),
  };
  const api = setupEditorSandboxFs(
    refs,
    {
      session,
      http,
      showToast: (m, t) => toasts.push([m, t]),
      openPrompt: () => Promise.resolve(name),
      openConfirm: () => Promise.resolve(true),
    },
    {},
  );
  return { api, refs, toasts, calls };
}

const TREE = { root: "work", items: [], truncated: false, max_entries: 0 };

describe(".docx", () => {
  it("extracted text that cannot be put in its tab: the administrator is named", async () => {
    const e = createEditorState();
    e.showEditor.value = true;
    e.monacoRef.instance = { setModel: () => undefined, updateOptions: () => undefined } as never;
    const released = new FakeModel("old text");
    released.released = true;
    const toasts: string[] = [];
    const { http } = faireClient({
      "/api/sandbox/read-docx": json({
        path: "a.docx",
        text: "new text",
        size: 8,
        read_only: true,
        format: "docx",
      }),
    });
    const services = {
      registry: { ok: () => true, dispose: () => undefined, ensure: () => undefined },
      models: { "a.docx": released },
      vis: { _resolveFileViewMode: () => "docx", readOnlyTabs: ref(new Set<string>()) },
    };
    const links = {
      canon: (p: string) => p,
      initMonaco: () => Promise.resolve(),
      robustLayout: () => undefined,
    };
    const tabs = setupEditorTabs(
      e,
      services as never,
      links as never,
      {
        showToast: (m: string) => void toasts.push(m),
        http,
        openConfirm: () => Promise.resolve(true),
      } as never,
      ref({}),
    );
    await tabs.openFile("a.docx");
    expect(toasts).toEqual(["Lecture .docx échouée. " + SUITE]);
  });
});

describe("fichiers du bac", () => {
  it("création de dossier : le texte du serveur pour un refus, un message d'administrateur pour une panne, « Erreur réseau » à la coupure", async () => {
    const refusal = files({ "POST /api/sandbox/mkdir": json({ detail: "Nom déjà utilisé" }, 400) });
    await refusal.api.createFolder();
    expect(refusal.toasts).toEqual([["Nom déjà utilisé", "error"]]);
    const outage = files({ "POST /api/sandbox/mkdir": json({}, 500) });
    await outage.api.createFolder();
    expect(outage.toasts).toEqual([["Création du dossier impossible. " + SUITE, "error"]]);
    const offline = files({ "POST /api/sandbox/mkdir": new TypeError("Failed to fetch") });
    await offline.api.createFolder();
    expect(offline.toasts).toEqual([["Erreur réseau", "error"]]);
  });

  it("session expirée : le 401 ne produit aucun message de plus", async () => {
    const s = sessionDeTest();
    const w = files({ "POST /api/sandbox/mkdir": json({}, 401) }, s);
    await w.api.createFolder();
    expect(w.toasts).toEqual([]);
    expect(s.account).toBeNull();
  });

  it("suppression : un seul message, aucun après une fin de session", async () => {
    const tree = { "GET /api/sandbox/tree": json(TREE) };
    const w = files({ ...tree, "DELETE /api/sandbox/delete": json({}, 500) });
    w.refs.sandboxFiles.value = [{ name: "a", path: "a", type: "file" } as TreeNode];
    await w.api.deleteFile("a");
    expect(w.toasts.at(-1)).toEqual(["Suppression impossible. " + SUITE, "error"]);
    const end = files({ ...tree, "DELETE /api/sandbox/delete": json({}, 401) });
    end.refs.sandboxFiles.value = [{ name: "a", path: "a", type: "file" } as TreeNode];
    await end.api.deleteFile("a");
    expect(end.toasts).toEqual([]);
  });

  it("remplacement appliqué puis panne : « non confirmé », jamais « rien n'a changé »", async () => {
    const w = files({ "POST /api/sandbox/replace": json({}, 500) });
    w.api.replacePreview.value = {
      total: 1,
      truncated: false,
      files: [{ path: "a.py", count: 1, dirty: false, on: true }],
    };
    await w.api.applyReplace();
    expect(w.toasts).toEqual([
      [
        "Remplacement non confirmé : vérifiez les fichiers concernés, ou demandez à votre administrateur.",
        "error",
      ],
    ]);
    expect(w.api.replaceBusy.value).toBe(false);
  });

  it("création d'un instantané refusée : message, état libéré", async () => {
    const w = files({ "POST /api/sandbox/snapshots/create": json({ detail: "Quota atteint" }, 400) });
    await w.api.createSnapshot();
    expect(w.toasts).toEqual([["Quota atteint", "error"]]);
    expect(w.api.snapshotBusy.value).toBe("idle");
  });

  it("recherche par contenu en échec : le refus du serveur s'affiche dans la zone de recherche, la liste est vidée", async () => {
    const w = files({ "POST /api/sandbox/grep": json({ detail: "Motif invalide" }, 422) });
    w.refs.sandboxSearchMode.value = "content";
    w.refs.sandboxSearchResults.value = [{ path: "x" }];
    w.refs.sandboxSearch.value = "(";
    await vi.waitFor(() => expect(w.api.searchError.value).not.toBe(""), { timeout: 2000 });
    expect(w.api.searchError.value).toBe("Motif invalide");
    expect(w.refs.sandboxSearchResults.value).toEqual([]);
  });
});

function git(responses: Replies) {
  const toasts: Array<[string, string | undefined]> = [];
  const { http } = faireClient(responses);
  const api = setupEditorGit(
    { openTabs: ref<Tab[]>([]), models: {} },
    {
      http,
      showToast: (m, t) => toasts.push([m, t]),
      openPrompt: () => Promise.resolve(""),
      openConfirm: () => Promise.resolve(true),
    },
  );
  api.gitCurrentRepo.value = "r";
  return { api, toasts };
}

describe("Git", () => {
  it("opération : le texte de git pour un refus (400), l'administrateur pour une panne (500), rien après un 401", async () => {
    const refusal = git({ "POST /api/sandbox/git/commit": json({ detail: "rien à commiter" }, 400) });
    refusal.api.gitCommitMsg.value = "m";
    await refusal.api.gitCommit();
    expect(refusal.toasts).toEqual([["rien à commiter", "error"]]);
    const outage = git({ "POST /api/sandbox/git/commit": json({}, 500) });
    outage.api.gitCommitMsg.value = "m";
    await outage.api.gitCommit();
    expect(outage.toasts).toEqual([["Commit impossible. " + SUITE, "error"]]);
    const end = git({ "POST /api/sandbox/git/commit": json({}, 401) });
    end.api.gitCommitMsg.value = "m";
    await end.api.gitCommit();
    expect(end.toasts).toEqual([]);
    expect(end.api.gitLoading.value).toBe(false);
  });

  it("push : un refus d'authentification de git ouvre la saisie des identifiants", async () => {
    const w = git({
      "POST /api/sandbox/git/push": json(
        { detail: "fatal: Authentication failed for 'https://forge.lan/a.git'" },
        400,
      ),
    });
    await w.api.gitPush();
    expect(w.api.showGitAuth.value).toBe(true);
    expect(w.toasts).toEqual([["Authentification requise", "error"]]);
  });

  it("pull et fetch : même saisie qu'un push, puis l'opération refusée est relancée avec les identifiants", async () => {
    for (const name of ["pull", "fetch"] as const) {
      const bodies: Record<string, unknown>[] = [];
      const w = git({
        [`POST /api/sandbox/git/${name}`]: (_url: string, init: RequestInit | undefined) => {
          bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return bodies.length === 1
            ? json({ detail: "fatal: could not read Username for 'https://forge.lan'" }, 400)
            : json(name === "fetch" ? { ok: true, skipped: [] } : { ok: true, message: "" });
        },
        "GET /api/sandbox/git/status": json({ is_repo: false }),
      });
      if (name === "pull") await w.api.gitPull(true);
      else await w.api.gitFetch();
      expect([w.api.showGitAuth.value, w.toasts], name).toEqual([
        true,
        [["Authentification requise", "error"]],
      ]);
      Object.assign(w.api.gitCredUser, { value: "u" });
      Object.assign(w.api.gitCredToken, { value: "tok" });
      await w.api.gitAfterAuth();
      expect(w.api.showGitAuth.value, name).toBe(false);
      expect(bodies[1], name).toMatchObject({
        cred_user: "u",
        cred_token: "tok",
        cred_origin: "https://forge.lan",
      });
      if (name === "pull") expect(bodies[1]).toMatchObject({ rebase: true });
    }
  });

  it("fetch : chaque dépôt distant laissé de côté est nommé, avec sa raison", async () => {
    const w = git({
      "POST /api/sandbox/git/fetch": json({
        ok: true,
        skipped: [
          { remote: "backup", reason: "scheme" },
          { remote: "dead", reason: "fatal: no route" },
        ],
      }),
      "GET /api/sandbox/git/status": json({ is_repo: false }),
    });
    await w.api.gitFetch();
    expect(w.toasts).toEqual([
      ["Fetch terminé. backup ignoré : adresse autre que HTTP(S). dead ignoré : fatal: no route", "info"],
    ]);
  });

  it("fusion : réponse illisible après l'envoi = « non confirmé », le statut est relu", async () => {
    const w = git({
      "POST /api/sandbox/git/merge": new Response("pas du json", { status: 200 }),
      "GET /api/sandbox/git/status": json({ is_repo: false }),
    });
    w.api.gitMergeBranch.value = "autre";
    await w.api.gitExecuteMerge();
    expect(w.toasts).toEqual([["Merge non confirmé : vérifiez le statut du dépôt.", "error"]]);
  });
});

describe("IA : complétion", () => {
  it("serveur en échec : message d'administrateur (plus de « Erreur serveur » brut) ; refus : rien d'inséré", async () => {
    const toasts: Array<[string, string | undefined]> = [];
    const { http } = faireClient({ "POST /api/llm/infill": json({}, 500) });
    const monaco = { Range: class {} };
    vi.stubGlobal("monaco", monaco);
    const model = {
      getVersionId: () => 1,
      getLineCount: () => 1,
      getLineLength: () => 0,
      getOffsetAt: () => 0,
      getValueInRange: () => "",
    };
    const refs = {
      monacoRef: {
        instance: {
          getModel: () => model,
          getPosition: () => ({ lineNumber: 1, column: 1 }),
          focus: () => undefined,
        },
      },
      fimLoading: ref(false),
      fimGhostText: ref(""),
      editorCtxMenu: ref({ show: true, x: 0, y: 0, hasSelection: false, selectionText: "", lineCount: 0 }),
      activeTabPath: ref("a.py"),
      editorFilePath: ref(""),
    };
    const ia = setupEditorFimAi(
      refs as never,
      {
        showToast: (m, t) => toasts.push([m, t]),
        http,
        availableModels: ref(["m"]),
        activeModelIds: ref(["m"]),
      },
      { closeEditorCtxMenu: () => undefined, _getLang: () => "python", proposeEdit: () => false } as never,
    );
    await ia.editorCtxComplete();
    expect(toasts.at(-1)).toEqual(["Complétion impossible. " + SUITE, "error"]);
    vi.unstubAllGlobals();
  });
});
