// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/git.ts — Git du bac personnel pour l'éditeur : dépôts, statut, index, commit, push/pull, branches, fusion, journal, diff et restauration (porté de `editor/_git.js`). */
import { journal } from "../../platform/journal";
import { computed, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import type { z } from "zod";

import { partagerArbre } from "./arbre";
import { refusDAcces } from "./clonage";
import { remplacerContenu } from "./ecriture-modele";
import type { ModeleEditable } from "./ecriture-modele";
import type { Onglet } from "./fichiers";
import {
  decoderJson,
  schemaCompletion,
  schemaGitApercuFusion,
  schemaGitArbre,
  schemaGitBranches,
  schemaGitDepotCree,
  schemaGitDepots,
  schemaGitDepotsConnecteur,
  schemaGitDiff,
  schemaGitDiffCommit,
  schemaGitFichier,
  schemaGitFusion,
  schemaGitJournal,
  schemaGitResolution,
  schemaGitStatut,
} from "./schemas-bac";
import type { CommitGit, NoeudArbre } from "./schemas-bac";
import { capturerSession } from "../auth/garde-session";
import type { GestionnaireSession } from "../auth/session";
import type { ClientHttp } from "../../platform/http/client";
import { messageEchec } from "../../platform/http/resultat";
import type { ApiResult } from "../../platform/http/resultat";
import { SUITE_ECHEC, signaler } from "./echec";

interface CtxGit {
  session?: GestionnaireSession | undefined;
  showToast(message: string, type?: string): void;
  http: ClientHttp;
  openPrompt(titre: string, valeur: string, indice?: string): Promise<string | null | undefined>;
  openConfirm(titre: string, texte: string, danger?: boolean, ok?: string): Promise<boolean>;
  readonly availableModels?: Ref<string[]> | null | undefined;
  readonly activeModelIds?: Ref<string[]> | null | undefined;
}

interface RefsGit {
  openTabs: Ref<Onglet[]>;
  models: Record<string, ModeleEditable | undefined>;
  originalFileContent?: Record<string, string | undefined>;
  readOnlyTabs?: Ref<Set<string>>;
}

export interface RappelsGit {
  openFile?: (path: string, force?: boolean) => Promise<unknown> | unknown;
  reloadTab?: (path: string) => Promise<unknown> | unknown;
  checkDisk?: () => void;
  loadSandboxFiles?: () => Promise<unknown> | unknown;
  _modelOk?: (path: string) => boolean;
  _tabIsDirty?: (path: string) => boolean;
  showDiffForMessage?: (path: string, avant: string) => void;
  applyActiveReadOnly?: () => void;
  isViewerPath?: (path: string) => boolean;
}

type Statut = z.infer<typeof schemaGitStatut>;
type Branches = z.infer<typeof schemaGitBranches>;
type ApercuFusion = z.infer<typeof schemaGitApercuFusion> & { conflicts?: string[] | null };
interface DiffCommit {
  hash: string;
  files: Array<{ path: string; status?: string | undefined }>;
  diff: string | null | undefined;
  message: string | null | undefined;
  author: string | null | undefined;
  timestamp: number | null | undefined;
}
interface DepotConnecteur {
  full_name?: string;
  description?: string;
  clone_url?: string;
  [cle: string]: unknown;
}

/** Identifiants saisis dans la fenêtre de clonage : bloc ouvert, portée choisie pour les enregistrer (`null` : celle proposée), dernier clone refusé faute d'accès. */
interface IdentifiantsClone {
  ouvert: boolean;
  user: string;
  token: string;
  portee: string | null;
  refus: boolean;
}
const identifiantsCloneVides = (): IdentifiantsClone => ({
  ouvert: false,
  user: "",
  token: "",
  portee: null,
  refus: false,
});

const POST = { method: "POST" } as const;
const BRANCHES_VIDES: Branches = { current: "", local: [], remote: [] };

/** Git de l'éditeur : statut, branches, commits, distant, fusion, pastilles de l'arbre. */
export function setupEditorGit(refs: RefsGit, ctx: CtxGit, rappels: RappelsGit = {}) {
  const { openTabs, models, originalFileContent, readOnlyTabs } = refs;
  const { showToast, http, openPrompt, openConfirm } = ctx;
  const openFile = rappels.openFile ?? (() => undefined);
  const reloadTab = rappels.reloadTab ?? (() => Promise.resolve(false));
  const checkDisk = rappels.checkDisk ?? (() => undefined);
  const loadSandboxFiles = (): void => {
    const r = rappels.loadSandboxFiles?.();
    if (r instanceof Promise)
      r.catch((err: unknown) => journal.avertir("[editor] file tree reload failed:", err));
  };
  const modelOk = rappels._modelOk ?? (() => false);
  const tabIsDirty = rappels._tabIsDirty ?? (() => false);
  const showDiffForMessage = rappels.showDiffForMessage ?? (() => undefined);
  const applyActiveReadOnly = rappels.applyActiveReadOnly ?? (() => undefined);
  const isViewerPath = rappels.isViewerPath ?? (() => false);

  const explorerTab = ref("files");
  const gitRepos: Ref<Array<{ path: string; [cle: string]: unknown }>> = ref([]);
  const gitCurrentRepo = ref("");
  const gitStatus: Ref<Statut | null> = ref(null);
  const gitBranches: Ref<Branches> = ref({ ...BRANCHES_VIDES });
  const gitCommitMsg = ref("");
  const gitLoading = ref(false);
  const showGitCloneModal = ref(false);
  const gitCloneForm = ref({ url: "", dir: "" });
  const gitCloneCreds = ref(identifiantsCloneVides());
  const gitCloneConnectorId = ref("");
  const gitCloneRepos: Ref<DepotConnecteur[]> = ref([]);
  const gitCloneReposLoading = ref(false);
  const gitCloneReposError = ref("");
  const gitCloneRepoFilter = ref("");
  const showGitBranchMenu = ref(false);
  const showGitRemoteModal = ref(false);
  const gitRemoteForm = ref({ url: "" });
  /** Dépôt neuf : son dossier seulement ; l'identité des commits est posée d'office (compte pour les vôtres, « compte (Elpis agent) » pour ceux de l'assistant). */
  const gitInitForm = ref({ dir: "" });
  const showGitMoreMenu = ref(false);
  const gitError = ref("");
  const showGitRepoMenu = ref(false);
  const showExplorerMenu = ref(false);
  const showGitMergeModal = ref(false);
  const gitMergePreview: Ref<ApercuFusion | null> = ref(null);
  const gitMergeBranch = ref("");
  const showGitPushAuth = ref(false);
  const gitCredShowPwd = ref(false);
  let pushForceEnAttente = false;
  const gitTree: Ref<NoeudArbre[]> = shallowRef([]);
  const gitLog: Ref<CommitGit[]> = ref([]);
  const gitDiffData: Ref<DiffCommit | null> = ref(null);
  const gitCredUser = ref("");
  const gitCredToken = ref("");
  const gitSectionOpen = ref({ changes: true, tree: false, log: false, creds: false });

  /** Fin de session (poste partagé) : état git purgé, identifiants surtout. */
  function resetOnLogout(): void {
    gitCredUser.value = "";
    gitCredToken.value = "";
    gitCloneCreds.value = identifiantsCloneVides();
    showGitCloneModal.value = false;
    gitCredShowPwd.value = false;
    showGitPushAuth.value = false;
    showGitMergeModal.value = false;
    gitStatus.value = null;
    gitBranches.value = { ...BRANCHES_VIDES };
    gitRepos.value = [];
    gitCurrentRepo.value = "";
    gitTree.value = [];
    gitLog.value = [];
    gitDiffData.value = null;
    gitCommitMsg.value = "";
    gitError.value = "";
    explorerTab.value = "files";
    clearTimeout(minuterieRafraichir);
  }

  const gq = (): string => (gitCurrentRepo.value ? "?repo=" + encodeURIComponent(gitCurrentRepo.value) : "");
  const gqEt = (suite: string): string => {
    const qp = gq();
    return qp + (qp ? "&" : "?") + suite;
  };
  function gb(o: Record<string, unknown> = {}): Record<string, unknown> {
    if (gitCurrentRepo.value) o["repo"] = gitCurrentRepo.value;
    return o;
  }
  function gcreds(o: Record<string, unknown>): Record<string, unknown> {
    if (gitCredUser.value && gitCredToken.value) {
      o["cred_user"] = gitCredUser.value;
      o["cred_token"] = gitCredToken.value;
    }
    return o;
  }
  const prefixeDepot = (): string =>
    gitCurrentRepo.value && gitCurrentRepo.value !== "." ? gitCurrentRepo.value + "/" : "";
  const poster = (url: string, corps: Record<string, unknown>): Promise<ApiResult<undefined>> =>
    http.requete(url, POST, { json: corps });
  /** Création de dépôt : le corps (dépôt choisi, message) ne doit jamais faire passer un dépôt créé pour un échec. */
  const posterTexte = (url: string, corps: Record<string, unknown>): Promise<ApiResult<string>> =>
    http.texte(url, POST, { json: corps });

  /** Statut et texte du serveur d'un échec HTTP (refus d'accès git reconnu à son texte), ou `null` (réseau, fin de session…). */
  function refusHttp(r: ApiResult<unknown>): { statut: number; detail: string } | null {
    if (r.type === "requete" || r.type === "refus" || r.type === "conflit" || r.type === "serveur")
      return { statut: r.statut, detail: r.erreur.detail ?? "" };
    return null;
  }

  /** Échec d'une opération : le texte de git ou du relais pour un refus, sinon le repli ; rien après une fin de session. */
  function montrerErreur(r: ApiResult<unknown>, repli: string): void {
    signaler(showToast, r, repli + " " + SUITE_ECHEC, { detail: true });
  }

  /** Opération qui occupe `gitLoading` ; une exception locale est consignée et dite. */
  async function occuper(fn: () => Promise<void>): Promise<void> {
    gitLoading.value = true;
    try {
      await fn();
    } catch (err) {
      journal.avertir("[editor] git operation failed:", err);
      showToast("Opération Git impossible. " + SUITE_ECHEC, "error");
    } finally {
      gitLoading.value = false;
    }
  }

  const echecsEnCours = new Set<string>();
  /** Shows a failed load once per streak and per list; 4xx refusals and dead sessions only log. */
  function signalerEchec(cle: string, libelle: string, r: ApiResult<unknown>, vivante: () => boolean): void {
    journal.warnThrottled("editor:git " + cle + " failed", "[editor] git " + cle + " failed:", r.type);
    if (
      !vivante() ||
      echecsEnCours.has(cle) ||
      !(r.type === "serveur" || r.type === "reseau" || r.type === "invalide")
    )
      return;
    echecsEnCours.add(cle);
    showToast(libelle + " " + SUITE_ECHEC, "error");
  }

  async function gitLoadRepos(): Promise<void> {
    const vivante = capturerSession(ctx.session);
    const r = await http.requete("/api/sandbox/git/repos", {}, { schema: schemaGitDepots });
    if (r.type !== "ok") {
      signalerEchec("repos", "Dépôts Git non actualisés.", r, vivante);
      return;
    }
    echecsEnCours.delete("repos");
    gitRepos.value = r.valeur.repos ?? [];
    const premier = gitRepos.value[0];
    if (premier && !gitRepos.value.find((x) => x.path === gitCurrentRepo.value))
      gitCurrentRepo.value = premier.path;
    else if (gitRepos.value.length === 0) gitCurrentRepo.value = "";
  }

  // Jeton de fraîcheur : chaque lecture capture son dépôt et jette la réponse si la sélection a changé.
  async function gitRefresh(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) {
      gitStatus.value = null;
      return;
    }
    const vivante = capturerSession(ctx.session);
    const r = await http.requete("/api/sandbox/git/status" + gq(), {}, { schema: schemaGitStatut });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type === "ok") echecsEnCours.delete("status");
    else signalerEchec("status", "Statut Git non actualisé.", r, vivante);
    gitStatus.value = r.type === "ok" ? r.valeur : null;
  }

  async function gitLoadBranches(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) return;
    const r = await http.requete("/api/sandbox/git/branches" + gq(), {}, { schema: schemaGitBranches });
    if (repo !== gitCurrentRepo.value) return;
    // Rafraîchissement silencieux : le client consigne un refus ou une réponse illisible.
    if (r.type === "ok") gitBranches.value = r.valeur;
    else if (r.type === "reseau")
      journal.warnThrottled("editor:branches refresh failed", "[editor] branches refresh failed:", r.raison);
  }

  async function gitOpenTab(): Promise<void> {
    explorerTab.value = "git";
    await gitLoadRepos();
    if (gitCurrentRepo.value) {
      await gitRefresh();
      await gitLoadBranches();
      await gitLoadTree();
    }
  }

  function gitSelectRepo(p: string): void {
    gitCurrentRepo.value = p;
    showGitRepoMenu.value = false;
    gitDiffData.value = null;
    void gitRefresh();
    void gitLoadBranches();
    if (gitSectionOpen.value.tree) void gitLoadTree();
    if (gitSectionOpen.value.log) void gitLoadLog();
  }

  async function apresCreation(d: z.infer<typeof schemaGitDepotCree> | null): Promise<void> {
    await gitLoadRepos();
    if (d?.repo) gitCurrentRepo.value = d.repo;
    await gitRefresh();
    loadSandboxFiles();
  }

  async function gitInit(): Promise<void> {
    if (gitLoading.value) return;
    gitError.value = "";
    await occuper(async () => {
      const r = await posterTexte("/api/sandbox/git/init", gitInitForm.value);
      if (r.type === "ok") {
        showToast("Dépôt Git initialisé");
        showGitCloneModal.value = false;
        await apresCreation(decoderJson(r.valeur, schemaGitDepotCree));
      } else montrerErreur(r, "Initialisation impossible.");
    });
  }

  /** Clone l'adresse saisie ; des identifiants saisis l'authentifient et, s'il réussit, sont enregistrés pour `portee` (absente : choisie par le serveur) ; un refus d'accès ouvre leur saisie ; vrai s'ils ont été enregistrés. */
  async function gitClone(portee?: string): Promise<boolean> {
    if (!gitCloneForm.value.url || gitLoading.value) return false;
    gitError.value = "";
    const saisie = gitCloneCreds.value;
    saisie.refus = false;
    const jeton = saisie.ouvert ? saisie.token.trim() : "";
    const corps: Record<string, unknown> = { ...gitCloneForm.value };
    if (jeton) {
      corps["cred_user"] = saisie.user.trim();
      corps["cred_token"] = jeton;
      if (portee !== undefined) corps["cred_scope"] = portee;
    }
    let enregistres = false;
    await occuper(async () => {
      const r = await posterTexte("/api/sandbox/git/clone", corps);
      if (r.type === "ok") {
        showGitCloneModal.value = false;
        const d = decoderJson(r.valeur, schemaGitDepotCree);
        enregistres = !!d && "credentials_saved" in d && d.credentials_saved === true;
        const suite = enregistres
          ? " Identifiants enregistrés."
          : jeton
            ? " Identifiants non enregistrés."
            : "";
        showToast((d?.message || "Clone terminé !") + suite);
        gitCloneForm.value = { url: "", dir: "" };
        gitCloneCreds.value = identifiantsCloneVides();
        await gitLoadRepos();
        if (d?.repo) gitCurrentRepo.value = d.repo;
        await gitRefresh();
        loadSandboxFiles();
      } else {
        const message = messageEchec(r, "Clonage impossible. " + SUITE_ECHEC, { detail: true });
        if (message === null) return;
        gitError.value = message;
        const refus = refusHttp(r);
        if (refus && refusDAcces(refus.statut, refus.detail))
          Object.assign(gitCloneCreds.value, { ouvert: true, refus: true });
        showToast(message, "error");
      }
    });
    return enregistres;
  }

  const gitFilteredCloneRepos = computed(() => {
    const q = (gitCloneRepoFilter.value || "").trim().toLowerCase();
    if (!q) return gitCloneRepos.value;
    return gitCloneRepos.value.filter((r) =>
      ((r.full_name || "") + " " + (r.description || "")).toLowerCase().includes(q),
    );
  });

  function gitOpenCloneModal(): void {
    gitCloneConnectorId.value = "";
    gitCloneRepos.value = [];
    gitCloneReposError.value = "";
    gitCloneRepoFilter.value = "";
    gitError.value = "";
    gitCloneForm.value = { url: "", dir: "" };
    gitCloneCreds.value = identifiantsCloneVides();
    showGitCloneModal.value = true;
  }

  async function gitLoadConnectorRepos(cid: string): Promise<void> {
    gitCloneRepoFilter.value = "";
    gitCloneReposError.value = "";
    gitCloneRepos.value = [];
    if (!cid) return;
    gitCloneReposLoading.value = true;
    try {
      const r = await http.requete(
        "/api/git/connectors/" + encodeURIComponent(cid) + "/repos",
        {},
        { schema: schemaGitDepotsConnecteur },
      );
      if (r.type === "ok" && r.valeur.ok) {
        gitCloneRepos.value = (r.valeur.repos ?? []) as DepotConnecteur[];
        if (!gitCloneRepos.value.length) gitCloneReposError.value = "Aucun dépôt accessible";
      } else if (r.type === "ok") {
        const err = r.valeur.error || "Erreur";
        gitCloneReposError.value =
          err === "no_api" ? "Ce compte ne permet pas de lister ses dépôts" : "Listing impossible : " + err;
      } else {
        gitCloneReposError.value =
          messageEchec(r, "Liste des dépôts indisponible. " + SUITE_ECHEC, { detail: true }) ?? "";
      }
    } finally {
      gitCloneReposLoading.value = false;
    }
  }

  function gitPickRepo(repo: DepotConnecteur | null | undefined): void {
    if (!repo || !repo.clone_url) return;
    gitCloneForm.value.url = repo.clone_url;
    gitError.value = "";
  }

  function apresModificationDisque(): void {
    void gitLoadTree();
    loadSandboxFiles();
    _gitReloadOpenTabs();
  }

  async function operation(
    url: string,
    corps: Record<string, unknown>,
    repli: string,
    succes: () => Promise<void> | void,
  ): Promise<void> {
    await occuper(async () => {
      const r = await poster(url, corps);
      if (r.type === "ok") await succes();
      else montrerErreur(r, repli);
    });
  }

  const gitStage = (paths?: string[]): Promise<void> =>
    operation(
      "/api/sandbox/git/stage",
      gb({ paths: paths || [] }),
      "Ajout à l'index impossible.",
      gitRefresh,
    );
  const gitUnstage = (paths?: string[]): Promise<void> =>
    operation(
      "/api/sandbox/git/unstage",
      gb({ paths: paths || [] }),
      "Retrait de l'index impossible.",
      gitRefresh,
    );

  async function gitDiscard(paths?: string[]): Promise<void> {
    const msg =
      paths && paths.length
        ? `Annuler les modifications de ${paths.join(", ")} ?`
        : "Annuler TOUTES les modifications ?";
    if (
      !(await openConfirm(
        "Annuler les modifications",
        msg + "\n\nCette opération est irréversible.",
        true,
        "Annuler les modifs",
      ))
    )
      return;
    await operation(
      "/api/sandbox/git/discard",
      gb({ paths: paths || [] }),
      "Annulation impossible.",
      async () => {
        await gitRefresh();
        apresModificationDisque();
        showToast("Modifications annulées");
      },
    );
  }

  async function gitCommit(): Promise<void> {
    if (!gitCommitMsg.value.trim()) return;
    await operation(
      "/api/sandbox/git/commit",
      gb({ message: gitCommitMsg.value }),
      "Commit impossible.",
      async () => {
        showToast("Commit effectué");
        gitCommitMsg.value = "";
        await gitRefresh();
        void gitLoadTree();
      },
    );
  }

  /** Tente d'abord (identifiants des connecteurs côté serveur) ; la fenêtre d'authentification ne vient qu'après un refus d'authentification. */
  async function gitPush(force?: boolean): Promise<void> {
    await occuper(async () => {
      const r = await poster("/api/sandbox/git/push", gcreds(gb({ force: !!force })));
      if (r.type === "ok") {
        showToast("Push réussi");
        await gitRefresh();
        return;
      }
      // Refus d'authentification reconnu au texte de git ; un 409 est un refus du relais (redemander les identifiants bouclerait).
      const refus = refusHttp(r);
      if (refus && refusDAcces(refus.statut, refus.detail)) {
        pushForceEnAttente = !!force;
        showGitPushAuth.value = true;
        showToast("Authentification requise", "error");
      } else montrerErreur(r, "Push impossible.");
    });
  }

  async function gitPushAfterAuth(): Promise<void> {
    showGitPushAuth.value = false;
    if (!gitCredUser.value || !gitCredToken.value) {
      showToast("Identifiants requis", "error");
      return;
    }
    await gitPush(pushForceEnAttente);
  }

  const gitPull = (rebase?: boolean): Promise<void> =>
    operation("/api/sandbox/git/pull", gcreds(gb({ rebase: !!rebase })), "Pull impossible.", async () => {
      showToast("Pull réussi");
      await gitRefresh();
      apresModificationDisque();
    });

  const gitFetch = (): Promise<void> =>
    operation("/api/sandbox/git/fetch", gb({}), "Fetch impossible.", async () => {
      showToast("Fetch terminé");
      await gitLoadBranches();
    });

  async function gitCheckout(branch: string, create?: boolean): Promise<void> {
    showGitBranchMenu.value = false;
    await operation(
      "/api/sandbox/git/checkout",
      gb({ branch, create: !!create }),
      "Changement de branche impossible.",
      async () => {
        showToast("Branche : " + branch);
        await gitRefresh();
        await gitLoadBranches();
        apresModificationDisque();
      },
    );
  }

  async function gitCreateBranch(): Promise<void> {
    showGitBranchMenu.value = false;
    const name = await openPrompt("Nouvelle branche", "", "nom-de-la-branche");
    if (name && name.trim()) void gitCheckout(name.trim(), true);
  }

  async function gitRebase(branch: string): Promise<void> {
    if (!branch) return;
    await operation("/api/sandbox/git/rebase", gb({ branch }), "Rebase impossible.", async () => {
      showToast("Rebase terminé");
      await gitRefresh();
      apresModificationDisque();
    });
  }

  async function gitPromptMerge(): Promise<void> {
    showGitMoreMenu.value = false;
    await gitOpenMergeModal();
  }

  async function gitPromptRebase(): Promise<void> {
    showGitMoreMenu.value = false;
    const b = await openPrompt("Rebase sur quelle branche", "", "nom-de-la-branche");
    if (b && b.trim()) void gitRebase(b.trim());
  }

  const gitStash = (action?: string, message?: string): Promise<void> =>
    operation(
      "/api/sandbox/git/stash",
      gb({ action: action || "push", message: message || "" }),
      "Stash impossible.",
      async () => {
        showToast(action === "pop" ? "Stash appliqué" : "Stash créé");
        await gitRefresh();
        void gitLoadTree();
        if (action !== "list") {
          loadSandboxFiles();
          _gitReloadOpenTabs();
        }
      },
    );

  async function gitSetRemote(): Promise<void> {
    if (!gitRemoteForm.value.url) return;
    await operation(
      "/api/sandbox/git/remote",
      gb({ url: gitRemoteForm.value.url }),
      "Configuration du remote impossible.",
      async () => {
        showToast("Remote configuré");
        showGitRemoteModal.value = false;
        await gitRefresh();
      },
    );
  }

  async function gitOpenMergeModal(): Promise<void> {
    await gitLoadBranches();
    gitMergeBranch.value = "";
    gitMergePreview.value = null;
    showGitMergeModal.value = true;
  }

  async function gitLoadMergePreview(branch: string): Promise<void> {
    if (!branch) {
      gitMergePreview.value = null;
      return;
    }
    gitMergeBranch.value = branch;
    gitLoading.value = true;
    try {
      const r = await http.requete(
        "/api/sandbox/git/merge-preview" + gqEt("branch=" + encodeURIComponent(branch)),
        {},
        { schema: schemaGitApercuFusion },
      );
      if (r.type === "ok") gitMergePreview.value = r.valeur;
      else {
        montrerErreur(r, "Aperçu du merge impossible.");
        gitMergePreview.value = null;
      }
    } finally {
      gitLoading.value = false;
    }
  }

  async function gitExecuteMerge(strategy?: string): Promise<void> {
    if (!gitMergeBranch.value) return;
    await occuper(async () => {
      const r = await http.requete("/api/sandbox/git/merge", POST, {
        json: gb({ branch: gitMergeBranch.value, strategy: strategy || "" }),
        schema: schemaGitFusion,
      });
      if (r.type !== "ok") {
        // Réponse illisible : la fusion a pu avoir lieu, le statut dira où en est le dépôt.
        if (r.type === "invalide") {
          showToast("Merge non confirmé : vérifiez le statut du dépôt.", "error");
          await gitRefresh();
        } else montrerErreur(r, "Merge impossible.");
        return;
      }
      const d = r.valeur;
      if (d.conflicts) {
        // Marqueurs de conflit écrits sur le disque : onglets propres rechargés pour les montrer.
        loadSandboxFiles();
        _gitReloadOpenTabs();
        gitMergePreview.value = {
          branch: gitMergeBranch.value,
          commits: [],
          files: [],
          total_add: 0,
          total_del: 0,
          ...gitMergePreview.value,
          conflicts: d.conflicted_files,
        };
        showToast(d.message || "Conflits détectés", "error");
      } else {
        showToast("Merge terminé");
        showGitMergeModal.value = false;
        await gitRefresh();
        apresModificationDisque();
      }
    });
  }

  async function gitMergeAbort(): Promise<void> {
    await operation("/api/sandbox/git/merge-abort", gb({}), "Annulation du merge impossible.", async () => {
      showToast("Merge annulé");
      if (gitMergePreview.value) gitMergePreview.value.conflicts = null;
      await gitRefresh();
      apresModificationDisque();
    });
  }

  async function gitMergeResolve(strategy: string, files?: string[]): Promise<void> {
    const corps: Record<string, unknown> = { strategy };
    if (Array.isArray(files) && files.length) corps["files"] = files;
    await occuper(async () => {
      const r = await http.requete("/api/sandbox/git/merge-resolve", POST, {
        json: gb(corps),
        schema: schemaGitResolution,
      });
      if (r.type !== "ok") {
        if (r.type === "invalide") {
          showToast("Résolution non confirmée : vérifiez le statut du dépôt.", "error");
          await gitRefresh();
        } else montrerErreur(r, "Résolution impossible.");
        return;
      }
      const d = r.valeur;
      if (d.all_resolved) {
        showToast("Conflits résolus -- merge commité");
        showGitMergeModal.value = false;
        if (gitMergePreview.value) gitMergePreview.value.conflicts = null;
        await gitRefresh();
        apresModificationDisque();
      } else {
        showToast(String(d.resolved) + " fichier(s) résolu(s)");
        await gitRefresh();
        // La fenêtre ne garde que les fichiers encore en conflit.
        const enConflit = gitStatus.value?.conflicted;
        if (gitMergePreview.value && Array.isArray(enConflit))
          gitMergePreview.value = { ...gitMergePreview.value, conflicts: enConflit.map((c) => c.path) };
        loadSandboxFiles();
        _gitReloadOpenTabs();
      }
    });
  }

  async function gitLoadTree(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) {
      gitTree.value = [];
      return;
    }
    const vivante = capturerSession(ctx.session);
    const r = await http.requete("/api/sandbox/git/tree" + gq(), {}, { schema: schemaGitArbre });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type !== "ok") {
      signalerEchec("tree", "Arborescence Git non actualisée.", r, vivante);
      return;
    }
    const items = r.valeur.items ?? [];
    const pre = repo && repo !== "." ? repo + "/" : "";
    if (pre) {
      const prefixer = (noeuds: NoeudArbre[]): void => {
        for (const n of noeuds) {
          n.path = pre + n.path;
          if (n.children) prefixer(n.children);
        }
      };
      prefixer(items);
    }
    echecsEnCours.delete("tree");
    gitTree.value = partagerArbre(gitTree.value, items);
  }

  async function gitLoadLog(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) {
      gitLog.value = [];
      return;
    }
    const vivante = capturerSession(ctx.session);
    const r = await http.requete("/api/sandbox/git/log" + gqEt("n=40"), {}, { schema: schemaGitJournal });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type !== "ok") {
      signalerEchec("log", "Historique Git non actualisé.", r, vivante);
      return;
    }
    echecsEnCours.delete("log");
    gitLog.value = r.valeur.commits ?? [];
  }

  function gitOpenRepoFile(relPath: string): void {
    const r = openFile(prefixeDepot() + relPath);
    if (r instanceof Promise)
      r.catch((err: unknown) => journal.avertir("[editor] repo file open failed:", err));
  }

  async function gitViewCommitDiff(hash: string): Promise<void> {
    gitLoading.value = true;
    try {
      const r = await http.requete(
        "/api/sandbox/git/commit-diff" + gqEt("hash=" + encodeURIComponent(hash)),
        {},
        { schema: schemaGitDiffCommit },
      );
      if (r.type === "ok") {
        const d = r.valeur;
        gitDiffData.value = {
          hash,
          files: d.files ?? [],
          diff: d.diff,
          message: d.message,
          author: d.author,
          timestamp: d.timestamp,
        };
      } else {
        journal.avertir("[editor] commit diff unavailable:", r.type);
        signaler(showToast, r, "Diff du commit indisponible. " + SUITE_ECHEC);
      }
    } finally {
      gitLoading.value = false;
    }
  }

  async function lireVersion(hash: string, filePath: string): Promise<string> {
    const r = await http.requete(
      "/api/sandbox/git/show-file" +
        gqEt("hash=" + encodeURIComponent(hash) + "&path=" + encodeURIComponent(filePath)),
      {},
      { schema: schemaGitFichier },
    );
    return r.type === "ok" ? r.valeur.content || "" : "";
  }

  /** Diff côte à côte d'un fichier entre `hash~1` et `hash` ; l'onglet passe en lecture seule (consultation). */
  async function gitShowFileDiff(hash: string, filePath: string): Promise<void> {
    const tabPath = prefixeDepot() + filePath;
    if (isViewerPath(tabPath)) {
      showToast("Diff indisponible pour ce type de fichier", "info");
      return;
    }
    const refuser = (): void =>
      showToast(
        "Enregistrez d’abord " +
          (tabPath.split("/").pop() ?? tabPath) +
          " : la version du commit remplacerait vos modifications.",
        "warning",
      );
    // Le contenu du modèle vivant est remplacé : un onglet modifié perdrait son travail.
    if (tabIsDirty(tabPath)) {
      refuser();
      return;
    }
    try {
      const avant = await lireVersion(hash + "~1", filePath);
      const apres = await lireVersion(hash, filePath);
      await openFile(tabPath, false);
      if (tabIsDirty(tabPath)) {
        refuser();
        return;
      }
      const modele = models[tabPath];
      if (modelOk(tabPath) && modele) {
        // Lecture seule (Ctrl+S et enregistrement automatique refusés) et contenu de référence = contenu affiché.
        readOnlyTabs?.value.add(tabPath);
        remplacerContenu(modele, apres);
        if (originalFileContent) originalFileContent[tabPath] = apres;
        applyActiveReadOnly();
      }
      showDiffForMessage(tabPath, avant);
    } catch {
      showToast("Erreur chargement diff", "error");
    }
  }

  async function gitRestoreCommit(hash: string): Promise<void> {
    const ok = await openConfirm(
      "Restaurer un commit",
      `Restaurer vers ${hash.substring(0, 8)} ?\n\nUn nouveau commit sera créé pour enregistrer la restauration.`,
      false,
      "Restaurer",
    );
    if (!ok) return;
    await operation("/api/sandbox/git/restore-commit", gb({ hash }), "Restauration impossible.", async () => {
      showToast("Restauré");
      await gitRefresh();
      await gitLoadLog();
      apresModificationDisque();
    });
  }

  async function gitRevertLast(): Promise<void> {
    const ok = await openConfirm(
      "Annuler le dernier commit",
      "Un commit de revert sera ajouté par-dessus. L'historique reste intact.",
      false,
      "Annuler le commit",
    );
    if (!ok) return;
    await operation("/api/sandbox/git/revert-last", gb({}), "Annulation du commit impossible.", async () => {
      showToast("Commit annulé");
      await gitRefresh();
      await gitLoadLog();
      apresModificationDisque();
    });
  }

  function gitResolveFile(strategy: string, file: string): Promise<void> | undefined {
    if (!file) return undefined;
    return gitMergeResolve(strategy, [file]);
  }

  // Message de commit proposé par l'IA à partir du diff indexé (même moteur que les actions IA de l'éditeur).
  const gitCommitSuggesting = ref(false);
  async function gitSuggestCommitMessage(): Promise<void> {
    if (gitCommitSuggesting.value) return;
    if (!gitStatus.value?.staged?.length) {
      showToast("Indexez d'abord les fichiers à commiter", "info");
      return;
    }
    const tous = ctx.availableModels?.value ?? [];
    const charges = ctx.activeModelIds?.value ?? [];
    const modelId = charges.find((id) => tous.includes(id)) || tous[0] || null;
    if (!modelId) {
      showToast("Aucun modèle disponible", "warning");
      return;
    }
    gitCommitSuggesting.value = true;
    try {
      const rd = await http.requete(
        "/api/sandbox/git/diff" + gqEt("staged=1"),
        {},
        { schema: schemaGitDiff },
      );
      if (rd.type !== "ok") {
        montrerErreur(rd, "Diff indisponible.");
        return;
      }
      const diff = (rd.valeur.diff || "").slice(0, 8000);
      if (!diff.trim()) {
        showToast("Rien d'indexé", "info");
        return;
      }
      const prefix =
        "Diff des changements indexés :\n\n" +
        diff +
        "\n\nMessage de commit Git correspondant, une seule ligne, à l'impératif, " +
        "72 caractères maximum, sans guillemets :\n";
      const r = await http.requete("/api/llm/infill", POST, {
        json: { input_prefix: prefix, input_suffix: "\n", model: modelId },
        schema: schemaCompletion,
      });
      if (r.type !== "ok") {
        montrerErreur(r, "Suggestion impossible.");
        return;
      }
      const contenu = r.valeur.content;
      let ligne =
        String(contenu ?? "")
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l && !/^```/.test(l)) || "";
      ligne = ligne.replace(/^["'`«\s]+|["'`»\s]+$/g, "").slice(0, 100);
      if (!ligne) {
        showToast("Pas de suggestion", "warning");
        return;
      }
      gitCommitMsg.value = ligne;
    } finally {
      gitCommitSuggesting.value = false;
    }
  }

  /** Statut en arrière-plan : pastilles de l'arbre, branche de la barre d'état, marge du code. */
  async function gitBackgroundInit(): Promise<void> {
    await gitLoadRepos();
    if (gitCurrentRepo.value) await gitRefresh();
  }

  // Après enregistrement, renommage ou suppression : statut (fondu sur 600 ms), arbre du dépôt si la vue Git est ouverte.
  let minuterieRafraichir: ReturnType<typeof setTimeout> | undefined;
  function _gitAutoRefresh(): void {
    clearTimeout(minuterieRafraichir);
    minuterieRafraichir = setTimeout(() => {
      if (!gitRepos.value.length) {
        void gitLoadRepos().then(() => {
          if (gitCurrentRepo.value) void gitRefresh();
        });
        return;
      }
      if (!gitCurrentRepo.value) return;
      void gitRefresh();
      if (explorerTab.value === "git") void gitLoadTree();
    }, 600);
  }

  /** Après changement de branche, pull, fusion ou restauration : onglets propres du dépôt relus, onglets modifiés gardés. */
  function _gitReloadOpenTabs(): void {
    const pre = prefixeDepot();
    let gardes = 0;
    for (const tab of openTabs.value) {
      if (pre && !tab.path.startsWith(pre)) continue;
      if (tabIsDirty(tab.path)) {
        gardes++;
        continue;
      }
      Promise.resolve(reloadTab(tab.path)).catch((err: unknown) =>
        journal.avertir("[editor] tab reload failed:", err),
      );
    }
    // Onglets modifiés : seule la comparaison par empreinte signale ceux dont le fichier a vraiment changé.
    if (gardes) checkDisk();
  }

  return {
    explorerTab,
    gitRepos,
    gitCurrentRepo,
    gitStatus,
    gitBranches,
    gitCommitMsg,
    gitLoading,
    gitError,
    showGitCloneModal,
    gitCloneForm,
    gitCloneCreds,
    showGitBranchMenu,
    gitCloneConnectorId,
    gitCloneRepos,
    gitCloneReposLoading,
    gitCloneReposError,
    gitCloneRepoFilter,
    gitFilteredCloneRepos,
    showGitRemoteModal,
    gitRemoteForm,
    gitInitForm,
    showGitMoreMenu,
    showGitRepoMenu,
    showExplorerMenu,
    showGitMergeModal,
    gitMergePreview,
    gitMergeBranch,
    showGitPushAuth,
    gitCredShowPwd,
    gitTree,
    gitLog,
    gitDiffData,
    gitCredUser,
    gitCredToken,
    gitSectionOpen,
    gitOpenTab,
    gitSelectRepo,
    gitLoadRepos,
    gitRefresh,
    gitLoadBranches,
    gitInit,
    gitClone,
    gitOpenCloneModal,
    gitLoadConnectorRepos,
    gitPickRepo,
    gitStage,
    gitUnstage,
    gitDiscard,
    gitCommit,
    gitPush,
    gitPushAfterAuth,
    gitPull,
    gitFetch,
    gitCheckout,
    gitCreateBranch,
    gitRebase,
    gitPromptMerge,
    gitPromptRebase,
    gitStash,
    gitSetRemote,
    gitOpenMergeModal,
    gitLoadMergePreview,
    gitExecuteMerge,
    gitMergeAbort,
    gitMergeResolve,
    gitLoadTree,
    gitLoadLog,
    gitOpenRepoFile,
    gitViewCommitDiff,
    gitShowFileDiff,
    gitRestoreCommit,
    gitRevertLast,
    gitBackgroundInit,
    gitResolveFile,
    gitSuggestCommitMessage,
    gitCommitSuggesting,
    _gitAutoRefresh,
    _gitReloadOpenTabs,
    resetOnLogout,
  };
}
