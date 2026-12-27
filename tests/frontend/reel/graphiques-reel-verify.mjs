// SPDX-License-Identifier: MIT
/** tests/frontend/reel/graphiques-reel-verify.mjs — charts on the real core: the 30 chart_<type> tools run by the in-process family of the core, ECharts loaded on demand, cards drawn (series, table, indicators), Tableau / Courbe / Agrandir, dark theme, reload */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=/opt/pw-browsers/chromium] node tests/frontend/reel/graphiques-reel-verify.mjs
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client } from '../lib/core-reel.mjs';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.'];
// One example per type.
const EXAMPLES = {
    bar: { data: MONTHS.map((m, i) => ({ mois: m, ventes: [120, 98, 143, 160][i], 'coûts': [120, 98, 143, 160][i] - 30 })), lines: [{ value: 130, label: 'objectif' }], show_values: true },
    line: { data: Array.from({ length: 8 }, (_, i) => ({ semaine: `S${i + 1}`, API: 181 + i })), trend: true },
    area: { data: MONTHS.map((m, i) => ({ mois: m, a: i + 1, b: 2 * (i + 1) })), stack: 'stacked' },
    stream: { data: [1, 2, 3, 4].flatMap((i) => ['Tél', 'Web'].map((c, k) => ({ mois: `2026-0${i}`, canal: c, n: i * 10 + k }))) },
    radar: { data: [{ solution: 'A', 'coût': 7, 'sécurité': 9, support: 8 }, { solution: 'B', 'coût': 9, 'sécurité': 6, support: 6 }] },
    polar_bar: { data: [['lun.', 8], ['mar.', 9], ['mer.', 7]].map(([jour, n]) => ({ jour, n })) },
    waterfall: { data: [{ 'étape': 'Budget', montant: 1200 }, { 'étape': 'Recrutements', montant: -180 }, { 'étape': 'Subvention', montant: 140 }] },
    pie: { data: { Fixe: 45, Mobile: 35, Box: 20 } },
    donut: { data: { Windows: 1240, macOS: 180 } },
    rose: { data: { 'Matériel': 34, Logiciel: 51, 'Réseau': 28 } },
    treemap: { data: [['Tech', 'Infra', 820], ['Tech', 'Dév', 640], ['RH', 'Paie', 160]].map(([direction, service, budget]) => ({ direction, service, budget })) },
    sunburst: { data: [['Recherche', 'A', 4200], ['Recherche', 'B', 1300], ['Direct', 'Favori', 2100]].map(([canal, source, visites]) => ({ canal, source, visites })) },
    funnel: { data: { Visites: 12000, Formulaire: 4300, Compte: 1650 } },
    histogram: { data: Array.from({ length: 60 }, (_, i) => ({ 'âge': 20 + ((i * 7) % 40) })) },
    boxplot: { data: ['A', 'B'].flatMap((e) => [1, 2, 3, 4, 9].map((d) => ({ 'équipe': e, 'délai': d }))) },
    scatter: { data: [30, 45, 60, 90].map((s) => ({ surface: s, prix: 4 * s })), trend: true },
    bubble: { data: [30, 45, 60, 90].map((s) => ({ surface: s, prix: 4 * s, 'pièces': Math.floor(s / 20) })) },
    heatmap: { data: ['lun.', 'mar.'].flatMap((j, i) => ['9 h', '14 h'].map((h, k) => ({ jour: j, heure: h, appels: i + k }))) },
    calendar: { data: Array.from({ length: 28 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, commits: (i + 1) % 5 })) },
    parallel: { data: [['E', 8, 32], ['H', 64, 512]].map(([gamme, c, r]) => ({ gamme, 'cœurs': c, RAM: r })) },
    sankey: { data: [{ source: 'Budget', target: 'Salaires', value: 62 }, { source: 'Budget', target: 'Locaux', value: 18 }] },
    chord: { data: [{ source: 'RH', target: 'Finances', value: 30 }, { source: 'Finances', target: 'RH', value: 12 }] },
    graph: { data: [{ source: 'Portail', target: 'Annuaire' }, { source: 'Portail', target: 'GED' }] },
    tree: { data: [{ nom: 'DSI', parent: '' }, { nom: 'Études', parent: 'DSI' }] },
    gantt: { data: [{ 'tâche': 'Cadrage', 'début': '2026-09-01', fin: '2026-09-12' }, { 'tâche': 'Pilote', 'début': '2026-10-05', fin: '2026-10-23' }] },
    candlestick: { data: Array.from({ length: 6 }, (_, k) => ({ date: `2026-03-0${k + 1}`, open: 101 + k, high: 105 + k, low: 100 + k, close: 103 + k })), trend: true },
    gauge: { data: [{ indicateur: 'Disponibilité', valeur: 99.2, max: 100 }], unit: '%' },
    progress: { data: [{ chantier: 'MFA', fait: 1210, total: 1500 }] },
    kpi: { data: [{ indicateur: 'Tickets', valeur: 1284, 'précédent': 1190 }] },
    table: { data: [{ mesure: 'Latence', valeur: 8, 'unité': 'ms' }] },
};
const TYPES = Object.keys(EXAMPLES);
const IN_HTML = ['kpi', 'table'];

