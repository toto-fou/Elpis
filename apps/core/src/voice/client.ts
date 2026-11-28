// SPDX-License-Identifier: MIT
/** apps/core/src/voice/client.ts — seul client des services vocaux du LAN (whisper.cpp, OpenAI, llama-audio ; elpis-tts, piper, OpenAI) : URL venue de la config seule, pannes traduites en messages actionnables. */
import { randomBytes } from "node:crypto";
import * as tls from "node:tls";

import {
  arrondiPy,
  ErreurLecturePy,
  ErreurPython,
  pyJsonDumps,
  parseStoredJson,
  texteJsonPy,
  versFlottantPy,
  bestEffort,
  warnThrottled,
  safeSlice,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { autoritesTls } from "@elpis/http";
import { Agent, request } from "undici";
import type { Dispatcher } from "undici";

import { decoderRemplacement } from "../bureau";
import {
  AGENT_UTILISATEUR,
  HTTPError,
  ReponseHttp,
  TimeoutException,
  TransportError,
  traduireErreur,
} from "../llm/client-http";
import { journal } from "../journal";
import { audioCtxPour } from "./audio";
import type { SttConfig, TtsConfig } from "./config";
import {
  parseChatText,
  parseElpisVoices,
  parseErrorDetail,
  parseModelIds,
  parsePiperAnnounced,
  parsePiperVoices,
  parseTranscriptionText,
  readScores,
} from "./service-reply-schema";
import { VoiceDesactive, VoiceError, VoiceInjoignable, VoiceRefus, VoiceTimeout } from "./erreurs";
import type { ClientVoix } from "./ports";

const log = journal("voice");

/** Section `stt` ou `tts` lue par `configVoix`. */
export type SectionVoix = SttConfig | TtsConfig;

export const STT_DELAI_FIXE_SEC = 10;
export const STT_DELAI_PAR_SEC = 3;
export const STT_DELAI_PLAFOND_SEC = 180;
const DELAI_LISTE_SEC = 5.0;
const ROUTES_CONNUES = [
  "/v1/audio/transcriptions",
  "/v1/audio/speech",
  "/v1/chat/completions",
  "/inference",
  "/synthesize",
  "/tts",
];

/** Schéma absent ou inconnu (`httpx.UnsupportedProtocol`). */
class UnsupportedProtocol extends TransportError {
  override name = "UnsupportedProtocol";
}

const THINK = /<think>[\s\S]*?<\/think>/giu;
const FENCES = /^```[a-zA-Z]*\n?|\n?```$/gu;

/** `max(timeout_sec, 10 + 3 × durée)`, la part proportionnelle plafonnée à 180 s. */
export function delaiStt(timeoutSec: number, dureeMs: number): number {
  const proportionnel = STT_DELAI_FIXE_SEC + (STT_DELAI_PAR_SEC * Math.max(dureeMs, 0.0)) / 1000.0;
  return Math.trunc(Math.max(Math.trunc(timeoutSec), Math.min(proportionnel, STT_DELAI_PLAFOND_SEC)));
}

/** `_url` : base ou route complète, `/v1` jamais doublé ; adresse vide = fonction désactivée. */
export function urlMoteur(base: string | null | undefined, suffixe: string): string {
  const b = trimEndChars(base ?? "", "/");
  if (!b) throw new VoiceDesactive("Aucune adresse configurée pour le moteur vocal.");
  if (b.endsWith(suffixe)) return b;
  if (suffixe.startsWith("/v1/") && b.endsWith("/v1")) return b + suffixe.slice(3);
  return b + suffixe;
}

function entetes(token: string): Record<string, string> {
  return token !== "" ? { Authorization: `Bearer ${token}` } : {};
}

/** `charset` du Content-Type tel que le lit httpx (`email.message`), en minuscules ; `null` s'il manque. */
function charsetHttpx(type: string | null): string | null {
  if (!type) return null;
  for (const p of type.split(";").slice(1)) {
    const i = p.indexOf("=");
    if (i >= 0 && p.slice(0, i).trim().toLowerCase() === "charset")
      return (
        p
          .slice(i + 1)
          .trim()
          .replace(/^"(.*)"$/, "$1")
          .toLowerCase() || null
      );
  }
  return null;
}

/** `.text` de httpx : charset déclaré (codecs de Python), sinon UTF-8, octets invalides remplacés. */
export function texteHttpx(r: ReponseHttp): string {
  return decoderRemplacement(r.content, charsetHttpx(r.headers.get("content-type")) ?? "utf-8");
}

/** A body that is not JSON (or not readable as such). */
function estErreurJson(e: unknown): boolean {
  return (
    e instanceof SyntaxError ||
    e instanceof RangeError ||
    e instanceof ErreurPython ||
    e instanceof ErreurLecturePy
  );
}

/** The body as plain JSON values; a bare `NaN` or `Infinity` reads as `null`, other malformed text throws. */
function jsonReponse(r: ReponseHttp): unknown {
  return parseStoredJson(texteJsonPy(r.content));
}

/** `_detail_http` : message d'erreur lisible (`error.message`, `error`, `detail`, sinon le texte), 200 caractères au plus. */
export function detailHttp(r: ReponseHttp): string {
  let lu: string | null = null;
  try {
    lu = parseErrorDetail(jsonReponse(r));
  } catch (e) {
    if (!estErreurJson(e)) throw e;
  }
  return safeSlice(lu ?? texteHttpx(r).trim(), 0, 200);
}

/** `_message_http` : ce que veut dire un code du moteur, et le geste qui le corrige. */
export function messageHttp(code: number): string {
  if (code === 401 || code === 403) return "Jeton refusé par le moteur vocal : vérifiez le jeton.";
  if (code === 404 || code === 405)
    return "Chemin introuvable sur le moteur vocal : vérifiez l'adresse et le format.";
  if (code === 413) return "Envoi trop volumineux pour le moteur vocal (texte ou audio trop long).";
  if (code >= 500) return `Le moteur vocal est en erreur (HTTP ${code}) : consultez son journal.`;
  return `Le moteur vocal a répondu HTTP ${code}.`;
}

const contextes = new WeakMap<readonly string[], tls.SecureContext>();

function contexte(): tls.SecureContext {
  const autorites = autoritesTls();
  let ctx = contextes.get(autorites);
  if (ctx === undefined) {
    ctx = tls.createSecureContext({ ca: [...autorites] });
    contextes.set(autorites, ctx);
  }
  return ctx;
}

type Corps = { octets: Uint8Array; type: string };
type OptionsEnvoi = {
  delai: number;
  connexion: number;
  verify: boolean;
  entetes: Record<string, string>;
  corps?: Corps;
  signal?: AbortSignal;
};

/** Une requête comme un `httpx.AsyncClient` jetable (`trust_env=False`) : délai de lecture et de connexion, `verify` par section, erreurs aux noms de httpx. */
async function envoyer(methode: "GET" | "POST", url: string, o: OptionsEnvoi): Promise<ReponseHttp> {
  let schema: string;
  try {
    schema = new URL(url).protocol;
  } catch {
    throw new UnsupportedProtocol("Request URL is missing an 'http://' or 'https://' protocol.");
  }
  if (schema !== "http:" && schema !== "https:")
    throw new UnsupportedProtocol("Request URL has an unsupported protocol");
  const ms = (s: number): number => Math.max(1, Math.round(s * 1000));
  const agent = new Agent({
    connect: {
      timeout: ms(o.connexion),
      rejectUnauthorized: o.verify,
      ...(o.verify ? { secureContext: contexte() } : {}),
    },
    allowH2: false,
  });
  const tete: Record<string, string> = { accept: "*/*", "user-agent": AGENT_UTILISATEUR };
  if (o.corps) tete["content-type"] = o.corps.type;
  for (const [k, v] of Object.entries(o.entetes)) tete[k.toLowerCase()] = v;
  let recues = false;
  try {
    const rep = await request(url, {
      method: methode,
      headers: tete,
      body: o.corps ? Buffer.from(o.corps.octets) : undefined,
      dispatcher: agent,
      headersTimeout: ms(o.delai),
      bodyTimeout: ms(o.delai),
      ...(o.signal ? { signal: o.signal } : {}),
    });
    recues = true;
    const contenu = new Uint8Array(await rep.body.arrayBuffer());
    const h = new Headers();
    for (const [k, v] of Object.entries(rep.headers as Dispatcher.ResponseData["headers"])) {
      if (Array.isArray(v)) for (const x of v) h.append(k, x);
      else if (v !== undefined) h.set(k, v);
    }
    return new ReponseHttp({
      statusCode: rep.statusCode,
      request: { method: methode, url },
      headers: h,
      content: contenu,
    });
  } catch (e) {
    throw traduireErreur(e, recues);
  } finally {
    await bestEffort("[voice] agent close", () => agent.destroy());
  }
}

function enVoice(e: unknown, url: string): unknown {
  const detail = `${url} : ${e instanceof Error ? e.name : "Error"}`;
  if (e instanceof TimeoutException)
    return new VoiceTimeout("Le moteur vocal n'a pas répondu à temps.", { detail });
  if (e instanceof HTTPError) return new VoiceInjoignable("Moteur vocal injoignable.", { detail });
  return e;
}

/** `_poste` : POST traduit ; tout autre statut que 200 = `VoiceRefus` portant le code du moteur. */
async function poste(url: string, o: OptionsEnvoi): Promise<ReponseHttp> {
  let r: ReponseHttp;
  try {
    r = await envoyer("POST", url, o);
  } catch (e) {
    throw enVoice(e, url);
  }
  if (r.statusCode !== 200)
    throw new VoiceRefus(messageHttp(r.statusCode), { detail: detailHttp(r), code: r.statusCode });
  return r;
}

/** `_lit` : GET court (5 s, connexion 3 s), mêmes traductions de panne. */
async function lit(url: string, cfg: SectionVoix): Promise<ReponseHttp> {
  let r: ReponseHttp;
  try {
    r = await envoyer("GET", url, {
      delai: DELAI_LISTE_SEC,
      connexion: 3.0,
      verify: cfg.verify,
      entetes: entetes(cfg.token),
    });
  } catch (e) {
    throw enVoice(e, url);
  }
  if (r.statusCode !== 200)
    throw new VoiceRefus(messageHttp(r.statusCode), { detail: detailHttp(r), code: r.statusCode });
  return r;
}

/** `json=` de httpx : compact, UTF-8 (non ASCII), NaN refusé. */
function corpsJson(valeur: unknown): Corps {
  const texteJson = pyJsonDumps(valeur, { ensureAscii: false, separators: [",", ":"], allowNan: false });
  return { octets: Buffer.from(texteJson, "utf-8"), type: "application/json" };
}

/** `_format_form_param` de httpx : `"` → `%22`, `\\` doublé, contrôles (sauf ESC) en `%XX`. */
function encoderParametre(valeur: string): string {
  let sortie = "";
  for (const c of valeur) {
    const code = c.charCodeAt(0);
    if (c === '"') sortie += "%22";
    else if (c === "\\") sortie += "\\\\";
    else if (code <= 0x1f && code !== 0x1b) sortie += `%${code.toString(16).toUpperCase().padStart(2, "0")}`;
    else sortie += c;
  }
  return sortie;
}

/** `files=` + `data=` de httpx : champs puis le fichier, frontière de 32 caractères hexadécimaux. */
export function multipartHttpx(
  champs: readonly (readonly [string, string])[],
  fichier: { champ: string; nom: string; type: string; data: Uint8Array },
  frontiere = randomBytes(16).toString("hex"),
): Corps {
  const param = (nom: string, valeur: string): string => `${nom}="${encoderParametre(valeur)}"`;
  const morceaux: Buffer[] = [];
  for (const [nom, valeur] of champs)
    morceaux.push(
      Buffer.from(`--${frontiere}\r\nContent-Disposition: form-data; ${param("name", nom)}\r\n\r\n`),
      Buffer.from(valeur, "utf-8"),
      Buffer.from("\r\n"),
    );
  morceaux.push(
    Buffer.from(
      `--${frontiere}\r\nContent-Disposition: form-data; ${param("name", fichier.champ)}; ${param("filename", fichier.nom)}\r\nContent-Type: ${fichier.type}\r\n\r\n`,
    ),
    Buffer.from(fichier.data),
    Buffer.from(`\r\n--${frontiere}--\r\n`),
  );
  return { octets: Buffer.concat(morceaux), type: `multipart/form-data; boundary=${frontiere}` };
}

/** Mean of the `avg_logprob` and maximum of the `no_speech_prob` of the segments of a transcription, `null` without a score. */
export function confiance(charge: Record<string, unknown>): [number | null, number | null] {
  return readScores(charge);
}

export type Transcription = { text: string; avg_logprob: number | null; no_speech_prob: number | null };

/** WAV 16 kHz mono → texte et scores, dans le dialecte de la section (`whisper.cpp`, `openai`, `llama-audio`). */
export async function transcribe(wav: Uint8Array, cfg: SttConfig, dureeMs: number): Promise<Transcription> {
  const timeout = delaiStt(cfg.timeout_sec, dureeMs);
  const tete = entetes(cfg.token);
  if (cfg.format === "llama-audio") return transcribeLlama(wav, cfg, timeout, tete);
  let url: string;
  let donnees: [string, string][];
  if (cfg.format === "openai") {
    url = urlMoteur(cfg.endpoint_url, "/v1/audio/transcriptions");
    donnees = [
      ["response_format", "verbose_json"],
      ["language", cfg.language],
      ["temperature", "0"],
    ];
    if (cfg.model) donnees.push(["model", cfg.model]);
    if (cfg.prompt) donnees.push(["prompt", cfg.prompt]);
  } else {
    url = urlMoteur(cfg.endpoint_url, "/inference");
    donnees = [
      ["temperature", "0.0"],
      ["temperature_inc", "0.0"],
      ["audio_ctx", String(audioCtxPour(dureeMs))],
      ["beam_size", "1"],
      ["response_format", "verbose_json"],
      ["language", cfg.language],
    ];
    if (cfg.prompt) donnees.push(["prompt", cfg.prompt]);
  }
  const envoie = (champs: [string, string][]): Promise<ReponseHttp> =>
    poste(url, {
      delai: timeout,
      connexion: 5.0,
      verify: cfg.verify,
      entetes: tete,
      corps: multipartHttpx(champs, { champ: "file", nom: "dictee.wav", type: "audio/wav", data: wav }),
    });
  let reponse: ReponseHttp;
  try {
    reponse = await envoie(donnees);
  } catch (e) {
    if (cfg.format !== "openai" || !(e instanceof VoiceRefus) || e.code !== 400) throw e;
    log.info("[voice] verbose_json refusé (HTTP 400) — repli sur json");
    reponse = await envoie(donnees.map(([k, v]) => [k, k === "response_format" ? "json" : v]));
  }
  let charge: unknown;
  try {
    charge = jsonReponse(reponse);
  } catch (e) {
    if (!estErreurJson(e)) throw e;
    return { text: texteHttpx(reponse).trim(), avg_logprob: null, no_speech_prob: null };
  }
  const text = parseTranscriptionText(charge);
  if (text === null)
    throw new VoiceRefus("Réponse inattendue du moteur vocal.", { detail: "transcription illisible" });
  const [logprob, silence] =
    typeof charge === "object" && charge !== null && !Array.isArray(charge)
      ? confiance(charge as Record<string, unknown>)
      : [null, null];
  return { text, avg_logprob: logprob, no_speech_prob: silence };
}

/** Voie de dépannage : GGUF audio servi par llama-server, audio en `input_audio` d'un chat, sans score. */
async function transcribeLlama(
  wav: Uint8Array,
  cfg: SttConfig,
  timeout: number,
  tete: Record<string, string>,
): Promise<Transcription> {
  const url = urlMoteur(cfg.endpoint_url, "/v1/chat/completions");
  const consigne =
    cfg.prompt ||
    "Transcribe exactly what is said in this audio, in the language spoken. " +
      "Reply with nothing but the transcription, without commentary or added punctuation.";
  const corps: Record<string, unknown> = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: consigne },
          { type: "input_audio", input_audio: { data: Buffer.from(wav).toString("base64"), format: "wav" } },
        ],
      },
    ],
    temperature: 0,
    stream: false,
  };
  if (cfg.model) corps["model"] = cfg.model;
  const reponse = await poste(url, {
    delai: timeout,
    connexion: 5.0,
    verify: cfg.verify,
    entetes: tete,
    corps: corpsJson(corps),
  });
  let contenu: string | null = null;
  try {
    contenu = parseChatText(jsonReponse(reponse));
  } catch (e) {
    if (!estErreurJson(e)) throw e;
  }
  if (contenu === null)
    throw new VoiceRefus("Réponse inattendue du moteur audio.", {
      detail: "format chat/completions non reconnu",
    });
  let resultat = contenu.replace(THINK, "").trim();
  if (resultat.startsWith("```")) resultat = resultat.replace(FENCES, "").trim();
  return { text: resultat, avg_logprob: null, no_speech_prob: null };
}

