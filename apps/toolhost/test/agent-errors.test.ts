// SPDX-License-Identifier: MIT
/** apps/toolhost/test/agent-errors.test.ts — what the model reads of a sandbox, agent or relay failure, and no French literal in the sources of the shell and git families. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { erreurAgent } from "@elpis/sandbox";
import { RelayRefused } from "@elpis/sandbox/shared";
import { AgentError } from "../src/files";
import { describe, expect, it } from "vitest";

import { agentErrorText, failureText } from "../src/mcp/agent-errors";
import { truncate } from "../src/mcp/git/common";

describe("sandbox, agent and relay texts in English (harness B-13)", () => {
  it("agent refusal: text of the code, system strerror kept, any other message dropped", () => {
    expect(agentErrorText("not_found", "working folder missing")).toBe("not found");
    expect(agentErrorText("outside_root", "a link leads outside /work")).toBe("a link leads outside /work");
    expect(agentErrorText("io_error", "No space left on device")).toBe("No space left on device");
    expect(agentErrorText("bad_request", "invalid JSON")).toBe("invalid request to the sandbox agent");
    expect(agentErrorText("unknown", "boom")).toBe("");
    expect(failureText(new AgentError("denied", "access refused"))).toBe("denied: permission denied");
    expect(failureText(erreurAgent("agent_unavailable", "agent client not installed"))).toBe(
      "agent_unavailable: sandbox agent unavailable",
    );
    expect(failureText(new RelayRefused("no_remote", "remote 'up' not found"))).toBe(
      "no_remote: remote 'up' not found",
    );
    expect(failureText(new Error("Container elpis-sb-b could not start"))).toBe(
      "Container elpis-sb-b could not start",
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
