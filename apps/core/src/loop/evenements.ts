// SPDX-License-Identifier: MIT
/** apps/core/src/loop/evenements.ts — sending of a stream event by the loop; registry in @elpis/contracts. */
import { estErreurAnnulation } from "@elpis/common";
import type { Dict } from "@elpis/common";

type Evenement = Dict;
export type SurEvenement = ((e: Evenement) => void | Promise<void>) | null | undefined;

/** L'événement part au flux ; une panne du consommateur est tue, une annulation remonte. */
export async function emit(onEvent: SurEvenement, ev: Evenement): Promise<void> {
  if (!onEvent) return;
  try {
    await onEvent(ev);
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
  }
}
