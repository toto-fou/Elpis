// SPDX-License-Identifier: MIT
/** packages/db/src/verrou.ts — verrou asynchrone FIFO avec délai d'attente (jamais d'attente bloquante). */
import { DelaiDepasse, Places } from "@elpis/common";

import { ErreurOperation } from "./erreurs";

export class Verrou {
  private readonly place = new Places();

  /** Rend la fonction de libération ; lève ErreurOperation(message) au-delà de `delaiMs`. */
  async prendre(delaiMs: number, message: string): Promise<() => void> {
    try {
      return await this.place.take({ ms: delaiMs });
    } catch (e) {
      throw e instanceof DelaiDepasse ? new ErreurOperation(message) : e;
    }
  }
}
