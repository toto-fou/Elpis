<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TiroirFournisseurAuth.vue — SSO OpenID Connect : tiroir d'une source en assistant de quatre étapes (fournisseur, client, accès, activation), chacune enregistrée en passant à une autre. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import { DECONNEXION, MODELES_SSO, RETOUR, modeleDe } from "../../features/admin/conseils-sso";
import type { IdModeleSso } from "../../features/admin/conseils-sso";
import {
  ALGOS_JETON,
  etatFournisseur,
  lignesDroits,
  lignesRevendications,
  phraseDecision,
  phraseSecondFacteur,
} from "../../features/admin/identite";
import EtapesEssai from "./EtapesEssai.vue";
import ListeGroupesFournisseur from "./ListeGroupesFournisseur.vue";
import SectionDroitsFournisseur from "./SectionDroitsFournisseur.vue";

const AUCUNE_EXIGENCE = { required_acr: [], required_amr: [], mfa_acr: [] } as const;
const RAISON_ROLES_BLOQUES = "Groupes admin sans 2FA exigée : enregistrement indisponible";
const ETAPES = ["Fournisseur", "Client", "Accès", "Activation"] as const;
const IDS_MODELES = Object.keys(MODELES_SSO) as IdModeleSso[];

const adm = domaineAdmin();
const f = computed(() => adm.authTiroir);
const p = computed(() => adm.authFournisseur);
const bornes = computed(() => adm.authEtat?.bounds ?? null);
const general = computed(() => adm.authFige(""));
const actif = computed(() => !!p.value?.enabled);
const etape = ref(1);
const modele = ref<IdModeleSso>("autre");
const m = computed(() => MODELES_SSO[modele.value]);

/** Étape faite, d'après les réglages enregistrés. */
const faite = computed(() => {
  const x = p.value;
  return [!!x, !!x && x.client_id !== "" && x.has_secret, !!x && x.required_groups.length > 0, !!x?.enabled];
});
const titre = computed(() =>
  f.value?.nouveau ? "Nouvelle source" : (p.value?.label ?? f.value?.label ?? ""),
);
/** État de la vérification de l'émetteur : découverte, certificat, clés. */
const verification = computed(() => {
  const r = adm.authEssai;
  if (adm.authEssaiEnCours) return "cours";
  if (!r) return "";
  if (!r.ok || r.steps.length === 0 || r.steps.some((s) => s.level === "fail")) return "echec";
  return r.steps.some((s) => s.level === "warn") ? "avertissement" : "ok";
});
const aideFige = (champ: string, aide: string): string => adm.authFige(champ) || aide;
const adresse = (v: string): string | null =>
  !adm.authAdresses ? null : v === RETOUR ? adm.authAdresses.retour : adm.authAdresses.deconnexion;
const raisonSupprimer = computed(() => {
  const x = p.value;
  if (!x) return "";
  if (x.enabled) return "Désactiver d'abord";
  return x.identities > 0 ? "Comptes liés : les détacher (Comptes)" : "";
});

// À l'ouverture : modèle reconnu à l'émetteur, et première étape à faire.
watch(
  () => adm.authTiroir === null,
  (ferme) => {
    if (ferme || !f.value) return;
    modele.value = modeleDe(f.value.issuer);
    const i = faite.value.findIndex((ok) => !ok);
    etape.value = f.value.nouveau ? 1 : i === -1 ? 4 : i + 1;
  },
  { immediate: true },
);

/** Change d'étape ; les modifications partent avant (une nouvelle source, à la sortie de l'étape Client). */
async function aller(n: number): Promise<void> {
  const x = f.value;
  if (!x || n === etape.value || adm.authBusy) return;
  const enregistrer = x.nouveau ? n > 2 : adm.authModifie;
  if (enregistrer && !(await adm.authEnregistrer())) return;
  etape.value = n;
  await nextTick();
  const corps = adm.authDrawer?.querySelector("[data-etape-corps]");
  corps
    ?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)")
    ?.focus();
}
function verifier(): void {
  if (f.value?.issuer.trim()) void adm.authTester();
}
/** Coche ou décoche « Activée » ; refusée ou annulée, la case revient à l'état enregistré. */
async function basculer(ev: Event): Promise<void> {
  const caseActivee = ev.target as HTMLInputElement;
  await adm.authBasculer(!actif.value);
  caseActivee.checked = actif.value;
}
</script>

