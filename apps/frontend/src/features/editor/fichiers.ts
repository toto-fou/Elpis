// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/fichiers.ts — fichiers du bac pour l'explorateur de l'éditeur : arbre, quota, création, renommage, déplacement, suppression, recherche, remplacement, import et instantanés (porté de `editor/_sandbox_fs.js`). */
import { journal } from "../../platform/journal";
import { computed, ref, watch } from "vue";
import type { Ref } from "vue";

import { lireNdjson } from "../../platform/streams/ndjson";
import { ancetres, arbre as arbreDeLaPage, partagerArbre } from "./arbre";
import { importeur } from "./importeur";
import { downloadLink, startDownload } from "./download";
import { capturerSession } from "../auth/garde-session";
import type { GestionnaireSession } from "../auth/session";
import type { ClientHttp } from "../../platform/http/client";
import { messageEchec } from "../../platform/http/resultat";
import type { ApiResult } from "../../platform/http/resultat";
import { SUITE_ECHEC, signaler } from "./echec";
import {
  schemaDossiers,
  schemaEvenementInstantane,
  schemaGrep,
  schemaInstantanes,
  schemaQuota,
  schemaRechercheNoms,
  schemaRemplacement,
} from "./schemas-bac";
import type { EvenementInstantane, InstantaneBac, NoeudArbre } from "./schemas-bac";

type Toast = (message: string, type?: string) => void;
interface Choix {
  id: string;
  label: string;
  tone: string;
}

interface CtxFichiers {
  session?: GestionnaireSession | undefined;
  showToast: Toast;
  http: ClientHttp;
  openConfirm(
    titre: string,
    texte: string,
    danger?: boolean,
    ok?: string,
    annuler?: string,
  ): Promise<boolean>;
  openPrompt(titre: string, valeur: string, indice?: string): Promise<string | null | undefined>;
  openChoice?: (titre: string, texte: string, choix: Choix[]) => Promise<string | null | undefined>;
}

interface EditeurMonaco {
  revealPositionInCenter(p: { lineNumber: number; column: number }): void;
  setPosition(p: { lineNumber: number; column: number }): void;
  focus(): void;
}

export interface Onglet {
  path: string;
  name: string;
  [cle: string]: unknown;
}

interface RefsFichiers {
  sandboxFiles: Ref<NoeudArbre[]>;
  treeComplete?: Ref<boolean>;
  sandboxQuota: Ref<unknown>;
  isLoadingFiles: Ref<boolean>;
  sandboxSearch: Ref<string>;
  sandboxSearchMode: Ref<string>;
  sandboxSearchResults: Ref<ResultatRecherche[]>;
  isSearchingSandbox: Ref<boolean>;
  sandboxFileInput: Ref<HTMLInputElement | null>;
  sandboxFolderInput: Ref<HTMLInputElement | null>;
  showImportMenu: Ref<boolean>;
  openTabs: Ref<Onglet[]>;
  activeTabPath: Ref<string | null>;
  editorFilePath?: Ref<string | null>;
  models: Record<string, unknown>;
  originalFileContent: Record<string, string | undefined>;
  monacoRef: { instance: EditeurMonaco | null };
  showHiddenFiles?: Ref<boolean>;
}

export interface RappelsFichiers {
  _sbUrl?: (e: string) => string;
  openFile?: (path: string, force?: boolean) => Promise<unknown>;
  closeTab?: (path: string, ev: unknown, force?: boolean) => Promise<unknown> | unknown;
  _migrateModel?: (de: string, vers: string) => void;
  _gitAutoRefresh?: () => void;
  isSpecialPath?: (path: string) => boolean;
  isPathDirty?: (path: string) => boolean;
  onFilesReplaced?: (paths: string[]) => Promise<unknown> | unknown;
  setBaseMtime?: (path: string, mtime: number) => void;
  onPathsMoved?: (de: string, vers: string) => void;
  beforeJump?: () => void;
}

export interface ResultatRecherche {
  path: string;
  line?: number | null;
  col?: number | null;
  pre?: string;
  hit?: string;
  post?: string;
  type?: string;
  name?: string;
  [cle: string]: unknown;
}

interface ApercuRemplacement {
  total: number | undefined;
  truncated: boolean;
  files: Array<{
    path: string;
    count: number;
    dirty: boolean;
    on: boolean;
    samples?: Array<{ line: number; before: string; after: string }>;
    [cle: string]: unknown;
  }>;
}

interface Progression {
  pct: number;
  files_done: number;
  total_files: number;
  bytes_done: number;
  total_bytes: number;
  current_file: string;
  phase: string;
}

const PROGRESSION_VIDE: Progression = {
  pct: 0,
  files_done: 0,
  total_files: 0,
  bytes_done: 0,
  total_bytes: 0,
  current_file: "",
  phase: "",
};

const MESSAGE_ACTUALISATION = "Arborescence non actualisée. " + SUITE_ECHEC;

const POST = { method: "POST" } as const;
/** Entries read ahead of the folders opened, breadth first: a smaller sandbox is read whole. */
const TREE_BUDGET = 10_000;
/** Direct entries of one folder the server sends at most. */
const FOLDER_MAX = 20_000;

/** Échec d'un chargement de liste qui vaut un message (une fois par série) : panne ou réponse illisible, ni refus 4xx, ni fin de session. */
function aSignaler(r: ApiResult<unknown>): boolean {
  return r.type === "serveur" || r.type === "reseau" || r.type === "invalide";
}

