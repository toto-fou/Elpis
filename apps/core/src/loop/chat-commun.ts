// SPDX-License-Identifier: MIT
/** apps/core/src/loop/chat-commun.ts — ce que la boucle reprend de `_chat_classic.py` (E23) : raisonnement dans le texte, system unique, refus 4xx. */
import { motifPy } from "@elpis/common";

import { contentParts, partText, roleOf, textContent } from "../context/history-message";

import { HTTPStatusError } from "../llm/client-http";
import { ProviderError } from "../llm/reprises";

const THINK = motifPy("<think>");
const THINK_FIN = motifPy("</think>");
const ALT = motifPy("<|thinking|>");
const ALT_FIN = motifPy("<|/thinking|>");
const ORPHAN_CLOSE_RE = new RegExp(`${THINK_FIN}|${ALT_FIN}`, "u");
const OUVRANTE_RE = new RegExp(`${THINK}|${ALT}`, "u");
const BLOC_THINK = new RegExp(`${THINK}(.*?)${THINK_FIN}`, "su");
const BLOCS_THINK = new RegExp(`${THINK}.*?${THINK_FIN}`, "gsu");
const BLOC_ALT = new RegExp(`${ALT}(.*?)${ALT_FIN}`, "su");
const BLOCS_ALT = new RegExp(`${ALT}.*?${ALT_FIN}`, "gsu");
const THINK_SEUL = new RegExp(THINK, "u");

function compter(s: string, motif: string): number {
  return s.split(motif).length - 1;
}

/** `(raisonnement, réponse)` si `content` porte une fermante de raisonnement sans ouvrante (hors code cité), sinon `null`. */
export function splitOrphanThinkClose(content: string | null | undefined): [string, string] | null {
  if (!content) return null;
  const m = ORPHAN_CLOSE_RE.exec(content);
  if (m === null || OUVRANTE_RE.test(content)) return null;
  const before = content.slice(0, m.index);
  if (compter(before, "```") % 2 === 1 || compter(before, "`") % 2 === 1) return null;
  return [before.trim(), content.slice(m.index + m[0].length).trim()];
}

/** `(raisonnement, réponse)` d'un texte à balises ; `truncated` : un `<think>` jamais refermé est du raisonnement tronqué. */
export function extractThinking(content: string, o: { truncated?: boolean } = {}): [string, string] {
  let m = BLOC_THINK.exec(content);
  if (m) return [(m[1] ?? "").trim(), content.replace(BLOCS_THINK, "").trim()];
  m = BLOC_ALT.exec(content);
  if (m) return [(m[1] ?? "").trim(), content.replace(BLOCS_ALT, "").trim()];
  m = THINK_SEUL.exec(content);
  if (m) {
    const prefix = content.slice(0, m.index).trim();
    const suffix = content.slice(m.index + m[0].length).trim();
    if (o.truncated) return [suffix, prefix];
    if (prefix.length >= 20) {
      if (prefix.length <= 80 && suffix.length >= 3 * prefix.length)
        return ["", (prefix + "\n\n" + suffix).trim()];
      return [suffix, prefix];
    }
    return ["", prefix ? (prefix + " " + suffix).trim() : suffix];
  }
  return splitOrphanThinkClose(content) ?? ["", content];
}

/** Text of a message: its text content, or the text parts of a multimodal list joined by `separator`; no text otherwise. */
export function messageText(m: unknown, separator: string): string {
  const text = textContent(m);
  if (text !== null) return text;
  const texts: string[] = [];
  for (const part of contentParts(m) ?? []) {
    const t = partText(part);
    if (t !== null) texts.push(t);
  }
  return texts.join(separator);
}

/** Tous les `system` fusionnés en un seul, en tête ; liste rendue telle quelle si elle est déjà conforme. */
export function coalesceSystemMessages<T>(messages: T[]): T[] {
  const positions = messages.flatMap((m, i) => (roleOf(m) === "system" ? [i] : []));
  if (positions.length === 0 || (positions.length === 1 && positions[0] === 0)) return messages;
  const texte = positions
    .map((i) => messageText(messages[i], "\n"))
    .filter((t) => t && t.trim())
    .join("\n\n");
  const sortie: T[] = texte ? [{ role: "system", content: texte } as T] : [];
  for (const m of messages) if (roleOf(m) !== "system") sortie.push(m);
  return sortie;
}

/** Refus HTTP 4xx définitif (hors 408 et 429) ; un refus arrivé dans un flux 200 n'en est jamais un. */
export function http4xx(err: unknown): boolean {
  if (err instanceof ProviderError || !(err instanceof HTTPStatusError)) return false;
  const sc = err.response.statusCode;
  return sc >= 400 && sc < 500 && sc !== 408 && sc !== 429;
}