/** Texte → `(octets audio, type MIME)` ; la voix vient de la section, jamais du navigateur. */
export async function synthesize(
  texteADire: string,
  cfg: TtsConfig,
  voix = "",
): Promise<[Uint8Array, string]> {
  const timeout = cfg.timeout_sec;
  const tete = entetes(cfg.token);
  const nomVoix = (voix || cfg.voice).trim();
  const vitesse = versFlottantPy(cfg.speed);
  let reponse: ReponseHttp;
  if (cfg.format === "piper-http") reponse = await synthesePiper(texteADire, cfg, nomVoix, timeout, tete);
  else {
    let url: string;
    let corps: Record<string, unknown>;
    if (cfg.format === "openai") {
      url = urlMoteur(cfg.endpoint_url, "/v1/audio/speech");
      corps = { input: texteADire, voice: nomVoix, response_format: "wav", speed: vitesse };
      if (cfg.model) corps["model"] = cfg.model;
    } else {
      url = urlMoteur(cfg.endpoint_url, "/tts");
      corps = { text: texteADire, voice: nomVoix, speed: vitesse };
    }
    reponse = await poste(url, {
      delai: timeout,
      connexion: 5.0,
      verify: cfg.verify,
      entetes: tete,
      corps: corpsJson(corps),
    });
  }
  const audio = reponse.content;
  if (audio.length === 0) throw new VoiceRefus("Le moteur de synthèse a rendu un son vide.");
  let mime = ((reponse.headers.get("content-type") || "audio/wav").split(";")[0] ?? "").trim();
  if (!mime.startsWith("audio/")) mime = "audio/wav";
  return [audio, mime];
}

