// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/instances.ts — éditeurs Monaco de l'éditeur (principal, puis diff et panneau droit à leur premier besoin) : options issues des réglages, abonnements et observateur possédés puis libérés ensemble, préférences et thème appliqués à chaud. */
import { journal } from "../../platform/journal";
import type { UserSettings } from "@elpis/contracts";
import { markRaw } from "vue";

import { lireChoixMouvement, mouvementReduitPour } from "../../platform/mouvement";

export interface Jetable {
  dispose(): void;
}

type EditorContractFields = Pick<
  UserSettings,
  | "enable_editor"
  | "enable_preview"
  | "editor_ratio"
  | "editor_auto_save"
  | "editor_edit_highlight"
  | "editor_follow_active"
  | "editor_persist_tabs"
  | "auto_open_editor_on_write"
  | "editor_dark_mode"
  | "editor_insert_spaces"
  | "editor_line_numbers"
>;

/** Editor settings: fields typed by the settings contract, plus loosely read ones that `preferencesEditeur` sanitises. */
export type ReglagesEditeur = Partial<EditorContractFields> & {
  sandbox_path_display?: string;
  /** Animations de l'interface choisies par le compte (`system`, `full`, `reduced`). */
  ui_motion?: unknown;
  editor_font_size?: unknown;
  editor_font_family?: unknown;
  editor_tab_size?: unknown;
  editor_word_wrap?: unknown;
  editor_minimap?: unknown;
  [cle: string]: unknown;
};

export interface PreferencesEditeur {
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: "off" | "on" | "bounded";
  minimap: { enabled: boolean };
  lineNumbers: "off" | "on";
}

const POLICES_SECOURS = ', "Fira Code", "Cascadia Code", Consolas, monospace';

/** Préférences bornées (taille 8 à 32, tabulation 1 à 8), police de secours ajoutée. */
export function preferencesEditeur(s: ReglagesEditeur | null | undefined): PreferencesEditeur {
  const r = s || {};
  const retour = r.editor_word_wrap;
  return {
    fontSize: Math.max(8, Math.min(32, Number(r.editor_font_size) || 14)),
    fontFamily: String(r.editor_font_family || "JetBrains Mono") + POLICES_SECOURS,
    tabSize: Math.max(1, Math.min(8, Number(r.editor_tab_size) || 4)),
    insertSpaces: r.editor_insert_spaces !== false,
    wordWrap: retour === "on" || retour === "bounded" ? retour : "off",
    minimap: { enabled: !!r.editor_minimap },
    lineNumbers: r.editor_line_numbers === false ? "off" : "on",
  };
}

/** Thème sombre par défaut (l'éditeur l'a toujours été). */
export function themeEditeur(s: ReglagesEditeur | null | undefined): "vs" | "vs-dark" {
  return s && s.editor_dark_mode === false ? "vs" : "vs-dark";
}

interface EvenementMenu {
  event: { preventDefault(): void; stopPropagation(): void; browserEvent: MouseEvent };
}

export interface EditeurMonaco extends Jetable {
  onDidChangeCursorPosition(fn: () => void): Jetable;
  onDidChangeModelContent(fn: () => void): Jetable;
  onDidChangeCursorSelection(fn: () => void): Jetable;
  onDidChangeModel(fn: () => void): Jetable;
  onDidChangeModelOptions(fn: () => void): Jetable;
  onDidBlurEditorText(fn: () => void): Jetable;
  onDidFocusEditorText(fn: () => void): Jetable;
  onContextMenu(fn: (e: EvenementMenu) => void): Jetable;
  addCommand(touches: number, fn: () => void): unknown;
  updateOptions(o: object): void;
  layout(): void;
}

export interface EditeurDiffMonaco extends Jetable {
  updateOptions(o: object): void;
  layout(): void;
}

type ModeleJetable = Jetable & { isDisposed(): boolean };

export interface MonacoEditeurs<
  E extends EditeurMonaco = EditeurMonaco,
  D extends EditeurDiffMonaco = EditeurDiffMonaco,
  Mo extends ModeleJetable = ModeleJetable,
> {
  editor: {
    create(el: HTMLElement, o: object): E;
    createDiffEditor(el: HTMLElement, o: object): D;
    createModel(texte: string, langue: string): Mo;
    onDidChangeMarkers(fn: () => void): Jetable;
    setTheme(nom: string): void;
  };
  languages: { registerDocumentFormattingEditProvider(langue: string, p: object): Jetable };
  KeyMod: { CtrlCmd: number; Alt: number };
  KeyCode: { KeyS: number; Backslash: number };
}

export interface RappelsEditeurs<Mo = unknown> {
  curseur(): void;
  contenuPrincipal(): void;
  selection(): void;
  modeleChange(): void;
  optionsModele(): void;
  completer(): void;
  flouPrincipal(): void;
  menu(e: MouseEvent): void;
  focusGauche(): void;
  focusDroit(): void;
  contenuDroit(): void;
  flouDroit(): void;
  /** Ctrl+S reçu par Monaco, après le raccourci de la fenêtre qui enregistre le panneau actif. */
  enregistrerAutre(): void;
  redimension(): void;
  problemes(): void;
  formaterPython(modele: Mo): unknown;
}

