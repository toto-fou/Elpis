// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/question.ts — outil `ask_user` du tour : questionnaire affiché au-dessus de la barre de saisie, réponses dans le message suivant. */
import { estDict, pyJsonDumps, reprPy, veritePy, safeSlice } from "@elpis/common";
import { asList, asStr, parseToolArguments } from "@elpis/mcp-tools";
import type { Dict } from "@elpis/common";

import { enveloppe } from "../../skills/outils";
import type { OutilIntegre } from "../catalogue";
import { checkBuiltinArguments } from "./published-arguments";
import { askUserArgumentsSchema } from "./question-arguments-schema";

export const TOOL_NAME = "ask_user";
export const ASK_MAX_QUESTIONS = 8;
export const ASK_MAX_OPTIONS = 12;
export const ASK_MAX_Q_CHARS = 300;
export const ASK_MAX_OPT_CHARS = 120;

export function definitionOutilQuestion(): Dict {
  return {
    type: "function",
    function: {
      name: TOOL_NAME,
      description:
        "Display an interactive questionnaire ABOVE the user's prompt bar.\n\n" +
        "WHEN: you need several pieces of information from the user (interview, scoping,\n" +
        "preference gathering). Instead of asking questions in\n" +
        "plain text one message at a time, call this tool ONCE with all the questions of\n" +
        "the round: the UI walks the user through them one by one (clickable options +\n" +
        "free-text field) and their combined answers arrive as the NEXT user message.\n\n" +
        "AFTER the call: end your turn IMMEDIATELY with one short sentence inviting the\n" +
        "user to answer below \u2014 do NOT repeat the questions in text.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          questions: {
            type: "array",
            items: {},
            description:
              '1 to 8 questions, each {"q": "question text", "options": ["suggested choice", \u2026] (may be empty = free-text answer), "multi": true if several choices are valid}. ' +
              "The user ALWAYS gets a free-text field on top of the options. Write questions and options in the user's language. " +
              "Anything past these bounds is dropped before display (max 12 options per question, 300 chars per question, 120 per option) \u2014 the result then carries a `warning` saying what was left out.",
          },
        },
        required: ["questions"],
      },
    },
  };
}

checkBuiltinArguments(definitionOutilQuestion(), askUserArgumentsSchema);

/** Questionnaire normalisé et borné ; ce qui dépasse est écarté et signalé dans `warning`. */
export function askUser(questions: readonly unknown[]): Dict {
  const items: Dict[] = [];
  const coupes: string[] = [];
  if (questions.length > ASK_MAX_QUESTIONS)
    coupes.push(`${questions.length - ASK_MAX_QUESTIONS} question(s) dropped (max ${ASK_MAX_QUESTIONS})`);
  for (const x of questions.slice(0, ASK_MAX_QUESTIONS)) {
    if (!estDict(x)) continue;
    const d: Dict = x;
    const champ = (k: string): unknown => (Object.hasOwn(d, k) ? d[k] : undefined);
    const qBrut = asStr(veritePy(champ("q")) ? champ("q") : champ("question"));
    const q = safeSlice(qBrut, 0, ASK_MAX_Q_CHARS).trim();
    if (!q) continue;
    if (qBrut.length > ASK_MAX_Q_CHARS) coupes.push(`question text cut at ${ASK_MAX_Q_CHARS} chars`);
    const optsBrutes = asList(champ("options"))
      .map((o) => asStr(o))
      .filter((o) => o);
    if (optsBrutes.length > ASK_MAX_OPTIONS)
      coupes.push(
        `${optsBrutes.length - ASK_MAX_OPTIONS} option(s) dropped on ${reprPy(safeSlice(q, 0, 40))} (max ${ASK_MAX_OPTIONS})`,
      );
    const options = optsBrutes.slice(0, ASK_MAX_OPTIONS).map((o) => safeSlice(o, 0, ASK_MAX_OPT_CHARS));
    items.push({ q, options, multi: veritePy(champ("multi")) });
  }
  if (items.length === 0)
    return enveloppe("ask_user_rejected", "no valid question", {
      fix: 'Pass questions=[{"q": "…", "options": ["…"], "multi": false}, …] (1 to 8 questions, non-empty q).',
    });
  return {
    ok: true,
    displayed: true,
    count: items.length,
    note:
      "Questionnaire displayed to the user above their prompt bar. " +
      "End your turn NOW with one short sentence (e.g. « Answer the " +
      "questionnaire below 👇 ») without repeating the " +
      "questions; the answers arrive in the next user message.",
    warning:
      coupes.length > 0
        ? `Input clipped before display — ${coupes.join("; ")}. Only what is listed in \`count\` was actually shown.`
        : null,
  };
}

/** `{ask_user}` du tour : même résultat que l'ancien outil de la famille skill, rendu en JSON. */
export function buildQuestionBuiltinTool(): Record<string, OutilIntegre> {
  const handler = (brut: Dict): string => {
    const parsed = parseToolArguments(TOOL_NAME, askUserArgumentsSchema, brut);
    if (!parsed.ok) return pyJsonDumps(parsed.refusal);
    return pyJsonDumps(askUser(parsed.value.questions), { ensureAscii: false });
  };
  return { [TOOL_NAME]: { definition: definitionOutilQuestion(), handler } };
}