/** `python -m piper.http_server` : `POST /synthesize` (Piper ≥ 1.5), repli sur `POST /` sur 404/405 ; vitesse en `length_scale`. */
async function synthesePiper(
  texteADire: string,
  cfg: TtsConfig,
  nomVoix: string,
  timeout: number,
  tete: Record<string, string>,
): Promise<ReponseHttp> {
  const base = trimEndChars(cfg.endpoint_url, "/");
  if (!base) throw new VoiceDesactive("Aucune adresse configurée pour le moteur vocal.");
  const corps: Record<string, unknown> = { text: texteADire };
  if (nomVoix) corps["voice"] = nomVoix;
  if (Math.abs(cfg.speed - 1.0) > 1e-3) corps["length_scale"] = versFlottantPy(arrondiPy(1.0 / cfg.speed, 3));
  const o: OptionsEnvoi = {
    delai: timeout,
    connexion: 5.0,
    verify: cfg.verify,
    entetes: tete,
    corps: corpsJson(corps),
  };
  if (base.endsWith("/synthesize")) return poste(base, o);
  try {
    return await poste(base + "/synthesize", o);
  } catch (e) {
    if (!(e instanceof VoiceRefus) || (e.code !== 404 && e.code !== 405)) throw e;
  }
  return poste(base + "/", o);
}

