// SPDX-License-Identifier: MIT
/** apps/core/src/erreur-bilingue.ts — erreurs de validation partagées interface/modèle : `message` français (routes), `en` anglais (résultat d'outil). */
import { HttpError } from "@elpis/common";

/** `HttpError` dont le texte anglais `en` est celui qu'un outil rend au modèle. */
export class HttpErrorEn extends HttpError {
  readonly en: string;

  constructor(statusCode: number, message: string, en: string) {
    super(statusCode, message);
    this.en = en;
  }
}

/** Refused list of custom agents: `message` is the French sentence of the Agents page, `en` the English one a tool gives the model. */
export class CustomAgentsError extends Error {
  readonly en: string;

  constructor(message: string, en: string) {
    super(message);
    this.name = "CustomAgentsError";
    this.en = en;
  }
}

/** Texte à rendre au modèle : l'anglais si l'erreur le porte, sinon son message. */
export function texteModele(e: Error): string {
  return e instanceof HttpErrorEn || e instanceof CustomAgentsError ? e.en : e.message;
}
