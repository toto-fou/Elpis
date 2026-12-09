<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PageConnexionEntreprise.vue — page Utilisateurs & accès › SSO OpenID Connect : état et prérequis, sources d'authentification, comptes à lier, connexion locale. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import { heureCourte } from "../../features/admin/horodatage";
import { etatFournisseur, raisonInoperant } from "../../features/admin/identite";
import TiroirFournisseurAuth from "./TiroirFournisseurAuth.vue";

const adm = domaineAdmin();

const MODES = [
  { id: "all", label: "Tous" },
  { id: "admins", label: "Admins seuls" },
] as const;

const comptes = (n: number): string => `${n} compte${n > 1 ? "s" : ""} lié${n > 1 ? "s" : ""}`;
const prerequis = computed(() => adm.authEtat?.prerequisites ?? null);
const plein = computed(
  () => (adm.authEtat?.providers.length ?? 0) >= (adm.authEtat?.bounds.providers_max ?? 0),
);
const urlOuverte = ref(false);
/** L'URL de base se saisit d'office tant qu'elle manque, sinon à la demande. */
const urlVisible = computed(() => urlOuverte.value || !prerequis.value?.public_url_https);
/** Avertissement de l'état : ce qui empêche le SSO de servir (texte vide : rien à signaler). */
const phraseEtat = computed(() => {
  const etat = adm.authEtat;
  if (!etat) return "";
  if (adm.authActifs.length) return `Actives : ${adm.authActifs.map((p) => p.label).join(", ")}`;
  if (etat.local.mode === "admins") return "⚠ Admins seuls connectés";
  return [...etat.providers, ...etat.invalid_providers].some((p) => p.enabled)
    ? "⚠ Sources inopérantes : connexion locale seule"
    : "";
});

async function enregistrerUrl(): Promise<void> {
  if (await adm.authEnregistrerReglages("url")) urlOuverte.value = false;
}
/** Le mode s'applique au clic ; refusé ou annulé, l'écran revient au mode enregistré. */
async function choisirMode(mode: (typeof MODES)[number]["id"]): Promise<void> {
  if (adm.authMode === mode) return;
  const avant = adm.authMode;
  adm.authMode = mode;
  if (!(await adm.authEnregistrerReglages("mode"))) adm.authMode = avant;
}
</script>

