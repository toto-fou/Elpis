import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { addColumnSql, createIndexSql, createTableSql, createAll } from "../src/schema";
import * as sg from "../src/schema/index";
import { ouvrirBaseDeTest } from "../src/test";
it("dump", async () => {
  const out: string[] = [];
  for (const t of sg.TABLES) for (const d of ["sqlite", "postgres"] as const) {
    out.push(`## ${t.name} ${d}`, createTableSql(t, d), ...(t.indexes ?? []).map((i) => createIndexSql(t, i, d)), ...t.cols.filter((c) => c.type !== "id").map((c) => addColumnSql(c, d)));
  }
  out.push(JSON.stringify(sg.FTS_SQLITE), JSON.stringify(sg.BASELINE_COVERS), JSON.stringify(sg.MIGRATIONS_PYTHON), JSON.stringify(sg.TABLES));
  const t = ouvrirBaseDeTest("sqlite");
  await createAll(t.base);
  out.push(JSON.stringify(await t.base.all("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name")));
  await t.fermer();
  writeFileSync(process.env.DUMP_OUT!, out.join("\n"));
});