/** WAV d'une seconde de silence (16 kHz mono 16 bits), comme le module `wave`. */
export function silenceWav(): Uint8Array {
  const donnees = 16000 * 2;
  const tete = Buffer.alloc(44);
  tete.write("RIFF", 0, "latin1");
  tete.writeUInt32LE(36 + donnees, 4);
  tete.write("WAVEfmt ", 8, "latin1");
  tete.writeUInt32LE(16, 16);
  tete.writeUInt16LE(1, 20);
  tete.writeUInt16LE(1, 22);
  tete.writeUInt32LE(16000, 24);
  tete.writeUInt32LE(32000, 28);
  tete.writeUInt16LE(2, 32);
  tete.writeUInt16LE(16, 34);
  tete.write("data", 36, "latin1");
  tete.writeUInt32LE(donnees, 40);
  return Buffer.concat([tete, Buffer.alloc(donnees)]);
}

/** Bouton « Tester » (reconnaissance) : une seconde de silence ; une transcription vide est un succès. */
export async function sondeStt(cfg: SttConfig): Promise<Dict> {
  const r = await transcribe(silenceWav(), cfg, 1000.0);
  return { text: r.text, format: cfg.format };
}

/** Bouton « Tester » (synthèse) : trois mots, octets rendus et voix installées. */
export async function sondeTts(cfg: TtsConfig): Promise<Dict> {
  const [audio, mime] = await synthesize("Essai du moteur vocal.", cfg);
  return { bytes: audio.length, mime, voices: await voixDisponibles(cfg) };
}

