// SPDX-License-Identifier: MIT
/** apps/core/test/language.test.ts — language of the texts the server writes: the cookie of the page, the account away from its browser, the instance otherwise; each request keeps its own. */
import { setTimeout as sleep } from "node:timers/promises";

import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  accountLanguage,
  currentLanguage,
  englishText,
  inLanguage,
  forParentModel,
  forPerson,
  installRequestLanguage,
  pageLanguage,
  t,
} from "../src/language";

const cookie = (code: string) => ({ cookie: `session=x; elpis_lang=${code}` });

describe("language of a page or an account", () => {
  it("reads the cookie, then the instance (French without a configuration)", () => {
    expect(pageLanguage("elpis_lang=en")).toBe("en");
    expect(pageLanguage("elpis_lang=fr")).toBe("fr");
    expect(pageLanguage("elpis_lang=xx")).toBe("fr");
    expect(pageLanguage(undefined)).toBe("fr");
  });

  it("reads the account's choice, then the instance", () => {
    expect(accountLanguage({ ui_lang: "en" })).toBe("en");
    expect(accountLanguage({ ui_lang: "" })).toBe("fr");
  });

  it("follows the work in progress, nested or awaited", async () => {
    expect(currentLanguage()).toBe("fr");
    await inLanguage("en", async () => {
      await sleep(1);
      expect(t("common:actions.cancel")).toBe("Cancel");
      expect(inLanguage("fr", () => t("common:actions.cancel"))).toBe("Annuler");
      expect(t("common:actions.cancel")).toBe("Cancel");
    });
    expect(inLanguage("fr", () => englishText("common:actions.cancel"))).toBe("Cancel");
  });
});

describe("a subagent", () => {
  it("speaks English to its parent model; what it draws stays in the person's language, even two levels down", () => {
    const both = (): string[] => [t("common:actions.cancel"), forPerson(() => t("common:actions.cancel"))];
    expect(inLanguage("fr", () => forParentModel(both))).toEqual(["Cancel", "Annuler"]);
    expect(inLanguage("fr", () => forParentModel(() => forParentModel(both)))).toEqual(["Cancel", "Annuler"]);
    expect(inLanguage("fr", both)).toEqual(["Annuler", "Annuler"]);
  });
});

describe("language of a request", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    app = Fastify();
    installRequestLanguage(app);
    app.get<{ Querystring: { wait?: string } }>("/text", async (req) => {
      await sleep(Number(req.query.wait ?? 0));
      return { text: t("common:actions.cancel") };
    });
    app.post("/text", async () => {
      await sleep(1);
      return { text: t("common:actions.cancel") };
    });
  });
  afterEach(() => app.close());

  it("is the one of its page, even after its body is read", async () => {
    const read = async (method: "GET" | "POST", code: string): Promise<unknown> =>
      (
        await app.inject({
          method,
          url: "/text",
          headers: cookie(code),
          ...(method === "POST" ? { payload: { a: 1 } } : {}),
        })
      ).json();
    expect(await read("GET", "en")).toEqual({ text: "Cancel" });
    expect(await read("GET", "fr")).toEqual({ text: "Annuler" });
    expect(await read("POST", "en")).toEqual({ text: "Cancel" });
  });

  it("is not mixed with that of a request handled at the same time", async () => {
    const texts = await Promise.all(
      ["en", "fr", "en", "fr"].map(async (code, i) => {
        const r = await app.inject({ url: `/text?wait=${(4 - i) * 3}`, headers: cookie(code) });
        return r.json<{ text: string }>().text;
      }),
    );
    expect(texts).toEqual(["Cancel", "Annuler", "Cancel", "Annuler"]);
  });
});
