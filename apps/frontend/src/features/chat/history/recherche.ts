// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/recherche.ts — recherche dans la conversation (surlignage différé) et dans l'historique des chats (titres du volet filtrés aussitôt, requête différée qui les complète, seule la dernière s'applique). */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { ClientHttp } from "../../../platform/http/client";
import { journal } from "../../../platform/journal";
import { capturerSession } from "../../auth/garde-session";

/** Réponse de la recherche : la liste est lue champ par champ plus bas, un corps inattendu donne une liste vide. */
const schemaRecherche = z.unknown();

interface ResultatRecherche {
  id?: string;
  title?: string;
  [cle: string]: unknown;
}

interface RechercheChat {
  messageSearch: Ref<string>;
  messageSearchActive: Ref<boolean>;
  messageSearchQ: Ref<string>;
  resetMessageSearch(): void;
  chatSearch: Ref<string | null>;
  chatSearchResults: Ref<ResultatRecherche[]>;
  isSearchingChats: Ref<boolean>;
  searchOpen: Ref<boolean>;
  chatSearchRef: Ref<HTMLInputElement | null>;
  openChatSearch(): void;
  closeChatSearch(): void;
  cancelPendingSearch(): void;
}

/** Ce que les fabriques portées reçoivent de Vue (l'instance unique du pont, aussi la doublure du harnais Node). */
export type VueFabrique = Pick<typeof Vue, "ref" | "watch" | "nextTick">;

export const DELAI_SURLIGNAGE_MS = 250;
export const DELAI_RECHERCHE_MS = 300;

function lireResultats(corps: unknown): ResultatRecherche[] {
  const items = corps && typeof corps === "object" ? (corps as { items?: unknown }).items : null;
  return Array.isArray(items)
    ? items.filter((x): x is ResultatRecherche => !!x && typeof x === "object")
    : [];
}

type LigneTrouvee = { readonly id?: unknown; readonly title?: unknown };

/** Titre qui contient la saisie, casse ignorée (la recherche du serveur porte sur les titres). */
export function titreCorrespond(titre: unknown, saisie: string): boolean {
  const q = saisie.trim().toLocaleLowerCase();
  const t = String(titre ?? "").toLocaleLowerCase();
  return !!q && t.includes(q);
}

/** Résultats affichés : titres du volet d'abord, dans leur ordre, puis ceux que le serveur ajoute à la suite. */
export function fusionnerResultats<C extends LigneTrouvee, S extends LigneTrouvee>(
  saisie: string,
  connus: readonly C[],
  serveur: readonly S[],
): (C | S)[] {
  const out: (C | S)[] = connus.filter((c) => titreCorrespond(c.title, saisie));
  const vus = new Set(out.map((c) => String(c.id)));
  for (const r of serveur) {
    if (vus.has(String(r.id))) continue;
    vus.add(String(r.id));
    out.push(r);
  }
  return out;
}

/** Même contrat que l'ancien `setupChatSearch(vue, refs, { fetchAuth })` de chat/_search.js. */
export function creerRechercheChat(
  vue: VueFabrique,
  _refs: unknown,
  ctx: {
    http: ClientHttp;
    showToast(message: string, type?: string): void;
  },
): RechercheChat {
  const { ref, watch, nextTick } = vue;
  const { http, showToast } = ctx;
  const messageSearch = ref("");
  const messageSearchActive = ref(false);
  // Miroir différé de la saisie : seul lui re-rend les lignes ; l'effacement est immédiat.
  const messageSearchQ = ref("");
  let minuteurSurlignage: ReturnType<typeof setTimeout> | undefined;
  watch(messageSearch, (val) => {
    clearTimeout(minuteurSurlignage);
    const v = val == null ? "" : String(val);
    if (!v.trim()) {
      messageSearchQ.value = "";
      return;
    }
    minuteurSurlignage = setTimeout(() => {
      messageSearchQ.value = v;
    }, DELAI_SURLIGNAGE_MS);
  });
  watch(messageSearchActive, (actif) => {
    if (actif) return;
    clearTimeout(minuteurSurlignage);
    messageSearchQ.value = "";
  });

  function resetMessageSearch(): void {
    messageSearch.value = "";
    messageSearchActive.value = false;
  }

  const chatSearch = ref<string | null>("");
  const chatSearchResults = ref<ResultatRecherche[]>([]);
  const isSearchingChats = ref(false);
  const searchOpen = ref(false);
  const chatSearchRef = ref<HTMLInputElement | null>(null);

  function openChatSearch(): void {
    searchOpen.value = true;
    void nextTick(() => chatSearchRef.value?.focus());
  }

  function closeChatSearch(): void {
    chatSearch.value = "";
    searchOpen.value = false;
  }

  let minuteurRecherche: ReturnType<typeof setTimeout> | null = null;
  // Jeton : une réponse lente d'une requête dépassée n'écrit rien et n'éteint pas l'indicateur.
  let sequence = 0;

  // One message until a search succeeds again (a failing search would otherwise warn on every keystroke).
  let echecSignale = false;
  function signalerRechercheEchouee(cause: unknown, sessionActive: () => boolean): void {
    journal.avertir("[chat] chat search failed", cause);
    if (echecSignale || !sessionActive()) return;
    echecSignale = true;
    showToast(
      "La recherche n'a pas abouti. Réessayez, ou demandez à votre administrateur si le problème persiste.",
      "error",
    );
  }

  async function chercher(q: string, seq: number): Promise<void> {
    const sessionActive = capturerSession(http.session);
    const r = await http.requete(
      "/api/saved/chats/search?q=" + encodeURIComponent(q),
      {},
      { schema: schemaRecherche },
    );
    if (seq === sequence) {
      if (r.type === "ok") {
        echecSignale = false;
        chatSearchResults.value = lireResultats(r.valeur);
      } else if (r.type !== "perime" && r.type !== "annulation") {
        signalerRechercheEchouee(r.type, sessionActive);
      }
      isSearchingChats.value = false;
    }
  }

  watch(chatSearch, (val) => {
    if (minuteurRecherche) clearTimeout(minuteurRecherche);
    minuteurRecherche = null;
    // Chaque frappe périme la requête en vol : sa réponse n'écrit plus rien.
    const seq = ++sequence;
    if (!val || !String(val).trim()) {
      chatSearchResults.value = [];
      isSearchingChats.value = false;
      return;
    }
    // Réponse précédente gardée pour ce qui correspond encore : rien ne clignote entre deux frappes.
    const gardes = chatSearchResults.value.filter((r) => titreCorrespond(r.title, String(val)));
    if (gardes.length !== chatSearchResults.value.length) chatSearchResults.value = gardes;
    isSearchingChats.value = true;
    minuteurRecherche = setTimeout(() => {
      minuteurRecherche = null;
      void chercher(String(val), seq);
    }, DELAI_RECHERCHE_MS);
  });

  function cancelPendingSearch(): void {
    if (minuteurRecherche) clearTimeout(minuteurRecherche);
    minuteurRecherche = null;
    sequence++;
    isSearchingChats.value = false;
  }

  return {
    messageSearch,
    messageSearchActive,
    messageSearchQ,
    resetMessageSearch,
    chatSearch,
    chatSearchResults,
    isSearchingChats,
    searchOpen,
    chatSearchRef,
    openChatSearch,
    closeChatSearch,
    cancelPendingSearch,
  };
}
