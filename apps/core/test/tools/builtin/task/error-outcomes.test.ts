// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/error-outcomes.test.ts — what the sub-agent code does with an unreadable JSON text, a stored agent entry that does not read and a number it cannot read. */
import "../../../moteur-environnement";

import { brancherJournal, JSONDecodeError, jsonLoads, resetWarnThrottle } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { parseConfigFile } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installerCrochetJournal } from "../../../../src/journal";
import { SuiviOutils } from "../../../../src/tools/builtin/task/bilan";
import { traceDuTour } from "../../../../src/tools/builtin/task/brief";
import { agentsRoster } from "../../../../src/tools/builtin/task/roster";
import { normMaxIters } from "../../../../src/tools/builtin/task/fiche-agent";
import { DEFAUTS_AGENTS, reglagesAgentsDepuis } from "../../../../src/tools/builtin/task/reglages";

/** The agents settings read from a config.json holding `agents`, through its schema. */
const agentsSection = (agents: unknown) => reglagesAgentsDepuis(parseConfigFile({ agents }).file.agents);

let lines: string[] = [];
const warnings = vi.fn();

beforeEach(() => {
  lines = [];
  installerCrochetJournal((niveau, message) => void lines.push(`${niveau} ${message}`));
  warnings.mockClear();
  resetWarnThrottle();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn: warnings, error: vi.fn() }));
});
afterEach(() => {
  installerCrochetJournal(null);
  brancherJournal(null);
});

const DIGITS = "9".repeat(4301);

describe("JSON text of a tool call or result that does not read", () => {
  it("the digit-limit error of the JSON reader is the one Python-shaped error these readers can meet", () => {
    expect(() => jsonLoads(`{"path": ${DIGITS}}`)).toThrow("Exceeds the limit (4300 digits)");
    expect(() => jsonLoads('{"path": ')).toThrow(JSONDecodeError);
    expect(() => jsonLoads("9".repeat(4300))).not.toThrow();
  });

  it("traceDuTour skips the arguments of a call whose JSON does not read, whatever the reason", () => {
    const call = (args: string): Dict => ({
      role: "assistant",
      tool_calls: [{ id: "c", function: { name: "read_file", arguments: args } }],
    });
    for (const args of ['{"path": ', `{"path": ${DIGITS}}`, "[1,", ""])
      expect(traceDuTour([call(args)]), args.slice(0, 20)).toEqual({ chemins: [], git: null });
    expect(traceDuTour([call('{"path": "a.txt"}')])).toEqual({ chemins: ["a.txt"], git: null });
  });

  it("traceDuTour reads no branch from the result of a git call whose JSON does not read", () => {
    const output = (contenu: string): Dict[] => [
      {
        role: "assistant",
        tool_calls: [{ id: "g", function: { name: "git_status", arguments: '{"repo": "/work"}' } }],
      },
      { role: "tool", tool_call_id: "g", content: contenu },
    ];
    expect(traceDuTour(output('{"branch": "dev"}')).git).toEqual({ depot: "/work", branche: "dev" });
    // Retired row: a 4300-digit integer literal is refused by CPython only; the native reader reads it as a number.
    for (const contenu of ['{"branch": '])
      expect(traceDuTour(output(contenu)).git, contenu.slice(0, 20)).toEqual({
        depot: "/work",
        branche: null,
      });
  });

  it("SuiviOutils.appel and .resultat return without raising on such text", () => {
    const tracker = new SuiviOutils();
    for (const args of ['{"repo": ', `{"repo": ${DIGITS}}`]) {
      expect(() => tracker.appel("git_status", args, "k"), args.slice(0, 20)).not.toThrow();
      expect(() => tracker.resultat("git_status", args, false, [], "k"), args.slice(0, 20)).not.toThrow();
    }
    expect([tracker.appels, tracker.gitOuShell, tracker.branche, tracker.depot]).toEqual([
      2,
      true,
      null,
      null,
    ]);
    tracker.resultat("git_status", '{"branch": "dev"}', false, []);
    expect(tracker.branche).toBe("dev");
  });
});

describe("a stored custom agent that does not read", () => {
  const PROMPT = "do the work";

  it("an entry that is no object, has no valid name or has an empty prompt is skipped and traced", () => {
    const roster = agentsRoster([
      5,
      { name: "Bad Name!", prompt: PROMPT },
      { name: "ok-agent", prompt: "   " },
      { name: "good-agent", prompt: PROMPT },
    ]);
    expect(roster.has("good-agent")).toBe(true);
    expect([...roster.keys()].filter((k) => /bad|ok-agent|5/iu.test(k))).toEqual([]);
    // Changed (F3.3): an entry that is no object is skipped by the stored entry reader, with one throttled trace.
    expect(warnings.mock.calls.map((c) => String(c[0]))).toEqual(
      expect.arrayContaining([expect.stringContaining("custom_agents[0] skipped (expected an object)")]),
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.stringContaining("agent custom ignoré : nom invalide/réservé/dupliqué : 'bad name!'"),
        expect.stringContaining("agent custom ignoré : prompt vide : 'ok-agent'"),
      ]),
    );
  });

  it("an infinite max_iters on a custom entry keeps the entry with the default iterations and one trace", () => {
    const roster = agentsRoster([{ name: "agent-a", prompt: PROMPT, read_only: true, max_iters: Infinity }]);
    expect(roster.get("agent-a")).toMatchObject({
      readOnlyUser: true,
      maxIters: agentsRoster([{ name: "agent-b", prompt: PROMPT }]).get("agent-b")?.maxIters,
    });
    // Changed (F3.3): the stored entry reader takes no infinite number; its trace names the field.
    expect(
      warnings.mock.calls.filter((c) => String(c[0]).includes("custom_agents[0].max_iters unreadable")),
    ).toHaveLength(1);
  });

  it("an infinite max_iters on the override of a built-in agent keeps every other field of the override", () => {
    const base = agentsRoster([]);
    const roster = agentsRoster([
      { name: "implement", read_only: true, tool_categories: ["fs"], max_iters: Infinity },
      { name: "verify", max_iters: 7 },
    ]);
    expect(roster.get("implement")).toMatchObject({ readOnlyUser: true, filterCategories: ["fs"] });
    expect(roster.get("implement")?.maxIters).toBe(base.get("implement")?.maxIters);
    expect(roster.get("verify")?.maxIters).toBe(7);
  });

  it("normMaxIters: unreadable text or type gives null, a number is bounded, an infinity gives null", () => {
    for (const v of ["abc", Number.NaN, [], {}, "1e3", "", null, undefined, 0, -3])
      expect(normMaxIters(v), String(v)).toBeNull();
    expect([normMaxIters(5), normMaxIters("7"), normMaxIters(10_000)]).toEqual([5, 7, 200]);
    expect([normMaxIters(Infinity), normMaxIters(-Infinity)]).toEqual([null, null]);
  });
});

describe("a stored agents setting that does not read", () => {
  it("background_timeout_s: text, infinity, NaN, list and null give the default; a value out of bounds too", () => {
    for (const v of ["x", Infinity, Number.NaN, [], null, 10, 10 ** 9])
      expect(agentsSection({ background_timeout_s: v }).background_timeout_s, String(v)).toBe(
        DEFAUTS_AGENTS.background_timeout_s,
      );
    expect(agentsSection({ background_timeout_s: "7200" }).background_timeout_s).toBe(7200);
    expect(agentsSection({ background_timeout_s: 7200.9 }).background_timeout_s).toBe(7200);
  });
});
