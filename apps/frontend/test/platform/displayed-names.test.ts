// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/displayed-names.test.ts — names given by the interface to what is stored without a language: untitled chat, interrupted answer, snapshot, built-in network profile, shipped looks, tool categories. */
import { afterEach, describe, expect, it } from "vitest";

import { answerText, INTERRUPTED_MARKER } from "../../src/features/chat/interrupted";
import { changeLanguage } from "../../src/platform/i18n";
import { chatTitle } from "../../src/utils/chat-title";
import {
  mascotLabel,
  paletteDescription,
  paletteLabel,
  skinDescription,
  skinLabel,
} from "../../src/utils/look-names";
import { profileName, readableProfile, storedTexts } from "../../src/utils/network-profile";
import { snapshotName } from "../../src/utils/snapshot-name";
import { categoryColors, categoryHint, categoryLabel } from "../../src/utils/tool-categories";

afterEach(() => changeLanguage("fr"));

describe("chat", () => {
  it("an untitled chat takes the title of a new chat in the language, a title stays as typed", async () => {
    for (const none of ["", null, undefined]) expect(chatTitle(none)).toBe("Nouveau chat");
    await changeLanguage("en");
    expect(chatTitle("")).toBe("New chat");
    expect(chatTitle("Nouveau chat")).toBe("Nouveau chat");
  });

  it("an answer stopped before its first word is read in the language, any other text as it is", async () => {
    expect(answerText(INTERRUPTED_MARKER)).toBe("_(génération interrompue)_");
    await changeLanguage("en");
    expect(answerText(INTERRUPTED_MARKER)).toBe("_(answer interrupted)_");
    expect(answerText(`Hello ${INTERRUPTED_MARKER}`)).toBe(`Hello ${INTERRUPTED_MARKER}`);
  });
});

describe("snapshot", () => {
  const ts = Date.UTC(2027, 0, 10, 12, 30) / 1000;

  it("its own name, else what took it and when", async () => {
    expect(snapshotName({ name: "Avant la démo", ts })).toBe("Avant la démo");
    expect(snapshotName({ name: "", ts })).toMatch(/^Snapshot 10\/01\/2027/);
    await changeLanguage("en");
    expect(snapshotName({ name: "", ts })).toMatch(/^Snapshot 1\/10\/27/);
    expect(snapshotName({ name: "", origin: "import", ts })).toMatch(/^Before the import of 1\/10\/27/);
  });
});

describe("built-in network profile", () => {
  const shipped = {
    id: "isolated",
    name: "Fully isolated",
    description: "No network access. Highest security.",
  };
  const older = {
    id: "isolated",
    name: "Isolé total",
    description: "Aucun accès réseau. Sécurité maximale.",
  };

  it("read in the language whatever version saved it, saved as shipped when left as shown", async () => {
    for (const lang of ["fr", "en"]) {
      await changeLanguage(lang);
      const shown = readableProfile(shipped);
      expect(readableProfile(older)).toEqual(shown);
      expect(profileName(older)).toBe(shown.name);
      expect(storedTexts(shown)).toEqual({ name: shipped.name, description: shipped.description });
    }
  });

  it("a language changed while the form is open changes nothing to save", async () => {
    await changeLanguage("fr");
    const shown = readableProfile(shipped);
    await changeLanguage("en");
    expect(storedTexts(shown)).toEqual({ name: shipped.name, description: shipped.description });
    expect(storedTexts({ ...shown, name: "Coupé" }).name).toBe("Coupé");
  });

  it("the administrator's own texts and the other profiles stay as they are", async () => {
    await changeLanguage("en");
    const own = { id: "isolated", name: "Coupé", description: "Rien ne sort." };
    expect(readableProfile(own)).toEqual(own);
    expect(storedTexts(own)).toEqual({ name: "Coupé", description: "Rien ne sort." });
    const other = { id: "lan", name: "Isolé total", description: "" };
    expect(readableProfile(other)).toBe(other);
    expect(profileName(other)).toBe("Isolé total");
  });
});

describe("looks", () => {
  it("a shipped skin, its palettes and the mascots are named in the language", async () => {
    const skin = { id: "emeraude", label: "Émeraude", desc: "", builtin: true };
    expect(skinLabel(skin)).toBe("Émeraude");
    await changeLanguage("en");
    expect(skinLabel(skin)).toBe("Emerald");
    expect(skinDescription(skin)).not.toBe("");
    const elpis = { id: "elpis", label: "Elpis", builtin: true };
    expect(skinLabel(elpis)).toBe("Elpis");
    expect(paletteLabel(elpis, { id: "argile", label: "Argile" })).toBe("Clay");
    expect(paletteDescription(elpis, { id: "argile" })).not.toBe("");
    expect(mascotLabel({ id: "fantome", label: "Fantôme" })).toBe("Ghost");
  });

  it("an imported look keeps its own names, its id without any", async () => {
    await changeLanguage("en");
    const imported = { id: "emeraude", label: "Mon émeraude", desc: "À moi", builtin: false };
    expect([skinLabel(imported), skinDescription(imported)]).toEqual(["Mon émeraude", "À moi"]);
    expect(skinLabel({ id: "x" })).toBe("x");
    expect(mascotLabel({ id: "chat", label: "Chat" })).toBe("Chat");
  });
});

describe("tool categories", () => {
  it("the built-in ones in the language, a third-party server's as it ships it", async () => {
    await changeLanguage("en");
    expect(categoryLabel({ name: "desktop", label: "Contrôle d'écran" })).toBe("Screen control");
    expect(categoryLabel({ name: "météo", label: "Météo" })).toBe("Météo");
    expect(categoryLabel({ name: "x" })).toBe("x");
  });

  it("what a built-in one is for, in the language; nothing for a third-party server's", async () => {
    expect(categoryHint({ name: "fs" })).toBe("Lire et écrire");
    await changeLanguage("en");
    expect(categoryHint({ name: "fs" })).toBe("Read and write");
    expect(categoryHint({ name: "météo" })).toBe("");
  });

  it("the color the administrator chose; the skin's for blue, slate or an unknown one", () => {
    expect(categoryColors({ color: "Orange" })).toEqual({
      tile: "bg-orange-50 text-orange-600",
      accent: "#ea580c",
    });
    expect(categoryColors({ color: "blue" })).toEqual({ tile: "bg-blue-50 text-blue-600" });
    for (const color of ["slate", "mauve", ""]) expect(categoryColors({ color })).toEqual({});
  });
});
