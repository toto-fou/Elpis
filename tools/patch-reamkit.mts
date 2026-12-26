// SPDX-License-Identifier: MIT
/** tools/patch-reamkit.mts — corrections to reamkit (MIT), made in node_modules after each install: separators and months of the language a number format names, clear bars, open rings, narrow spaces, longer sheets, the indent of a line after a break, names left out of a legend, lines over areas, page breaks between charts, a table of a slide kept in its place, the insets of a layout, a page number held in one run, no frame from an empty outline; pictures bounded before they are decoded, and told when they are left out; and what it did again at each word, line or cell done once. Another version is refused: the corrections are checked again, or dropped once reamkit has them. */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const VERSION = "1.40.1";
const FOLDER = path.join(import.meta.dirname, "..", "node_modules", "reamkit");

/** What is replaced in a file, each text found once. */
type Change = readonly [before: string, after: string];
const CHANGES: Readonly<Record<string, readonly Change[]>> = {
  "core/images.js": [
    [
      "\t\tconst height = u16(pos + 7) || screenH;\n",
      `		const height = u16(pos + 7) || screenH;
		if (width * height > 4e7) throw new Error("GIF: image too large to decode");
`,
    ],
    [
      '\tif (width === 0 || height === 0) throw new Error("PNG: missing IHDR");\n',
      `	if (width === 0 || height === 0) throw new Error("PNG: missing IHDR");
	if (width * height > 4e7) throw new Error("PNG: image too large to decode");
`,
    ],
    [
      "decodeSamples(unzlibSync(concatBytes(idatChunks)), width,",
      "decodeSamples(unzlibSync(concatBytes(idatChunks), { out: new Uint8Array((Math.ceil(width * channels * bitDepth / 8) + 4) * height + 64) }), width,",
    ],
  ],
  "core/tiff.js": [
    [
      "\tconst blockBytes = bytesPerRow * blocks.blockHeight;",
      "\tconst blockBytes = Math.min(bytesPerRow * blocks.blockHeight, MAX_PIXELS * 8);",
    ],
    ["return unzlibSync(data);", "return unzlibSync(data, { out: new Uint8Array(expected) });"],
  ],
  "core/number-format.js": [
    [
      "function applyFormatString(rawValue, format) {",
      `var LANGUAGES = { 7: "de", 10: "es", 12: "fr", 16: "it", 19: "nl", 22: "pt" };
/** The language a format asks for by [$-40C] or [$-fr-FR], where it is not English. */
function languageOf(format) {
	const tag = /\\[\\$-([^\\]]+)\\]/u.exec(format)?.[1];
	if (tag === void 0) return void 0;
	const named = /^[0-9a-f]+$/iu.test(tag) ? LANGUAGES[parseInt(tag, 16) & 1023] : tag.split("-")[0].toLowerCase();
	return Object.values(LANGUAGES).includes(named) ? named : void 0;
}
/** What \`make\` gives for a key, made once. */
var MADE = new Map();
function once(key, make) {
	let made = MADE.get(key);
	if (made === void 0) MADE.set(key, made = make());
	return made;
}
var marksOf = (language) => once(language, () => readMarks(language));
function readMarks(language) {
	const parts = new Intl.NumberFormat(language ?? "en").formatToParts(1234567.5);
	const mark = (type) => parts.find((p) => p.type === type).value.replace("\\u202f", "\\u00a0");
	return { group: mark("group"), point: mark("decimal") };
}
function applyFormatString(rawValue, format) {`,
    ],
    [
      "return formatted(applyNumericSection(n, sections[choice.index] ?? sections[0], choice.unsigned));",
      "return formatted(applyNumericSection(n, sections[choice.index] ?? sections[0], choice.unsigned, marksOf(languageOf(format))));",
    ],
    [
      "function applyNumericSection(value, format, negativeSection) {",
      "function applyNumericSection(value, format, negativeSection, marks) {",
    ],
    [
      '...layOut(tokens, roles, whole, decRaw ?? "")];',
      '...layOut(tokens, { ...roles, marks }, whole, decRaw ?? "")];',
    ],
    [
      "function layOut(tokens, { roles, group }, whole, decimals) {",
      'function layOut(tokens, { roles, group, marks = { group: ",", point: "." } }, whole, decimals) {',
    ],
    [
      ": [] : tokenPieces(t));\n\tconst separator",
      ': [] : t.kind === "point" ? [marks.point] : tokenPieces(t));\n\tconst separator',
    ],
    ['shown === "" ? [] : [","];', 'shown === "" ? [] : [marks.group];'],
    ["out[point] = [`${whole}.`];", "out[point] = [`${whole}${marks.point}`];"],
    [
      "\tconst calendar = eraCalendar(format);",
      `	const language = languageOf(format);
	const named = (kind, length) => once(\`\${language} \${kind} \${length}\`, () => new Intl.DateTimeFormat(language, { [kind]: length, timeZone: "UTC" })).format(date);
	const calendar = eraCalendar(format);`,
    ],
    [
      "else if (len === 4) out += MONTH_FULL[month - 1];",
      'else if (len === 4) out += language ? named("month", "long") : MONTH_FULL[month - 1];',
    ],
    [
      "else if (len === 3) out += MONTH_ABBR[month - 1];",
      'else if (len === 3) out += language ? named("month", "short") : MONTH_ABBR[month - 1];',
    ],
    [
      "if (len >= 4) out += DAY_FULL[weekday];",
      'if (len >= 4) out += language ? named("weekday", "long") : DAY_FULL[weekday];',
    ],
    [
      "else if (len === 3) out += DAY_ABBR[weekday];",
      'else if (len === 3) out += language ? named("weekday", "short") : DAY_ABBR[weekday];',
    ],
  ],
  "excel/print-model.js": [
    ["var MAX_SHEET_TEXT_CHARS = 1e6;", "var MAX_SHEET_TEXT_CHARS = 1e7;"],
    ["const MAX_GRID_ROWS = 5e4;", "const MAX_GRID_ROWS = 1e5;"],
  ],
  "core/font/ttf-parser.js": [
    [
      "\treturn (cp) => {\n\t\tconst gid = lookup(cp);",
      "\treturn (cp) => {\n\t\tconst gid = lookup(cp) || (cp === 0x202f ? lookup(0xa0) : 0);",
    ],
  ],
  "core/font/measure.js": [
    [
      "\t\treturn shapeText(text, parsed.glyphForCodepoint, parsed.advanceWidths, parsed.ligatures, kerning, parsed.joiningForms);",
      `		let plain = plainRuns.get(text);
		if (plain === void 0) {
			if (plainRuns.size >= SHAPED_CACHE) plainRuns.clear();
			plain = shapeText(text, parsed.glyphForCodepoint, parsed.advanceWidths, parsed.ligatures, kerning, parsed.joiningForms);
			plainRuns.set(text, plain);
		}
		return plain;`,
    ],
    [
      "\tconst indicRuns = /* @__PURE__ */ new Map();\n",
      "\tconst indicRuns = /* @__PURE__ */ new Map();\n\tconst plainRuns = /* @__PURE__ */ new Map();\n",
    ],
  ],
  "core/fonts/remote-fonts.js": [
    [
      "function resolveFamilyStyle(name) {",
      `var stylesByName = new Map();
function resolveFamilyStyle(name) {
	let style = stylesByName.get(name);
	if (style === void 0) {
		if (stylesByName.size >= 500) stylesByName.clear();
		stylesByName.set(name, style = readFamilyStyle(name));
	}
	return style;
}
function readFamilyStyle(name) {`,
    ],
  ],
  "core/line-breaker/knuth-plass.js": [
    [
      "const key = `${a.line + 1}:${fc}`;",
      'const key = Math.min(a.line + 1, typeof lineWidths === "number" ? 1 : Math.max(1, lineWidths.length - 1)) * 4 + fc;',
    ],
  ],
  "layout/styled-layout.js": [
    [
      "(ri === 0 || !isLeadingHeader) && asm.pageHasContent();",
      "(ri === 0 || !isLeadingHeader) && (asm.pageHasContent() || sheetView?.runs.length > 0);",
    ],
    [
      "\t\t\tprepared = prepareImage(bytes, { flattenAlpha });\n\t\t} catch {\n",
      `			prepared = prepareImage(bytes, { flattenAlpha });
		} catch (e) {
			options.losses?.push({ severity: "dropped", feature: "images", detail: \`a picture is left out: \${e.message}\` });
`,
    ],
    [
      "\t\tcontentHeightPt += pendingGapPt + pendingRoomPt;\n\t\tafterPt =",
      `		if (options.typesetBy === "powerpoint") pendingGapPt = 0;
		contentHeightPt += pendingGapPt + pendingRoomPt;
		afterPt =`,
    ],
    [
      "if (isOutOfFlowFloat(block.float) && anchorY - block.heightPt >= asm.ctx.marginBottom) {",
      'if (isOutOfFlowFloat(block.float) && (asm.ctx.options?.typesetBy === "powerpoint" || anchorY - block.heightPt >= asm.ctx.marginBottom)) {',
    ],
    [
      "\tlet st = start;\n\tlet et = breakIdx;",
      "\tlet st = start;\n\tlet et = breakIdx;\n\tif (entries[start - 1]?.softBreak === true) isFirst = true;",
    ],
    [
      "\t\t\t\t\tbreakToken: tok\n\t\t\t\t});\n\t\t\t}\n",
      `					breakToken: tok
				});
			}
			const indent = /[^\\r\\n]*$/u.exec(tok.text)[0];
			if (indent !== "") {
				const width = tokenTextWidth(tok, indent);
				entries.push({ item: { type: "glue", width, stretch: 0, shrink: 0 }, token: { ...tok, text: indent, widthPt: width } });
			}
`,
    ],
  ],
  "pptx/placeholder-cascade.js": [
    [
      "\t\tanchorFor(ph) {",
      `		insetFor(ph, side) {
			return matchPlaceholder(layoutPhs, ph)?.insets[side] ?? masterOf(ph)?.insets[side];
		},
		anchorFor(ph) {`,
    ],
    [
      "\t\t\tlevels: parseLevelStyles(lstStyle, colors, themeFonts),\n\t\t\t...anchor",
      `			levels: parseLevelStyles(lstStyle, colors, themeFonts),
			insets: Object.fromEntries(["lIns", "tIns", "rIns", "bIns"].map((side) => [side, bodyPr ? poIntAttr(bodyPr, side) : void 0])),
			...anchor`,
    ],
  ],
  "pptx/slide-parser.js": [
    ...["lIns", "tIns", "rIns", "bIns"].map((side): Change => [
      `	const ${side} = bodyPr ? poIntAttr(bodyPr, "${side}") : void 0;`,
      `	const ${side} = (bodyPr ? poIntAttr(bodyPr, "${side}") : void 0) ?? (ph ? cascade?.insetFor(ph, "${side}") : void 0);`,
    ]),
  ],
  "word/drawing-parser.js": [
    [
      "\t\tconst outline = spPr ? pictureOutline(parseLine(spPr, resolveColor)) : void 0;",
      `		const frame = spPr ? parseLine(spPr, resolveColor) : void 0;
		const outline = frame?.colorHex ? pictureOutline(frame) : void 0;`,
    ],
  ],
  "word/document-parser.js": [
    [
      "function collectRuns(container,",
      `/** A run that holds several marks of a field, cut at each of its elements. */
function fieldPieces(run) {
	const held = poIs(run, "w:r") ? poChildren(run) : [];
	if (held.filter((c) => poIs(c, "w:fldChar")).length < 2) return [run];
	const look = held.filter((c) => poIs(c, "w:rPr"));
	return held.filter((c) => !look.includes(c)).map((c) => ({ ...run, "w:r": [...look, c] }));
}
function collectRuns(container,`,
    ],
    [
      "sdtRunProps) {\n\tfor (const child of poChildren(container)) {",
      "sdtRunProps) {\n\tfor (const child of poChildren(container).flatMap(fieldPieces)) {",
    ],
    [
      "var RUN_CONTAINER_TAGS =",
      `var trees = new WeakMap();
/** The tree of the document, read once for its text, its background and its sections. */
function treeOf(documentXml) {
	let tree = trees.get(documentXml);
	if (tree === void 0) trees.set(documentXml, tree = parser.parse(resolveInternalEntities(decoder.decode(documentXml))));
	return tree;
}
var RUN_CONTAINER_TAGS =`,
    ],
    [
      "blocks) {\n\tconst xml = resolveInternalEntities(decoder.decode(documentXml));\n\tconst children = documentBodyChildren(parser.parse(xml));",
      "blocks) {\n\tconst children = documentBodyChildren(treeOf(documentXml));",
    ],
    [
      "\tconst tree = parser.parse(resolveInternalEntities(decoder.decode(documentXml)));\n",
      "\tconst tree = treeOf(documentXml);\n",
    ],
    [
      "function parseSections(documentXml) {\n\tconst xml = resolveInternalEntities(decoder.decode(documentXml));\n\tconst children = documentBodyChildren(parser.parse(xml));",
      "function parseSections(documentXml) {\n\tconst children = documentBodyChildren(treeOf(documentXml));",
    ],
  ],
  "core/drawingml/chart-parser.js": [
    [
      "\tconst legendPos = legend ? poVal(",
      `	if (legend && type !== "pie" && type !== "doughnut") for (const entry of poChildren(legend).filter((c) => poIs(c, "c:legendEntry"))) {
		const at = Number(poVal(poChildren(entry).find((c) => poIs(c, "c:idx"))));
		if (series[at] && poVal(poChildren(entry).find((c) => poIs(c, "c:delete"))) !== "0") series[at] = { ...series[at], unlisted: true };
	}
	const legendPos = legend ? poVal(`,
    ],
    [
      "function parseSeries(",
      `/** Whether a shape has no fill, or one that is clear. */
function isClear(ser) {
	const spPr = poChildren(ser).find((c) => poIs(c, "c:spPr"));
	return spPr !== void 0 && poChildren(spPr).some((c) => poIs(c, "a:noFill") || poIs(c, "a:solidFill") && poChildren(c).some((color) => poChildren(color).some((a) => poIs(a, "a:alpha") && poVal(a) === "0")));
}
function parseSeries(`,
    ],
    [
      "\t\t...colorHex ? { colorHex } : {},\n\t\t...pointColors",
      "\t\t...colorHex ? { colorHex } : {},\n\t\t...isClear(ser) ? { clear: true } : {},\n\t\t...pointColors",
    ],
  ],
  "core/drawingml/chart-geometry.js": [
    [
      "\t\t\tconst series = chart.series[s];\n\t\t\tconst base = cum.slice();",
      "\t\t\tconst series = chart.series[s];\n\t\t\tif (isLineLike(series)) continue;\n\t\t\tconst base = cum.slice();",
    ],
    [
      "\t\t\tconst series = chart.series[s];\n\t\t\tconst top = base.map((_, c) => series.values[c] ?? 0);",
      "\t\t\tconst series = chart.series[s];\n\t\t\tif (isLineLike(series)) continue;\n\t\t\tconst top = base.map((_, c) => series.values[c] ?? 0);",
    ],
    [
      "\t\t\t\tlabelBand(s, run, top, base);\n\t\t\t}\n\t\t}\n\t}\n\treturn {",
      `				labelBand(s, run, top, base);
			}
		}
	}
	const { sink } = f;
	pushComboLines(chart, f, chart.series.flatMap((s, i) => isLineLike(s) ? [i] : []), sink, [wPt, hPt], measure);
	return {
		...sink,`,
    ],
    [
      '\t});\n\tconst pos = chart.legendPos ?? "b";',
      '\t}).filter((_, i) => !chart.series[i].unlisted);\n\tconst pos = chart.legendPos ?? "b";',
    ],
    [
      "\t\t\tif (horizontal) put({\n\t\t\t\tx: f.x0 + lo,",
      "\t\t\tif (series.clear) ;\n\t\t\telse if (horizontal) put({\n\t\t\t\tx: f.x0 + lo,",
    ],
    [
      "\t\t\t\tif (horizontal) put({\n\t\t\t\t\tx: f.x0 + f.zeroOffset",
      "\t\t\t\tif (series.clear) ;\n\t\t\t\telse if (horizontal) put({\n\t\t\t\t\tx: f.x0 + f.zeroOffset",
    ],
    [
      "\t\t\tconst [x0, y0] = d.centre(i);\n\t\t\twedges.push({",
      `			if (holeR > 0) {
				const { strokeHex, strokeWidthPt } = sliceOutline(series, i);
				const arcAt = (radius) => arcPoints(starts[i], starts[i] + sweeps[i], (t) => d.point(i, t, radius));
				polygons.push({
					points: [...arcAt(r), ...arcAt(holeR).reverse()],
					fillHex: sliceColor(series, i, chart.seriesColorCycle),
					...strokeHex ? { strokeHex, widthPt: strokeWidthPt ?? .75 } : {}
				});
				continue;
			}
			const [x0, y0] = d.centre(i);
			wedges.push({`,
    ],
    ["\t\tif (holeR > 0) wedges.push({\n\t\t\tcx,", "\t\tif (false) wedges.push({\n\t\t\tcx,"],
  ],
};

const { version } = JSON.parse(readFileSync(path.join(FOLDER, "package.json"), "utf8")) as {
  version: string;
};
if (version !== VERSION)
  throw new Error(`reamkit ${version}: tools/patch-reamkit.mts corrects ${VERSION} only`);
for (const [name, changes] of Object.entries(CHANGES)) {
  const file = path.join(FOLDER, "dist", "esm", name);
  const found = readFileSync(file, "utf8");
  let text = found;
  for (const [before, after] of changes) {
    if (text.includes(after)) continue;
    const pieces = text.split(before);
    if (pieces.length !== 2) throw new Error(`reamkit: ${name} holds ${pieces.length - 1} times: ${before}`);
    text = pieces.join(after);
  }
  if (text !== found) writeFileSync(file, text);
}