<template>
  <teleport to="body">
    <Transition name="adm-tiroir">
      <div
        v-if="f && adm.adminTab === 'oidc' && bornes"
        class="adm-drawer-backdrop"
        @click.self="adm.authFermer()"
      >
        <aside
          :ref="
            (el) => {
              adm.authDrawer = el as typeof adm.authDrawer;
            }
          "
          class="adm-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ent-tiroir-titre"
          tabindex="-1"
          @keydown.tab="adm.authTouche"
          @keydown.esc.stop="adm.authFermer()"
        >
          <header class="adm-drawer__head">
            <i class="ph ph-key adm-card__icon" aria-hidden="true"></i>
            <h2 id="ent-tiroir-titre" class="adm-drawer__title">{{ titre }}</h2>
            <span
              v-if="p"
              class="adm-pill"
              :class="{ 'adm-pill--warn': etatFournisseur(p).alerte }"
              data-etat-pastille
              >{{ etatFournisseur(p).libelle }}</span
            >
            <button
              type="button"
              class="adm-btn adm-btn--icon ml-auto"
              aria-label="Fermer"
              title="Fermer (Échap)"
              @click="adm.authFermer()"
            >
              <i class="ph ph-x" aria-hidden="true"></i>
            </button>
          </header>

          <ol class="ent-etapes" aria-label="Étapes">
            <li v-for="(nom, i) in ETAPES" :key="nom">
              <button
                type="button"
                class="ent-etape"
                :data-etape="i + 1"
                :aria-current="etape === i + 1 ? 'step' : undefined"
                :disabled="adm.authBusy"
                @click="aller(i + 1)"
              >
                <span class="ent-etape__num" :class="{ 'is-fait': faite[i] }" aria-hidden="true">
                  <i v-if="faite[i]" class="ph ph-check"></i><template v-else>{{ i + 1 }}</template>
                </span>
                {{ nom }}<span v-if="faite[i]" class="sr-only"> : faite</span>
              </button>
            </li>
          </ol>

          <p v-if="adm.authEtatTiroir" class="ent-bandeau" role="status" data-etat-tiroir>
            <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ adm.authEtatTiroir }}
          </p>

          <div :key="etape" class="adm-drawer__body ent-corps" :data-etape-corps="etape">
            <template v-if="etape === 1">
              <div class="adm-field">
                <span id="ent-modele-lbl" class="adm-field__label">Fournisseur</span>
                <div class="ent-modeles" role="radiogroup" aria-labelledby="ent-modele-lbl">
                  <label v-for="id in IDS_MODELES" :key="id" class="ent-modele" :data-modele="id">
                    <input v-model="modele" type="radio" name="ent-modele" class="sr-only" :value="id" />
                    {{ MODELES_SSO[id].nom }}
                  </label>
                </div>
              </div>
              <label class="adm-field">
                <span class="adm-field__label">Nom</span>
                <input
                  id="ent-label"
                  v-model="f.label"
                  class="set-input"
                  :maxlength="bornes.label_max"
                  :disabled="!!adm.authFige('label')"
                  :title="adm.authFige('label') || 'Affiché sur le bouton de connexion'"
                  placeholder="SSO du siège"
                />
              </label>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-id"
                  >Identifiant<code class="ent-tag">id</code></label
                >
                <input
                  id="ent-id"
                  v-model="f.id"
                  class="set-input font-mono text-xs"
                  autocomplete="off"
                  placeholder="sso-siege"
                  :disabled="!f.nouveau"
                  :title="
                    f.nouveau
                      ? 'Déduit du nom ; figé une fois la source ajoutée'
                      : 'Figé : dans les adresses déclarées'
                  "
                  @input="f.id_touche = true"
                />
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-issuer"
                  >Émetteur<code class="ent-tag">issuer</code></label
                >
                <div class="adm-field__row">
                  <input
                    id="ent-issuer"
                    v-model="f.issuer"
                    class="set-input flex-1 font-mono text-xs"
                    :placeholder="m.emetteur"
                    :disabled="!!adm.authFige('issuer')"
                    :title="aideFige('issuer', 'Exactement comme annoncé par le fournisseur')"
                    @change="verifier()"
                  />
                  <button
                    id="ent-tester"
                    type="button"
                    class="adm-btn adm-btn--quiet adm-btn--sm"
                    title="Découverte, certificat et clés de signature ; rien n'est écrit"
                    :disabled="adm.authEssaiEnCours || f.issuer.trim() === ''"
                    @click="adm.authTester()"
                  >
                    Vérifier
                  </button>
                </div>
                <div aria-live="polite" class="text-xs space-y-1" data-verification>
                  <p v-if="verification === 'cours'" class="flex items-center gap-1.5 text-slate-600">
                    <i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i> Vérification…
                  </p>
                  <p v-else-if="verification === 'ok'" id="ent-essai-synthese" class="ent-ok">✓ Trouvé</p>
                  <p
                    v-else-if="verification === 'avertissement'"
                    id="ent-essai-synthese"
                    class="text-amber-700"
                  >
                    ⚠ Trouvé, avec avertissement
                  </p>
                  <p v-else-if="verification === 'echec'" id="ent-essai-synthese" class="text-red-600">
                    ✗ Échec
                  </p>
                  <p v-if="adm.authEssaiErreur" id="ent-essai-erreur" class="adm-field__warn">
                    {{ adm.authEssaiErreur }}
                  </p>
                  <EtapesEssai
                    v-if="adm.authEssai && (verification === 'echec' || verification === 'avertissement')"
                    :steps="adm.authEssai.steps"
                  />
                </div>
              </div>
            </template>

            <template v-else-if="etape === 2">
              <div id="ent-conseils" class="ent-conseils" data-conseils>
                <p class="ent-conseils__tete">
                  Chez {{ modele === "autre" ? "le fournisseur" : m.nom
                  }}<span class="ent-conseils__chemin">{{ m.chemin }}</span>
                </p>
                <dl>
                  <template v-for="[cle, v] in m.lignes" :key="cle">
                    <dt :class="{ 'is-adresse': v === RETOUR || v === DECONNEXION }">{{ cle }}</dt>
                    <dd v-if="v === RETOUR || v === DECONNEXION" class="is-adresse">
                      <template v-if="adresse(v)">
                        <code
                          :id="v === RETOUR ? 'ent-retour' : 'ent-deconnexion'"
                          class="font-mono break-all flex-1"
                          >{{ adresse(v) }}</code
                        >
                        <button
                          type="button"
                          class="adm-btn adm-btn--icon"
                          :aria-label="'Copier ' + cle"
                          :aria-describedby="v === RETOUR ? 'ent-retour' : 'ent-deconnexion'"
                          :title="'Copier ' + cle"
                          :data-copier-retour="v === RETOUR ? '' : undefined"
                          :data-copier-deconnexion="v === DECONNEXION ? '' : undefined"
                          @click="adm.authCopier(adresse(v) ?? '')"
                        >
                          <i class="ph ph-copy" aria-hidden="true"></i>
                        </button>
                      </template>
                      <span v-else class="text-red-600 font-normal" data-adresse-manque>{{
                        adm.authAdressesManque
                      }}</span>
                    </dd>
                    <dd v-else>{{ v }}</dd>
                  </template>
                </dl>
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-client"
                  >ID client<code class="ent-tag">client_id</code></label
                >
                <input
                  id="ent-client"
                  v-model="f.client_id"
                  class="set-input font-mono text-xs"
                  :disabled="!!adm.authFige('client_id')"
                  :title="aideFige('client_id', 'Donné par le fournisseur')"
                />
              </div>
              <div class="adm-field">
                <label class="adm-field__label" for="ent-secret"
                  >Secret client<code class="ent-tag">client_secret</code></label
                >
                <input
                  id="ent-secret"
                  v-model="f.secret"
                  type="password"
                  autocomplete="new-password"
                  class="set-input"
                  :maxlength="bornes.secret_max"
                  :placeholder="p?.has_secret ? 'Inchangé' : 'Secret'"
                  :disabled="!!adm.authFige('secret')"
                  :title="adm.authFige('secret') || 'Rangé à part sur le serveur, jamais réaffiché'"
                />
                <div class="adm-field__row text-xs">
                  <span id="ent-secret-etat" :class="p?.has_secret ? 'ent-ok' : 'text-slate-500'">
                    <i
                      class="ph"
                      :class="p?.has_secret ? 'ph-check-circle' : 'ph-warning-circle'"
                      aria-hidden="true"
                    ></i>
                    {{ p?.has_secret ? "Enregistré" : "Aucun" }}
                  </span>
                  <button
                    v-if="p?.has_secret"
                    id="ent-secret-supprimer"
                    type="button"
                    class="adm-link"
                    :disabled="adm.authBusy || !!adm.authFige('secret')"
                    @click="adm.authSupprimerSecret()"
                  >
                    Supprimer
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="etape === 3">
              <div class="adm-field">
                <label class="adm-field__label" for="ent-claim-groupes"
                  >Claim groupes<code class="ent-tag">groups</code></label
                >
                <input
                  id="ent-claim-groupes"
                  v-model="f.groups_claim"
                  class="set-input font-mono text-xs"
                  placeholder="groups"
                  :disabled="!!general"
                  :title="general || 'Claim qui porte les groupes'"
                />
              </div>
              <ListeGroupesFournisseur
                liste="required_groups"
                champ="ent-groupe"
                label="Groupes requis"
                :exemple="m.valeur"
                indice="Une valeur suffit pour se connecter"
              />
              <details class="adm-details" data-section-tiroir="second-facteur">
                <summary>
                  2FA<span id="ent-second-facteur" class="font-normal" data-aide-second-facteur>
                    · {{ phraseSecondFacteur(f, f.roles_enabled && f.admin_groups.length > 0) }}</span
                  >
                </summary>
                <div class="space-y-3 mt-3">
                  <div class="adm-field" data-champ-acces="required_acr">
                    <label class="adm-field__label" for="ent-acr"
                      >acr exigés<code class="ent-tag">required_acr</code></label
                    >
                    <input
                      id="ent-acr"
                      v-model="f.required_acr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!general"
                      :title="general || 'Séparés par des espaces ; un seul suffit ; vide : aucun'"
                    />
                  </div>
                  <div class="adm-field" data-champ-acces="mfa_acr">
                    <label class="adm-field__label" for="ent-mfa-acr"
                      >acr 2FA<code class="ent-tag">mfa_acr</code></label
                    >
                    <input
                      id="ent-mfa-acr"
                      v-model="f.mfa_acr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!general"
                      :title="general || 'acr délivrés seulement après une 2FA'"
                    />
                  </div>
                  <div class="adm-field" data-champ-acces="required_amr">
                    <label class="adm-field__label" for="ent-amr"
                      >amr exigés<code class="ent-tag">required_amr</code></label
                    >
                    <input
                      id="ent-amr"
                      v-model="f.required_amr"
                      class="set-input font-mono text-xs"
                      aria-describedby="ent-second-facteur"
                      :disabled="!!general"
                      :title="general || 'Séparés par des espaces ; un seul suffit ; vide : aucun'"
                    />
                  </div>
                </div>
              </details>

              <SectionDroitsFournisseur />

              <details class="adm-details" data-section-tiroir="avance">
                <summary>Options avancées</summary>
                <div class="space-y-3 mt-3">
                  <div class="grid grid-cols-2 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">Authentification client</span>
                      <select
                        v-model="f.client_auth"
                        class="set-select w-full"
                        :disabled="!!general"
                        :title="general || 'token_endpoint_auth_method'"
                      >
                        <option value="">Par défaut</option>
                        <option value="basic">client_secret_basic</option>
                        <option value="post">client_secret_post</option>
                      </select>
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">Signature du jeton</span>
                      <select
                        v-model="f.id_token_alg"
                        class="set-select w-full"
                        data-id-token-alg
                        :disabled="!!general"
                        :title="general || 'id_token_signed_response_alg'"
                      >
                        <option v-for="alg in ALGOS_JETON" :key="alg" :value="alg">{{ alg }}</option>
                      </select>
                    </label>
                  </div>
                  <label class="adm-field">
                    <span class="adm-field__label">Scopes<code class="ent-tag">scope</code></span>
                    <input
                      v-model="f.scopes"
                      class="set-input font-mono text-xs"
                      placeholder="openid profile email"
                      :disabled="!!general"
                      :title="general || 'Séparés par des espaces ; openid obligatoire'"
                    />
                  </label>
                  <div class="grid grid-cols-2 gap-3">
                    <div class="adm-field">
                      <label class="adm-field__label" for="ent-sujet">Claim sujet</label>
                      <input
                        id="ent-sujet"
                        v-model="f.subject_claim"
                        class="set-input font-mono text-xs"
                        placeholder="sub"
                        :disabled="!!adm.authFige('subject_claim')"
                        :title="aideFige('subject_claim', 'Valeur stable propre à chaque compte')"
                      />
                    </div>
                    <label class="adm-field">
                      <span class="adm-field__label">Claim identifiant</span>
                      <input
                        v-model="f.username_claim"
                        class="set-input font-mono text-xs"
                        placeholder="preferred_username"
                        :disabled="!!general"
                        :title="general"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">Claim e-mail</span>
                      <input
                        v-model="f.email_claim"
                        class="set-input font-mono text-xs"
                        placeholder="email"
                        :disabled="!!general"
                        :title="general"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">Claim nom</span>
                      <input
                        v-model="f.name_claim"
                        class="set-input font-mono text-xs"
                        placeholder="name"
                        :disabled="!!general"
                        :title="general"
                      />
                    </label>
                  </div>
                  <div class="grid grid-cols-3 gap-3">
                    <label class="adm-field">
                      <span class="adm-field__label">max_age (s)</span>
                      <input
                        v-model="f.max_age_sec"
                        type="number"
                        min="0"
                        placeholder="0"
                        class="set-input"
                        :disabled="!!general"
                        :title="general || '0 : aucune exigence'"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">Écart d'horloge (s)</span>
                      <input
                        v-model="f.clock_skew_sec"
                        type="number"
                        :min="bornes.clock_skew_sec.min"
                        :max="bornes.clock_skew_sec.max"
                        :placeholder="String(bornes.clock_skew_sec.default)"
                        class="set-input"
                        :disabled="!!general"
                        :title="general"
                      />
                    </label>
                    <label class="adm-field">
                      <span class="adm-field__label">Durée de session (s)</span>
                      <input
                        v-model="f.session_max_age_sec"
                        type="number"
                        min="0"
                        placeholder="0"
                        class="set-input"
                        :disabled="!!general"
                        :title="general || '0 : durée globale des sessions'"
                      />
                    </label>
                  </div>
                  <label class="adm-checks__item" title="end_session_endpoint">
                    <input v-model="f.rp_initiated" type="checkbox" :disabled="!!general" :title="general" />
                    Déconnexion fournisseur
                  </label>
                  <label class="adm-checks__item" title="backchannel_logout_uri">
                    <input v-model="f.backchannel" type="checkbox" :disabled="!!general" :title="general" />
                    Déconnexion back-channel
                  </label>
                  <label class="adm-field">
                    <span class="adm-field__label">Revérification (jours)</span>
                    <input
                      id="ent-fraicheur"
                      v-model="f.freshness_days"
                      type="number"
                      :min="bornes.freshness_days.min"
                      :max="bornes.freshness_days.max"
                      :placeholder="String(bornes.freshness_days.default)"
                      class="set-input"
                      :disabled="!!adm.authFige('freshness_days')"
                      :title="adm.authFige('freshness_days') || 'Délai avant revérification d\'un compte'"
                    />
                  </label>
                  <div class="adm-field">
                    <label class="adm-field__label" for="ent-ca"
                      >Certificat CA<code class="ent-tag">PEM</code></label
                    >
                    <textarea
                      id="ent-ca"
                      v-model="f.ca_pem"
                      rows="3"
                      class="set-textarea font-mono text-xs"
                      placeholder="-----BEGIN CERTIFICATE-----"
                      spellcheck="false"
                      :disabled="!!general"
                      :title="
                        general ||
                        'Autorité de votre organisation, si le certificat du fournisseur n\'est pas reconnu'
                      "
                    ></textarea>
                  </div>
                </div>
              </details>
            </template>

            <template v-else>
              <div class="adm-field" data-essai-connexion>
                <span class="adm-field__label">Test</span>
                <div class="adm-field__row">
                  <button
                    id="ent-trial"
                    type="button"
                    class="adm-btn adm-tool adm-btn--sm"
                    title="Nouvel onglet chez le fournisseur ; aucun compte créé"
                    :disabled="adm.authTrialEnCours || adm.authTrialAttente || !!adm.authRaisonTrial"
                    @click="adm.authEssayerConnexion()"
                  >
                    <i
                      class="ph"
                      :class="
                        adm.authTrialEnCours || adm.authTrialAttente
                          ? 'ph-spinner-gap animate-spin'
                          : 'ph-sign-in'
                      "
                      aria-hidden="true"
                    ></i>
                    {{
                      adm.authTrialEnCours ? "Lancement…" : adm.authTrialAttente ? "En attente…" : "Tester"
                    }}
                  </button>
                  <span v-if="adm.authRaisonTrial" class="adm-card__hint" data-raison-essai>{{
                    adm.authRaisonTrial
                  }}</span>
                  <span v-else-if="p?.tested && !adm.authTrial" class="text-xs ent-ok" data-teste
                    >✓ Testé</span
                  >
                </div>
                <div aria-live="polite" class="space-y-2">
                  <p v-if="adm.authTrialErreur" id="ent-trial-erreur" class="adm-field__warn">
                    {{ adm.authTrialErreur }}
                  </p>
                  <EtapesEssai
                    v-if="adm.authTrialEtapes.some((x) => x.level !== 'ok')"
                    :steps="adm.authTrialEtapes"
                  />
                  <template v-if="adm.authTrial">
                    <p id="ent-trial-decision" class="text-xs font-medium text-slate-800">
                      {{ phraseDecision(adm.authTrial.decision) }}
                    </p>
                    <ul
                      v-if="lignesDroits(adm.authTrial.rights).length"
                      class="text-xs space-y-0.5"
                      data-droits-essai
                    >
                      <li v-for="l in lignesDroits(adm.authTrial.rights)" :key="l">{{ l }}</li>
                    </ul>
                    <ul v-if="adm.authTrial.warnings.length" class="text-xs text-amber-700 space-y-0.5">
                      <li v-for="(w, i) in adm.authTrial.warnings" :key="i" data-avertissement-essai>
                        {{ w }}
                      </li>
                    </ul>
                    <details v-if="adm.authTrial.claims" class="adm-details">
                      <summary>Claims reçus</summary>
                      <dl class="text-xs space-y-0.5 mt-2" data-revendications>
                        <div
                          v-for="[nom, valeur] in lignesRevendications(
                            adm.authTrial.claims,
                            p ?? AUCUNE_EXIGENCE,
                          )"
                          :key="nom"
                          class="flex gap-2"
                        >
                          <dt class="shrink-0 text-slate-500">{{ nom }}</dt>
                          <dd class="min-w-0 break-words font-mono">{{ valeur }}</dd>
                        </div>
                      </dl>
                    </details>
                  </template>
                </div>
              </div>
              <div class="adm-field" data-bascule>
                <span class="adm-field__label">Activation</span>
                <label class="flex items-center gap-2 text-sm">
                  <input
                    :id="actif ? 'ent-desactiver' : 'ent-activer'"
                    type="checkbox"
                    :checked="actif"
                    :disabled="adm.authBusy || !p || (!actif && !!adm.authRaisonActiver)"
                    :title="actif ? 'Décocher ferme les sessions des comptes liés' : ''"
                    @change="basculer($event)"
                  />
                  Activée
                </label>
                <span v-if="!actif && adm.authRaisonActiver" class="adm-card__hint" data-raison-activer>{{
                  adm.authRaisonActiver
                }}</span>
              </div>
            </template>
          </div>

          <p v-if="adm.authTiroirErreur" class="adm-field__warn px-5 pt-2" role="alert" data-tiroir-erreur>
            {{ adm.authTiroirErreur }}
          </p>
          <footer class="adm-drawer__foot">
            <button
              v-if="p"
              id="ent-supprimer"
              type="button"
              class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm mr-auto"
              :disabled="adm.authBusy || !!raisonSupprimer"
              :title="raisonSupprimer || 'Supprime la source et son secret'"
              @click="adm.authSupprimer(f.id)"
            >
              <i class="ph ph-trash" aria-hidden="true"></i> Supprimer
            </button>
            <span v-if="adm.authRolesBloque" class="adm-field__warn mr-auto" data-raison-enregistrer>
              {{ RAISON_ROLES_BLOQUES }}
            </span>
            <button v-if="etape === 1" type="button" class="adm-btn adm-btn--quiet" @click="adm.authFermer()">
              Annuler
            </button>
            <button
              v-else
              type="button"
              class="adm-btn adm-btn--quiet"
              :disabled="adm.authBusy"
              @click="aller(etape - 1)"
            >
              Précédent
            </button>
            <button
              v-if="etape < 4"
              id="ent-suivant"
              type="button"
              class="adm-btn adm-btn--primary"
              :disabled="adm.authBusy || adm.authRolesBloque"
              :title="adm.authRolesBloque ? RAISON_ROLES_BLOQUES : undefined"
              @click="aller(etape + 1)"
            >
              Suivant
            </button>
            <button
              v-else
              id="ent-fermer"
              type="button"
              class="adm-btn adm-btn--primary"
              @click="adm.authFermer()"
            >
              Fermer
            </button>
          </footer>
        </aside>
      </div>
    </Transition>
  </teleport>
</template>
