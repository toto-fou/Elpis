// SPDX-License-Identifier: MIT
/** apps/core/test/turn/turn-execution-characterization.test.ts — how a turn reads its metrics, the image parts of a message, the run journal and its pointer, step events and the gates a stored chat opens, form by form. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dependancesParDefaut, mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { createShared } from "@elpis/mcp";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleChatControle } from "../../src/chat/routes-controle";
import { invalidateCache } from "../../src/llm/acces-moteurs";
import { appTest } from "../aides";
import { metaDe, upsertChat } from "../../src/chat/stockage";
import { brancherLlm } from "../../src/llm/branchement";
import { drainCoalesced, FileEvenements } from "../../src/turn/evenements";
import { kvGaugeUsedTokens, payloadFinal } from "../../src/turn/execution";
import { sourceFromMessage } from "../../src/turn/image";
import { erreurPropre, JournalEtapes } from "../../src/turn/journal-etapes";
import {
  journalCapBytes,
  journalPath,
  listActiveChatIds,
  readLines,
  reglerJournalPourTests,
  RunJournal,
} from "../../src/turn/journal-run";
import { prepareTurn } from "../../src/turn/preparation";
import { verrousChat, viderEtatPourTests } from "../../src/turn/etat";
import { evenementsDuRun, preparerSuivi } from "../../src/turn/suivi-run";

/** JSON text of a value, big integers included (a float wrapper shows in Python's spelling, `2.0`). */
const dump = (v: unknown): string =>
  JSON.stringify(v ?? null, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : x instanceof Uint8Array ? `bytes:${x.length}` : x,
  ) ?? "undefined";
/** A value as the store decodes it from stored text (native JSON: `4.0` is 4, NaN is null). */
const decoded = (json: string): unknown => metaDe(`{"v": ${json}}`)["v"];
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
  }
};
const ODD: unknown[] = [
  true,
  1,
  0,
  "",
  "x",
  "12",
  [],
  {},
  null,
  1.5,
  Number.NaN,
  Infinity,
  12345678901234567890n,
];
/** The same forms as stored JSON text. */
const ODD_TEXT = [
  "true",
  "1",
  "0",
  '""',
  '"x"',
  '"12"',
  "[]",
  "{}",
  "null",
  "1.5",
  "NaN",
  "Infinity",
  "12345678901234567890",
];

describe("metrics of a finished turn", () => {
  it("the gauge reads the last prompt, else the input of a single call", () => {
    const forms: unknown[] = [
      { last_prompt_tokens: 120, input_tokens: 99 },
      { last_prompt_tokens: 120.7 },
      { last_prompt_tokens: 0, input_tokens: 99 },
      { last_prompt_tokens: 0, input_tokens: 99, submitted_input_tokens: 5 },
      { input_tokens: 99, tool_limit_reached: true },
      ...ODD.map((v) => ({ last_prompt_tokens: v, input_tokens: 7 })),
      ...ODD.map((v) => ({ input_tokens: v })),
      ...ODD.map((v) => ({ input_tokens: 7, tool_limit_reached: v })),
      decoded("{}"),
      "x",
    ];
    expect(forms.map((f) => outcome(() => kvGaugeUsedTokens(f)))).toMatchInlineSnapshot(`
      [
        "120",
        "120",
        "99",
        "0",
        "0",
        "7",
        "1",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "1",
        "7",
        "7",
        "7",
        "0",
        "1",
        "0",
        "0",
        "0",
        "0",
        "0",
        "0",
        "0",
        "1",
        "0",
        "0",
        "0",
        "0",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "7",
        "0",
        "0",
      ]
    `);
  });

  it("the final event: lists, figures and flags of the message and the metrics, form by form", () => {
    const o = {
      execId: "chat-1",
      chatId: "c",
      planDone: false,
      titleWasGenerated: false,
      finalTitle: "T",
      persisted: true,
      persistError: null,
    };
    const out: string[] = [];
    for (const k of [
      "run_ids",
      "files_changed",
      "compactions",
      "pruned",
      "tool_images",
      "rag_sources",
      "tool_meta",
    ])
      for (const v of [["a"], 3, ...ODD])
        out.push(`${k}=${dump(v)} -> ${outcome(() => payloadFinal("a", { [k]: v }, "", null, o))}`);
    for (const k of ["tool_limit_reached", "truncated", "truncated_in_think"])
      for (const v of ODD)
        out.push(
          `${k}=${dump(v)} -> ${outcome(() => payloadFinal("a", {}, "", { [k]: v, segments: 2 }, o))}`,
        );
    expect(out).toMatchInlineSnapshot(`
      [
        "run_ids=["a"] -> {"type":"final","assistant":"a","run_ids":["a"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "run_ids="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"files_changed":["a"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "files_changed="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"compactions":["a"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "compactions="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"pruned":3,"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"pruned":1,"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"pruned":1.5,"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"pruned":null,"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"pruned":null,"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "pruned="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"tool_images":["a"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_images="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"rag_sources":["a"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "rag_sources="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=["a"] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=3 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"tool_meta":{},"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_meta="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":null,"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":true,"segments":2},"thinking":"","tool_limit_reached":true,"truncated":true,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":1,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":0,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":"","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":"x","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":"12","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":[],"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":{},"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":1.5,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "tool_limit_reached="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"tool_limit_reached":"12345678901234567890n","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":true,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":true,"truncated_in_think":false,"persisted":true}",
        "truncated=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":1,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":0,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":"","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":"x","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":"12","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":[],"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":{},"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":1.5,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated":"12345678901234567890n","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=true -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":true,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":true,"persisted":true}",
        "truncated_in_think=1 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":1,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=0 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":0,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think="" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":"","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think="x" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":"x","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think="12" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":"12","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=[] -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":[],"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think={} -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":{},"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=1.5 -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":1.5,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think=null -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":null,"segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
        "truncated_in_think="12345678901234567890n" -> {"type":"final","assistant":"a","run_ids":["chat-1"],"chat_id":"c","metrics":{"truncated_in_think":"12345678901234567890n","segments":2},"thinking":"","tool_limit_reached":false,"truncated":false,"truncated_in_think":false,"persisted":true}",
      ]
    `);
  });
});

