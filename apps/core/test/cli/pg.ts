// SPDX-License-Identifier: MIT
/** apps/core/test/cli/pg.ts — bases PostgreSQL jetables (une base entière, créée puis supprimée par le test) sur le serveur de `ELPIS_TEST_PG`. */
import { randomBytes } from "node:crypto";

import { PG_DE_TEST } from "@elpis/db/test";
import pg from "pg";

import type { CibleServeur } from "../../src/ops/transfert";

function admin(): pg.Client {
  const u = new URL(PG_DE_TEST);
  return new pg.Client({
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.slice(1),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
  });
}

/** Base neuve `elpis_b134_<hex>` : jamais une base existante. */
export async function creerBasePg(): Promise<CibleServeur & { password: string }> {
  const nom = `elpis_b134_${randomBytes(6).toString("hex")}`;
  const c = admin();
  await c.connect();
  try {
    await c.query(`CREATE DATABASE "${nom}"`);
  } finally {
    await c.end();
  }
  const u = new URL(PG_DE_TEST);
  return {
    backend: "postgres",
    host: u.hostname,
    port: Number(u.port || 5432),
    name: nom,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    tls: "off",
    timeout: 20,
    schema: null,
  };
}

export async function supprimerBasePg(nom: string): Promise<void> {
  if (!/^elpis_b134_[0-9a-f]{12}$/u.test(nom)) throw new Error(`refus de supprimer ${nom}`);
  const c = admin();
  await c.connect();
  try {
    await c.query(`DROP DATABASE IF EXISTS "${nom}" WITH (FORCE)`);
  } finally {
    await c.end();
  }
}
