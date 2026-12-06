// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/echec.ts — console : toast d'échec d'une action (muet quand la session a fini ou que la réponse est périmée) et schéma d'objet libre pour les réponses sans contrat. */
import { z } from "zod";

import { messageEchec } from "../../platform/http/resultat";
import type { ApiResult } from "../../platform/http/resultat";
import type { CtxAdmin } from "./types";

/** Réponse JSON sans contrat : un objet, lu ensuite champ par champ avec repli (`objet`, `nombre`, `texte`). */
export const schemaObjet = z.record(z.string(), z.unknown());

interface OptionsEchec {
  /** Un refus du serveur donne son `detail` (sinon le texte de repli). */
  readonly detail?: boolean;
  /** Texte d'une coupure réseau quand l'écran a le sien. */
  readonly reseau?: string;
  /** Mutation dont l'issue est inconnue (réseau, panne serveur, réponse illisible) : « non confirmée : vérifiez la liste ». */
  readonly ambigu?: string;
}

/** Toast d'une lecture qui échoue : le message de l'écran vaut aussi pour une coupure réseau (il n'y a rien d'autre à dire). */
export function signalerLecture(
  ctx: Pick<CtxAdmin, "showToast">,
  r: ApiResult<unknown>,
  message: string,
): boolean {
  return signalerEchec(ctx, r, message, { reseau: message });
}

/** Message d'échec d'une issue, ou `null` s'il n'y a rien à ajouter. */
export function messageEchecAdmin(
  r: ApiResult<unknown>,
  repli: string,
  opts: OptionsEchec = {},
): string | null {
  const ambigu =
    r.type === "serveur" || r.type === "invalide" || (r.type === "reseau" && opts.reseau === undefined);
  if (opts.ambigu !== undefined && ambigu) return opts.ambigu;
  return messageEchec(r, repli, opts);
}

/** Toast d'erreur d'une issue en échec ; rend `true` si un message a été affiché. */
export function signalerEchec(
  ctx: Pick<CtxAdmin, "showToast">,
  r: ApiResult<unknown>,
  repli: string,
  opts: OptionsEchec = {},
): boolean {
  const message = messageEchecAdmin(r, repli, opts);
  if (message === null) return false;
  ctx.showToast(message, "error");
  return true;
}

/** Text of a screen zone (a test's error area, a form) for a failed call: the server's detail or the referral to the administrator; `null` when the session guard has said it all (session end, stale answer, abort). */
export function texteEchec(
  r: ApiResult<unknown>,
  repli = "Échec : demandez à votre administrateur.",
): string | null {
  return messageEchec(r, repli, { detail: true });
}
