// SPDX-License-Identifier: MIT
/** apps/core/src/routines/webhooks.ts — pure pieces of webhook delivery (scheduling/routes_webhooks.py): event summary, target branch, per-IP rate limiter. */
import { estDict, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";

export const BODY_MAX = 1024 * 1024;
const CTX_CAP = 2000;
const RATE_WINDOW_S = 60.0;
const RATE_MAX = 120;
const IPS_MAX = 1024;
const GIT_KEYS = ["repository", "pull_request", "head_commit", "pusher", "ref"];

/** An own property of a payload object; anything that is not an object, or lacks the key, gives undefined. */
function field(v: unknown, key: string): unknown {
  return estDict(v) && Object.hasOwn(v, key) ? v[key] : undefined;
}

/** A payload field that must be text: any other form reads as absent (""). */
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** A payload object that holds something: any other form reads as absent. */
const filled = (v: unknown): Dict | undefined => (estDict(v) && Object.keys(v).length > 0 ? v : undefined);

/** Number of a pull request as the sender wrote it (a whole number, or its text); `?` for any other form. */
function pullRequestNumber(pr: Dict): string {
  const n = field(pr, "number");
  if (typeof n === "number" && Number.isFinite(n)) return String(n);
  return typeof n === "string" && n !== "" ? n : "?";
}

/** `full_name` of the repository the payload names, "" when it names none. */
export function payloadRepository(payload: Dict): string {
  return text(field(field(payload, "repository"), "full_name"));
}

/** `_event_summary`: the chosen Git fields, else the payload JSON (indented when it fits), cut at 2000 UTF-16 units; a field of the wrong type reads as absent. */
export function eventSummary(event: string, payload: Dict): string {
  const lines = [`- type: ${event || "unknown"}`];
  if (!GIT_KEYS.some((k) => Object.hasOwn(payload, k))) {
    if (Object.keys(payload).length > 0) {
      let body = JSON.stringify(payload);
      if (body.length <= CTX_CAP - 200) body = JSON.stringify(payload, null, 2);
      if (body.length > CTX_CAP - 200) body = safeSlice(body, 0, CTX_CAP - 200) + "\n… (payload truncated)";
      lines.push("- payload:\n```json\n" + body + "\n```");
    }
    return safeSlice(lines.join("\n"), 0, CTX_CAP);
  }
  const repo = payloadRepository(payload);
  if (repo) lines.push(`- repository: ${repo}`);
  const ref = text(field(payload, "ref"));
  if (ref) lines.push(`- ref: ${ref}`);
  const pr = filled(field(payload, "pull_request"));
  if (pr !== undefined) {
    const base = text(field(field(pr, "base"), "ref"));
    const head = text(field(field(pr, "head"), "ref"));
    lines.push(
      `- pull request #${pullRequestNumber(pr)}: ${safeSlice(text(field(pr, "title")).trim(), 0, 200)}`,
    );
    if (base || head) lines.push(`- branches: ${head} → ${base}`);
    const action = text(field(payload, "action"));
    if (action) lines.push(`- action: ${action}`);
  }
  const subject = text(field(field(payload, "head_commit"), "message")).trim();
  if (subject !== "")
    lines.push("- last commit: " + safeSlice(subject.split(/\r\n|[\r\n]/u)[0] ?? "", 0, 200));
  const author =
    text(field(field(payload, "pusher"), "login")) || text(field(field(payload, "sender"), "login"));
  if (author) lines.push(`- author: ${author}`);
  return safeSlice(lines.join("\n"), 0, CTX_CAP);
}

/** `_branch_of`: PR → target (base) branch, push → `refs/heads/x` without the prefix, otherwise the ref as is. */
export function branchOf(_event: string, payload: Dict): string | null {
  const pr = filled(field(payload, "pull_request"));
  if (pr !== undefined) return text(field(field(pr, "base"), "ref")) || null;
  const ref = text(field(payload, "ref"));
  if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
  return ref || null;
}

/** `_rate_limited`: per-IP sliding window, local to the process; idle IPs purged beyond 1024. */
export class RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  isLimited(ip: string, now: number = Date.now() / 1000): boolean {
    let bucket = this.buckets.get(ip);
    if (bucket === undefined) {
      bucket = [];
      this.buckets.set(ip, bucket);
    }
    const cutoff = now - RATE_WINDOW_S;
    while (bucket.length && (bucket[0] as number) < cutoff) bucket.shift();
    if (bucket.length >= RATE_MAX) return true;
    bucket.push(now);
    if (this.buckets.size > IPS_MAX)
      for (const [k, v] of [...this.buckets])
        if (!v.length || (v[v.length - 1] as number) < cutoff) this.buckets.delete(k);
    return false;
  }
}