/** Voix installées (`elpis-tts`, `piper-http`) ; `[]` sur toute panne, jamais bloquant. */
export async function voixDisponibles(cfg: TtsConfig): Promise<string[]> {
  if ((cfg.format !== "elpis-tts" && cfg.format !== "piper-http") || cfg.endpoint_url === "") return [];
  let liste: ListeModeles;
  try {
    liste = await listeModeles("tts", cfg);
  } catch (e) {
    warnThrottled("[voice] voice list unavailable", e);
    return [];
  }
  return liste.models.map((m) => m.id);
}

/** `_racine` : la base sans une route d'appel collée par l'administrateur. */
export function racineMoteur(base: string | null | undefined): string {
  const b = trimEndChars(base ?? "", "/");
  if (!b) throw new VoiceDesactive("Aucune adresse renseignée.");
  for (const route of ROUTES_CONNUES)
    if (b.endsWith(route)) return trimEndChars(b.slice(0, -route.length), "/");
  return b;
}

function jsonAttendu(r: ReponseHttp): unknown {
  try {
    return jsonReponse(r);
  } catch {
    throw new VoiceRefus("Réponse inattendue du moteur vocal (JSON attendu).", {
      detail: safeSlice(texteHttpx(r), 0, 200),
    });
  }
}

/** `_courant` : l'élément annoncé chargé, sinon celui configuré s'il existe, sinon l'unique élément. */
export function courant(
  ids: readonly string[],
  configure: string,
  annonce: string | null = null,
): string | null {
  if (annonce && ids.includes(annonce)) return annonce;
  if (configure && ids.includes(configure)) return configure;
  return ids.length === 1 ? (ids[0] ?? null) : null;
}

