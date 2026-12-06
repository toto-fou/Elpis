// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/echec.ts — message d'un échec HTTP de l'éditeur : un texte par écran, rien de plus quand la session est finie ou la réponse périmée. */
import { messageEchec } from "../../platform/http/resultat";
import type { ApiResult } from "../../platform/http/resultat";

export const SUITE_ECHEC = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

type Toast = (message: string, type?: string) => void;

interface OptionsSignal {
  readonly detail?: boolean;
  readonly reseau?: string;
  /** Niveau du toast (erreur par défaut). */
  readonly type?: string;
}

/** Toast d'erreur d'une issue en échec ; faux quand il n'y a rien à dire (fin de session déjà annoncée, réponse périmée, requête abandonnée). */
export function signaler(
  showToast: Toast,
  r: ApiResult<unknown>,
  repli: string,
  opts: OptionsSignal = {},
): boolean {
  const m = messageEchec(r, repli, opts);
  if (m === null) return false;
  showToast(m, opts.type ?? "error");
  return true;
}
