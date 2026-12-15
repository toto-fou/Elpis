// SPDX-License-Identifier: MIT
/** apps/frontend/test/common/crop.test.ts — calculs du recadrage : borne de décodage, remplir et ajuster, bornes du zoom et du déplacement, zoom autour d'un foyer, quart de tour, curseur, transformation de dessin, clavier et format de sortie. */
import { describe, expect, it } from "vitest";

import {
  hasTransparency,
  keyAction,
  fit,
  clampDecodeSize,
  zoomBounds,
  DECODE_MAX_SIDE,
  pan,
  scaleForLevel,
  initialState,
  zoomLevel,
  outputName,
  fill,
  rotate,
  transformFor,
  outputType,
  zoomAt,
  zoomBy,
  ZOOM_MAX,
} from "../../src/features/common/crop";

const PAYSAGE = { width: 1000, height: 500 };
const proche = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

describe("recadrage : décodage borné", () => {
  it("réduit au plus grand côté autorisé en gardant les proportions, laisse une petite image intacte", () => {
    expect(clampDecodeSize({ width: 8192, height: 6144 })).toEqual({ width: 4096, height: 3072 });
    expect(clampDecodeSize({ width: 3000, height: 12000 })).toEqual({ width: 1024, height: 4096 });
    expect(clampDecodeSize({ width: 640, height: 480 })).toEqual({ width: 640, height: 480 });
    expect(clampDecodeSize({ width: 100000, height: 1 })).toEqual({
      width: DECODE_MAX_SIDE,
      height: 1,
    });
  });
});

describe("recadrage : cadre", () => {
  it("à l'ouverture, l'image couvre le cadre et reste centrée", () => {
    const e = initialState(PAYSAGE, 200);
    expect(e).toMatchObject({ scale: 0.4, x: 0, y: 0, rotation: 0 });
  });

  it("Ajuster montre l'image entière, Remplir couvre le cadre, tous deux recentrent", () => {
    const e = pan(initialState(PAYSAGE, 200), 50, 0);
    expect(e.x).toBe(50);
    expect(fit(e)).toMatchObject({ scale: 0.2, x: 0, y: 0 });
    expect(fill(fit(e))).toMatchObject({ scale: 0.4, x: 0, y: 0 });
  });

  it("le zoom reste entre Ajuster et huit fois Remplir", () => {
    const e = initialState(PAYSAGE, 200);
    expect(zoomBounds(e)).toEqual({ min: 0.2, max: 0.4 * ZOOM_MAX });
    expect(zoomAt(e, 100).scale).toBe(0.4 * ZOOM_MAX);
    expect(zoomAt(e, 0.001).scale).toBe(0.2);
  });

  it("le déplacement ne découvre jamais le cadre quand l'image le dépasse", () => {
    const e = initialState(PAYSAGE, 200);
    // Image affichée en 400 × 200 : 100 px de jeu horizontal, aucun vertical.
    expect(pan(e, 500, 30)).toMatchObject({ x: 100, y: 0 });
    expect(pan(e, -500, -30)).toMatchObject({ x: -100, y: 0 });
  });

  it("une image plus petite que le cadre reste dedans", () => {
    const e = fit(initialState(PAYSAGE, 200));
    // 200 × 100 : pile la largeur, 50 px de jeu vertical.
    expect(pan(e, 30, 500)).toMatchObject({ x: 0, y: 50 });
  });

  it("zoom autour d'un foyer : le point de l'image sous le foyer ne bouge pas", () => {
    const e = initialState(PAYSAGE, 200);
    const foyer = { x: 60, y: 20 };
    const z = zoomBy(e, 2, foyer);
    expect(z.scale).toBe(0.8);
    // Point de l'image sous le foyer, en px d'image, avant et après.
    const sous = (s: typeof e) => [(foyer.x - s.x) / s.scale, (foyer.y - s.y) / s.scale];
    const [a, b] = sous(e);
    const [c, d] = sous(z);
    expect(proche(a ?? 0, c ?? 1) && proche(b ?? 0, d ?? 1)).toBe(true);
  });

  it("quart de tour : dimensions échangées, décalage tourné autour du centre, quatre tours = départ", () => {
    const e = zoomBy(initialState({ width: 400, height: 400 }, 200), 2);
    const decale = pan(e, 40, 10);
    const t = rotate(decale, 1);
    expect(t).toMatchObject({ rotation: 90, x: -10, y: 40 });
    expect(rotate(t, -1)).toMatchObject({ rotation: 0, x: 40, y: 10 });
    let r = decale;
    for (let i = 0; i < 4; i++) r = rotate(r, 1);
    expect(r).toMatchObject({ rotation: 0, x: 40, y: 10 });
    const p = rotate(initialState(PAYSAGE, 200), -1);
    expect(p.rotation).toBe(270);
    // Portrait de 500 × 1000 : le jeu passe à la verticale.
    expect(pan(p, 300, 300)).toMatchObject({ x: 0, y: 100 });
  });

  it("curseur logarithmique : 0 = Ajuster, 1 = zoom maximal, aller-retour exact", () => {
    const e = initialState(PAYSAGE, 200);
    expect(zoomLevel(fit(e))).toBe(0);
    expect(zoomLevel(zoomAt(e, 1000))).toBe(1);
    const n = zoomLevel(e);
    expect(proche(scaleForLevel(e, n), e.scale)).toBe(true);
    expect(scaleForLevel(e, 2)).toBeCloseTo(zoomBounds(e).max, 12);
  });
});

describe("recadrage : sortie", () => {
  it("la transformation ramène le cadre au canevas de sortie (centre, angle, échelle)", () => {
    const e = pan(zoomBy(initialState(PAYSAGE, 200), 2), 40, 20);
    expect(transformFor(e, 512)).toEqual({
      tx: 256 + 40 * 2.56,
      ty: 256 + 20 * 2.56,
      angle: 0,
      scale: 0.8 * 2.56,
    });
    const t = transformFor(rotate(e, 1), 300, 200);
    expect(t.angle).toBeCloseTo(Math.PI / 2, 12);
    expect(t.scale).toBe(0.8);
  });

  it("PNG si un pixel n'est pas opaque, WebP sinon ; extension suivant le type réellement produit", () => {
    expect(hasTransparency(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(false);
    expect(hasTransparency(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 254]))).toBe(true);
    expect(outputType(true)).toBe("image/png");
    expect(outputType(false)).toBe("image/webp");
    expect(outputName("image/webp", "avatar")).toBe("avatar.webp");
    expect(outputName("image/png", "logo")).toBe("logo.png");
  });

  it("clavier : flèches (Maj : pas large), + et -, Échap ; le reste est ignoré", () => {
    expect(keyAction("ArrowLeft", false)).toEqual({ type: "pan", dx: -10, dy: 0 });
    expect(keyAction("ArrowDown", true)).toEqual({ type: "pan", dx: 0, dy: 50 });
    expect(keyAction("+", false)).toEqual({ type: "zoom", factor: 1.1 });
    expect(keyAction("-", false)).toEqual({ type: "zoom", factor: 1 / 1.1 });
    expect(keyAction("Escape", false)).toEqual({ type: "cancel" });
    expect(keyAction("a", false)).toBeNull();
  });
});