/** Modèles ou voix d'un service : `current` est l'élément en service, `source` la requête qui les a donnés. */
export type ListeModeles = {
  models: { id: string; label: string }[];
  current: string | null;
  source: string;
  detail?: string;
};

async function modelesOpenai(cfg: SectionVoix): Promise<ListeModeles> {
  const racine = racineMoteur(cfg.endpoint_url);
  const urls = racine.endsWith("/v1") ? [racine + "/models"] : [racine + "/v1/models", racine + "/models"];
  let reponse: ReponseHttp | null = null;
  let url = "";
  for (const [n, u] of urls.entries()) {
    url = u;
    try {
      reponse = await lit(u, cfg);
      break;
    } catch (e) {
      if (!(e instanceof VoiceRefus) || e.code !== 404 || n === urls.length - 1) throw e;
    }
  }
  const identifiants = parseModelIds(jsonAttendu(reponse as ReponseHttp));
  const modeles: { id: string; label: string }[] = [];
  const vus = new Set<string>();
  for (const ident of identifiants ?? []) {
    if (!vus.has(ident)) {
      vus.add(ident);
      modeles.push({ id: ident, label: ident });
    }
  }
  return {
    models: modeles,
    current: courant(
      modeles.map((m) => m.id),
      cfg.model,
    ),
    source: "GET " + (url.startsWith(racine) ? url.slice(racine.length) : url),
  };
}

