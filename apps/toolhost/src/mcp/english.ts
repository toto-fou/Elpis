// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/english.ts — texts of the sandbox agent, the sandbox and the Git relay rendered in English to the model by the shell and git families; the interface keeps the French texts. */
import { estErreurAgent } from "@elpis/sandbox";
import { RelayRefused } from "@elpis/sandbox/shared";
import { AgentError } from "../files";

/** What the model reads of a sandbox agent older than this host (the detail goes to the server log). */
export const AGENT_OUTDATED =
  "The sandbox agent is out of date and the sandbox must restart. Do not retry until then; tell the user, " +
  "who can ask their administrator if it persists.";

/** English text of a sandbox agent refusal code. */
const AGENT_CODES: Readonly<Record<string, string>> = {
  not_found: "not found",
  outside_root: "a link leads outside /work",
  denied: "permission denied",
  is_dir: "is a directory",
  not_dir: "not a directory",
  not_file: "not a regular file",
  exists: "already exists",
  changed: "changed in the meantime",
  too_large: "too large",
  bad_path: "invalid path",
  bad_request: "invalid request to the sandbox agent",
  bad_regex: "invalid regular expression",
  timeout: "timed out",
  agent_unavailable: "sandbox agent unavailable",
  container_down: "sandbox container is not running",
  exec_failed: "the program could not be started",
  io_error: "I/O error",
  bad_response: "malformed response from the sandbox agent",
  agent_outdated: AGENT_OUTDATED,
  internal: "internal error of the sandbox agent",
  inside: "one path is inside the other",
};

/** French messages of the sandbox and the Git relay (exact form) and their English version. */
const MESSAGES: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  [/^Container (\S+) n'a pas pu démarrer$/mu, "container $1 could not start"],
  [
    /^La sandbox ne peut pas démarrer\. Demandez à votre administrateur\.$/mu,
    "the sandbox cannot start; the administrator must check the installation.",
  ],
  [
    /^Le réseau de la sandbox est indisponible\. Demandez à votre administrateur\.$/mu,
    "the sandbox network is unavailable; the administrator must check it.",
  ],
  [/^Image '([^']*)' indisponible\. /mu, "image '$1' unavailable. "],
  [
    /^Le chargement de l'image '([^']*)' est toujours en cours \((.*)\)\. Réessayez dans quelques instants\.$/mu,
    "image '$1' is still loading ($2); retry in a moment.",
  ],
  [/^Container a crashé au démarrage \(état=(.*)\)\.$/mu, "container crashed at startup (state=$1)."],
  [/^(\S+) : conteneur arrêté, \/work non vidé$/mu, "$1: container stopped, /work not emptied"],
  [/^(\S+) : \/work non vidé : /mu, "$1: /work not emptied: "],
  [/^Agent non démarré dans (\S+) : /mu, "sandbox agent not started in $1: "],
  [
    /^image (\S+) absente : le conteneur de la sandbox date d'une version précédente.*$/mu,
    "image $1 missing: the sandbox container comes from a previous version and cannot be recreated yet (files, editor and git unavailable); the administrator must build or load the sandbox image.",
  ],
  [
    /^La sandbox doit être relancée\. .*$/mu,
    "the sandbox must be restarted; if the problem persists, the administrator must check it.",
  ],
  [/Relais Git : corps de push tronqué/gu, "Git relay: truncated push body"],
  [/Relais Git : push signé ou mal formé, non relayé/gu, "Git relay: signed or malformed push, not relayed"],
  [/Relais Git : push mal formé/gu, "Git relay: malformed push"],
  [/Relais Git : suppression de (\S+) refusée/gu, "Git relay: deletion of $1 refused"],
  [
    /Relais Git : push vers (\S+) hors de l'opération autorisée/gu,
    "Git relay: push to $1 is outside the authorized operation",
  ],
  [
    /Relais Git : requête hors de l'opération autorisée/gu,
    "Git relay: request outside the authorized operation",
  ],
  [/Relais Git : dépôt refusé \(/gu, "Git relay: repository refused ("],
  [/Relais Git : push compressé non relayé/gu, "Git relay: compressed push not relayed"],
  [/Relais Git : amont injoignable \(/gu, "Git relay: upstream unreachable ("],
  [/Relais Git : autorité de certification illisible \(/gu, "Git relay: unreadable certificate authority ("],
  [
    /Relais Git : l'amont redirige \((\d+)(?: vers ([^)]*))?\) ; corrigez l'URL du remote/gu,
    (_m, status: string, target?: string) =>
      `Git relay: the upstream redirects (${status}${target ? ` to ${target}` : ""}); fix the remote URL`,
  ],
];

/** System message (`strerror`) kept as is: English sentence with an initial capital, no French word. */
const STRERROR = /^[A-Z][A-Za-z ,'-]*$/u;
const FRENCH_WORDS = /\b(?:invalide|requis|introuvable|refusée?|attendue?|trop|absent|inconnue?)\b/iu;

/** Sandbox or relay text in English (known messages, unchanged elsewhere). */
export function toEnglish(text: string): string {
  return MESSAGES.reduce((x, [re, replacement]) => x.replace(re, replacement as string), text);
}

/** English message of an agent refusal: system `strerror`, else the code's text, else empty. */
export function agentErrorText(code: string, message = ""): string {
  if (STRERROR.test(message) && !FRENCH_WORDS.test(message)) return message;
  return AGENT_CODES[code] ?? "";
}

/** English `code: text` of an agent failure, relay refusal or sandbox failure, for the model. */
export function errorTextInEnglish(e: unknown): string {
  if (e instanceof RelayRefused) return `${e.code}: ${toEnglish(e.message)}`;
  if (e instanceof AgentError || estErreurAgent(e)) {
    const t = agentErrorText(e.code, e.message);
    return t ? `${e.code}: ${t}` : e.code;
  }
  return toEnglish(e instanceof Error ? e.message : String(e));
}
