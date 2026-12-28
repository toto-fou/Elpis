// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-terminal.ts — REST route contracts of the bac-terminal domain. */
import * as terminal from "../../bac-terminal";
import { schemaOk } from "../../commun";
import { contracts } from "../../contrat";

export const routes = contracts("bac-terminal", {
  "POST /api/terminal/input": [terminal.schemaReponseSaisieTerminal, terminal.schemaCorpsSaisieTerminal],
  "POST /api/terminal/resize": [schemaOk, terminal.schemaCorpsTailleTerminal],
  "POST /api/terminal/kill": schemaOk,
  "GET /api/terminal/sessions": terminal.schemaReponseSessionsTerminal,
  "POST /api/terminal/sessions": [
    terminal.schemaReponseCreerSessionTerminal,
    terminal.schemaCorpsCreerSessionTerminal,
  ],
  "PATCH /api/terminal/sessions/:sid": [schemaOk, terminal.schemaCorpsRenommerSessionTerminal],
  "DELETE /api/terminal/sessions/:sid": schemaOk,
});
