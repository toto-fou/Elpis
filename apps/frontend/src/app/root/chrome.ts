// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/chrome.ts — couche commune à toutes les vues : toasts, annonces aux lecteurs d'écran, fenêtre de confirmation, de saisie ou de choix, menu contextuel. */
import { nextTick, ref } from "vue";
import type { Ref } from "vue";

import { journal } from "../../platform/journal";
import { gardeFocus, piegerTab } from "../../utils/focus";

export interface OptionsToast {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void;
  /** Un toast de même clé encore affiché est mis à jour sur place, sa durée relancée. */
  cle?: string;
}

export interface Toast {
  id: number;
  message: string;
  type: string;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void;
  cle?: string;
  _timer?: ReturnType<typeof setTimeout>;
}

export interface ChoixFenetre {
  id: string;
  label: string;
  tone?: "primary" | "danger" | "neutral" | string;
}

type Resolution = (v: string | boolean | null) => void;

export interface EtatFenetre {
  isOpen: boolean;
  type: "confirm" | "prompt" | "choice";
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  isDanger: boolean;
  inputValue: string;
  placeholder: string;
  requireText?: string;
  /** Ligne d'information arrivée après l'ouverture (`""` : réservée, encore vide), sous le message. */
  note?: string;
  /** La note est attendue : une validation demandée entre-temps est retenue jusqu'à son arrivée. */
  attente?: boolean;
  validationRetenue?: boolean;
  choices?: ChoixFenetre[];
  resolve: Resolution | null;
}

export interface MenuContextuel {
  isOpen: boolean;
  x: number;
  y: number;
  type: string;
  item: ElementMenu | null;
}

export interface ElementMenu {
  id?: string;
  title?: string;
  path?: string;
  [cle: string]: unknown;
}

const fenetreFermee = (): EtatFenetre => ({
  isOpen: false,
  type: "confirm",
  title: "",
  message: "",
  confirmLabel: "Confirmer",
  cancelLabel: "Annuler",
  isDanger: false,
  inputValue: "",
  placeholder: "",
  resolve: null,
});

const MAX_ERREURS_PERSISTANTES = 5;

export function creerToasts() {
  const toasts = ref<Toast[]>([]);
  // Échéance d'un toast qui court, temps restant d'un toast en pause (survol, focus).
  const fins = new Map<number, number>();
  const restes = new Map<number, number>();

  /** Deux toasts identiques sans action ne s'empilent pas ; une erreur reste affichée jusqu'à sa fermeture, sauf durée explicite. */
  function showToast(message: string, type?: string, opts: OptionsToast = {}): number {
    const genre = type || "success";
    const persistant = genre === "error" && typeof opts.duration !== "number";
    const duree = typeof opts.duration === "number" ? opts.duration : 4000;
    const deCle = opts.cle ? toasts.value.find((x) => x.cle === opts.cle) : undefined;
    if (deCle) {
      const action = typeof opts.onAction === "function";
      const actionLabel = action ? opts.actionLabel : undefined;
      Object.assign(deCle, {
        message,
        type: genre,
        actionLabel,
        onAction: opts.onAction,
        onExpire: opts.onExpire,
      });
      if (deCle._timer) clearTimeout(deCle._timer);
      deCle._timer = undefined;
      // En pause (survol, focus), la durée relancée attend la fin de la pause.
      if (persistant) restes.delete(deCle.id);
      else if (restes.has(deCle.id)) restes.set(deCle.id, duree);
      else armer(deCle, duree);
      return deCle.id;
    }
    if (!opts.actionLabel && !opts.onExpire) {
      const meme = toasts.value.find(
        (x) => x.message === message && x.type === genre && !x.actionLabel && !x.onExpire,
      );
      if (meme) {
        if (meme._timer) clearTimeout(meme._timer);
        meme._timer = undefined;
        // En pause (survol, focus), la durée relancée attend la fin de la pause.
        if (persistant) restes.delete(meme.id);
        else if (restes.has(meme.id)) restes.set(meme.id, duree);
        else armer(meme, duree);
        return meme.id;
      }
    }
    const id = Date.now() + Math.random();
    const toast: Toast = { id, message, type: genre };
    if (opts.actionLabel && typeof opts.onAction === "function") {
      toast.actionLabel = opts.actionLabel;
      toast.onAction = opts.onAction;
    }
    if (typeof opts.onExpire === "function") toast.onExpire = opts.onExpire;
    if (opts.cle) toast.cle = opts.cle;
    toasts.value.push(toast);
    if (persistant) {
      const erreurs = toasts.value.filter((x) => x.type === "error" && !x._timer);
      if (erreurs.length > MAX_ERREURS_PERSISTANTES) removeToast(erreurs[0]?.id ?? id);
      return id;
    }
    armer(toast, duree);
    return id;
  }

  function armer(t: Toast, duree: number): void {
    fins.set(t.id, Date.now() + duree);
    t._timer = setTimeout(() => removeToast(t.id, true), duree);
  }

  /** Toast survolé ou qui a le focus : sa minuterie s'arrête (« Annuler » reste à portée). */
  function pauseToast(id: number): void {
    const t = toasts.value.find((x) => x.id === id);
    if (!t?._timer) return;
    clearTimeout(t._timer);
    t._timer = undefined;
    restes.set(id, (fins.get(id) ?? Date.now() + 4000) - Date.now());
  }

  /** Fin du survol et du focus : la minuterie repart pour le temps qui restait (1,5 s au moins). */
  function reprendreToast(id: number): void {
    const t = toasts.value.find((x) => x.id === id);
    const reste = restes.get(id);
    restes.delete(id);
    if (t && reste !== undefined && !t._timer) armer(t, Math.max(reste, 1500));
  }

  function removeToast(id: number, avecExpiration?: boolean): void {
    const t = toasts.value.find((x) => x.id === id);
    if (t?._timer) clearTimeout(t._timer);
    fins.delete(id);
    restes.delete(id);
    toasts.value = toasts.value.filter((x) => x.id !== id);
    if (avecExpiration && t?.onExpire) {
      try {
        t.onExpire();
      } catch (err) {
        journal.avertir("[app] toast expiry callback failed", err);
      }
    }
  }

  return { toasts, showToast, removeToast, pauseToast, reprendreToast };
}

