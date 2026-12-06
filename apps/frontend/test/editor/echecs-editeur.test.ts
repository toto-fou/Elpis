// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/echecs-editeur.test.ts — échecs HTTP de l'éditeur par le client typé : un message par écran, le texte du serveur pour un refus, rien de plus après une fin de session, mutation en échec jamais présentée comme sans effet. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerEtatEditeur } from "../../src/features/editor/etat";
import { setupEditorSandboxFs } from "../../src/features/editor/fichiers";
import type { Onglet, ResultatRecherche } from "../../src/features/editor/fichiers";
import { setupEditorGit } from "../../src/features/editor/git";
import { setupEditorFimAi } from "../../src/features/editor/ia";
import { setupEditorTabs } from "../../src/features/editor/onglets-ouverts";
import type { NoeudArbre } from "../../src/features/editor/schemas-bac";
import { faireClient, json, sessionDeTest } from "../aides";
import { FauxModele } from "./faux-modele";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

type Reponses = Parameters<typeof faireClient>[0];

function fichiers(reponses: Reponses, session = sessionDeTest(), nom: string | null = "neuf") {
  const toasts: Array<[string, string | undefined]> = [];
  const { http, appels } = faireClient(reponses, session);
  const refs = {
    sandboxFiles: ref<NoeudArbre[]>([]),
    sandboxQuota: ref<unknown>(null),
    isLoadingFiles: ref(false),
    sandboxSearch: ref("abc"),
    sandboxSearchMode: ref("name"),
    sandboxSearchResults: ref<ResultatRecherche[]>([]),
    isSearchingSandbox: ref(false),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    openTabs: ref<Onglet[]>([]),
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
      openPrompt: () => Promise.resolve(nom),
      openConfirm: () => Promise.resolve(true),
    },
    {},
  );
  return { api, refs, toasts, appels };
}

const ARBRE = { root: "work", items: [], truncated: false, max_entries: 0 };

describe(".docx", () => {
  it("extracted text that cannot be put in its tab: the administrator is named", async () => {
    const e = creerEtatEditeur();
    e.showEditor.value = true;
    e.monacoRef.instance = { setModel: () => undefined, updateOptions: () => undefined } as never;
    const released = new FauxModele("old text");
    released.libere = true;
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
      modeles: { ok: () => true, liberer: () => undefined, assurer: () => undefined },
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
    const refus = fichiers({ "POST /api/sandbox/mkdir": json({ detail: "Nom déjà utilisé" }, 400) });
    await refus.api.createFolder();
    expect(refus.toasts).toEqual([["Nom déjà utilisé", "error"]]);
    const panne = fichiers({ "POST /api/sandbox/mkdir": json({}, 500) });
    await panne.api.createFolder();
    expect(panne.toasts).toEqual([["Création du dossier impossible. " + SUITE, "error"]]);
    const coupure = fichiers({ "POST /api/sandbox/mkdir": new TypeError("Failed to fetch") });
    await coupure.api.createFolder();
    expect(coupure.toasts).toEqual([["Erreur réseau", "error"]]);
  });

  it("session expirée : le 401 ne produit aucun message de plus", async () => {
    const s = sessionDeTest();
    const w = fichiers({ "POST /api/sandbox/mkdir": json({}, 401) }, s);
    await w.api.createFolder();
    expect(w.toasts).toEqual([]);
    expect(s.compte).toBeNull();
  });

  it("suppression : un seul message, aucun après une fin de session", async () => {
    const tree = { "GET /api/sandbox/tree": json(ARBRE) };
    const w = fichiers({ ...tree, "DELETE /api/sandbox/delete": json({}, 500) });
    w.refs.sandboxFiles.value = [{ name: "a", path: "a", type: "file" } as NoeudArbre];
    await w.api.deleteFile("a");
    expect(w.toasts.at(-1)).toEqual(["Suppression impossible. " + SUITE, "error"]);
    const fin = fichiers({ ...tree, "DELETE /api/sandbox/delete": json({}, 401) });
    fin.refs.sandboxFiles.value = [{ name: "a", path: "a", type: "file" } as NoeudArbre];
    await fin.api.deleteFile("a");
    expect(fin.toasts).toEqual([]);
  });

  it("remplacement appliqué puis panne : « non confirmé », jamais « rien n'a changé »", async () => {
    const w = fichiers({ "POST /api/sandbox/replace": json({}, 500) });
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
    const w = fichiers({ "POST /api/sandbox/snapshots/create": json({ detail: "Quota atteint" }, 400) });
    await w.api.createSnapshot();
    expect(w.toasts).toEqual([["Quota atteint", "error"]]);
    expect(w.api.snapshotBusy.value).toBe("idle");
  });

  it("recherche par contenu en échec : le refus du serveur s'affiche dans la zone de recherche, la liste est vidée", async () => {
    const w = fichiers({ "POST /api/sandbox/grep": json({ detail: "Motif invalide" }, 422) });
    w.refs.sandboxSearchMode.value = "content";
    w.refs.sandboxSearchResults.value = [{ path: "x" }];
    w.refs.sandboxSearch.value = "(";
    await vi.waitFor(() => expect(w.api.searchError.value).not.toBe(""), { timeout: 2000 });
    expect(w.api.searchError.value).toBe("Motif invalide");
    expect(w.refs.sandboxSearchResults.value).toEqual([]);
  });
});

function git(reponses: Reponses) {
  const toasts: Array<[string, string | undefined]> = [];
  const { http } = faireClient(reponses);
  const api = setupEditorGit(
    { openTabs: ref<Onglet[]>([]), models: {} },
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
    const refus = git({ "POST /api/sandbox/git/commit": json({ detail: "rien à commiter" }, 400) });
    refus.api.gitCommitMsg.value = "m";
    await refus.api.gitCommit();
    expect(refus.toasts).toEqual([["rien à commiter", "error"]]);
    const panne = git({ "POST /api/sandbox/git/commit": json({}, 500) });
    panne.api.gitCommitMsg.value = "m";
    await panne.api.gitCommit();
    expect(panne.toasts).toEqual([["Commit impossible. " + SUITE, "error"]]);
    const fin = git({ "POST /api/sandbox/git/commit": json({}, 401) });
    fin.api.gitCommitMsg.value = "m";
    await fin.api.gitCommit();
    expect(fin.toasts).toEqual([]);
    expect(fin.api.gitLoading.value).toBe(false);
  });

  it("push : un refus d'authentification de git ouvre la saisie des identifiants", async () => {
    const w = git({
      "POST /api/sandbox/git/push": json(
        { detail: "fatal: Authentication failed for 'https://forge.lan/a.git'" },
        400,
      ),
    });
    await w.api.gitPush();
    expect(w.api.showGitPushAuth.value).toBe(true);
    expect(w.toasts).toEqual([["Authentification requise", "error"]]);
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
    const modele = {
      getVersionId: () => 1,
      getLineCount: () => 1,
      getLineLength: () => 0,
      getOffsetAt: () => 0,
      getValueInRange: () => "",
    };
    const refs = {
      monacoRef: {
        instance: {
          getModel: () => modele,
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
