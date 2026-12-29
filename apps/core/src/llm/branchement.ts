// SPDX-License-Identifier: MIT
/** apps/core/src/llm/branchement.ts — engine ports set at start-up: connectors and access in the database, downscale of vision captures, broadcast on the event bus. */
import type { Executeur } from "@elpis/db";

import type { CoreModule } from "../core-module";
import { publierVersMain } from "../events/canal";
import type { AppelInterne } from "../events/canal";
import type { SystemEvents } from "../events/systeme";
import { traitementImages } from "../images/ports";
import { portAccesMoteurs } from "./acces-moteurs";
import { installerRelaisModeles, peutVoirModeles } from "./cache-modeles";
import { detectLlamaCapabilities } from "./capacites";
import { portConnecteurs } from "./connecteurs";
import { installerAccesMoteurs, installerConnecteurs, installerDiffusion, installerImages } from "./ports";

/** Encrypted connectors and access policies read in `base`, vision captures downscaled by @elpis/images. */
export function brancherLlm(base: Executeur): void {
  installerConnecteurs(portConnecteurs(base));
  installerAccesMoteurs(portAccesMoteurs(base));
  installerImages(traitementImages);
}

/** Diffusions du moteur sur le bus du process ; dans l'admin (`versMain`), seul main émet les `model_status` (relayés par le canal) et le relais lui fait rafraîchir son état. */
export function brancherDiffusionLlm(options: { systemEvents: SystemEvents; versMain?: AppelInterne }): void {
  const { systemEvents, versMain } = options;
  installerDiffusion({
    diffuser: (message) => {
      if (versMain === undefined || message["type"] !== "model_status") systemEvents.broadcast(message);
    },
  });
  installerRelaisModeles(versMain ? () => publierVersMain({ type: "model_cache_refresh" }, versMain) : null);
}

/** Engine ports of both processes, capabilities of the built-in server read in the background at boot. */
export const module: CoreModule = {
  name: "llm-ports",
  busHooks: () => ({ canSeeModels: peutVoirModeles }),
  wire: {
    jobs: (ctx) => {
      brancherLlm(ctx.base);
      brancherDiffusionLlm({ systemEvents: ctx.events.systemEvents, versMain: ctx.events.versMain });
      ctx.cycle.auDemarrage("llama capabilities detection", () => detectLlamaCapabilities(3.0), {
        arrierePlan: true,
      });
    },
  },
};
