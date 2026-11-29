// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/domaine.ts — domaines injectés de la racine elle-même : couche commune (toasts, fenêtre, menu contextuel) et cartes de connexion. */
import type { MethodeConnexionSso } from "@elpis/contracts";
import { inject, provide } from "vue";
import type { InjectionKey } from "vue";

import type { ErreurRetour } from "../../features/auth/sso";
import type { EtatFenetre, MenuContextuel, Toast } from "./chrome";

export interface DomaineChrome {
  systemAlert: string;
  announcerText: string;
  announcerAssertive: boolean;
  toasts: Toast[];
  removeToast(id: number, avecExpiration?: boolean): void;
  pauseToast(id: number): void;
  reprendreToast(id: number): void;
  modalState: EtatFenetre;
  modalInputRef: HTMLInputElement | null;
  modalCancelRef: HTMLButtonElement | null;
  modalDialogRef: HTMLElement | null;
  onModalTabKey(e: KeyboardEvent): void;
  handleModalSubmit(): void;
  handleModalChoice(id: string): void;
  modalTypedBlocked(): boolean;
  handleModalCancel(): void;
  contextMenu: MenuContextuel;
  onContextMenuKeydown(e: KeyboardEvent): void;
  handleContextAction(action: string): void;
  /** Sélection multiple de l'explorateur (absente sur la console, qui n'a pas d'éditeur). */
  explorerMultiCount?: (item: unknown) => number;
}

export interface DomaineConnexion {
  user: unknown;
  /** Vrai tant que la session n'est pas connue : la carte de connexion n'est pas peinte. */
  sessionEnAttente?: boolean;
  mustChangePassword: boolean;
  loginConfig: Record<string, unknown>;
  loginForm: { username: string; password: string };
  loginError: string;
  isLoading: boolean;
  newPasswordForce: string;
  login(): unknown;
  submitForcePasswordChange(): unknown;
  /** Méthodes de connexion externes proposées ; absent ou vide : l'écran de connexion reste celui du formulaire local. */
  loginMethods?: readonly MethodeConnexionSso[];
  ssoBusy?: boolean;
  ssoError?: string;
  authRetour?: ErreurRetour | null;
  preuveUsername?: string | null;
  preuveMotDePasse?: string;
  preuveBusy?: boolean;
  preuveError?: string;
  startSso?(id: string): unknown;
  envoyerPreuve?(): unknown;
  annulerPreuve?(): unknown;
}

export const CLE_CHROME: InjectionKey<DomaineChrome> = Symbol("elpis:racine:chrome");
export const CLE_CONNEXION: InjectionKey<DomaineConnexion> = Symbol("elpis:racine:connexion");

/** Fournit les deux domaines de la racine depuis son objet ; à appeler dans le `setup` de la racine. */
export function fournirDomainesRacine(racine: object): void {
  provide(CLE_CHROME, racine as DomaineChrome);
  provide(CLE_CONNEXION, racine as DomaineConnexion);
}

export function domaineRacine<T>(cle: InjectionKey<T>): T {
  const valeur = inject(cle, null);
  if (valeur === null) throw new Error(`domaine de la racine non fourni : ${String(cle.description)}`);
  return valeur;
}
