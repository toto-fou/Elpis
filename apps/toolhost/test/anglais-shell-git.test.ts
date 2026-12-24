// SPDX-License-Identifier: MIT
/** apps/toolhost/test/anglais-shell-git.test.ts — texts given to the model by shell and git in English: sandbox failures, agent and relay refusals translated at the boundary, no French literal in the sources. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { erreurAgent } from "@elpis/sandbox";
import { RelayRefused } from "@elpis/sandbox/shared";
import { AgentError } from "../src/files";
import { describe, expect, it } from "vitest";

import { agentErrorText, toEnglish, errorTextInEnglish } from "../src/mcp/english";
import { truncate } from "../src/mcp/git/common";

describe("sandbox, agent and relay texts in English (harness B-13)", () => {
  it("known sandbox and relay messages translated, the rest unchanged", () => {
    for (const [fr, en] of [
      ["Container elpis-sb-a n'a pas pu démarrer", "container elpis-sb-a could not start"],
      [
        "La sandbox ne peut pas démarrer. Demandez à votre administrateur.",
        "the sandbox cannot start; the administrator must check the installation.",
      ],
      [
        "Le réseau de la sandbox est indisponible. Demandez à votre administrateur.",
        "the sandbox network is unavailable; the administrator must check it.",
      ],
      ["Agent non démarré dans elpis-sb-a : sortie", "sandbox agent not started in elpis-sb-a: sortie"],
      ["Container a crashé au démarrage (état=exited).", "container crashed at startup (state=exited)."],
      [
        "La sandbox doit être relancée. Si le problème persiste, demandez à votre administrateur.",
        "the sandbox must be restarted; if the problem persists, the administrator must check it.",
      ],
      [
        "fatal: x\nRelais Git : push vers refs/heads/main hors de l'opération autorisée",
        "fatal: x\nGit relay: push to refs/heads/main is outside the authorized operation",
      ],
      [
        "Relais Git : l'amont redirige (301 vers forge/x) ; corrigez l'URL du remote",
        "Git relay: the upstream redirects (301 to forge/x); fix the remote URL",
      ],
      [
        "Relais Git : l'amont redirige (302) ; corrigez l'URL du remote",
        "Git relay: the upstream redirects (302); fix the remote URL",
      ],
      ["fatal: repository not found", "fatal: repository not found"],
    ] as const)
      expect(toEnglish(fr)).toBe(en);
  });

  it("agent refusal: text of the code, system strerror kept, French message dropped", () => {
    expect(agentErrorText("not_found", "dossier de travail absent")).toBe("not found");
    expect(agentErrorText("outside_root", "un lien sort de /work")).toBe("a link leads outside /work");
    expect(agentErrorText("io_error", "No space left on device")).toBe("No space left on device");
    expect(agentErrorText("bad_request", "JSON invalide")).toBe("invalid request to the sandbox agent");
    expect(agentErrorText("inconnu", "boum")).toBe("");
    expect(errorTextInEnglish(new AgentError("denied", "accès refusé"))).toBe("denied: permission denied");
    expect(errorTextInEnglish(erreurAgent("agent_unavailable", "client de l'agent non installé"))).toBe(
      "agent_unavailable: sandbox agent unavailable",
    );
    expect(errorTextInEnglish(new RelayRefused("no_remote", "remote 'up' not found"))).toBe(
      "no_remote: remote 'up' not found",
    );
    expect(errorTextInEnglish(new Error("Container elpis-sb-b n'a pas pu démarrer"))).toBe(
      "container elpis-sb-b could not start",
    );
  });

  it("truncation of git outputs in English", () => {
    expect(truncate("abcdef", 2)).toEqual(["ab\n...[truncated: 4 of 6 characters omitted]", true]);
    // A pair straddling the cut is dropped whole and the marker counts the units really omitted.
    expect(truncate("é😀xyz", 2)).toEqual(["é\n...[truncated: 5 of 6 characters omitted]", true]);
  });

  it("no French literal in the sources of the shell and git families (comments and logs excepted)", () => {
    const root = path.join(import.meta.dirname, "../src/mcp");
    const offenders: string[] = [];
    for (const folder of ["shell", "git"])
      for (const name of readdirSync(path.join(root, folder)).filter((n) => n.endsWith(".ts")))
        readFileSync(path.join(root, folder, name), "utf-8")
          .split("\n")
          .forEach((l, i) => {
            const t = l.trim();
            if (/^(?:\/\/|\/\*\*|\*)/u.test(t) || /journalDe\(|\.(?:warn|info)\(/u.test(t)) return;
            if (/[àâçéèêëîïôûùü]/iu.test(t.replace(/\/\/.*$/u, "")))
              offenders.push(`${folder}/${name}:${i + 1}`);
          });
    expect(offenders).toEqual([]);
  });
});