const v = verifications('graphiques-reel');
const core = await demarrerCoreReel({ tokParS: 300, outilsEnProcessus: true });
const browser = await lancerNavigateur();
try {
    const api = new Client(core.urlMain);
    await api.req('POST', '/api/login-lite', core.comptes.user);
    await api.req('PUT', '/api/settings', { memory_enabled: true });
    const chat = core.chats[0];
    // First turn through the API: the in-process families connect and the core learns their categories.
    const primer = await fetch(core.urlMain + '/api/chat-saved-stream3', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: [...api.cookies].map(([k, x]) => `${k}=${x}`).join('; ') },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'primer' }], chat_id: core.chats[1].id, resumable: true }) });
    await primer.text();
    const categories = ((await api.req('GET', '/api/mcp/categories')).categories || []).map((c) => c.name);
    v.ok('« chart » category announced by the core once the families are connected', categories.includes('chart'), categories.join(', '));
    await api.req('PUT', `/api/saved/chats/${chat.id}/tools`, { tools: ['chart'] });
    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
    const page = await ctx.newPage();
    const errors = [];
    const consoleErrors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    await page.locator('[data-chat-row]', { hasText: chat.titre }).first().click();
    await page.waitForFunction((t) => document.body.innerText.includes(t), `${chat.titre} : question 1`, { timeout: 15000 }).catch(() => {});
    v.ok('no ECharts before the first chart', await page.evaluate(() => typeof window.echarts === 'undefined'));
    await page.locator('button:has(i.ph-plug):visible').first().click();
    const chartSwitch = page.locator('.elpis-slide-panel').getByRole('switch', { name: 'Graphiques' });
    await chartSwitch.waitFor({ timeout: 5000 }).catch(() => {});
    v.ok('MCP panel: charts category restored on for this chat', await chartSwitch.isChecked().catch(() => false));
    await page.locator('button:has(i.ph-plug):visible').first().click();

    // Like a real model, the last answer quotes the `!<id>` handle each tool gave back.
    const quote = (d) => ({ contenu: 'Here are the THIRTY-CHARTS.\n\n' + (d.messages || []).filter((m) => m.role === 'tool')
        .map((m, i) => `### ${TYPES[i]}\n\n${(String(m.content).match(/!([0-9a-f]{12})/) || [''])[0]}\n`).join('\n') });
    core.llm.scripter({ appels: TYPES.map((t) => ({ nom: `chart_${t}`, args: { title: `Example ${t}`, ...EXAMPLES[t] } })) }, quote);
    await page.locator('textarea[placeholder]').last().fill('Show me every type of chart.');
    await page.locator('button:has(i.ph-paper-plane-right)').last().click();
    await page.waitForFunction(() => document.body.innerText.includes('THIRTY-CHARTS'), null, { timeout: 60000 }).catch(() => {});
    await page.waitForFunction((n) => document.querySelectorAll('.chart-render canvas, .chart-render svg').length >= n, TYPES.length - IN_HTML.length, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(800);
    const results = core.llm.completions().at(-1).corps.messages.filter((m) => m.role === 'tool');
    v.ok(`the core runs the ${TYPES.length} chart tools, each gives back its handle`, results.length === TYPES.length && results.every((m) => /!([0-9a-f]{12})/.test(String(m.content)) && !/invalid_chart_spec/.test(String(m.content))), `${results.length} results`);
    v.ok('ECharts loaded on demand', await page.evaluate(() => typeof window.echarts === 'object'));
    const n = await page.locator('.chart-render').count();
    v.ok(`${TYPES.length} chart cards, none in error`, n === TYPES.length && await page.locator('.chart-render-error').count() === 0, `${n} cards, ${await page.locator('.chart-render-error').count()} errors`);
    const inst = await page.evaluate(() => {
        let series = 0, empty = 0;
        for (const card of document.querySelectorAll('.chart-render')) {
            const host = card.querySelector('[_echarts_instance_]');
            if (!host) continue;
            const o = window.echarts.getInstanceByDom(host)?.getOption();
            if (o && o.series && o.series.length) series++; else empty++;
        }
        return { series, empty, tables: document.querySelectorAll('.chart-render table').length };
    });
    v.ok(`${TYPES.length - IN_HTML.length} ECharts instances with series, table and indicators in HTML`, inst.series === TYPES.length - IN_HTML.length && inst.empty === 0 && inst.tables >= 1
        && await page.locator('.chart-render :text("Tickets")').count() >= 1, JSON.stringify(inst));
    const first = page.locator('.chart-render').first();
    await first.locator('button:has-text("Tableau")').click();
    v.ok('« Tableau »: data shown', await first.locator('table').count() === 1);
    await first.locator('button:has-text("Courbe")').click();
    await page.waitForTimeout(300);
    v.ok('« Courbe »: the series becomes a line', await page.evaluate(() => window.echarts.getInstanceByDom(document.querySelector('.chart-render [_echarts_instance_]')).getOption().series[0].type) === 'line');
    await first.locator('button:has-text("Agrandir")').click();
    await page.waitForTimeout(300);
    v.ok('« Agrandir »: full screen view', await page.evaluate(() => [...document.body.children].some((e) => e.style && e.style.position === 'fixed' && e.querySelector('canvas'))));
    await page.keyboard.press('Escape');
    await page.reload();
    await attendreMontage(page);
    await page.locator('[data-chat-row]', { hasText: chat.titre }).first().click();
    await page.waitForFunction((k) => document.querySelectorAll('.chart-render').length >= k, TYPES.length, { timeout: 30000 }).catch(() => {});
    v.ok('reloaded: the cards come back from the core', await page.locator('.chart-render').count() === TYPES.length && await page.locator('.chart-render-error').count() === 0);
    await api.req('PUT', '/api/settings', { dark_mode: true });
    await page.reload();
    await attendreMontage(page);
    await page.locator('[data-chat-row]', { hasText: chat.titre }).first().click();
    await page.waitForFunction((k) => document.querySelectorAll('.chart-render').length >= k, TYPES.length, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(500);
    const dark = await page.evaluate(() => ({ dark: document.querySelectorAll('.chart-render.bg-slate-800').length, light: document.querySelectorAll('.chart-render.bg-white').length }));
    v.ok('dark mode of the account: every card in the dark theme', dark.dark === TYPES.length && dark.light === 0, JSON.stringify(dark));
    await page.locator('button[title="Nouveau chat (Ctrl+Maj+O)"]').last().click();
    await page.waitForTimeout(400);
    v.ok('new chat: no card left', await page.locator('.chart-render').count() === 0);
    v.ok('no JS or console error about charts', errors.length === 0 && !consoleErrors.some((t) => /chart|echarts/i.test(t)), [...errors, ...consoleErrors].slice(0, 3).join(' | '));
} finally {
    await browser.close();
    await core.arreter();
}
process.exit(v.bilan());