describe("image parts of a message", () => {
  it("the first data URL of an image part, form by form", () => {
    const part = (image_url: unknown): Dict => ({ type: "image_url", image_url });
    const forms: unknown[] = [
      [part({ url: "data:image/png;base64,AAAA" })],
      [part({ url: "data:image/gif;base64,AAAA" })],
      [part({ url: "https://x/y.png" }), part({ url: "data:image/webp;base64,AAAA" })],
      [part({ url: 5 })],
      [part({})],
      [part(null)],
      [part("")],
      [part("data:image/png;base64,AAAA")],
      [part(["x"])],
      [{ type: "text", text: "data:image/png;base64,AAAA" }],
      "text",
      null,
    ];
    expect(forms.map((f) => outcome(() => sourceFromMessage(f)))).toMatchInlineSnapshot(`
      [
        "{"type":"Buffer","data":[0,0,0]}",
        "ImageError: Image jointe : PNG, JPEG ou WEBP seulement.",
        "{"type":"Buffer","data":[0,0,0]}",
        "null",
        "null",
        "null",
        "null",
        "null",
        "null",
        "null",
        "null",
        "null",
      ]
    `);
  });
});

describe("step journal and errors", () => {
  it("errors kept on a message and the thinking noted for a step, form by form", () => {
    const out = [
      ...[
        { text: "t", detail: "d", kind: "k" },
        { text: "t", detail: 5, kind: null },
        { text: "" },
        { text: 5 },
        "x",
      ].map((e) => `error ${dump(e)} -> ${outcome(() => erreurPropre(e))}`),
    ];
    for (const [text, name, action] of [
      ["pense", "task", "add"],
      [5, "memory", "ADD"],
      [null, "memory", 5],
      ["p", 7, "x"],
    ] as const) {
      const j = new JournalEtapes();
      j.noter({ type: "thinking_token", text }, 1);
      j.noter({ type: "tool_call", call_id: "c1", name, args: { action } }, 2);
      j.noter({ type: "tool_result", call_id: "c1", duration_ms: 5 }, 3);
      j.noter({ type: "tool_call", call_id: "c2", name: "read" }, 4);
      out.push(`thinking ${dump([text, name, action])} -> ${dump(j.versMessage(9))}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "error {"text":"t","detail":"d","kind":"k"} -> {"text":"t","detail":"d","kind":"k"}",
        "error {"text":"t","detail":5,"kind":null} -> {"text":"t","detail":"","kind":""}",
        "error {"text":""} -> null",
        "error {"text":5} -> null",
        "error "x" -> null",
        "thinking ["pense","task","add"] -> {"steps":{"c1":{"think":"pense","think_ms":1,"ms":5},"c2":{"think":"pense","think_ms":3}}}",
        "thinking [5,"memory","ADD"] -> {"steps":{"c1":{"ms":5},"c2":{}}}",
        "thinking [null,"memory",5] -> {"steps":{"c1":{"ms":5},"c2":{}}}",
        "thinking ["p",7,"x"] -> {"steps":{"c1":{"think":"p","think_ms":1,"ms":5},"c2":{}}}",
      ]
    `);
  });

  it("token events drained to the client: counts and deltas, form by form", async () => {
    const out: string[] = [];
    for (const v of [2, ...ODD]) {
      const q = new FileEvenements(10);
      await q.put({ type: "content_token", text: "a", n: v });
      await q.put({ type: "content_token", text: "b" });
      await q.put({ type: "tool_call_delta", iter: 1, index: 0, name_delta: v, args_delta: "x", reset: v });
      await q.put({ type: "tool_call_delta", iter: 1, index: 0, name_delta: "n", args_delta: v });
      await q.put(null);
      const evs: Dict[] = [];
      try {
        for await (const ev of drainCoalesced(q, { windowMs: 0, idlePingS: 0 })) evs.push(ev);
        out.push(`${dump(v)} -> ${dump(evs)}`);
      } catch (e) {
        out.push(
          `${dump(v)} -> ${dump(evs)} then ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`,
        );
      }
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "2 -> [{"type":"content_token","text":"ab","n":3},{"type":"tool_call_delta","iter":1,"index":0,"reset":2,"name_delta":"n","args_delta":"x"}]",
        "true -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"name_delta":true,"args_delta":"x","reset":true},{"type":"tool_call_delta","iter":1,"index":0,"name_delta":"n","args_delta":true}]",
        "1 -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":1,"name_delta":"n","args_delta":"x"}]",
        "0 -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":0,"name_delta":"n","args_delta":"x"}]",
        """ -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":"","name_delta":"n","args_delta":"x"}]",
        ""x" -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":"x","name_delta":"xn","args_delta":"xx"}]",
        ""12" -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":"12","name_delta":"12n","args_delta":"x12"}]",
        "[] -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":[],"name_delta":"n","args_delta":"x"}]",
        "{} -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":{},"name_delta":"n","args_delta":"x"}]",
        "null -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":null,"name_delta":"n","args_delta":"x"}]",
        "1.5 -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":1.5,"name_delta":"n","args_delta":"x"}]",
        "null -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":null,"name_delta":"n","args_delta":"x"}]",
        "null -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":null,"name_delta":"n","args_delta":"x"}]",
        ""12345678901234567890n" -> [{"type":"content_token","text":"ab","n":2},{"type":"tool_call_delta","iter":1,"index":0,"reset":"12345678901234567890n","name_delta":"n","args_delta":"x"}]",
      ]
    `);
  });
});

describe("run journal size cap", () => {
  it("0 megabytes is the default cap; any other value is at least one megabyte", () => {
    const MB = 1024 * 1024;
    expect([0, 64, 10, 0.5, -3, 1.5].map(journalCapBytes)).toEqual([
      64 * MB,
      64 * MB,
      10 * MB,
      MB,
      MB,
      Math.trunc(1.5 * MB),
    ]);
  });
});

describe("run journal", () => {
  let dir = "";
  let t: BaseDeTest;
  let app: FastifyInstance;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "elpis-journal-char-"));
    chmodSync(dir, 0o700);
    reglerJournalPourTests({
      dossier: join(dir, "runs"),
      flushIntervalS: 1e9,
      balayage: false,
      maintenant: () => 1_700_000_000.5,
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    app = await appTest({
      familles: [creerFamilleChatControle({ base: t.base, auth: dependancesParDefaut(t.base) })],
      gardes: {
        session: async (req) => {
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: "x" };
          Object.assign(req, { session: { get: () => undefined } });
        },
      },
    });
  });
  afterAll(async () => {
    reglerJournalPourTests(null);
    viderEtatPourTests();
    await app.close();
    await t.fermer();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the pointer of the latest run, each field form by form", async () => {
    const out: string[] = [];
    const base: Record<string, string> = {
      run_id: '"r1"',
      user_id: "1",
      started_at: "1700000000.0",
      engine_key: '"builtin"',
      is_continue: "false",
      base_count: "2",
      user_message: '"q"',
      image_request: '{"n": 1}',
    };
    const fields: [string, string[]][] = [
      ["is_continue", ["true", ...ODD_TEXT]],
      ["user_message", ['"question"', ...ODD_TEXT]],
      ["engine_key", ['"conn:3"', ...ODD_TEXT]],
      ["chat_id", ['"CHAT"', ...ODD_TEXT]],
      ["run_id", ['"r9"', "5", "true"]],
    ];
    let n = 0;
    for (const [field, forms] of fields)
      for (const v of forms) {
        const chat = `p${(n += 1)}`;
        const j = new RunJournal(1, chat, "r1");
        await j.open({ chat_id: chat });
        await j.flush();
        const folder = join(journalPath(1, chat, "r1")!, "..");
        for (const rid of ["r9", "5", "True"]) writeFileSync(join(folder, `${rid}.jsonl`), "");
        const entries = { ...base, chat_id: `"${chat}"`, [field]: v.replace("CHAT", chat) };
        writeFileSync(
          join(folder, "current.json"),
          `{${Object.entries(entries)
            .map(([k, x]) => `"${k}": ${x}`)
            .join(", ")}}`,
        );
        verrousChat.acquire("gen", 1, chat);
        const r = await app.inject({
          method: "GET",
          url: `/api/chat/${chat}/generation-status`,
          headers: { "x-uid": "1" },
        });
        out.push(
          `${field}=${v} -> ${r.statusCode} ${r.body} active=${dump(listActiveChatIds(1).includes(chat))}`,
        );
        if (field === "run_id")
          out.push(`  follow ${outcome(() => preparerSuivi(1, chat, null, null).runId)}`);
      }
    expect(out).toMatchInlineSnapshot(`
      [
        "is_continue=true -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":true,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=true -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":true,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=1 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=0 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue="" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue="x" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue="12" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=[] -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue={} -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=null -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=1.5 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=NaN -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=Infinity -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "is_continue=12345678901234567890 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message="question" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"question","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=true -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=1 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=0 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message="" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message="x" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"x","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message="12" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"12","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=[] -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message={} -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=null -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=1.5 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=NaN -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=Infinity -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "user_message=12345678901234567890 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key="conn:3" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"conn:3","image_request":{"n":1}} active=true",
        "engine_key=true -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=1 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=0 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key="" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key="x" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"x","image_request":{"n":1}} active=true",
        "engine_key="12" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"12","image_request":{"n":1}} active=true",
        "engine_key=[] -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key={} -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=null -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=1.5 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=NaN -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=Infinity -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "engine_key=12345678901234567890 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "chat_id="CHAT" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "chat_id=true -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=1 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=0 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id="" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id="x" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id="12" -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=[] -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id={} -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=null -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=1.5 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=NaN -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=Infinity -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "chat_id=12345678901234567890 -> 200 {"generation_running":true,"run_id":"r1","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=false",
        "run_id="r9" -> 200 {"generation_running":true,"run_id":"r9","resumable":true,"started_at":1700000000.0,"base_count":2,"is_continue":false,"user_message":"q","engine_key":"builtin","image_request":{"n":1}} active=true",
        "  follow "r9"",
        "run_id=5 -> 200 {"generation_running":true,"run_id":null,"resumable":false} active=false",
        "  follow HttpError: run_not_found",
        "run_id=true -> 200 {"generation_running":true,"run_id":null,"resumable":false} active=false",
        "  follow HttpError: run_not_found",
      ]
    `);
  });

  it("lines replayed when attaching to a run, numbers form by form", async () => {
    const j = new RunJournal(1, "lines", "r1");
    await j.open({ chat_id: "lines" });
    await j.close("done");
    const path = journalPath(1, "lines", "r1")!;
    const lines = [1, 2.7, "3", true, null, decoded("4.0"), -1, 1e300, "x"].map((s, i) =>
      dump({ s, e: { type: "x", i } }),
    );
    writeFileSync(
      path,
      `${lines.join("\n")}\n{"s": 9, "e": "not an event"}\nnot json\n{"s": 10, "e": {"type": "run_end", "status": "done"}}\n`,
    );
    const read = readLines(path, 0)[0].map((l) => dump(l));
    const replay: string[] = [];
    try {
      for await (const ev of evenementsDuRun(preparerSuivi(1, "lines", null, "2"), {
        signal: new AbortController().signal,
        revalider: async () => true,
      }))
        replay.push(dump(ev));
    } catch (e) {
      replay.push(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    }
    expect({ read, replay }).toMatchInlineSnapshot(`
      {
        "read": [
          "{"s":1,"e":{"type":"x","i":0}}",
          "{"s":2.7,"e":{"type":"x","i":1}}",
          "{"s":"3","e":{"type":"x","i":2}}",
          "{"s":true,"e":{"type":"x","i":3}}",
          "{"s":null,"e":{"type":"x","i":4}}",
          "{"s":4,"e":{"type":"x","i":5}}",
          "{"s":-1,"e":{"type":"x","i":6}}",
          "{"s":1e+300,"e":{"type":"x","i":7}}",
          "{"s":"x","e":{"type":"x","i":8}}",
          "{"s":10,"e":{"type":"run_end","status":"done"}}",
        ],
        "replay": [
          "{"type":"x","i":1,"_s":2}",
          "{"type":"x","i":5,"_s":4}",
          "{"type":"run_end","status":"done","_s":10}",
        ],
      }
    `);
  });

  it("consecutive events merged in the journal: counts and deltas, form by form", async () => {
    const out: string[] = [];
    for (const v of [2, ...ODD]) {
      const chat = `m${out.length}`;
      const j = new RunJournal(1, chat, "r1");
      await j.open({ chat_id: chat });
      const failed = outcome(() => {
        j.append({ type: "content_token", text: "a", n: v });
        j.append({ type: "content_token", text: "b", n: v });
        j.append({ type: "tool_call_delta", iter: 1, index: 0, name_delta: v, args_delta: "x", reset: v });
        j.append({ type: "tool_call_delta", iter: 1, index: 0, name_delta: "n", args_delta: v });
      });
      await j.close(v === "" ? "" : "done");
      const lines = readFileSync(journalPath(1, chat, "r1")!, "utf8")
        .split("\n")
        .slice(1)
        .join(" | ");
      out.push(
        `${dump(v)} -> ${failed === "undefined" || failed === "null" ? "" : `${failed} then `}${lines}`,
      );
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "2 -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 4}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": 2, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "true -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "name_delta": true, "args_delta": "x", "reset": true}} | {"s": 4, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "name_delta": "n", "args_delta": true}} | {"s": 5, "e": {"type": "run_end", "status": "done"}} | ",
        "1 -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": 1, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "0 -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": 0, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        """ -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": "", "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        ""x" -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": "x", "name_delta": "xn", "args_delta": "xx"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        ""12" -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": "12", "name_delta": "12n", "args_delta": "x12"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "[] -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": [], "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "{} -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": {}, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "null -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": null, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "1.5 -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": 1.5, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "null -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": NaN, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        "null -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": Infinity, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
        ""12345678901234567890n" -> {"s": 2, "e": {"type": "content_token", "text": "ab", "n": 2}} | {"s": 3, "e": {"type": "tool_call_delta", "iter": 1, "index": 0, "reset": 12345678901234567890, "name_delta": "n", "args_delta": "x"}} | {"s": 4, "e": {"type": "run_end", "status": "done"}} | ",
      ]
    `);
  });
});

describe("gates a stored chat and the posted servers open", () => {
  let t: BaseDeTest;
  let dir = "";
  let restore: () => void;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "elpis-gates-char-"));
    restore = surchargerConfig({ DB_PATH: join(dir, "user_db", "app.db") });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    brancherLlm(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice','s','h',0,0)",
    );
    invalidateCache(t.base);
    await mergeUserSettings(
      t.base,
      1,
      (r) =>
        void Object.assign(r, {
          enable_mcp: true,
          memory_enabled: false,
          agents_enabled: false,
          mcp_servers: [],
        }),
    );
  });
  afterAll(async () => {
    restore();
    invalidateCache(t.base);
    await t.fermer();
    rmSync(dir, { recursive: true, force: true });
  });

  it("a shared server whose categories are text, not a list, opens no skills block", async () => {
    const id = await createShared(
      t.base,
      { name: "Shared", type: "http", url: "http://127.0.0.1:1/mcp" },
      { userId: null, username: null },
    );
    await mergeUserSettings(
      t.base,
      1,
      (r) => void Object.assign(r, { shared_mcp_visible: [`shared:${id}`] }),
    );
    let n = 0;
    const system = async (cats: unknown): Promise<number[]> => {
      const chat = `shared${(n += 1)}`;
      await upsertChat(t.base, 1, chat, "T", [], 1_700_000_000);
      const [p] = await prepareTurn(
        { base: t.base },
        {
          chat_id: chat,
          messages: [{ role: "user", content: "x" }],
          active_mcp_servers: [{ id: `shared:${id}`, filter_categories: cats }],
        },
        1,
        chat,
      );
      return p.msgsForLlm.filter((m) => m["role"] === "system").map((m) => String(m["content"]).length);
    };
    const [listed, other, text] = [await system(["skill"]), await system(["fs"]), await system("skill")];
    expect(listed).not.toEqual(other);
    expect(text).toEqual(other);
  });

  it("plan mode of the stored chat and the categories of the local tools", async () => {
    const out: string[] = [];
    let n = 0;
    for (const plan of [undefined, true, false, null, 1, 0, "", "x", []])
      for (const cats of [["fs", "skill"], ["fs"], "skills", { skill: 1 }, null, undefined]) {
        const chat = `g${(n += 1)}`;
        await upsertChat(t.base, 1, chat, "T", [], 1_700_000_000);
        await t.base.run("UPDATE chats SET meta_json=? WHERE id=?", [
          plan === undefined ? "{}" : dump({ plan_mode: plan }),
          chat,
        ]);
        const server: Dict = { type: "stdio", name: "Outils Locaux", command: "DEFAULT_LOCAL_PYTHON" };
        if (cats !== undefined) server["filter_categories"] = cats;
        let r: string;
        try {
          const [p] = await prepareTurn(
            { base: t.base },
            { chat_id: chat, messages: [{ role: "user", content: "x" }], active_mcp_servers: [server] },
            1,
            chat,
          );
          const system = p.msgsForLlm
            .filter((m) => m["role"] === "system")
            .map((m) => String(m["content"]).length);
          r = dump({
            plan: p.planMode,
            deny: p.denyTools ? [...p.denyTools] : null,
            routine: p.routineToolOn,
            agent: p.agentToolOn,
            question: p.questionToolOn,
            system,
          });
        } catch (e) {
          r = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        }
        out.push(`plan=${dump(plan)} cats=${dump(cats)} -> ${r}`);
      }
    expect(out).toMatchInlineSnapshot(`
      [
        "plan=null cats=["fs","skill"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=["fs"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[5345]}",
        "plan=null cats="skills" -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats={"skill":1} -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=true cats=["fs","skill"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=true cats=["fs"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[6849]}",
        "plan=true cats="skills" -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=true cats={"skill":1} -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=true cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=true cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=false cats=["fs","skill"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=false cats=["fs"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[5345]}",
        "plan=false cats="skills" -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=false cats={"skill":1} -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=false cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=false cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=["fs","skill"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=["fs"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[5345]}",
        "plan=null cats="skills" -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats={"skill":1} -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=null cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=1 cats=["fs","skill"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=1 cats=["fs"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[6849]}",
        "plan=1 cats="skills" -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=1 cats={"skill":1} -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=1 cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=1 cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=0 cats=["fs","skill"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=0 cats=["fs"] -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[5345]}",
        "plan=0 cats="skills" -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=0 cats={"skill":1} -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=0 cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan=0 cats=null -> {"plan":false,"deny":null,"routine":true,"agent":true,"question":true,"system":[7487]}",
        "plan="" cats=["fs","skill"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="" cats=["fs"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[6849]}",
        "plan="" cats="skills" -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="" cats={"skill":1} -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="" cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="" cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="x" cats=["fs","skill"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="x" cats=["fs"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[6849]}",
        "plan="x" cats="skills" -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="x" cats={"skill":1} -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="x" cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan="x" cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=[] cats=["fs","skill"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=[] cats=["fs"] -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[6849]}",
        "plan=[] cats="skills" -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=[] cats={"skill":1} -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=[] cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
        "plan=[] cats=null -> {"plan":true,"deny":["task","generate_image","routine_save","agent_save"],"routine":false,"agent":false,"question":true,"system":[8991]}",
      ]
    `);
  });
});
