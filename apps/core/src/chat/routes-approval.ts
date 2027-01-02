// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes-approval.ts — approvals: the user's answer to a waiting call, one kept approval revoked, and the question of the tool host for a destination of the sandbox (`/api/internal/network/approval`, service token). */
import { HttpError } from "@elpis/common";
import { approvalBodySchema } from "@elpis/contracts";
import { parseBody, parseParams, textParam } from "@elpis/http";
import { z } from "zod";

import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";
import { answerApproval } from "../loop/approvals";
import { destinationApproved, destinationSchema } from "../loop/network-approvals";
import { approvalPort } from "../loop/ports";
import { routesOf } from "../routes";

const route = routesOf(["main"], "session");
const mainService = routesOf(["main"], "service");

/** `POST /api/internal/network/approval`: a connection the sandbox of an account asks for. */
const destinationRequestSchema = destinationSchema.extend({ user_id: z.number().int().positive() });

export const module: CoreModule = {
  name: "chat-approval",
  routes: () => ({
    nom: "chat-approval",
    routes: [
      route("POST", "/api/chat/approval", (req) => {
        const body = parseBody(req, approvalBodySchema);
        if (!answerApproval(requestAccountId(req), body.chat_id, body.call_id, body))
          throw new HttpError(409, "no_pending_approval");
        return { ok: true };
      }),
      // `chat_id` empty: allowed for every chat of the account.
      route("DELETE", "/api/chat/approval-grants", async (req) => {
        const { key, chat_id } = parseParams(req, {
          query: { key: textParam(), chat_id: textParam().default("") },
        }).query;
        if ((await approvalPort()?.revoke(requestAccountId(req), chat_id || null, key)) !== true)
          throw new HttpError(404, "chat not found");
        return { ok: true };
      }),
      mainService("POST", "/api/internal/network/approval", async (req) => {
        const { user_id, ...destination } = parseBody(req, destinationRequestSchema);
        return { ok: true, approved: await destinationApproved(user_id, destination) };
      }),
    ],
  }),
};
