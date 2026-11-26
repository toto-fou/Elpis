// SPDX-License-Identifier: MIT
/** apps/core/test/cli/croise.ts — côté TypeScript du test croisé Python ↔ TS du transfert entre bases (tests/migration/test_transfert_croise.py) ; résultat en JSON sur la dernière ligne. */
import { transferer } from "../../src/ops/transfert";
import type { Cible } from "../../src/ops/transfert";

async function principal(): Promise<void> {
  const [commande, ...args] = process.argv.slice(2);
  if (commande === "transferer") {
    const [source, cible, gel] = args;
    const rapport = await transferer(
      JSON.parse(source ?? "{}") as Cible,
      JSON.parse(cible ?? "{}") as Cible,
      {
        freeze: gel === "gel",
      },
    );
    process.stdout.write(`${JSON.stringify(rapport)}\n`);
    return;
  }
  throw new Error(`commande inconnue : ${String(commande)}`);
}

principal().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
