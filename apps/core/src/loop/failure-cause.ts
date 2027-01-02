// SPDX-License-Identifier: MIT
/** apps/core/src/loop/failure-cause.ts — cause of a failed tool call (invalid request, rule, unavailable service, timeout, internal error, unknown), read from its status, the branch that produced the result and the structured code it returns, never from free text. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { ToolFailureCause } from "@elpis/contracts";

import { parsedResult } from "./contrat-resultat";

/** Branch that produced the result: returned by the tool, exception thrown by the call, MCP transport interrupted. */
export type ResultOrigin = "tool" | "exception" | "transport";

/** Empty `cause`: the call succeeded, was cancelled, or ran a command that exited non-zero (counted apart). */
export interface ToolFailure {
  readonly cause: ToolFailureCause | "";
  readonly code: string;
}

const CODE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
const CODE_MAX = 64;
/** A cancellation by the user or the parent agent: a stop, not a failure. */
const CANCELLED = /(?:^|_)cancelled$/u;

/** Codes returned by the tools whose name alone does not tell the cause (read before the families). */
const CODES = new Map<string, ToolFailureCause>(
  (
    [
      [
        "invalid",
        "ambiguous_target click_intercepted element_disabled element_not_visible element_detached stale_frame " +
          "script_error concurrent_modification dirty_tree nothing_changed nothing_to_commit elided_content " +
          "context_no_match cut_line_marker point_out_of_bounds cannot_infer_path type_no_effect wrong_format " +
          "malformed_url multiple_urls multiple_not_allowed path_in_git_dir repo_traversal ref_cannot_start_with " +
          "session_options_need_new_session task_busy job_not_running exists_not_dir scope_not_a_dir mkdir_moved " +
          "tool_not_available unsupported missing backup_is_directory message_empty encrypted",
      ],
      [
        "rule",
        "secrets_detected recording_with_credentials not_your_session not_available_here not_agent_branch " +
          "account_suspended unauthorized pull_requests_disabled disabled repeated_call wrapping_up " +
          "task_budget_exhausted disk_full_risk git_rule secret_in_page secret_session_not_saved " +
          "secret_scope_mismatch secret_not_attached secret_not_substituted browser_quota mailbox_full " +
          "scheme_not_relayed rate_limited",
      ],
      [
        "unavailable",
        "browser_error navigation_failed nav_error launch_failed launch_unconfirmed container_not_ready no_space " +
          "no_vision_endpoint agent_auth agent_http_error agent_bad_response bad_response invalid_response " +
          "pr_service_error queue_full page_crash page_closed session_closed owner_session_dead image_engine",
      ],
      [
        "internal",
        "exception unexpected error erreur internal agent_op_failed write_failed write_uncertain backup_failed " +
          "conversion_failed chart_write_failed chart_unreadable read_failed file_read_failed job_log_unreadable " +
          "secret_scan_failed background_launch_failed status_lost task_failed",
      ],
    ] as const
  ).flatMap(([cause, codes]) => codes.split(" ").map((c): [string, ToolFailureCause] => [c, cause])),
);

/** Code families, in order: the first that matches the code gives the cause. */
const FAMILIES: readonly (readonly [RegExp, ToolFailureCause])[] = [
  [/(?:^|_)timeout$/u, "timeout"],
  [
    /_(?:unavailable|unreachable|down|outdated|busy|missing)$|^(?:unavailable|busy|transport|connection_refused)$/u,
    "unavailable",
  ],
  [
    /(?:^|_)(?:blocked|refused|denied|protected|limit)(?:_|$)|^blocked|_not_allowed$|^too_|_too_(?:large|big|long)$/u,
    "rule",
  ],
  [
    /^(?:invalid|bad|need|unknown|unsupported|empty|missing|no|not|old_str|dest|is|ambiguous)_|_(?:invalid|required|not_found|mismatch|ambiguous|exists|rejected|unsupported|expired|conflict|underflow)$|_outside_|^(?:invalid|not_found|exists|conflict|changed|expired|ambiguous)$/u,
    "invalid",
  ],
  [/_error$/u, "internal"],
];

function readCode(v: unknown): string {
  return typeof v === "string" && v.length <= CODE_MAX && CODE.test(v) ? v : "";
}

/** Code of the result: `code`, else `error` when it is itself a code; a batch of steps gives the one of its first failed step. */
function codeOf(d: Dict): string {
  const direct = readCode(d["code"]) || readCode(d["error"]);
  if (direct || !Array.isArray(d["results"])) return direct;
  const step: unknown = d["results"].find((r) => estDict(r) && (r["success"] === false || r["ok"] === false));
  return estDict(step) ? readCode(step["code"]) || readCode(step["error"]) : "";
}

/** Cause carried by a code; `unknown` for a missing code or one no rule recognises. */
export function causeOfCode(c: string): ToolFailureCause {
  if (!c) return "unknown";
  return CODES.get(c) ?? FAMILIES.find(([pattern]) => pattern.test(c))?.[1] ?? "unknown";
}

/** Cause of a call: `status` from `callStatus`, `result` as the model reads it, `exitCode` of the command it ran. */
export function failureCause(a: {
  status: string;
  result: string;
  origin?: ResultOrigin;
  exitCode?: number | null;
}): ToolFailure {
  if (a.status === "success") return { cause: "", code: "" };
  if (a.origin === "exception") return { cause: "internal", code: "exception" };
  if (a.origin === "transport") return { cause: "unavailable", code: "transport_interrupted" };
  const d = parsedResult(a.result);
  const c = d === null ? "" : codeOf(d);
  if (a.status === "blocked") return { cause: "invalid", code: c };
  if (CANCELLED.test(c)) return { cause: "", code: c };
  if (a.status === "timeout" || d?.["timed_out"] === true) return { cause: "timeout", code: c };
  const cause = causeOfCode(c);
  if (cause === "unknown" && (a.exitCode ?? 0) !== 0) return { cause: "", code: c };
  return { cause, code: c };
}