function sansErreur(fn: () => unknown): void {
  try {
    const r = fn();
    if (r instanceof Promise)
      r.catch((err: unknown) => journal.avertir("[editor] editor callback rejected:", err));
  } catch (err) {
    journal.avertir("[editor] editor callback threw:", err);
  }
}

/** Explorateur du bac : arbre, quota, fichiers et dossiers (création, renommage, suppression, téléchargement, déplacement). */
export function setupEditorSandboxFs(refs: RefsFichiers, ctx: CtxFichiers, rappels: RappelsFichiers = {}) {
  const {
    sandboxFiles,
    sandboxQuota,
    isLoadingFiles,
    sandboxSearch,
    sandboxSearchMode,
    sandboxSearchResults,
    isSearchingSandbox,
    sandboxFileInput,
    sandboxFolderInput,
    showImportMenu,
    openTabs,
    activeTabPath,
    models,
    originalFileContent,
    monacoRef,
    showHiddenFiles,
  } = refs;
  const { showToast, http, openConfirm, openPrompt } = ctx;
  const sbUrl = rappels._sbUrl ?? ((e: string) => "/api/sandbox/" + e);
  const openFile = rappels.openFile ?? (() => Promise.resolve());
  const closeTab = rappels.closeTab ?? (() => undefined);
  const migrateModel = rappels._migrateModel ?? (() => undefined);
  const gitAutoRefresh = rappels._gitAutoRefresh ?? (() => undefined);
  const isSpecialPath = rappels.isSpecialPath ?? (() => false);
  const isPathDirty = rappels.isPathDirty ?? (() => false);
  const onFilesReplaced = rappels.onFilesReplaced ?? (() => undefined);
  const onPathsMoved = rappels.onPathsMoved ?? (() => undefined);
  const arbre = arbreDeLaPage;
  const cache = (): boolean => !!showHiddenFiles?.value;

  function parcourir(visiter: (n: NoeudArbre) => boolean | void, depuis = sandboxFiles.value): void {
    const pile = [...depuis].reverse();
    while (pile.length) {
      const n = pile.pop();
      if (!n) continue;
      const descendre = visiter(n);
      if (descendre === true && n.children) pile.push(...[...n.children].reverse());
    }
  }

  function trouver(path: string): NoeudArbre | null {
    let trouve: NoeudArbre | null = null;
    parcourir((n) => {
      if (trouve) return false;
      if (n.path === path) {
        trouve = n;
        return false;
      }
      return n.type === "folder" && path.startsWith(n.path + "/");
    });
    return trouve;
  }

  // ==============================================================
  //  Arbre et quota
  // ==============================================================

  const treeTruncated: Ref<{ max: number } | null> = ref(null);
  const treeComplete = refs.treeComplete ?? ref(true);
  /** Folders read so far: mtime, direct items (a subfolder without `children` is not read), cut at the server's cap. */
  const folders = new Map<string, { mtime: string; items: NoeudArbre[]; truncated: boolean }>();

  /** The tree rebuilt from the folders read; folders no longer reachable from the root are forgotten. */
  function rebuild(): void {
    const reached = new Set<string>();
    let complete = true;
    let cut = false;
    const build = (path: string): NoeudArbre[] => {
      const f = folders.get(path);
      reached.add(path);
      if (f?.truncated) cut = true;
      return (f?.items ?? []).map((n) => {
        if (n.type !== "folder") return n;
        if (!folders.has(n.path)) {
          complete = false;
          return n;
        }
        return { ...n, children: build(n.path) };
      });
    };
    const items = build("");
    for (const p of folders.keys()) if (!reached.has(p)) folders.delete(p);
    sandboxFiles.value = partagerArbre(sandboxFiles.value, items);
    treeComplete.value = complete;
    treeTruncated.value = cut ? { max: FOLDER_MAX } : null;
  }

  /** Open folders on screen (every ancestor open too) not read yet. */
  function openNotRead(): string[] {
    const open = arbre().state.open;
    return [...open].filter((p) => !folders.has(p) && ancetres(p).every((a) => open.has(a)));
  }

  /** Reads the missing open folders, the known ones only if they changed, and more breadth first within the budget. */
  async function readTree(): Promise<ApiResult<unknown>> {
    const paths = folders.has("") ? openNotRead() : ["", ...openNotRead()];
    const known = Object.fromEntries([...folders].map(([p, f]) => [p, f.mtime]));
    let loaded = 0;
    for (const f of folders.values()) loaded += f.items.length;
    const r = await http.requete(sbUrl("tree"), POST, {
      json: { paths, known, hidden: cache(), budget: Math.max(0, TREE_BUDGET - loaded) },
      schema: schemaDossiers,
    });
    if (r.type !== "ok") return r;
    for (const g of r.valeur.gone) {
      for (const p of folders.keys()) if (p === g || p.startsWith(g + "/")) folders.delete(p);
      arbre().setOpen(g, false);
    }
    for (const f of r.valeur.folders)
      folders.set(f.path, { mtime: f.mtime_ns, items: f.items, truncated: f.truncated });
    rebuild();
    return r;
  }
  watch(
    () => arbre().state.open,
    () => {
      if (folders.has("") && openNotRead().length) void loadSandboxFiles();
    },
    { deep: true },
  );

  // Appels concurrents fusionnés : un chargement en vol et au plus un rechargement final.
  let arbreEnVol: Promise<void> | null = null;
  let arbreEncore = false;
  function loadSandboxFiles(): Promise<void> {
    if (arbreEnVol) {
      arbreEncore = true;
      return arbreEnVol;
    }
    arbreEnVol = (async () => {
      try {
        do {
          arbreEncore = false;
          await chargerArbreUneFois();
        } while (arbreEncore);
      } finally {
        arbreEnVol = null;
      }
    })();
    return arbreEnVol;
  }

  let arbreEnEchec = false;
  /** Shows the refresh failure once per streak, until a refresh succeeds again. */
  function signalerArbreEnEchec(r: ApiResult<unknown>, vivante: () => boolean): void {
    journal.warnThrottled("editor:tree refresh failed", "[editor] file tree refresh failed:", r.type);
    if (!vivante() || arbreEnEchec || !aSignaler(r)) return;
    arbreEnEchec = true;
    showToast(MESSAGE_ACTUALISATION, "error");
  }

  async function chargerArbreUneFois(): Promise<void> {
    isLoadingFiles.value = true;
    const vivante = capturerSession(ctx.session);
    try {
      const r = await readTree();
      if (r.type === "ok") arbreEnEchec = false;
      else signalerArbreEnEchec(r, vivante);
    } finally {
      isLoadingFiles.value = false;
    }
    scheduleQuotaRefresh();
  }

  function toggleHiddenFiles(): void {
    if (!showHiddenFiles) return;
    showHiddenFiles.value = !showHiddenFiles.value;
    try {
      localStorage.setItem("elpis.showHiddenFiles", showHiddenFiles.value ? "1" : "0");
    } catch (err) {
      journal.debug("[editor] hidden files preference not stored:", err);
    }
    folders.clear();
    void loadSandboxFiles();
  }

  let minuterieQuota: ReturnType<typeof setTimeout> | null = null;
  async function loadSandboxQuota(): Promise<void> {
    const r = await http.requete(sbUrl("quota"), {}, { schema: schemaQuota });
    // Quota rafraîchi en silence : le client consigne un refus ou une réponse illisible.
    if (r.type === "ok") sandboxQuota.value = r.valeur;
    else if (r.type === "reseau")
      journal.warnThrottled("editor:quota refresh failed", "[editor] quota refresh failed:", r.raison);
  }

  /** Rafraîchissement du quota après une opération (600 ms, appels rapprochés fondus). */
  function scheduleQuotaRefresh(): void {
    if (minuterieQuota) clearTimeout(minuterieQuota);
    minuterieQuota = setTimeout(() => {
      minuterieQuota = null;
      void loadSandboxQuota();
    }, 600);
  }

  // ==============================================================
  //  Opérations sur les fichiers
  // ==============================================================

  /** A file leaves by a direct link; a folder or a selection is zipped by the server, the browser shows the progress. */
  async function downloadFile(path: string): Promise<void> {
    const cibles = arbre().targetsFor(path);
    if (cibles.length === 1 && trouver(path)?.type !== "folder") {
      downloadLink(sbUrl("download?path=") + encodeURIComponent(path), path.split("/").pop() || "fichier");
      return;
    }
    if (!cibles.length) return;
    showToast("Préparation du téléchargement…", "info");
    const r = await startDownload(http, cibles);
    signaler(showToast, r, "Téléchargement impossible. " + SUITE_ECHEC, { detail: true });
  }

  async function demanderNom(parent: unknown, quoi: "dossier" | "fichier"): Promise<string | null> {
    const p = typeof parent === "string" ? parent : "";
    const label = p
      ? `Nouveau ${quoi} dans ${p}/`
      : quoi === "dossier"
        ? "Nouveau dossier"
        : "Nouveau fichier";
    const indice = p ? `nom du ${quoi}` : quoi === "dossier" ? "ex: src/utils" : "ex: main.py";
    const name = await openPrompt(label, "", indice);
    if (!name || !name.trim()) return null;
    return p ? p + "/" + name.trim() : name.trim();
  }

  async function createFolder(parentPath?: unknown): Promise<void> {
    const fullPath = await demanderNom(parentPath, "dossier");
    if (!fullPath) return;
    const r = await http.requete(sbUrl("mkdir"), POST, { json: { path: fullPath } });
    if (r.type === "ok") {
      showToast("Dossier créé");
      void loadSandboxFiles();
    } else signaler(showToast, r, "Création du dossier impossible. " + SUITE_ECHEC, { detail: true });
  }

  async function createFile(parentPath?: unknown): Promise<void> {
    const fullPath = await demanderNom(parentPath, "fichier");
    if (!fullPath) return;
    // `if_absent` : un nom déjà pris n'est jamais vidé.
    const r = await http.requete(sbUrl("save"), POST, {
      json: { path: fullPath, content: "", if_absent: true },
    });
    if (r.type === "conflit") {
      const choice = ctx.openChoice
        ? await ctx.openChoice("Ce fichier existe déjà", fullPath, [
            { id: "open", label: "Ouvrir", tone: "primary" },
          ])
        : null;
      if (choice === "open") await openFile(fullPath, true);
      return;
    }
    if (r.type === "ok") {
      showToast("Fichier créé");
      await loadSandboxFiles();
      await openFile(fullPath, true);
    } else signaler(showToast, r, "Création du fichier impossible. " + SUITE_ECHEC, { detail: true });
  }

  /** Modèles, contenus de référence, onglets et onglet actif suivent un renommage ou un déplacement. */
  function migrerChemins(oldPath: string, newPath: string, newName: string, tolerant: boolean): void {
    const sous = (p: string): boolean => p === oldPath || p.startsWith(oldPath + "/");
    const versNouveau = (p: string): string =>
      p === oldPath ? newPath : newPath + p.substring(oldPath.length);
    for (const p of Object.keys(models).filter(sous)) {
      const migre = versNouveau(p);
      if (tolerant) sansErreur(() => migrateModel(p, migre));
      else migrateModel(p, migre);
      if (originalFileContent[p] !== undefined) {
        originalFileContent[migre] = originalFileContent[p];
        delete originalFileContent[p];
      }
    }
    sansErreur(() => onPathsMoved(oldPath, newPath));
    openTabs.value = openTabs.value.map((t) => {
      if (t.path === oldPath) return { ...t, path: newPath, name: newName };
      if (t.path.startsWith(oldPath + "/")) {
        const np = versNouveau(t.path);
        return { ...t, path: np, name: np.split("/").pop() ?? np };
      }
      return t;
    });
    const actif = activeTabPath.value;
    if (actif && sous(actif)) activeTabPath.value = versNouveau(actif);
  }

  // Déplacements en file (un par élément d'une sélection glissée) ; un doublon rapproché est ignoré.
  let chaineDeplacements: Promise<void> = Promise.resolve();
  let dernierDeplacement = { cle: "", a: 0 };
  function moveItem(oldPath: string, newParentPath?: string | null): Promise<void> {
    if (!oldPath) return chaineDeplacements;
    const cle = oldPath + "\u0000" + (newParentPath || "");
    if (dernierDeplacement.cle === cle && Date.now() - dernierDeplacement.a < 1500) return chaineDeplacements;
    dernierDeplacement = { cle, a: Date.now() };
    chaineDeplacements = chaineDeplacements
      .then(() => deplacerUn(oldPath, newParentPath))
      .catch((err: unknown) => journal.avertir("[editor] move chain step failed:", err));
    return chaineDeplacements;
  }

  async function deplacerUn(oldPath: string, newParentPath?: string | null): Promise<void> {
    const fileName = oldPath.split("/").pop() ?? oldPath;
    const newPath = newParentPath ? newParentPath + "/" + fileName : fileName;
    if (oldPath === newPath) return;
    const r = await http.requete(sbUrl("rename"), POST, { json: { old_path: oldPath, new_path: newPath } });
    try {
      if (r.type === "ok") {
        showToast("Déplacé vers " + (newParentPath || "/"));
        gitAutoRefresh();
        migrerChemins(oldPath, newPath, fileName, false);
      } else signaler(showToast, r, "Déplacement impossible. " + SUITE_ECHEC, { detail: true });
    } finally {
      await loadSandboxFiles();
    }
  }

  async function renameItem(oldPath: string): Promise<void> {
    // Le nom seul est demandé (jamais le chemin complet) : le parent est reconstruit.
    const oldBase = oldPath.split("/").pop() ?? oldPath;
    const parent = oldPath.includes("/") ? oldPath.substring(0, oldPath.lastIndexOf("/")) : "";
    const saisi = await openPrompt("Renommer", oldBase, "nouveau nom");
    if (!saisi) return;
    const newName = saisi.trim();
    if (!newName || newName === oldBase) return;
    if (newName.includes("/") || newName.includes("\\")) {
      showToast("Le nom ne peut pas contenir « / » — utilisez le drag-and-drop pour déplacer", "error");
      return;
    }
    const newPath = parent ? parent + "/" + newName : newName;
    // Visualiseurs (image, hex, Office, binaire) : fermeture puis réouverture, leurs états ne migrent pas.
    const special = isSpecialPath(newPath) || isSpecialPath(oldPath);
    const r = await http.requete(sbUrl("rename"), POST, { json: { old_path: oldPath, new_path: newPath } });
    if (r.type !== "ok") {
      signaler(showToast, r, "Renommage impossible. " + SUITE_ECHEC, { detail: true });
      return;
    }
    showToast("Renommé !");
    gitAutoRefresh();
    if (special) {
      if (openTabs.value.some((t) => t.path === oldPath)) {
        try {
          await closeTab(oldPath, null, !isPathDirty(oldPath));
        } catch (err) {
          journal.debug("[editor] tab already closed:", err);
        }
        try {
          await openFile(newPath, true);
        } catch (err) {
          journal.avertir("[editor] reopen after rename failed:", err);
        }
      }
      await loadSandboxFiles();
      return;
    }
    // Migration en place du modèle (curseur, défilement, état modifié) ; la pile d'annulation repart de zéro.
    migrerChemins(oldPath, newPath, newName, true);
    await loadSandboxFiles();
  }

  async function deleteFile(path: string): Promise<void> {
    const cibles = arbre().targetsFor(path);
    if (!cibles.length) return;
    const confirme =
      cibles.length > 1
        ? await openConfirm("Supprimer " + cibles.length + " éléments ?", cibles.join("\n"), true)
        : await openConfirm("Supprimer ?", path, true);
    if (!confirme) return;
    const racines = cibles.filter((t) => !cibles.some((o) => o !== t && t.startsWith(o + "/")));
    // Onglets fermés avant les requêtes, sans confirmation (perte acceptée), dossiers compris.
    for (const cible of racines) {
      const condamnes = openTabs.value
        .map((t) => t.path)
        .filter((p) => p === cible || p.startsWith(cible + "/"));
      for (const p of condamnes) {
        try {
          await closeTab(p, null, true);
        } catch (err) {
          journal.debug("[editor] tab already closed:", err);
        }
      }
    }
    let echecs = 0;
    let sessionFinie = false;
    let suivant = 0;
    const ouvrier = async (): Promise<void> => {
      while (suivant < racines.length) {
        const cible = racines[suivant++] ?? "";
        const r = await http.requete(sbUrl("delete?path=") + encodeURIComponent(cible), { method: "DELETE" });
        if (r.type === "ok") continue;
        echecs++;
        if (r.type === "expiration" || r.type === "perime") sessionFinie = true;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, racines.length) }, ouvrier));
    arbre().clearSelection();
    await loadSandboxFiles();
    gitAutoRefresh();
    if (echecs) {
      // Fin de session : déjà annoncée, rien à ajouter.
      if (!sessionFinie)
        showToast(
          echecs === racines.length
            ? "Suppression impossible. " + SUITE_ECHEC
            : echecs + " élément(s) non supprimé(s)",
          "error",
        );
    } else showToast(cibles.length > 1 ? cibles.length + " éléments supprimés" : "Supprimé");
  }

  function nomCopie(path: string, n: number): string {
    const slash = path.lastIndexOf("/");
    const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
    const base = path.slice(slash + 1);
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : "";
    return dir + stem + " copie" + (n > 1 ? " " + n : "") + ext;
  }

  async function duplicateItem(path: string): Promise<void> {
    if (!path) return;
    let n = 1;
    let dst = nomCopie(path, 1);
    while (trouver(dst) && n < 100) {
      n++;
      dst = nomCopie(path, n);
    }
    const dossier = trouver(path)?.type === "folder";
    const r = await http.requete(sbUrl("copy"), POST, { json: { src: path, dst } });
    if (r.type !== "ok") {
      signaler(showToast, r, "Copie impossible. " + SUITE_ECHEC, { detail: true });
      return;
    }
    await loadSandboxFiles();
    gitAutoRefresh();
    arbre().reveal(dst);
    arbre().select(dst, "single");
    if (!dossier) await openFile(dst, true);
    showToast("Copie créée : " + (dst.split("/").pop() ?? dst));
  }

  // ==============================================================
  //  Recherche et remplacement
  // ==============================================================

  const searchCase = ref(false);
  const searchRegex = ref(false);
  const searchGlob = ref("");
  const searchTruncated = ref(false);
  const searchError = ref("");
  /** Message de recherche en échec (rien après une fin de session) ; `detail` : le texte du serveur pour un refus. */
  function erreurRecherche(r: ApiResult<unknown>, detail: boolean): string {
    const message = "Recherche impossible. " + SUITE_ECHEC;
    return messageEchec(r, message, { detail, reseau: message }) ?? "";
  }
  const showReplace = ref(false);
  const replaceText = ref("");
  const replacePreview: Ref<ApercuRemplacement | null> = ref(null);
  const replaceBusy = ref(false);
  let minuterieRecherche: ReturnType<typeof setTimeout> | undefined;
  // Jeton d'obsolescence : une réponse lente arrivée après une plus récente est ignorée.
  let sequenceRecherche = 0;

  async function rechercher(val: string, mode: string): Promise<void> {
    if (!val || !val.trim()) {
      sequenceRecherche++;
      sandboxSearchResults.value = [];
      isSearchingSandbox.value = false;
      return;
    }
    const seq = ++sequenceRecherche;
    const vivante = capturerSession(ctx.session);
    isSearchingSandbox.value = true;
    searchError.value = "";
    replacePreview.value = null;
    try {
      if (mode === "content") {
        const r = await http.requete(sbUrl("grep"), POST, {
          json: {
            query: val,
            regex: searchRegex.value,
            case_sensitive: searchCase.value,
            glob: (searchGlob.value || "").trim(),
            include_hidden: cache(),
          },
          schema: schemaGrep,
        });
        if (seq !== sequenceRecherche) return;
        if (r.type === "ok") {
          const d = r.valeur;
          searchTruncated.value = !!d.truncated;
          sandboxSearchResults.value = (d.matches ?? []).map((m) => ({
            path: m.path,
            line: m.line,
            col: m.col,
            preview: m.snippet,
            pre: m.snippet.slice(0, m.match_start),
            hit: m.snippet.slice(m.match_start, m.match_end),
            post: m.snippet.slice(m.match_end),
          }));
        } else {
          sandboxSearchResults.value = [];
          if (vivante()) searchError.value = erreurRecherche(r, true);
        }
        return;
      }
      const r = await http.requete(
        sbUrl("search?q=") + encodeURIComponent(val.trim()) + "&mode=" + mode,
        {},
        { schema: schemaRechercheNoms },
      );
      if (seq !== sequenceRecherche) return;
      if (r.type === "ok") sandboxSearchResults.value = r.valeur.items ?? [];
      else {
        journal.warnThrottled("editor:name search failed", "[editor] name search failed:", r.type);
        if (vivante()) searchError.value = erreurRecherche(r, false);
      }
    } finally {
      if (seq === sequenceRecherche) isSearchingSandbox.value = false;
    }
  }

  const relancerContenu = (): void => {
    if (sandboxSearch.value.trim() && sandboxSearchMode.value === "content")
      void rechercher(sandboxSearch.value, "content");
  };
  watch([searchCase, searchRegex], relancerContenu);
  let minuterieGlob: ReturnType<typeof setTimeout> | undefined;
  watch(searchGlob, () => {
    clearTimeout(minuterieGlob);
    minuterieGlob = setTimeout(relancerContenu, 350);
  });

  const searchResultGroups = computed(() => {
    const groupes: Array<{ path: string; items: ResultatRecherche[] }> = [];
    const index = new Map<string, { path: string; items: ResultatRecherche[] }>();
    for (const r of sandboxSearchResults.value) {
      if (!r || r.line == null) continue;
      let g = index.get(r.path);
      if (!g) {
        g = { path: r.path, items: [] };
        index.set(r.path, g);
        groupes.push(g);
      }
      g.items.push(r);
    }
    return groupes;
  });

  function corpsRemplacement(extra: Record<string, unknown>): Record<string, unknown> {
    return {
      query: sandboxSearch.value,
      replacement: replaceText.value,
      regex: searchRegex.value,
      case_sensitive: searchCase.value,
      glob: (searchGlob.value || "").trim(),
      include_hidden: cache(),
      ...extra,
    };
  }

  async function previewReplace(): Promise<void> {
    if (!sandboxSearch.value || replaceBusy.value) return;
    replaceBusy.value = true;
    try {
      const r = await http.requete(sbUrl("replace"), POST, {
        json: corpsRemplacement({ dry_run: true }),
        schema: schemaRemplacement,
      });
      if (r.type !== "ok") {
        signaler(showToast, r, "Aperçu impossible. " + SUITE_ECHEC, { detail: true });
        return;
      }
      const d = r.valeur;
      // Un onglet ouvert ET modifié est exclu : le réécrire créerait un conflit avec le travail en cours.
      replacePreview.value = {
        total: d.total,
        truncated: !!d.truncated,
        files: (d.files ?? []).map((f) => ({ ...f, dirty: !!isPathDirty(f.path), on: !isPathDirty(f.path) })),
      };
      if (!replacePreview.value.files.length) showToast("Aucune occurrence", "info");
    } finally {
      replaceBusy.value = false;
    }
  }

  const replaceSelectedCount = computed(() => {
    const p = replacePreview.value;
    if (!p) return 0;
    return p.files.filter((f) => f.on).reduce((n, f) => n + f.count, 0);
  });

  async function applyReplace(): Promise<void> {
    const p = replacePreview.value;
    if (!p || replaceBusy.value) return;
    // `dirty` relu au moment d'appliquer : un onglet modifié depuis l'aperçu est exclu.
    const choisis = (): string[] =>
      p.files.filter((f) => f.on && !f.dirty && !isPathDirty(f.path)).map((f) => f.path);
    if (!choisis().length) {
      showToast("Aucun fichier à modifier (onglets modifiés exclus)", "info");
      return;
    }
    let paths = choisis();
    const ok = await openConfirm(
      "Remplacer dans " + paths.length + " fichier(s) ?",
      replaceSelectedCount.value +
        " occurrence(s) de « " +
        sandboxSearch.value +
        " » → « " +
        replaceText.value +
        " ».",
      true,
      "Remplacer",
    );
    if (!ok) return;
    paths = choisis();
    if (!paths.length) return;
    replaceBusy.value = true;
    try {
      const r = await http.requete(sbUrl("replace"), POST, {
        json: corpsRemplacement({ paths }),
        schema: schemaRemplacement,
      });
      if (r.type !== "ok") {
        // Une panne après l'envoi peut avoir réécrit des fichiers : jamais « rien n'a changé ».
        if (r.type === "reseau" || r.type === "serveur" || r.type === "invalide")
          showToast(
            "Remplacement non confirmé : vérifiez les fichiers concernés, ou demandez à votre administrateur.",
            "error",
          );
        else signaler(showToast, r, "Remplacement impossible. " + SUITE_ECHEC, { detail: true });
        return;
      }
      const d = r.valeur;
      const fichiers = d.files;
      await onFilesReplaced(fichiers.map((f) => f.path));
      replacePreview.value = null;
      const ignores = d.skipped.length;
      if (d.failed) {
        showToast(
          "Remplacement interrompu sur « " +
            d.failed.path +
            " » : " +
            String(d.failed.error) +
            " (" +
            fichiers.length +
            " fichier(s) déjà modifié(s))",
          "error",
        );
      } else {
        showToast(
          String(d.total) +
            " remplacement(s) dans " +
            fichiers.length +
            " fichier(s)" +
            (ignores ? " · " + ignores + " ignoré(s)" : ""),
          ignores ? "warning" : undefined,
        );
      }
      gitAutoRefresh();
      void rechercher(sandboxSearch.value, "content");
    } finally {
      replaceBusy.value = false;
    }
  }

  watch(sandboxSearch, (val) => {
    clearTimeout(minuterieRecherche);
    if (!val || !val.trim()) {
      sequenceRecherche++;
      sandboxSearchResults.value = [];
      isSearchingSandbox.value = false;
      return;
    }
    isSearchingSandbox.value = true;
    minuterieRecherche = setTimeout(() => void rechercher(val, sandboxSearchMode.value), 350);
  });
  watch(sandboxSearchMode, () => {
    // Bascule Contenu/Nom : les deux modes n'ont pas la même forme, résultats purgés et retard annulé.
    clearTimeout(minuterieRecherche);
    sequenceRecherche++;
    sandboxSearchResults.value = [];
    if (sandboxSearch.value.trim()) void rechercher(sandboxSearch.value, sandboxSearchMode.value);
  });

  const filteredFilesList = computed(() => {
    const q = (sandboxSearch.value || "").trim().toLowerCase();
    if (!q) return [];
    const resultats: NoeudArbre[] = [];
    parcourir((n) => {
      if (n.name.toLowerCase().includes(q)) resultats.push(n);
      return n.type === "folder";
    });
    return resultats;
  });

  function openFileAtLine(path: string, line?: number | null, col?: number | null): Promise<void> {
    rappels.beforeJump?.();
    return openFile(path, false).then(() => {
      // Un visualiseur n'a pas de lignes : ne pas voler le focus au profit d'un Monaco caché.
      if (!line || !monacoRef.instance || isSpecialPath(path)) return;
      setTimeout(() => {
        const ed = monacoRef.instance;
        if (!ed) return;
        try {
          const pos = { lineNumber: line, column: col || 1 };
          ed.revealPositionInCenter(pos);
          ed.setPosition(pos);
          ed.focus();
        } catch (err) {
          journal.debug("[editor] cursor reveal skipped:", err);
        }
      }, 150);
    });
  }

  // ==============================================================
  //  Import (fichiers et dossiers)
  // ==============================================================

  function triggerSandboxImport(type?: string): void {
    showImportMenu.value = false;
    const cible =
      type === "folder" && sandboxFolderInput.value ? sandboxFolderInput.value : sandboxFileInput.value;
    if (!cible) return;
    cible.value = "";
    cible.click();
  }

  /** Délègue à l'importeur de la page : pré-contrôle d'espace, lots, progression annulable. */
  async function handleSandboxImport(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const files = input?.files;
    if (!files || files.length === 0) return;
    try {
      await importeur()?.fichiers(files, "");
    } catch {
      showToast("Erreur réseau", "error");
    }
    if (input) input.value = "";
    if (sandboxFileInput.value) sandboxFileInput.value.value = "";
  }

  // ==============================================================
  //  Instantanés du bac (archive complète et restauration, flux NDJSON)
  // ==============================================================

  const snapshots: Ref<InstantaneBac[]> = ref([]);
  const snapshotsMax = ref(10);
  const snapshotBusy: Ref<"idle" | "create" | "restore"> = ref("idle");
  const snapshotProgress: Ref<Progression> = ref({ ...PROGRESSION_VIDE });
  const showSnapshotPanel = ref(false);
  const snapshotName = ref("");
  // Restauration interrompue côté serveur : { snap_id, ts } ou null.
  const restoreIncomplete: Ref<{ ts?: number | undefined; [cle: string]: unknown } | null> = ref(null);

  function remettreProgression(): void {
    snapshotProgress.value = { ...PROGRESSION_VIDE };
  }

  async function loadSnapshots(): Promise<void> {
    const vivante = capturerSession(ctx.session);
    const r = await http.requete("/api/sandbox/snapshots", {}, { schema: schemaInstantanes });
    if (r.type !== "ok") {
      signalerInstantanesEnEchec(r, vivante);
      return;
    }
    instantanesEnEchec = false;
    snapshots.value = r.valeur.items ?? [];
    snapshotsMax.value = r.valeur.max || 10;
    restoreIncomplete.value = r.valeur.last_restore_incomplete ?? null;
  }
  let instantanesEnEchec = false;
  function signalerInstantanesEnEchec(r: ApiResult<unknown>, vivante: () => boolean): void {
    journal.warnThrottled("editor:snapshots list failed", "[editor] snapshots list failed:", r.type);
    if (!vivante() || instantanesEnEchec || !aSignaler(r)) return;
    instantanesEnEchec = true;
    showToast("Liste des instantanés non actualisée. " + SUITE_ECHEC, "error");
  }

  async function dismissRestoreIncomplete(): Promise<void> {
    const avant = restoreIncomplete.value;
    restoreIncomplete.value = null;
    const r = await http.requete("/api/sandbox/snapshots/restore-marker", { method: "DELETE" });
    if (r.type === "ok") return;
    restoreIncomplete.value = avant;
    signaler(showToast, r, "Impossible d'effacer l'alerte. " + SUITE_ECHEC);
  }

  function restoreIncompleteWhen(): string {
    const ts = restoreIncomplete.value?.ts;
    if (!ts) return "";
    try {
      return new Date(ts * 1000).toLocaleString("fr-FR");
    } catch (err) {
      journal.debug("[editor] date format failed:", err);
      return "";
    }
  }

  function appliquerProgression(evt: EvenementInstantane): void {
    const p = snapshotProgress.value;
    const nombre = (v: unknown, repli: number): number => (typeof v === "number" ? v : repli);
    const texte = (v: unknown): string => (typeof v === "string" ? v : "");
    if (evt.event === "start") {
      snapshotProgress.value = {
        ...PROGRESSION_VIDE,
        total_files: nombre(evt["total_files"], 0),
        total_bytes: nombre(evt["total_bytes"], 0),
        phase: texte(evt["phase"]),
      };
    } else if (evt.event === "phase") {
      snapshotProgress.value = { ...p, phase: texte(evt["phase"]) };
    } else if (evt.event === "progress") {
      // `current_file` est instantané (effacé s'il manque), la phase dure (gardée).
      snapshotProgress.value = {
        pct: nombre(evt["pct"], p.pct),
        files_done: nombre(evt["files_done"], p.files_done),
        total_files: nombre(evt["total_files"], p.total_files),
        bytes_done: nombre(evt["bytes_done"], p.bytes_done),
        total_bytes: nombre(evt["total_bytes"], p.total_bytes),
        current_file: texte(evt["current_file"]),
        phase: texte(evt["phase"]) || p.phase,
      };
    }
  }

  /** Flux de progression d'une création ou d'une restauration ; rend le dernier événement et le message d'erreur. */
  async function suivreFlux(
    res: Response,
  ): Promise<{ dernier: EvenementInstantane | null; erreur: string | null }> {
    let dernier: EvenementInstantane | null = null;
    let erreur: string | null = null;
    if (!res.body) return { dernier, erreur };
    for await (const brut of lireNdjson(res.body, { surLigneInvalide: () => undefined })) {
      const r = schemaEvenementInstantane.safeParse(brut);
      if (!r.success) continue;
      appliquerProgression(r.data);
      dernier = r.data;
      if (r.data.event === "error") erreur = r.data.message;
    }
    return { dernier, erreur };
  }

  /** Création ou restauration : le flux NDJSON de progression est lu sur la `Response` rendue par le client (statut et session déjà contrôlés). */
  async function executerInstantane(
    mode: "create" | "restore",
    url: string,
    corps: Record<string, unknown> | undefined,
    echec: string,
  ): Promise<EvenementInstantane | null> {
    snapshotBusy.value = mode;
    remettreProgression();
    let issue: { dernier: EvenementInstantane | null; erreur: string | null };
    try {
      const r = await (corps ? http.reponse(url, POST, { json: corps }) : http.reponse(url, POST));
      if (r.type !== "ok") {
        signaler(showToast, r, echec + " " + SUITE_ECHEC, { detail: true });
        return null;
      }
      try {
        issue = await suivreFlux(r.valeur);
      } catch (e) {
        journal.avertir("[editor] snapshot progress stream interrupted:", e);
        issue = { dernier: null, erreur: "Opération interrompue : vérifiez la liste des instantanés." };
      }
    } finally {
      snapshotBusy.value = "idle";
    }
    if (issue.erreur) {
      showToast(issue.erreur, "error");
      return null;
    }
    return issue.dernier?.event === "done" ? issue.dernier : null;
  }

  async function createSnapshot(): Promise<void> {
    if (snapshotBusy.value !== "idle") return;
    const name = (snapshotName.value || "").trim();
    const fin = await executerInstantane(
      "create",
      "/api/sandbox/snapshots/create",
      { name },
      "Création du snapshot impossible.",
    );
    if (!fin) return;
    snapshotName.value = "";
    showToast("Snapshot créée");
    await loadSnapshots();
    remettreProgression();
  }

  async function deleteSnapshot(snapId: string): Promise<void> {
    const confirme = await openConfirm("Supprimer cette snapshot ?", "Cette action est irréversible.", true);
    if (!confirme) return;
    const r = await http.requete("/api/sandbox/snapshots/" + encodeURIComponent(snapId), {
      method: "DELETE",
    });
    if (r.type === "ok") {
      showToast("Snapshot supprimée");
      await loadSnapshots();
    } else signaler(showToast, r, "Suppression impossible. " + SUITE_ECHEC);
  }

  async function restoreSnapshot(snapId: string, snapName?: string): Promise<void> {
    if (snapshotBusy.value !== "idle") return;
    const confirme = await openConfirm(
      "Restaurer cette snapshot ?",
      'Tous les fichiers actuels de votre sandbox seront remplacés par ceux de "' +
        (snapName || "cette snapshot") +
        '". Les onglets ouverts seront fermés.',
      true,
      "Restaurer",
      "Annuler",
    );
    if (!confirme) return;
    // Onglets modifiés : restauration refusée tant qu'ils ne sont ni enregistrés ni fermés.
    const modifies = openTabs.value.map((t) => t.path).filter((p) => isPathDirty(p));
    if (modifies.length) {
      showToast(
        "Enregistrez ou fermez d'abord les onglets modifiés : " +
          modifies.map((p) => p.split("/").pop()).join(", "),
        "error",
      );
      return;
    }
    // Fermeture forcée et séquentielle (la perte est déjà acceptée) avant de toucher au disque.
    for (const p of openTabs.value.map((t) => t.path)) {
      try {
        await closeTab(p, null, true);
      } catch (err) {
        journal.debug("[editor] tab already closed:", err);
      }
    }
    const fin = await executerInstantane(
      "restore",
      "/api/sandbox/snapshots/" + encodeURIComponent(snapId) + "/restore",
      undefined,
      "Restauration impossible.",
    );
    if (!fin) return;
    const n = fin.event === "done" ? (fin.conflicts ?? 0) : 0;
    if (fin.event === "done" && n > 0) {
      const noms = (fin.conflict_paths ?? []).slice(0, 3).join(" ; ");
      showToast(`Sandbox restaurée, ${n} entrée(s) à vérifier${noms ? " : " + noms : ""}`, "warning");
    } else showToast("Sandbox restaurée");
    await loadSandboxFiles();
    sansErreur(gitAutoRefresh);
    remettreProgression();
  }

  function toggleSnapshotPanel(): void {
    const suivant = !showSnapshotPanel.value;
    showSnapshotPanel.value = suivant;
    if (suivant) void loadSnapshots();
  }

  return {
    loadSandboxFiles,
    treeTruncated,
    treeComplete,
    toggleHiddenFiles,
    loadSandboxQuota,
    scheduleQuotaRefresh,
    downloadFile,
    createFolder,
    createFile,
    moveItem,
    renameItem,
    deleteFile,
    filteredFilesList,
    openFileAtLine,
    searchCase,
    searchRegex,
    searchGlob,
    searchTruncated,
    searchError,
    searchResultGroups,
    showReplace,
    replaceText,
    replacePreview,
    replaceBusy,
    replaceSelectedCount,
    previewReplace,
    applyReplace,
    duplicateItem,
    triggerSandboxImport,
    handleSandboxImport,
    snapshots,
    snapshotsMax,
    snapshotBusy,
    snapshotProgress,
    showSnapshotPanel,
    snapshotName,
    loadSnapshots,
    createSnapshot,
    restoreSnapshot,
    deleteSnapshot,
    toggleSnapshotPanel,
    restoreIncomplete,
    dismissRestoreIncomplete,
    restoreIncompleteWhen,
  };
}
