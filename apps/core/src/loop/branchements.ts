// SPDX-License-Identifier: MIT
/** apps/core/src/loop/branchements.ts — loop ports set at start-up: image prompt, capability prompts, captures and frames, chat todos, image viewer. */
import { compteSuspendu, getUser } from "@elpis/auth";
import type { Executeur } from "@elpis/db";
import {
  extractPwScreenshotUrl,
  extractPwVisionCapture,
  pwVerbOf,
  trackPwSessionOwnership,
} from "@elpis/browser/shared";

import { desktopFramePath, extractDesktopFrame, registerDesktopFrameOwner } from "../bureau";
import { getChatTodos } from "../chat/stockage";
import { installerPromptsCapacites } from "../context/ports";
import { installerAppelEnrichissement } from "../images/ports";
import {
  clearLastScreenshotFor,
  getLastScreenshotB64,
  modelSupportsVision,
  trackLastScreenshotForVision,
} from "../llm/vision";
import { buildCapabilityBlock, capabilityWantsRuntimeContext } from "../prompts/systeme";
import { buildViewImageTool } from "../tools/builtin/view-image";
import { appelPromptImage } from "./appels-uniques";
import { installerCompteSuspendu, installerTodos, installerVisionBureau, installImageViewer } from "./ports";
import type { PortTodos, PortVisionBureau } from "./ports";

export const visionDuProcess: PortVisionBureau = {
  extractDesktopFrame: (toolName, toolArgs, resultStr) => extractDesktopFrame(toolName, toolArgs, resultStr),
  desktopFramePath,
  registerDesktopFrameOwner,
  extractPwScreenshotUrl: (toolName, toolArgs, resultStr) => {
    const ss = extractPwScreenshotUrl(toolName, toolArgs, resultStr);
    return ss === null ? null : { url: String(ss["url"]), step: ss["step"], session_id: ss["session_id"] };
  },
  extractPwVisionCapture,
  pwVerbOf,
  trackPwSessionOwnership,
  getLastScreenshotB64,
  trackLastScreenshotForVision,
  clearLastScreenshotFor,
  modelSupportsVision,
};

/** `get_chat_todos` du compte, son id gardé en mémoire comme `_TCM_UID_CACHE` (pas de lecture de `users` à chaque tour). */
export function todosDuProcess(base: Executeur): PortTodos {
  const uids = new Map<string, number>();
  return {
    async todosDuChat(username, chatId) {
      let uid = uids.get(username);
      if (uid === undefined) {
        const ligne = await getUser(base, username);
        if (ligne === undefined) return null;
        uid = Number(ligne.id);
        uids.set(username, uid);
      }
      return getChatTodos(base, uid, chatId);
    },
  };
}

/** The loop's ports: image prompt, capability prompts, desktop vision, todos, image viewer, suspended accounts. */
export function brancherBoucle(base: Executeur): void {
  installerAppelEnrichissement((messages, o) => appelPromptImage(o.model, o.chatId, o.signal)(messages));
  installerPromptsCapacites({ capabilityWantsRuntimeContext, buildCapabilityBlock });
  installerVisionBureau(visionDuProcess);
  installerTodos(todosDuProcess(base));
  installImageViewer((run) => buildViewImageTool({ base, ...run }));
  installerCompteSuspendu(async (uid) =>
    compteSuspendu(await base.get("SELECT suspended_at FROM users WHERE id=?", [uid])),
  );
}