export interface ElementsEditeurs {
  principal: HTMLElement;
  diff: HTMLElement | null;
  droit: HTMLElement | null;
}

export interface Editeurs<
  E extends EditeurMonaco = EditeurMonaco,
  D extends EditeurDiffMonaco = EditeurDiffMonaco,
  Mo extends ModeleJetable = ModeleJetable,
> {
  instance: E;
  /** Éditeur du panneau droit, créé au premier appel ; `null` sans son conteneur ou après `liberer`. */
  droit(): E | null;
  /** Éditeur de différences et modèle d'origine, créés au premier appel ; `null` sans leur conteneur ou après `liberer`. */
  differences(): { diff: D; original: Mo } | null;
  /** Abonnements, observateur et éditeurs vivants (0 après `liberer`). */
  readonly ressources: number;
  appliquerPreferences(s: ReglagesEditeur | null | undefined): void;
  mettreEnPage(): void;
  liberer(): void;
}

// Une fois par page (Monaco est global) : formateur Python et suivi des marqueurs.
let globauxEnregistres = false;

/** Défilement et curseur animés, sauf en mouvement réduit : choix du compte lu dans les réglages reçus (l'état de la page peut ne pas l'avoir encore pris), sinon poste ; le curseur animé est celui de l'éditeur principal. */
function optionsMouvement(
  s: ReglagesEditeur | null | undefined,
  principal: boolean,
): Record<string, unknown> {
  const reduit = mouvementReduitPour(lireChoixMouvement(s?.ui_motion));
  return {
    smoothScrolling: !reduit,
    ...(principal
      ? { cursorBlinking: reduit ? "blink" : "smooth", cursorSmoothCaretAnimation: reduit ? "off" : "on" }
      : {}),
  };
}

function options(p: PreferencesEditeur, theme: string): Record<string, unknown> {
  return {
    value: "",
    language: "plaintext",
    theme,
    automaticLayout: false,
    minimap: p.minimap,
    glyphMargin: true,
    fontSize: p.fontSize,
    fontFamily: p.fontFamily,
    lineHeight: 22,
    lineNumbers: p.lineNumbers,
    tabSize: p.tabSize,
    insertSpaces: p.insertSpaces,
    wordWrap: p.wordWrap,
    scrollBeyondLastLine: false,
    padding: { top: 12, bottom: 12 },
    bracketPairColorization: { enabled: true },
    contextmenu: false,
    stickyScroll: { enabled: true, maxLineCount: 5 },
  };
}

// Éditeurs créés : plus rien à préchauffer ; préchauffage déjà lancé : pas une seconde fois.
let monacoServi = false;
let prechauffageLance = false;

/** Crée puis libère, hors écran et sans toucher au thème global, un éditeur puis un éditeur de différences aux réglages du compte, chacun dans sa tranche (sautée si les vrais éditeurs existent déjà) : polices mesurées et services de Monaco prêts avant la première ouverture. */
export function prechaufferEditeurs(
  monaco: MonacoEditeurs,
  reglages: ReglagesEditeur | null | undefined,
  tranche: (f: () => void) => void = (f) => f(),
): void {
  if (monacoServi || prechauffageLance) return;
  prechauffageLance = true;
  const o = { ...options(preferencesEditeur(reglages), ""), ...optionsMouvement(reglages, false) };
  delete o.theme;
  const horsEcran = (creer: (hote: HTMLElement) => { dispose(): void }) => (): void => {
    if (monacoServi) return;
    const hote = document.createElement("div");
    hote.style.cssText = "position:fixed;left:-10000px;top:0;width:640px;height:420px;visibility:hidden";
    document.body.appendChild(hote);
    try {
      creer(hote).dispose();
    } catch (err) {
      journal.debug("[editor] warm-up skipped:", err);
    } finally {
      hote.remove();
    }
  };
  tranche(horsEcran((hote) => monaco.editor.create(hote, o)));
  tranche(horsEcran((hote) => monaco.editor.createDiffEditor(hote, { automaticLayout: false })));
}

