// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/session-garde.ts — garde de session : une réponse nulle après une déconnexion n'est pas une panne à afficher. */

export interface GardeSession {
  /** Génération de session courante, à capturer avant la requête. */
  generation(): number;
  /** Vrai si la session captée est toujours celle d'un utilisateur connecté. */
  vivante(generation: number): boolean;
}

/** Sans garde (tests, usage isolé) la session est réputée vivante. */
export function sessionVivante(garde: GardeSession | undefined, generation: number | undefined): boolean {
  return !garde || generation === undefined || garde.vivante(generation);
}
