// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/llama-url.ts — the local engine's full URL follows the host and port when it pointed to the old host:port (console › Inference). */

function hostPort(ip: unknown, port: unknown): string {
  const host = String(ip ?? "").trim();
  const p = String(port ?? "").trim();
  if (!host) return "";
  const bracketed = host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
  return p ? bracketed + ":" + p : bracketed;
}

/** URL moved to the new host:port if it pointed to the old one (scheme and path kept), otherwise returned as is. */
export function followHostPort(
  url: string,
  oldIp: unknown,
  oldPort: unknown,
  newIp: unknown,
  newPort: unknown,
): string {
  const u = String(url ?? "").trim();
  if (!u) return url;
  const before = hostPort(oldIp, oldPort);
  const after = hostPort(newIp, newPort);
  if (!before || !after || before === after) return url;
  const m = /^(https?:\/\/)([^/?#]+)(.*)$/i.exec(u);
  if (!m || m[2]!.toLowerCase() !== before.toLowerCase()) return url;
  return m[1]! + after + m[3]!;
}