/** Région sr-only unique : annonce les événements sans interface dédiée (fin de génération, choix de modèle…). */
export function creerAnnonceur() {
  const announcerText = ref("");
  const announcerAssertive = ref(false);
  let minuterie: ReturnType<typeof setTimeout> | null = null;
  function announce(message: unknown, assertif?: boolean): void {
    announcerAssertive.value = !!assertif;
    // Vider puis remplir au tick suivant : le même texte annoncé deux fois est relu.
    announcerText.value = "";
    if (minuterie) clearTimeout(minuterie);
    minuterie = setTimeout(() => {
      announcerText.value = String(message || "");
    }, 30);
  }
  return { announcerText, announcerAssertive, announce };
}

export function creerFenetre() {
  const modalState = ref<EtatFenetre>(fenetreFermee());
  const modalInputRef: Ref<HTMLInputElement | null> = ref(null);
  const modalDialogRef: Ref<HTMLElement | null> = ref(null);
  const modalCancelRef: Ref<HTMLButtonElement | null> = ref(null);
  const garde = gardeFocus();

  function onModalTabKey(e: KeyboardEvent): void {
    piegerTab(e, modalDialogRef.value);
  }

  function ouvrir(etat: Partial<EtatFenetre>, focus: Ref<HTMLElement | null>): void {
    garde.remember();
    modalState.value = { ...fenetreFermee(), ...etat, isOpen: true };
    void nextTick(() => focus.value?.focus());
  }

  // `suite` : note arrivée après l'ouverture, sur sa ligne réservée ; une validation demandée avant ne passe que si elle est vide.
  function openConfirm(
    title: string,
    message?: string,
    isDanger?: boolean,
    confirmLabel?: string,
    cancelLabel?: string,
    suite?: Promise<string>,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const fin = (v: unknown): void => resolve(v === true);
      ouvrir(
        {
          title,
          message: message || "",
          isDanger: !!isDanger,
          confirmLabel: confirmLabel || (isDanger ? "Supprimer" : "Confirmer"),
          cancelLabel: cancelLabel || "Annuler",
          resolve: fin,
          ...(suite ? { note: "", attente: true } : {}),
        },
        modalCancelRef,
      );
      void suite
        ?.catch((err: unknown) => {
          journal.avertir("[app] confirmation note unavailable", err);
          return "";
        })
        .then((t) => {
          const m = modalState.value;
          if (!m.isOpen || m.resolve !== fin) return;
          m.note = t;
          m.attente = false;
          if (m.validationRetenue && !t) fermer(true);
        });
    });
  }

  function openPrompt(title: string, defaultValue?: string, placeholder?: string): Promise<string | null> {
    return new Promise((resolve) => {
      ouvrir(
        {
          type: "prompt",
          title,
          confirmLabel: "Valider",
          inputValue: defaultValue || "",
          placeholder: placeholder || "",
          resolve: (v) => resolve(typeof v === "string" ? v : null),
        },
        modalInputRef,
      );
    });
  }

  /** Choix à plus de deux issues ; rend l'identifiant choisi, ou null (Annuler, Échap, clic dehors). */
  function openChoice(
    title: string,
    message: string,
    choices: readonly ChoixFenetre[],
    cancelLabel?: string,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      ouvrir(
        {
          type: "choice",
          title,
          message: message || "",
          confirmLabel: "",
          cancelLabel: cancelLabel || "Annuler",
          choices: Array.isArray(choices) ? [...choices] : [],
          resolve: (v) => resolve(typeof v === "string" && v ? v : null),
        },
        modalCancelRef,
      );
    });
  }

  /** Confirmation saisie pour l'irréversible : le bouton ne s'active qu'une fois `word` recopié. */
  function openTypedConfirm(
    title: string,
    message: string,
    word: string,
    confirmLabel?: string,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      ouvrir(
        {
          title,
          message: message || "",
          confirmLabel: confirmLabel || "Confirmer",
          isDanger: true,
          requireText: word,
          resolve: (v) => resolve(v === true),
        },
        modalInputRef,
      );
    });
  }

  function modalTypedBlocked(): boolean {
    const m = modalState.value;
    if (!m.requireText) return false;
    return (
      String(m.inputValue || "")
        .trim()
        .toLowerCase() !== String(m.requireText).toLowerCase()
    );
  }

  function fermer(valeur: string | boolean | null): void {
    const m = modalState.value;
    m.resolve?.(valeur);
    m.isOpen = false;
    garde.restore();
  }

  function handleModalChoice(id: string): void {
    if (!modalState.value.isOpen || !modalState.value.resolve) return;
    fermer(id);
  }

  function handleModalSubmit(): void {
    const m = modalState.value;
    if (!m.isOpen || !m.resolve) return;
    if (modalTypedBlocked()) return;
    if (m.attente) {
      m.validationRetenue = true;
      return;
    }
    fermer(m.type === "prompt" ? m.inputValue || null : true);
  }

  function handleModalCancel(): void {
    fermer(false);
  }

  return {
    modalState,
    modalInputRef,
    modalDialogRef,
    modalCancelRef,
    onModalTabKey,
    openConfirm,
    openPrompt,
    openChoice,
    openTypedConfirm,
    modalTypedBlocked,
    handleModalChoice,
    handleModalSubmit,
    handleModalCancel,
  };
}

