// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/vecteurs.test.ts — clients MCP : schémas pour la grammaire, tools[], en-têtes d'auth, routage des logs, messages et charge utile (enregistrements). */
import "../../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { toolCallResultSchema } from "@elpis/mcp";
import type { SurJournal, ToolCallResult } from "@elpis/mcp";

import {
  buildAuthHeaders,
  contentBlockText,
  flattenExceptionMessage,
  friendlyMcpError,
  logCallToken,
  mcpToolToOpenai,
  pickToolPayload,
  RouteurJournal,
  sanitizeSchemaForGrammar,
  toolTimeoutJson,
} from "../../../src/tools/mcp/clients";
import { readToolDescriptors } from "../../../src/tools/tool-descriptor-schema";

type Dict = Record<string, unknown>;
type Issue = { valeur: unknown } | { erreur: string };

const V = JSON.parse(
  readFileSync(new URL("../../vecteurs/outils-mcp.json", import.meta.url), "utf-8"),
) as Record<string, unknown>;

/** A server error with the given message. */
function erreurDeServeur(message: string): Error {
  return new Error(message);
}

/** The result as the wire schema reads it; a recorded result the schema refuses (a base64 text that is not base64) is handed over as recorded, its text being the point. */
function readResult(brut: unknown): ToolCallResult {
  const lu = toolCallResultSchema.safeParse(brut);
  return lu.success ? lu.data : (brut as ToolCallResult);
}

/** A recorded content block, as `pickToolPayload` would hand it over. */
function nonTextBlock(bloc: unknown): Parameters<typeof contentBlockText>[0] {
  const lu = readResult({ content: [bloc] }).content[0];
  if (lu === undefined || lu.type === "text") throw new Error("not a non-text block");
  return lu;
}

function exception(spec: Dict): Error {
  if (spec["type"] === "groupe")
    return new AggregateError((spec["items"] as Dict[]).map(exception), "groupe");
  return erreurDeServeur(spec["message"] as string);
}

function appel(f: () => unknown): Issue {
  try {
    return { valeur: f() };
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : String(e) };
  }
}

describe("schémas d'outils pour le LLM", () => {
  it("sanitizeSchemaForGrammar : schémas booléens → {} sauf additionalProperties", () => {
    for (const c of V["sanitize"] as Dict[])
      expect(sanitizeSchemaForGrammar(c["schema"]), JSON.stringify(c["schema"])).toEqual(c["out"]);
  });

  it("mcpToolToOpenai : nom, description, schéma par défaut", () => {
    const cas = V["openai"] as Dict[];
    expect(cas.length).toBe(10);
    for (const c of cas) {
      // A descriptor without a readable name (absent, null, empty) is not a tool: it is skipped.
      const [d] = readToolDescriptors([c["outil"]], "vectors");
      expect(d === undefined ? null : appel(() => mcpToolToOpenai(d)), JSON.stringify(c["outil"])).toEqual(
        c["out"],
      );
    }
  });
});

describe("en-têtes et routage", () => {
  it("buildAuthHeaders : dict, paires, texte « K: v », authorization, basic_auth", () => {
    for (const c of V["auth_headers"] as Dict[])
      expect(
        appel(() => buildAuthHeaders(c["cfg"] as Dict)),
        JSON.stringify(c["cfg"]),
      ).toEqual(c["out"]);
  });

  it("logCallToken : log_token, call_id, sinon anonyme", () => {
    for (const c of V["jetons"] as Dict[]) {
      const j = logCallToken(c["meta"] as Dict | null);
      const attendu = c["jeton"];
      if (typeof attendu === "string") expect(j, JSON.stringify(c["meta"])).toBe(attendu);
      else {
        expect(j.startsWith("_anon_")).toBe(true);
        expect(j.length).toBe((attendu as Dict)["anonyme"]);
      }
    }
  });

  it("RouteurJournal : identifiant porté, appel unique, nom d'outil, sinon jetée ; collision → jeton anonyme", () => {
    const cas = V["routeur"] as Dict[];
    for (const sc of cas.slice(0, -1)) {
      const r = new RouteurJournal();
      for (const [jeton, outil] of sc["appels"] as [string, string][])
        r.register(jeton, outil, jeton as unknown as SurJournal);
      const resolus = (sc["params"] as Dict[]).map((p) => ({
        call_id: RouteurJournal.callIdOf(p),
        cb: r.resolve(p),
      }));
      expect(resolus, JSON.stringify(sc["appels"])).toEqual(sc["resolus"]);
    }
    const collision = (cas.at(-1) as Dict)["collision"] as Dict;
    const r = new RouteurJournal();
    const premier = r.register("t", "a", "cb-a" as unknown as SurJournal);
    const second = r.register("t", "b", "cb-b" as unknown as SurJournal);
    expect(premier).toBe(collision["premier"]);
    expect(second.slice(0, 5)).toBe(collision["second_prefixe"]);
    expect(second.length).toBe(collision["second_longueur"]);
    expect(
      r.resolve({ level: "info", data: { msg: "x", extra: { kind: "shell_output", call_id: "t" } } }),
    ).toBe(collision["resolu"]);
  });
});

describe("messages et charge utile", () => {
  it("friendlyMcpError", () => {
    for (const c of V["friendly"] as Dict[])
      expect(friendlyMcpError(erreurDeServeur(c["message"] as string)), c["message"] as string).toBe(
        c["out"],
      );
  });

  it("pickToolPayload et contentBlockText (jamais la charge base64)", () => {
    const payloads = V["payloads"] as Dict[];
    expect(payloads.length).toBe(22);
    for (const c of payloads)
      expect(pickToolPayload(readResult(c["resultat"])), JSON.stringify(c["resultat"]).slice(0, 120)).toEqual(
        c["out"],
      );
    for (const c of V["blocs"] as Dict[])
      expect(contentBlockText(nonTextBlock(c["bloc"])), JSON.stringify(c["bloc"]).slice(0, 120)).toBe(
        c["out"],
      );
  });

  it("toolTimeoutJson et flattenExceptionMessage", () => {
    for (const c of V["timeouts"] as Dict[])
      expect(toolTimeoutJson(c["outil"] as string, c["delai"] as number)).toBe(c["json"]);
    expect(JSON.parse(toolTimeoutJson("task_wait", 1860))).toMatchObject({
      error: "timeout",
      message: expect.stringMatching(/^Tool 'task_wait' did not answer within 1860 s: /u),
    });
    for (const c of V["flatten"] as Dict[])
      expect(
        flattenExceptionMessage(exception(c["exception"] as Dict)),
        JSON.stringify(c["exception"]).slice(0, 80),
      ).toBe(c["out"]);
  });
});
