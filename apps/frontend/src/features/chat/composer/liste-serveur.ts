// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/liste-serveur.ts — liste lue au serveur pour les menus du composeur (skills, prompts, gabarits) : gardée 30 s, périmée par l'événement de changement des Paramètres. */
import { getCurrentScope, onScopeDispose, ref } from "vue";
import type { Ref } from "vue";
import { journal } from "../../../platform/journal";
import { capturerSession, onGenerationChange } from "../../auth/garde-session";
import type { GestionnaireSession } from "../../auth/session";

const CACHE_MS = 30000;

interface ListeServeur<T> {
  /** Dernière liste lue, `null` tant qu'aucune lecture n'a été tentée : les menus la montrent telle quelle. */
  readonly items: Ref<T[] | null>;
  /** Relit la liste si elle a plus de 30 s ou a été périmée ; `lire` rend `null` pour un échec (liste gardée, vide si inconnue). */
  charger(force?: boolean): Promise<T[]>;
}

export function listeServeur<T>(
  evenement: string,
  lire: () => Promise<T[] | null>,
  surEchec?: () => void,
  /** Session the list belongs to: a change drops it; an answer landing after the session ended is neither stored nor announced. */
  session?: GestionnaireSession,
): ListeServeur<T> {
  const items = ref<T[] | null>(null) as Ref<T[] | null>;
  let lueA = 0;
  let enVol: Promise<T[]> | null = null;
  let signale = false;
  const perimer = (): void => {
    lueA = 0;
  };
  globalThis.addEventListener?.(evenement, perimer);
  if (getCurrentScope()) onScopeDispose(() => globalThis.removeEventListener?.(evenement, perimer));
  // A list read for a former session is neither shown nor reused.
  onGenerationChange(session, () => {
    items.value = null;
    lueA = 0;
    enVol = null;
    signale = false;
  });

  async function relire(): Promise<T[]> {
    let liste: T[] | null = null;
    const sessionActive = capturerSession(session);
    try {
      liste = await lire();
    } catch (err) {
      journal.avertir(`[chat] server list "${evenement}" failed`, err);
    }
    if (!sessionActive()) return items.value ?? [];
    if (liste) {
      lueA = Date.now();
      signale = false;
    } else if (!signale) {
      signale = true;
      surEchec?.();
    }
    items.value = liste ?? items.value ?? [];
    return items.value;
  }

  function charger(force?: boolean): Promise<T[]> {
    if (!force && lueA && Date.now() - lueA < CACHE_MS) return Promise.resolve(items.value ?? []);
    if (enVol) return enVol;
    const pending = relire().finally(() => {
      if (enVol === pending) enVol = null;
    });
    enVol = pending;
    return pending;
  }

  return { items, charger };
}
