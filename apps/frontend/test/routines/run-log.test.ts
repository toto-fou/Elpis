// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/run-log.test.ts — affichage du journal des runs : durées, texte de la réponse, aperçu, troncature. */
import { describe, expect, it } from "vitest";

import {
  runPreview,
  statusClass,
  runFiles,
  formatDuration,
  formatRelativeTime,
  statusLabel,
  fileBaseName,
  stripThinking,
  runIsTruncated,
  runDetailText,
} from "../../src/features/routines/run-log";

describe("journal des runs", () => {
  it("formate les durées par seuils", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(800)).toBe("800 ms");
    expect(formatDuration(12_500)).toBe("12.5 s");
    expect(formatDuration(42 * 60_000)).toBe("42 min");
    expect(formatDuration(125 * 60_000)).toBe("2 h 05");
  });

  it("formate le temps relatif", () => {
    const maintenant = 1_000_000_000_000;
    expect(formatRelativeTime(maintenant / 1000 - 5, maintenant)).toBe("à l'instant");
    expect(formatRelativeTime(maintenant / 1000 - 300, maintenant)).toBe("il y a 5 min");
    expect(formatRelativeTime(maintenant / 1000 - 7200, maintenant)).toBe("il y a 2 h");
    expect(formatRelativeTime(maintenant / 1000 - 172_800, maintenant)).toBe("il y a 2 j");
    expect(formatRelativeTime(undefined)).toBe("");
  });

  it("libellés et classes de statut, inconnu compris", () => {
    expect(statusLabel("orphaned")).toBe("Interrompu");
    expect(statusLabel("zzz")).toBe("zzz");
    expect(statusLabel(null)).toBe("—");
    expect(statusClass("running")).toContain("blue");
    expect(statusClass("zzz")).toContain("slate");
  });

  it("retire la réflexion persistée, même non fermée", () => {
    expect(stripThinking("a<think>x</think>b")).toBe("ab");
    expect(stripThinking("a<think>coupé")).toBe("a");
    expect(stripThinking("<|thinking|>x<|/thinking|>ok")).toBe("ok");
  });

  it("choisit le texte du détail selon le statut", () => {
    expect(runDetailText({ status: "error", error: "boum", summary: "s" })).toBe("boum");
    expect(runDetailText({ status: "ok", summary: "<think>x</think>fin" })).toBe("fin");
    expect(runDetailText(null)).toBe("");
  });

  it("aplatit le Markdown dans l'aperçu d'une ligne", () => {
    const run = { status: "ok", summary: "## Titre\n\n- point\n| a | b |\n```js\nx\n```\nfin" };
    expect(runPreview(run)).toBe("Titre point fin");
    expect(runPreview({ status: "error", error: "## brut" })).toBe("## brut");
  });

  it("détecte la troncature sur le résumé brut", () => {
    expect(runIsTruncated({ status: "ok", summary: "x".repeat(4000) })).toBe(true);
    expect(runIsTruncated({ status: "ok", summary: "x" })).toBe(false);
    expect(runIsTruncated({ status: "error", summary: "x".repeat(4000) })).toBe(false);
  });

  it("liste les fichiers et en donne le nom", () => {
    expect(runFiles({ files: ["a/b.txt", "c\\d.md"] })).toEqual(["a/b.txt", "c\\d.md"]);
    expect(runFiles({ files: null })).toEqual([]);
    expect(fileBaseName("a/b/c.txt")).toBe("c.txt");
    expect(fileBaseName("c\\d.md")).toBe("d.md");
  });
});
