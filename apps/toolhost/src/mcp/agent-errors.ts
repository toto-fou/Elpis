// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/agent-errors.ts — what the model reads of a failure of the sandbox agent, the sandbox or the Git relay. */
import { estErreurAgent } from "@elpis/sandbox";
import { RelayRefused } from "@elpis/sandbox/shared";
import { AgentError } from "../files";

/** What the model reads of a sandbox agent older than this host (the detail goes to the server log). */
export const AGENT_OUTDATED =
  "The sandbox agent is out of date and the sandbox must restart. Do not retry until then; tell the user, " +
  "who can ask their administrator if it persists.";

/** Text of a sandbox agent refusal code. */
const AGENT_CODES: Readonly<Record<string, string>> = {
  not_found: "not found",
  outside_root: "a link leads outside /work",
  denied: "permission denied",
  is_dir: "is a directory",
  not_dir: "not a directory",
  not_file: "not a regular file",
  exists: "already exists",
  changed: "changed in the meantime",
  too_large: "too large",
  bad_path: "invalid path",
  bad_request: "invalid request to the sandbox agent",
  bad_regex: "invalid regular expression",
  timeout: "timed out",
  agent_unavailable: "sandbox agent unavailable",
  container_down: "sandbox container is not running",
  exec_failed: "the program could not be started",
  io_error: "I/O error",
  bad_response: "malformed response from the sandbox agent",
  agent_outdated: AGENT_OUTDATED,
  internal: "internal error of the sandbox agent",
  inside: "one path is inside the other",
};

/** System message (`strerror`), kept as is: sentence with an initial capital. */
const STRERROR = /^[A-Z][A-Za-z ,'-]*$/u;

/** Message of an agent refusal: system `strerror`, else the code's text, else empty. */
export function agentErrorText(code: string, message = ""): string {
  if (STRERROR.test(message)) return message;
  return AGENT_CODES[code] ?? "";
}

/** `code: text` of an agent failure, relay refusal or sandbox failure, for the model. */
export function failureText(e: unknown): string {
  if (e instanceof RelayRefused) return `${e.code}: ${e.message}`;
  if (e instanceof AgentError || estErreurAgent(e)) {
    const t = agentErrorText(e.code, e.message);
    return t ? `${e.code}: ${t}` : e.code;
  }
  return e instanceof Error ? e.message : String(e);
}
