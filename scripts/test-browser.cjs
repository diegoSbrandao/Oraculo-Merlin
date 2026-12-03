'use strict';
const { chromium } = require('playwright');
const { createServer } = require('./serve');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../test-output');
const errors = [], externalRequests = [];
let checks = 0;
const ok = (value, label) => { assert.ok(value, label); checks++; };
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1460, height: 980 }, reducedMotion: 'reduce' });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) { externalRequests.push(route.request().url()); return route.abort(); }
      return route.continue();
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(origin);
    const run = code => page.evaluate(code);
    const wait = ms => page.waitForTimeout(ms);
    await wait(1400);
    await run('window.oraculoHex.setAutonomy(false)');
    ok(await run("typeof require === 'undefined' && typeof process === 'undefined'"), 'Renderer has no Node access');
    ok(await run("window.oraculoSessions.sessions.length === 26"), 'Synthetic sessions loaded');
    ok(await run("document.querySelectorAll('.sx-row[data-key]').length === 20"), 'Pagination initially limits rows');
    await run("document.getElementById('sessionsMore').click()");
    ok(await run("document.querySelectorAll('.sx-row[data-key]').length === 25"), 'Pagination shows remaining main sessions');
    await run("document.querySelector('.sx-pin').click()"); await wait(100);
    ok(await run("document.querySelector('.sx-row.pinned') !== null"), 'Pinning works');
    await run("document.querySelector('.sx-score').click()");
    ok(await run("document.getElementById('prItems').children.length === 3"), 'Score explains three criteria');
    await run("document.getElementById('prClose').click()");
    await run("document.querySelector('[aria-label^=\"Skills da sessão\"]').click()"); await wait(100);
    ok(await run("document.querySelectorAll('#skOptions .sk-group').length === 3"), 'Skills grouped by origin');
    await run("document.getElementById('skTabMcps').click()");
    ok(await run("document.querySelectorAll('.sk-mcp').length === 2"), 'MCP examples displayed');
    await run("document.getElementById('skClose').click(); document.querySelector('[aria-label^=\"Analisar sessão\"]').click()"); await wait(100);
    await run("document.getElementById('anRun').click()"); await wait(100);
    ok(await run("document.getElementById('anOutput').textContent.includes('Nenhum modelo foi chamado')"), 'Analysis explicitly simulated');
    await run("document.getElementById('anClose').click(); document.querySelector('[aria-label^=\"Handoff da sessão\"]').click(); document.getElementById('sdHandoffCopy').click()"); await wait(100);
    ok(await run("document.getElementById('demoPreview').open && document.getElementById('demoPreviewText').textContent.includes('Dados fictícios')"), 'Handoff preview is synthetic');
    await run("document.getElementById('demoPreviewClose').click(); document.getElementById('sdClose').click(); window.oraculoDemo.scenario('multiple')"); await wait(200);
    ok(await run("document.querySelectorAll('.nx-tab.waiting').length === 2"), 'Two providers show waiting state');
    await page.screenshot({ path: path.join(output, 'waiting.png'), fullPage: true });
    await run("window.oraculoDemo.scenario('missing'); document.getElementById('geminiTab').click()");
    ok(await run("window.oraculoApi.requestSnapshot().then(s => window.oraculoConsumption.windows(s, 'gemini')[0].remaining === null)"), 'Missing quota stays unknown');
    await run("window.oraculoDemo.scenario('normal'); document.getElementById('claudeTab').click()");
    await wait(250);
    await page.screenshot({ path: path.join(output, 'overview.png'), fullPage: true });
    await run("window.oraculoApp.setLayout('compact')"); await wait(200);
    await page.screenshot({ path: path.join(output, 'compact.png'), fullPage: true });
    ok(await run("document.body.classList.contains('layout-compact')"), 'Compact layout works');
    await run("window.oraculoDemo.scenario('limit')"); await wait(200);
    ok(await run("window.oraculoApi.requestSnapshot().then(s => s.quotas.codex.primary.usedPercent === 92)"), 'Limit scenario works');
    await page.screenshot({ path: path.join(output, 'limit.png'), fullPage: true });
    ok(externalRequests.length === 0, 'No external network request attempted');
    ok(errors.length === 0, 'No renderer console errors: ' + errors.join('; '));
    console.log(JSON.stringify({ passed: checks, externalRequests: externalRequests.length, errors, screenshots: ['overview', 'compact', 'waiting', 'limit'] }));

  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