export function creerMenuContextuel() {
  const contextMenu = ref<MenuContextuel>({ isOpen: false, x: 0, y: 0, type: "", item: null });
  const garde = gardeFocus();

  const itemsMenu = (): HTMLElement[] => {
    const menu = document.getElementById("custom-context-menu");
    return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
  };

  /** Ouvert au clic droit, ou au clavier depuis un bouton « … » (position de la ligne quand l'événement n'en a pas). */
  function openContextMenu(event: MouseEvent | KeyboardEvent, type: string, item: ElementMenu | null): void {
    let cx = "clientX" in event ? event.clientX : 0;
    let cy = "clientY" in event ? event.clientY : 0;
    const declencheur = event.currentTarget instanceof Element ? event.currentTarget : null;
    if (!cx && !cy && declencheur) {
      const r = declencheur.getBoundingClientRect();
      cx = r.left;
      cy = r.bottom;
    }
    const x = Math.min(cx, window.innerWidth - 210);
    // Hauteur réelle du menu de fichier (une dizaine d'entrées) : il ne déborde pas du bas.
    const y = Math.max(8, Math.min(cy, window.innerHeight - (type === "chat" ? 230 : 360)));
    contextMenu.value = { isOpen: true, x, y, type, item };
    garde.remember();
    void nextTick(() => itemsMenu()[0]?.focus());
  }

  function closeContextMenu(): void {
    contextMenu.value.isOpen = false;
    garde.restore();
  }

  /** Flèches, Début et Fin entre les entrées ; Échap passe par la cascade globale. */
  function onContextMenuKeydown(e: KeyboardEvent): void {
    if (!contextMenu.value.isOpen) return;
    const items = itemsMenu();
    if (items.length === 0) return;
    const cur = items.indexOf(document.activeElement as HTMLElement);
    let cible: HTMLElement | undefined;
    if (e.key === "ArrowDown") cible = items[(cur + 1 + items.length) % items.length];
    else if (e.key === "ArrowUp") cible = items[(cur - 1 + items.length) % items.length];
    else if (e.key === "Home") cible = items[0];
    else if (e.key === "End") cible = items[items.length - 1];
    else return;
    e.preventDefault();
    cible?.focus();
  }

  return { contextMenu, openContextMenu, closeContextMenu, onContextMenuKeydown };
}
