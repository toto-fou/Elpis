// SPDX-License-Identifier: MIT
/** apps/core/src/admin/voix.ts — tests du moteur vocal par la console : formulaire fusionné à la config enregistrée, écarts non enregistrés, avertissements, sondes et listes par le client vocal (shared_infra/routes/admin/integrations.py). */
import {
  estDict,
  estErreurPython,
  getPy,
  intPy,
  ouPy,
  strPy,
  texteOu,
  veritePy,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import { MASQUE_SECRET } from "./config";
import type { Journal } from "../journal";
import type { SectionVoix } from "../voice/client";
import { configVoix, drapeauxVoix } from "../voice/config";
import type { ConfigVoix, SttConfig, TtsConfig } from "../voice/config";
import { VoiceError } from "../voice/erreurs";
import { clientVoix } from "../voice/ports";

const CHAMPS_VOIX = ["endpoint_url", "format", "model", "language", "prompt", "token", "voice"] as const;
type Section = "stt" | "tts";

function messageDe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Jeton masqué revenu du formulaire : le jeton enregistré, pour la même adresse seulement ; pour une autre, aucun. */
function sansMasque(enregistree: SectionVoix, brut: Dict): Dict {
  if (getPy(brut, "token") !== MASQUE_SECRET) return brut;
  const envoyee = trimEndChars(texteOu(getPy(brut, "endpoint_url"), ""), "/");
  const memeAdresse = !envoyee || envoyee === enregistree.endpoint_url;
  return { ...brut, token: memeAdresse ? enregistree.token : "" };
}

/** Ce que le formulaire envoie d'une section : les textes, `verify` et le délai (lus du corps de la requête). */
type Saisie = Partial<Record<(typeof CHAMPS_VOIX)[number], string>> & {
  verify?: boolean;
  timeout_sec?: number;
};

function saisieDe(brut: Dict): Saisie {
  const saisie: Saisie = {};
  for (const cle of CHAMPS_VOIX) {
    const v = getPy(brut, cle);
    if (v !== null) saisie[cle] = strPy(v).trim();
  }
  const verify = getPy(brut, "verify");
  if (verify !== null)
    saisie.verify = verify !== false && !["false", "0"].includes(strPy(verify).trim().toLowerCase());
  try {
    const delai = getPy(brut, "timeout_sec");
    if (delai !== null) saisie.timeout_sec = Math.max(2, Math.min(60, intPy(delai)));
  } catch (e) {
    if (!estErreurPython(e, "TypeError", "ValueError")) throw e;
  }
  return saisie;
}

/** Les champs communs : adresse sans `/` final, format en minuscules, délai plafonné à 30 s pour un test. */
function communs(base: SectionVoix, s: Saisie): Omit<SectionVoix, never> {
  return {
    ...base,
    endpoint_url: trimEndChars((s.endpoint_url ?? base.endpoint_url).trim(), "/"),
    format: (s.format ?? base.format).toLowerCase(),
    model: s.model ?? base.model,
    token: s.token ?? base.token,
    verify: s.verify ?? base.verify,
    timeout_sec: Math.min(s.timeout_sec ?? base.timeout_sec, 30),
  };
}

/** `_fusion_voix` : config enregistrée + surcharges du formulaire (bornes gardées), délai d'un test plafonné à 30 s. */
export function fusionVoix(enregistree: ConfigVoix, data: Dict, section: "stt"): SttConfig;
export function fusionVoix(enregistree: ConfigVoix, data: Dict, section: "tts"): TtsConfig;
export function fusionVoix(enregistree: ConfigVoix, data: Dict, section: Section): SectionVoix;
export function fusionVoix(enregistree: ConfigVoix, data: Dict, section: Section): SectionVoix {
  const saisi = getPy(data, section);
  const brut = estDict(saisi) ? sansMasque(enregistree[section], saisi) : saisi;
  const s = estDict(brut) ? saisieDe(brut) : {};
  if (section === "stt")
    return {
      ...enregistree.stt,
      ...communs(enregistree.stt, s),
      language: s.language ?? enregistree.stt.language,
      prompt: s.prompt ?? enregistree.stt.prompt,
    };
  return { ...enregistree.tts, ...communs(enregistree.tts, s), voice: s.voice ?? enregistree.tts.voice };
}

/** `_ecarts_voix` : champs ENVOYÉS qui diffèrent de la config enregistrée (vide contre défaut n'en est pas un). */
export function ecartsVoix(enregistree: ConfigVoix, data: Dict): string[] {
  const defauts = configVoix({});
  const ecarts: string[] = [];
  if (Object.hasOwn(data, "enabled") && (getPy(data, "enabled") === true) !== enregistree.enabled)
    ecarts.push("enabled");
  for (const section of ["stt", "tts"] as const) {
    const brut = getPy(data, section);
    if (!estDict(brut)) continue;
    const fusion: Record<string, unknown> = fusionVoix(enregistree, data, section);
    const actuelle: Record<string, unknown> = enregistree[section];
    const defaut: Record<string, unknown> = defauts[section];
    for (const cle of [...CHAMPS_VOIX, "verify"]) {
      if (getPy(brut, cle) === null || !Object.hasOwn(actuelle, cle)) continue;
      const valeur = fusion[cle];
      if (valeur === "" && actuelle[cle] === defaut[cle]) continue;
      if (valeur !== actuelle[cle]) ecarts.push(`${section}.${cle}`);
    }
  }
  return ecarts;
}

/** Ce qui manque encore pour que la voix marche, au-delà d'un test vert. */
function avertissements(
  enregistree: ConfigVoix,
  ecarts: readonly string[],
  drapeaux: [boolean, boolean],
  https: boolean,
): string[] {
  const actifs = drapeaux[0] || drapeaux[1];
  const sortie: string[] = [];
  if (!enregistree.enabled) sortie.push("Moteur vocal désactivé (case Activer).");
  if (ecarts.length > 0) sortie.push("Configuration non enregistrée : le test porte sur le formulaire.");
  if (enregistree.enabled && !actifs)
    sortie.push("Aucune adresse enregistrée : ni dictée ni lecture ne sont actives.");
  if (actifs) sortie.push("Chaque utilisateur doit cocher Dictée / Réponse vocale dans ses Paramètres.");
  if (ecarts.length > 0 || !actifs || !enregistree.enabled)
    sortie.push("Après enregistrement, rechargez la page pour voir le micro.");
  if (!https) sortie.push("Le micro exige HTTPS (ou localhost) : activez HTTPS dans Sécurité › Accès HTTPS.");
  return sortie;
}

/** `_sonde` : adresse et modèle exigés, puis la sonde ; un échec vocal ou inattendu devient `{ok: false}`. */
async function sonder(
  enregistree: ConfigVoix,
  data: Dict,
  section: Section,
  journal: Journal,
): Promise<Dict> {
  const cfg = fusionVoix(enregistree, data, section);
  if (cfg.endpoint_url === "") return { ok: false, error: "Aucune adresse renseignée." };
  if (section === "tts" && cfg.format === "openai" && cfg.model === "")
    return { ok: false, error: "Format openai : renseignez le modèle de synthèse (ex. tts-1)." };
  try {
    const client = clientVoix();
    const sonde = "voice" in cfg ? await client.sondeTts(cfg) : await client.sondeStt(cfg);
    return { ok: true, ...sonde };
  } catch (e) {
    if (e instanceof VoiceError) return { ok: false, error: e.message, detail: e.detail || null };
    journal.error({ err: e }, `[admin/voice/test] ${section} : erreur inattendue`);
    return { ok: false, error: `Erreur interne : ${messageDe(e)}` };
  }
}

/** `POST /api/admin/voice/test` : les deux services sondés en parallèle, état enregistré et avertissements. */
export async function testerVoix(data: Dict, https: boolean, journal: Journal): Promise<Dict> {
  const enregistree = configVoix();
  const [stt, tts] = await Promise.all([
    sonder(enregistree, data, "stt", journal),
    sonder(enregistree, data, "tts", journal),
  ]);
  const drapeaux = drapeauxVoix(enregistree);
  const ecarts = ecartsVoix(enregistree, data);
  return {
    ok: veritePy(stt["ok"]) && veritePy(tts["ok"]),
    stt,
    tts,
    enabled: enregistree.enabled,
    saved_matches_form: ecarts.length === 0,
    unsaved: ecarts,
    flags: { stt: drapeaux[0], tts: drapeaux[1] },
    https,
    warnings: avertissements(enregistree, ecarts, drapeaux, https),
  };
}

/** `POST /api/admin/voice/models` : modèles ou voix chargés par le serveur, valeurs du formulaire (sinon enregistrées). */
export async function modelesVoix(data: Dict, journal: Journal): Promise<Dict> {
  const echec = (error: string): Dict => ({ ok: false, models: [], current: null, source: "", error });
  const section = strPy(ouPy(getPy(data, "section"), ""))
    .trim()
    .toLowerCase();
  if (section !== "stt" && section !== "tts") return echec("Section inconnue : « stt » ou « tts ».");
  const cfg = fusionVoix(configVoix(), { [section]: data }, section);
  if (cfg.endpoint_url === "") return echec("Aucune adresse renseignée.");
  let resultat: Dict;
  try {
    resultat = await clientVoix().listeModeles(section, cfg);
  } catch (e) {
    if (e instanceof VoiceError) {
      const sortie = echec(e.message);
      if (e.detail) sortie["detail"] = e.detail;
      return sortie;
    }
    journal.error({ err: e }, `[admin/voice/models] ${section} : erreur inattendue`);
    return echec(`Erreur interne : ${messageDe(e)}`);
  }
  return { ok: true, ...resultat };
}
