// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/branchements.ts — tâches de fond posées dans main : ports du tour, de la boucle, des conversations et des sous-agents en fond, réveilleur démarré et arrêté avec le process. */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";

import { installerJobsBoucle } from "../loop/ports";
import { installerCrochetsConversations } from "../chat/stockage";
import { installerJobsActifs } from "../context/ports";
import type { CycleDeVie } from "../cycle";
import { annulerEnFond } from "../tools/builtin/task/fond";
import { installerTachesFond } from "../tools/ports";
import { stopTurn } from "../turn/etat";
import { installerJobsTour } from "../turn/ports-jobs";
import { hoteJobsParDefaut } from "./hote";
import type { PortHoteJobs } from "./hote";
import { chatsAvecJobActif } from "./magasin";
import { ServiceJobs } from "./service";
import type { DependancesJobs } from "./service";

/** Service installé dans les ports ; `null` les retire. */
export function installerServiceJobs(service: ServiceJobs | null): void {
  installerJobsTour(service);
  installerJobsBoucle(service);
  installerJobsActifs(service === null ? null : (u, c) => service.ligneAncre(u, c));
  installerTachesFond(service === null ? null : service.portTaches());
  installerCrochetsConversations(
    service === null
      ? null
      : {
          epargnees: (x, uid) => chatsAvecJobActif(x, uid),
          apresSuppression: (uid, ids) => {
            // A card would wait for ever in a chat that is gone.
            for (const id of ids) stopTurn(uid, id, "chat deleted");
            return service.apresSuppression(uid, ids);
          },
        },
  );
}

export function brancherJobs(
  base: Base,
  cycle: CycleDeVie,
  publier: (message: Dict) => unknown,
  o: Partial<Pick<DependancesJobs, "horloge" | "acces">> & { hote?: PortHoteJobs } = {},
): ServiceJobs {
  const service = new ServiceJobs({
    base,
    hote: o.hote ?? hoteJobsParDefaut(base),
    publier,
    arret: cycle.signalArret,
    annulerAgent: annulerEnFond,
    ...(o.horloge ? { horloge: o.horloge } : {}),
    ...(o.acces ? { acces: o.acces } : {}),
  });
  installerServiceJobs(service);
  cycle.auDemarrage("background jobs waker", () => service.demarrer());
  cycle.alArret("background jobs waker", () => {
    service.arreter();
    installerServiceJobs(null);
  });
  return service;
}
