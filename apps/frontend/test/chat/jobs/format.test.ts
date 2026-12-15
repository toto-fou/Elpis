// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/jobs/format.test.ts — libellés français : durée, déclencheurs armés, raisons d'écart. */
import { describe, expect, it } from "vitest";

import { toolIconFor } from "../../../src/features/chat/core/formats";
import { stepText } from "../../../src/features/chat/tools/verbs";
import { formatDuration, jobOutcome, triggerLabel } from "../../../src/features/chat/jobs/format";

describe("format des tâches de fond", () => {
  it("durées lisibles", () => {
    expect(formatDuration(42.9)).toBe("42 s");
    expect(formatDuration(603)).toBe("10 min 03 s");
    expect(formatDuration(3720)).toBe("1 h 02 min");
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(-1)).toBe("");
  });

  it("issue d'un job : code ≠ 0 ou signal = échec, code 0 = terminé", () => {
    const j = (state: string, exit_code: number | null, signal: string | null = null) =>
      ({ state, exit_code, signal }) as Parameters<typeof jobOutcome>[0];
    expect(jobOutcome(j("running", null))).toBe("actif");
    expect([jobOutcome(j("exited", 0)), jobOutcome(j("exited", 1))]).toEqual(["reussi", "echec"]);
    expect(jobOutcome(j("exited", 0, "SIGKILL"))).toBe("echec");
    expect(jobOutcome(j("killed", null, "SIGTERM"))).toBe("arrete");
    expect([jobOutcome(j("lost", null)), jobOutcome(j("failed", null))]).toEqual(["perdu", "echec"]);
  });

  it("issue d'un sous-agent en fond : fini et `done` = terminé, sinon un échec", () => {
    const fin = (state: string, status?: string) =>
      ({
        state: "exited",
        exit_code: null,
        signal: null,
        kind: "agent",
        agent: { child_id: "t1", agent: "explore", state, ...(status ? { status } : {}) },
      }) as const;
    expect([jobOutcome(fin("completed", "done")), jobOutcome(fin("completed", "partial"))]).toEqual([
      "reussi",
      "echec",
    ]);
    expect(jobOutcome(fin("timeout", "timeout"))).toBe("echec");
  });

  it("déclencheurs armés", () => {
    expect(triggerLabel("exit")).toBe("fin du programme");
    expect(triggerLabel("match:Compiled: ok")).toBe("texte « Compiled: ok »");
    expect(triggerLabel("regex:^E\\d+")).toBe("motif /^E\\d+/");
    expect(triggerLabel("port:8080")).toBe("port 8080");
    expect(triggerLabel("file:out/a.txt")).toBe("fichier out/a.txt");
    expect(triggerLabel("idle:30")).toBe("silence 30 s");
    expect(triggerLabel("timeout:600")).toBe("après 600 s");
  });

  it("la carte de l'outil shell_job a l'icône minuteur, pas celle du terminal", () => {
    expect(toolIconFor("shell_job")).toBe("ph-timer");
    expect(toolIconFor("task_wait")).toBe("ph-hourglass-medium");
    expect(toolIconFor("task_send")).toBe("ph-chat-circle-text");
    expect(stepText({ name: "task_send", args: { task_id: "t1-aa" } })).toBe("Écrit à l'agent");
    expect(stepText({ name: "task_status", args: { task_id: "t1-aa" } })).toBe("Regarde où en est l'agent");
    expect(toolIconFor("execute_shell")).toBe("ph-terminal");
  });

  it("memory and todo tools have the database icon; a name that merely contains rag does not", () => {
    expect([toolIconFor("memory"), toolIconFor("todo_add")]).toEqual(["ph-database", "ph-database"]);
    expect([toolIconFor("rag_list"), toolIconFor("storage_quota")]).toEqual(["ph-gear", "ph-gear"]);
  });
});
