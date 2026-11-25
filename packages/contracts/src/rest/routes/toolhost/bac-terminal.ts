// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-terminal.ts — REST route contracts of the bac-terminal domain. */
import * as terminal from "../../bac-terminal";
import { schemaOk } from "../../commun";
import { t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

export const routes: readonly ContratToolhost[] = [
  t(
    "bac-terminal",
    "POST",
    "/api/terminal/input",
    terminal.schemaReponseSaisieTerminal,
    terminal.schemaCorpsSaisieTerminal,
  ),
  t("bac-terminal", "POST", "/api/terminal/resize", schemaOk, terminal.schemaCorpsTailleTerminal),
  t("bac-terminal", "POST", "/api/terminal/kill", schemaOk),
  t("bac-terminal", "GET", "/api/terminal/sessions", terminal.schemaReponseSessionsTerminal),
  t(
    "bac-terminal",
    "POST",
    "/api/terminal/sessions",
    terminal.schemaReponseCreerSessionTerminal,
    terminal.schemaCorpsCreerSessionTerminal,
  ),
  t(
    "bac-terminal",
    "PATCH",
    "/api/terminal/sessions/:sid",
    schemaOk,
    terminal.schemaCorpsRenommerSessionTerminal,
  ),
  t("bac-terminal", "DELETE", "/api/terminal/sessions/:sid", schemaOk),
];
