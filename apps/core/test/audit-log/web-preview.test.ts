// SPDX-License-Identifier: MIT
/** apps/core/test/audit-log/web-preview.test.ts — security log and web previews: the refusals of a previewed application are not those of Elpis, and the id of a view is never written. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { configureAudit, forgetAuditConfiguration } from "@elpis/security";
import Fastify from "fastify";
import { expect, it } from "vitest";

import { installerRefusGeneriques } from "../../src/audit-log/auditer";

it("a 403 of the application is not logged, a path never shows an id", async () => {
  const dir = mkdtempSync(join(tmpdir(), "elpis-audit-view-"));
  forgetAuditConfiguration();
  configureAudit({ service: "main", auditDir: dir, hmacKeyPath: join(dir, "none") });
  const app = Fastify();
  installerRefusGeneriques(app);
  app.addHook("onRequest", async (_req, reply) => reply.code(403).send());
  const id = "a-_".repeat(14) + "z";
  await app.inject(`/webview/${id}/private`);
  await app.inject(`/elsewhere/webview/${id}`);
  await app.close();
  const logged = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8"));
  forgetAuditConfiguration();
  rmSync(dir, { recursive: true });
  expect(logged.join("").match(/"path":"[^"]*"/gu)).toEqual(['"path":"/elsewhere/webview/<token>"']);
});