async function modelesWhisper(cfg: SectionVoix): Promise<ListeModeles> {
  const racine = racineMoteur(cfg.endpoint_url);
  let source = "GET /health";
  try {
    await lit(racine + "/health", cfg);
  } catch (e) {
    if (e instanceof VoiceRefus && e.code === 503)
      throw new VoiceRefus("whisper-server charge encore son modèle : réessayez dans un instant.", {
        code: 503,
      });
    if (!(e instanceof VoiceRefus) || e.code !== 404) throw e;
    await lit(racine + "/", cfg);
    source = "GET /";
  }
  return {
    models: [{ id: "", label: "Modèle chargé par le serveur" }],
    current: "",
    source,
    detail:
      "whisper-server ne publie pas le nom de son modèle ; " +
      "le champ Modèle est ignoré par ce format (choisi par -m au démarrage).",
  };
}

async function voixElpis(cfg: TtsConfig): Promise<ListeModeles> {
  const { voices, announced } = parseElpisVoices(
    jsonAttendu(await lit(racineMoteur(cfg.endpoint_url) + "/voices", cfg)),
  );
  const modeles = voices.map((v) => ({ id: v.id, label: v.quality ? `${v.id} (${v.quality})` : v.id }));
  return {
    models: modeles,
    current: courant(
      modeles.map((m) => m.id),
      cfg.voice,
      announced,
    ),
    source: "GET /voices",
  };
}

async function voixPiper(cfg: TtsConfig): Promise<ListeModeles> {
  const racine = racineMoteur(cfg.endpoint_url);
  const modeles = parsePiperVoices(jsonAttendu(await lit(racine + "/voices", cfg))).map((v) => ({
    id: v.id,
    label: v.quality ? `${v.id} (${v.quality})` : v.id,
  }));
  let annonce: string | null = null;
  try {
    annonce = parsePiperAnnounced(jsonAttendu(await lit(racine + "/info", cfg))) || null;
  } catch (e) {
    if (!(e instanceof VoiceError)) throw e;
  }
  return {
    models: modeles,
    current: courant(
      modeles.map((m) => m.id),
      cfg.voice,
      annonce,
    ),
    source: "GET /voices",
  };
}

/** `liste_modeles` : `{models, current, source, detail?}` selon la section et son format. */
export async function listeModeles(section: "stt" | "tts", cfg: SectionVoix): Promise<ListeModeles> {
  if (section === "stt") return cfg.format === "whisper.cpp" ? modelesWhisper(cfg) : modelesOpenai(cfg);
  if (!("voice" in cfg)) return modelesOpenai(cfg);
  if (cfg.format === "elpis-tts") return voixElpis(cfg);
  if (cfg.format === "piper-http") return voixPiper(cfg);
  return modelesOpenai(cfg);
}

/** Client du moteur vocal pour la console d'administration (port `ClientVoix`), branché par `composer`. */
export const CLIENT_VOIX: ClientVoix = { sondeStt, sondeTts, listeModeles };
