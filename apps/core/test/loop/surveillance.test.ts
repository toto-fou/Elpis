// SPDX-License-Identifier: MIT
/** apps/core/test/loop/surveillance.test.ts — context/performance tracer: recorded calls replayed, NDJSON of the day. */
import "../moteur-environnement";

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";

import { readReportedTimings, readReportedUsage } from "../../src/llm/usage";
import { recordLlmCall, watchLlmCall, watchToolCall } from "../../src/loop/watch";

interface Appel {
  chat_id: string | null;
  path: string;
  iteration: number | null;
  model: string | null;
  messages: unknown[];
  tools_payload: unknown[] | null;
  usage: Dict | null;
  timings: Dict | null;
  fit: Dict | null;
  full: boolean;
}

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/boucle-surveillance.json", import.meta.url), "utf-8"),
) as { appels: Appel[]; enregistrements: Dict[] };

afterEach(() => {
  for (const v of ["LLAMA_WATCH", "LLAMA_WATCH_DIR", "LLAMA_WATCH_FULL"]) delete process.env[v];
});

const versAppel = (a: Appel) => ({
  chatId: a.chat_id,
  path: a.path,
  iteration: a.iteration,
  model: a.model,
  messages: a.messages,
  toolsPayload: a.tools_payload,
  usage: readReportedUsage(a.usage),
  timings: readReportedTimings(a.timings),
  fit: a.fit,
});

describe("traceur contexte/perf", () => {
  it("enregistrement d'un appel (extraits, marqueurs, cache KV)", () => {
    V.appels.forEach((a, i) => {
      process.env["LLAMA_WATCH_FULL"] = a.full ? "1" : "";
      expect(recordLlmCall(versAppel(a)), `appel ${i}`).toStrictEqual(V.enregistrements[i]);
    });
  });

  it("without LLAMA_WATCH_DIR the traces go to the data folder, whatever the current folder", () => {
    process.env["LLAMA_WATCH"] = "1";
    watchLlmCall(versAppel(V.appels[0]!));
    expect(readdirSync(path.join(config.DATA_DIR, "traces", "llm-watch"))).toHaveLength(1);
  });

  it("écriture : rien sans LLAMA_WATCH ; sinon une ligne par appel et par outil, fichier du jour", () => {
    const d = mkdtempSync(path.join(tmpdir(), "elpis-watch-"));
    onTestFinished(() => rmSync(d, { recursive: true, force: true }));
    process.env["LLAMA_WATCH_DIR"] = d;
    watchLlmCall(versAppel(V.appels[0]!));
    expect(readdirSync(d)).toEqual([]);
    process.env["LLAMA_WATCH"] = "on";
    watchLlmCall(versAppel(V.appels[0]!));
    watchToolCall({
      chatId: "c",
      iteration: 1,
      tool: "f",
      argsChars: 2,
      resultChars: 3,
      durationMs: 4.7,
      status: "ok",
    });
    const [nom] = readdirSync(d);
    expect(nom).toMatch(new RegExp(`^watch-\\d{8}-${process.pid}\\.ndjson$`));
    const lignes = readFileSync(path.join(d, nom!), "utf-8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Dict);
    expect(lignes.map((l) => l["kind"])).toEqual(["llm_call", "tool"]);
    expect(lignes[1]).toMatchObject({ chat: "c", iter: 1, tool: "f", args_chars: 2, result_chars: 3, ms: 4 });
    expect(typeof lignes[0]!["ts"]).toBe("number");
  });
});