<template>
  <div v-if="adm.adminTab === 'oidc'" class="animate-[fadeIn_0.2s]">
    <div v-if="!adm.authEtat || !prerequis" class="space-y-6 min-w-0" aria-busy="true">
      <section v-for="n in 4" :key="n" class="adm-card">
        <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
        <div class="adm-rows">
          <div class="adm-row">
            <div class="adm-skeleton w-32"></div>
            <div class="adm-skeleton w-full"></div>
          </div>
        </div>
      </section>
    </div>

    <div v-else class="space-y-6 min-w-0">
      <section id="ent-etat" class="adm-card scroll-mt-32" aria-labelledby="ent-etat-h">
        <header class="adm-card__head">
          <i class="ph ph-plugs-connected adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-etat-h" class="adm-card__title">
              {{ adm.authActifs.length ? "SSO actif" : "SSO inactif" }}
            </h3>
            <p class="adm-card__hint" role="status" data-etat-page>{{ phraseEtat }}</p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--full">
            <ul class="ent-puces" aria-label="Prérequis">
              <li data-prerequis="public_url">
                <button
                  id="ent-url-puce"
                  type="button"
                  class="ent-puce"
                  :class="prerequis.public_url_https ? 'is-ok' : 'is-ko'"
                  aria-controls="ent-url-edition"
                  :aria-expanded="urlVisible ? 'true' : 'false'"
                  @click="urlOuverte = !urlOuverte"
                >
                  <i
                    class="ph"
                    :class="prerequis.public_url_https ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  URL de base<span class="sr-only">
                    : condition {{ prerequis.public_url_https ? "remplie" : "manquante" }}</span
                  >
                  <span class="font-mono text-xs">{{ adm.authEtat.public_url || "manquante" }}</span>
                </button>
              </li>
              <li data-prerequis="https">
                <button
                  id="ent-ouvrir-https"
                  type="button"
                  class="ent-puce"
                  :class="prerequis.cookie_secure ? 'is-ok' : 'is-ko'"
                  title="Accès HTTPS"
                  @click="adm.goAdminPage('https')"
                >
                  <i
                    class="ph"
                    :class="prerequis.cookie_secure ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  HTTPS<span class="sr-only">
                    : condition {{ prerequis.cookie_secure ? "remplie" : "manquante" }}</span
                  >
                </button>
              </li>
              <li data-prerequis="local_admin">
                <button
                  id="ent-ouvrir-comptes"
                  type="button"
                  class="ent-puce"
                  :class="prerequis.local_admins >= 1 ? 'is-ok' : 'is-ko'"
                  title="Administrateurs à mot de passe local (Comptes)"
                  @click="adm.goAdminPage('accounts')"
                >
                  <i
                    class="ph"
                    :class="prerequis.local_admins >= 1 ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  Admin local<span class="sr-only">
                    : condition {{ prerequis.local_admins >= 1 ? "remplie" : "manquante" }}</span
                  >
                  <span class="font-mono text-xs">{{ prerequis.local_admins }}</span>
                </button>
              </li>
            </ul>
            <div v-if="urlVisible" id="ent-url-edition" class="mt-3 max-w-xl space-y-1">
              <div class="adm-field__row">
                <input
                  id="ent-url"
                  v-model="adm.authUrl"
                  type="url"
                  class="set-input flex-1 font-mono text-xs"
                  placeholder="https://elpis.example.lan"
                  autocomplete="off"
                  aria-label="URL de base"
                  :disabled="!!adm.authUrlFigee"
                  :title="adm.authUrlFigee || 'Adresse https d\'Elpis, sans chemin'"
                  @keydown.enter.prevent="enregistrerUrl()"
                />
                <button
                  id="ent-enregistrer-url"
                  type="button"
                  class="adm-btn adm-btn--primary adm-btn--sm"
                  :disabled="adm.authBusy || !adm.authUrlModifiee || !!adm.authUrlFigee"
                  @click="enregistrerUrl()"
                >
                  Enregistrer
                </button>
              </div>
              <p v-if="adm.authUrlFigee" class="adm-card__hint" data-url-aide>{{ adm.authUrlFigee }}</p>
              <p v-if="adm.authUrlErreur" class="adm-field__warn" role="alert">{{ adm.authUrlErreur }}</p>
            </div>
          </div>
        </div>
      </section>

      <section id="ent-fournisseurs" class="adm-card scroll-mt-32" aria-labelledby="ent-fournisseurs-h">
        <header class="adm-card__head">
          <i class="ph ph-identification-card adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-fournisseurs-h" class="adm-card__title">Sources d'authentification</h3>
          </div>
          <div class="adm-card__actions">
            <button
              id="ent-ajouter"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              :disabled="plein"
              :title="plein ? `${adm.authEtat.bounds.providers_max} au plus` : ''"
              @click="adm.authNouveau()"
            >
              <i class="ph ph-plus" aria-hidden="true"></i> Ajouter
            </button>
          </div>
        </header>
        <ul
          v-if="adm.authEtat.providers.length || adm.authEtat.invalid_providers.length"
          class="adm-rows"
          aria-label="Sources d'authentification"
        >
          <li
            v-for="p in adm.authEtat.providers"
            :key="p.id"
            class="adm-row adm-row--full"
            :data-fournisseur="p.id"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="min-w-0 flex-1">
                <div class="font-medium text-sm truncate">{{ p.label }}</div>
                <div class="adm-card__hint">
                  OpenID Connect · {{ comptes(p.identities)
                  }}<span v-if="etatFournisseur(p).alerte" data-raison-inoperant>
                    · {{ raisonInoperant(adm.authEtat, p) }}</span
                  >
                </div>
              </div>
              <span class="adm-pill" :class="{ 'adm-pill--warn': etatFournisseur(p).alerte }">{{
                etatFournisseur(p).libelle
              }}</span>
              <button
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--sm"
                :aria-label="'Modifier ' + p.label"
                @click="adm.authModifier(p.id)"
              >
                <i class="ph ph-pencil-simple" aria-hidden="true"></i> Modifier
              </button>
            </div>
          </li>
          <li
            v-for="(p, i) in adm.authEtat.invalid_providers"
            :key="'x' + i + (p.id ?? '')"
            class="adm-row adm-row--full"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="min-w-0 flex-1">
                <div class="font-medium text-sm truncate">{{ p.label ?? p.id ?? "Source illisible" }}</div>
                <div class="adm-card__hint">
                  Réglages illisibles : jamais active{{
                    p.id === null ? " ; demandez à votre administrateur de la retirer" : ""
                  }}
                </div>
              </div>
              <span class="adm-pill adm-pill--warn">Illisible</span>
              <button
                v-if="p.id !== null"
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm"
                :disabled="adm.authBusy"
                @click="adm.authSupprimer(p.id, false)"
              >
                <i class="ph ph-trash" aria-hidden="true"></i> Supprimer
              </button>
            </div>
          </li>
        </ul>
        <p v-else class="adm-empty px-5 py-4">Aucune source</p>
        <p v-if="adm.authListeErreur" class="adm-field__warn px-5 pb-3" role="alert">
          {{ adm.authListeErreur }}
        </p>
      </section>

      <section id="ent-comptes" class="adm-card scroll-mt-32" aria-labelledby="ent-prelien-h" data-prelinks>
        <header class="adm-card__head">
          <i class="ph ph-link adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-prelien-h" class="adm-card__title">Comptes à lier</h3>
            <p id="ent-prelien-raison" class="adm-card__hint" data-prelinks-raison>{{ adm.prelinkRaison }}</p>
          </div>
          <div v-if="adm.authEtat.providers.length > 1" class="adm-card__actions">
            <select
              id="ent-prelien-fournisseur"
              v-model="adm.prelinkFournisseur"
              class="set-select"
              aria-label="Source"
            >
              <option value="">Source…</option>
              <option v-for="p in adm.authEtat.providers" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--full">
            <ul v-if="adm.prelinks.length" class="space-y-1" aria-label="Liens préparés">
              <li
                v-for="p in adm.prelinks"
                :key="p.id"
                class="flex items-center gap-2 min-w-0 text-xs"
                data-prelink
              >
                <span class="font-medium">{{ p.username ?? "Compte supprimé" }}</span>
                <i class="ph ph-arrow-right text-slate-500" aria-hidden="true"></i
                ><span class="sr-only">, identifiant SSO :</span>
                <span class="font-mono min-w-0 truncate" data-prelink-attendu>{{ p.expected }}</span>
                <span v-if="p.waiver" class="adm-pill">Sans ancien mot de passe</span>
                <span class="ml-auto text-slate-500 whitespace-nowrap"
                  >expire à {{ heureCourte(p.expires_at) }}</span
                >
                <button
                  type="button"
                  class="adm-btn adm-btn--icon adm-btn--danger-hover"
                  data-prelink-supprimer
                  :aria-label="'Supprimer le lien de ' + (p.username ?? 'ce compte')"
                  :disabled="adm.prelinksBusy"
                  @click="adm.prelinkSupprimer(p)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </li>
            </ul>
            <p v-else class="adm-card__hint">Aucun lien préparé</p>
          </div>
          <div class="adm-row adm-row--full">
            <div class="adm-field__row">
              <select
                id="ent-prelien-compte"
                v-model.number="adm.prelinkForm.user_id"
                class="set-select"
                aria-label="Compte local"
                aria-describedby="ent-prelien-raison"
                :disabled="!!adm.prelinkRaison"
              >
                <option :value="0">Compte…</option>
                <option v-for="u in adm.prelinkComptes" :key="u.id" :value="u.id">
                  {{ u.username
                  }}{{ u.is_admin === 1 ? " (administrateur)" : u.is_admin === 2 ? " (modérateur)" : "" }}
                </option>
              </select>
              <input
                id="ent-prelien-attendu"
                v-model="adm.prelinkForm.expected"
                class="set-input flex-1 font-mono text-xs"
                maxlength="256"
                autocomplete="off"
                placeholder="Identifiant SSO"
                aria-label="Identifiant SSO"
                title="Nom de connexion transmis par le fournisseur (claim identifiant)"
                aria-describedby="ent-prelien-raison"
                :disabled="!!adm.prelinkRaison"
                @keydown.enter.prevent="adm.prelinkAjouter()"
              />
              <label
                class="flex items-center gap-1.5 text-xs whitespace-nowrap"
                :title="
                  adm.prelinkAdmin
                    ? 'Jamais pour un administrateur ou un modérateur'
                    : 'Identité vérifiée hors ligne ; identifiant non modifiable chez le fournisseur'
                "
              >
                <input
                  id="ent-prelien-dispense"
                  v-model="adm.prelinkForm.waiver"
                  type="checkbox"
                  :aria-describedby="
                    adm.prelinkAdmin ? 'ent-prelien-raison ent-prelien-dispense-admin' : 'ent-prelien-raison'
                  "
                  :disabled="!!adm.prelinkRaison || adm.prelinkAdmin"
                />
                Sans ancien mot de passe
                <span v-if="adm.prelinkAdmin" id="ent-prelien-dispense-admin" class="sr-only"
                  >Jamais pour un administrateur ou un modérateur</span
                >
              </label>
              <button
                id="ent-prelien-ajouter"
                type="button"
                class="adm-btn adm-tool adm-btn--sm"
                :disabled="adm.prelinksBusy || !adm.prelinkPret"
                @click="adm.prelinkAjouter()"
              >
                <i class="ph ph-link" aria-hidden="true"></i> Lier
              </button>
            </div>
            <p v-if="adm.prelinksErreur" class="adm-field__warn mt-1" role="alert" data-prelinks-erreur>
              {{ adm.prelinksErreur }}
            </p>
          </div>
        </div>
      </section>

      <section id="ent-local" class="adm-card scroll-mt-32" aria-labelledby="ent-local-h">
        <header class="adm-card__head">
          <i class="ph ph-password adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="ent-local-h" class="adm-card__title">Connexion locale</h3>
            <p v-if="adm.authModeAide" class="adm-card__hint" role="status" data-mode-aide>
              {{ adm.authModeAide }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--top">
            <div><span id="ent-mode-lbl" class="adm-row__label">Mot de passe local</span></div>
            <div>
              <div class="adm-seg" role="group" aria-labelledby="ent-mode-lbl">
                <button
                  v-for="m in MODES"
                  :key="m.id"
                  type="button"
                  :data-mode="m.id"
                  class="disabled:opacity-50 disabled:cursor-not-allowed"
                  :class="['adm-seg__btn', adm.authMode === m.id ? 'is-active' : '']"
                  :aria-pressed="adm.authMode === m.id ? 'true' : 'false'"
                  :disabled="adm.authBusy || (m.id === 'admins' && !!adm.authModeAdminsRaison)"
                  :title="m.id === 'admins' ? adm.authModeAdminsRaison : ''"
                  @click="choisirMode(m.id)"
                >
                  {{ m.label }}
                </button>
              </div>
              <p v-if="adm.authModeErreur" class="adm-field__warn mt-1" role="alert">
                {{ adm.authModeErreur }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <TiroirFournisseurAuth />
    </div>
  </div>
</template>