/** Crée l'éditeur principal, les deux autres à leur premier besoin (sans option de thème : le thème global reste celui de la page) ; tout ce qu'ils posent est libéré par `liberer`. */
export function creerEditeurs<E extends EditeurMonaco, D extends EditeurDiffMonaco, Mo extends ModeleJetable>(
  monaco: MonacoEditeurs<E, D, Mo>,
  el: ElementsEditeurs,
  reglages: ReglagesEditeur | null | undefined,
  r: RappelsEditeurs<Mo>,
): Editeurs<E, D, Mo> {
  monacoServi = true;
  let prefs = preferencesEditeur(reglages);
  let courants = reglages;
  let prefsAppliquees = false;
  const theme = themeEditeur(reglages);
  const jetables: Jetable[] = [];
  const garder = (j: Jetable): void => {
    jetables.push(j);
  };
  const instance = markRaw(
    monaco.editor.create(el.principal, {
      ...options(prefs, theme),
      ...optionsMouvement(reglages, true),
      renderWhitespace: "selection",
      "semanticHighlighting.enabled": true,
      suggest: { showWords: false },
    }),
  );
  garder(instance.onDidChangeCursorPosition(r.curseur));
  garder(instance.onDidChangeModelContent(r.contenuPrincipal));
  garder(instance.onDidChangeCursorSelection(r.selection));
  garder(instance.onDidChangeModel(r.modeleChange));
  garder(instance.onDidChangeModelOptions(r.optionsModele));
  instance.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Backslash, r.completer);
  if (!globauxEnregistres) {
    globauxEnregistres = true;
    try {
      monaco.languages.registerDocumentFormattingEditProvider("python", {
        provideDocumentFormattingEdits: (m: Mo) => r.formaterPython(m),
      });
    } catch (err) {
      journal.debug("[editor] python formatter not registered:", err);
    }
    try {
      monaco.editor.onDidChangeMarkers(() => r.problemes());
    } catch (err) {
      journal.debug("[editor] markers listener not registered:", err);
    }
  }
  garder(instance.onDidBlurEditorText(r.flouPrincipal));
  // Une commande Monaco vaut pour tous ses éditeurs (la dernière posée l'emporte) : Ctrl+S n'en a qu'une, posée ici.
  instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, r.enregistrerAutre);
  garder(
    instance.onContextMenu((e) => {
      e.event.preventDefault();
      e.event.stopPropagation();
      r.menu(e.event.browserEvent);
    }),
  );

  garder(instance.onDidFocusEditorText(r.focusGauche));

  let libere = false;
  let diff: D | null = null;
  let originalModel: Mo | null = null;
  function differences(): { diff: D; original: Mo } | null {
    if (!diff && el.diff && !libere) {
      const d = markRaw(
        monaco.editor.createDiffEditor(el.diff, {
          automaticLayout: false,
          originalEditable: false,
          readOnly: false,
          renderSideBySide: true,
        }),
      );
      if (prefsAppliquees) d.updateOptions(prefs);
      originalModel = markRaw(monaco.editor.createModel("", "plaintext"));
      diff = d;
    }
    return diff && originalModel && !libere ? { diff, original: originalModel } : null;
  }

  let instance2: E | null = null;
  function droit(): E | null {
    if (!instance2 && el.droit && !libere) {
      const o = { ...options(prefs, ""), ...optionsMouvement(courants, false) };
      delete o.theme;
      const d = markRaw(monaco.editor.create(el.droit, o));
      garder(d.onDidFocusEditorText(r.focusDroit));
      garder(d.onDidChangeCursorPosition(r.curseur));
      garder(d.onDidChangeModelContent(r.contenuDroit));
      garder(d.onDidBlurEditorText(r.flouDroit));
      garder(
        d.onContextMenu((e) => {
          e.event.preventDefault();
          e.event.stopPropagation();
        }),
      );
      instance2 = d;
    }
    return libere ? null : instance2;
  }

  let observateur: ResizeObserver | null = null;
  const conteneur = el.principal.parentElement;
  if (typeof ResizeObserver !== "undefined" && conteneur) {
    observateur = new ResizeObserver(() => r.redimension());
    observateur.observe(conteneur);
  }

  return {
    instance,
    droit,
    differences,
    get ressources() {
      if (libere) return 0;
      return jetables.length + (observateur ? 1 : 0) + 1 + (instance2 ? 1 : 0) + (diff ? 1 : 0);
    },
    /** Préférences sur les éditeurs créés, le panneau droit compris ; ceux créés ensuite les reprennent. */
    appliquerPreferences(s) {
      prefs = preferencesEditeur(s);
      courants = s;
      prefsAppliquees = true;
      // L'éditeur de différences garde le défilement d'origine de Monaco, comme à sa création.
      for (const ed of [instance, instance2, diff]) {
        try {
          ed?.updateOptions(ed === diff ? prefs : { ...prefs, ...optionsMouvement(s, ed === instance) });
        } catch (err) {
          journal.debug("[editor] options update skipped:", err);
        }
      }
    },
    /** Mise en page explicite (`automaticLayout: false`) : minimap et retour à la ligne recalculés. */
    mettreEnPage() {
      try {
        instance.layout();
        diff?.layout();
      } catch (err) {
        journal.debug("[editor] layout skipped:", err);
      }
    },
    liberer() {
      if (libere) return;
      libere = true;
      observateur?.disconnect();
      observateur = null;
      for (const j of jetables.splice(0)) {
        try {
          j.dispose();
        } catch (err) {
          journal.debug("[editor] already disposed:", err);
        }
      }
      for (const j of [originalModel, instance, instance2, diff]) {
        try {
          if (j && !("isDisposed" in j && j.isDisposed())) j.dispose();
        } catch (err) {
          journal.debug("[editor] already disposed:", err);
        }
      }
    },
  };
}
