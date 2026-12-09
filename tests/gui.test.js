// Tests of the interface: the real extension files run on the demo page in headless Chrome.
// Expected numbers are summed here from the demo data, not taken from the extension.
// They catch breakage in our code. They cannot notice that Google changed its own page
// or data format; that still needs a look at a real report.
const test = require('node:test');
const assert = require('node:assert');
const { findChrome, launch, until, sleep } = require('./browser.js');
const mock = require('./mock-server.js');

const whole = new Intl.NumberFormat('en-US');
const format = (v) => whole.format(v);
const percent = (v, digits) => `${(v * 100).toFixed(digits)}%`;

// Totals of the demo data for a range as the report address describes it.
function expected(range, { filters = [], current } = {}) {
  const kind = mock.profile(filters);
  const bounds = mock.bounds(range, current);
  const web = mock.series(1, bounds, kind);
  const ai = mock.series(4, bounds, kind);
  const days = new Set(ai.map((r) => r[0]));
  const sum = (rows, i) => rows.reduce((n, r) => n + r[1][i], 0);
  const covered = web.filter((r) => days.has(r[0]));
  return {
    bounds,
    web: { clicks: sum(covered, 0), impressions: sum(covered, 1) },
    fullWeb: { clicks: sum(web, 0), impressions: sum(web, 1) },
    ai: { clicks: sum(ai, 0), impressions: sum(ai, 1) },
    days: covered.length,
  };
}

test('interface', { skip: findChrome() ? false : 'Chrome not found (set CHROME)', timeout: 180000 }, async (t) => {
  const server = mock.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const address = (query, resource = 'sc-domain%3Aexample.com') => `${origin}/search-console/performance/search-analytics?resource_id=${resource}${query}`;
  const browser = await launch();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });

  const { run } = browser;
  const js = JSON.stringify;
  const wait = (condition, what) => until(() => run(`return Boolean(${condition});`), what || condition);
  const count = (selector) => run(`return document.querySelectorAll(${js(selector)}).length;`);
  const text = (selector) => run(`return document.querySelector(${js(selector)})?.textContent ?? null;`);
  const texts = (selector) => run(`return [...document.querySelectorAll(${js(selector)})].map((e) => e.textContent);`);
  const click = (selector) => run(`document.querySelector(${js(selector)}).click();`);
  const press = (label) => run(`[...document.querySelectorAll('.gscai-panel button')].find((b) => b.textContent === ${js(label)}).click();`);
  const card = (metric, part = '.gscai-now') => run(`return [...document.querySelectorAll('.gscai-card[data-metric="${metric}"] ${part}')].map((e) => e.title || e.textContent);`);
  const open = async (query, resource) => {
    await browser.navigate(address(query, resource));
    await click('.gscai-entry');
    await wait("document.querySelector('.gscai-card, .gscai-message[role=alert], .gscai-message') && !/Loading both/.test(document.querySelector('.gscai-panel').innerText)", `the panel for ${query}`);
  };
  const tableReady = () => wait("document.querySelector('.gscai-pages tbody tr')", 'the page table');
  // Replaces the address as the single-page app does.
  const goTo = (query) => run(`history.pushState({}, '', location.pathname + ${js(`?resource_id=sc-domain%3Aexample.com${query}`)});`);

  await t.test('the Search type dialog gets one extra option, the Export menu none yet', async () => {
    await browser.navigate(address('&num_of_days=28'));
    await sleep(900);
    assert.strictEqual(await count('.gscai-entry'), 1);
    assert.match(await text('.gscai-entry'), /Web vs\. Generative AI/);
    assert.strictEqual(await count('.gscai-panel'), 0);
    assert.strictEqual(await count('.gscai-export'), 0);
  });

  await t.test('the panel replaces the native chart and shows the totals', async () => {
    await open('&num_of_days=28');
    const e = expected([null, null, 28]);
    assert.strictEqual(await count('.gscai-panel'), 1);
    assert.strictEqual(await run("return document.querySelector('c-wiz').parentElement.getClientRects().length;"), 0, 'native card hidden');
    assert.deepStrictEqual(await card('clicks'), [format(e.web.clicks), format(e.ai.clicks)]);
    assert.deepStrictEqual(await card('impressions'), [format(e.web.impressions), format(e.ai.impressions)]);
    assert.deepStrictEqual(await card('ctr'), [percent(e.web.clicks / e.web.impressions, 2), percent(e.ai.clicks / e.ai.impressions, 2)]);
    assert.match(await text('.gscai-card[data-metric="clicks"] .gscai-card-note'), new RegExp(`AI share of Web: ${percent(e.ai.clicks / e.web.clicks, 1)}`));
    assert.strictEqual(await count('.gscai-chart'), 2);
    assert.strictEqual(await text('.gscai-panel h2'), 'Web: text (includes AI) vs. Generative AI');
  });

  await t.test('a long period counts only the days with AI data', async () => {
    await open('&num_of_months=16');
    const e = expected([null, null, null, 16]);
    assert.ok(e.web.clicks < e.fullWeb.clicks, 'the demo period starts before the AI data');
    assert.deepStrictEqual(await card('clicks'), [format(e.web.clicks), format(e.ai.clicks)]);
    assert.match(await text('.gscai-panel > .gscai-notes'), new RegExp(`\\(${e.days} days with AI data\\).*The AI line starts on 2026-05-18`));
    await tableReady();
    assert.match(await text('.gscai-pages .gscai-notes'), /^Covers 2026-05-18 to 2026-12-01, the days with AI data/);
  });

  await t.test('cards, switches, explanations and tooltips', async () => {
    await open('&num_of_days=28');
    const e = expected([null, null, 28]);
    await click('.gscai-card[data-metric="ctr"]');
    assert.strictEqual(await count('.gscai-chart'), 3);
    await click('.gscai-card[data-metric="ctr"]');
    assert.strictEqual(await count('.gscai-chart'), 2);

    await press('Web minus AI (estimate)');
    assert.deepStrictEqual(await card('clicks'), [format(e.web.clicks - e.ai.clicks), format(e.ai.clicks)]);
    assert.strictEqual(await text('.gscai-panel h2'), 'Web: text minus AI (estimate) vs. Generative AI');
    await tableReady();
    assert.ok((await texts('.gscai-pages th')).some((h) => h.startsWith('Web minus AI clicks')));
    await press('Web (includes AI)');

    assert.strictEqual(await count('.gscai-chart .gscai-tick.gscai-ai'), 0);
    await press('Two axes');
    assert.ok(await count('.gscai-chart .gscai-tick.gscai-ai') > 0, 'a second axis appears');

    await click('.gscai-info');
    assert.deepStrictEqual(await texts('.gscai-explanation dt'), ['Web (includes AI)', 'Generative AI', 'Web minus AI (estimate)', 'AI share of Web']);
    await click('.gscai-info');
    assert.strictEqual(await count('.gscai-explanation'), 0);

    await run("document.querySelector('.gscai-panel .gscai-hint').focus();");
    assert.match(await text('.gscai-hint-box'), /Web report next to its Generative AI report/);
    await run("document.querySelector('.gscai-panel .gscai-hint').blur();");
    assert.strictEqual(await count('.gscai-hint-box'), 0);

    await run(`const c = document.querySelector('.gscai-chart'); const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.right - 62, clientY: r.top + 60 }));`);
    assert.match(await text('.gscai-tooltip'), /2026-12-01.*Generative AI: [\d,]+/);
  });

  await t.test('closing brings the native chart back', async () => {
    await press('Close comparison');
    assert.strictEqual(await count('.gscai-panel'), 0);
    assert.strictEqual(await count('.gscai-hidden'), 0);
    await sleep(600);
    assert.strictEqual(await count('.gscai-export'), 0);
  });

  await t.test('page table: all pages, sorting, URL filter', async () => {
    await open('&num_of_days=28');
    await tableReady();
    const e = expected([null, null, 28]);
    const rows = mock.pageRows(1, e.bounds, mock.profile([]));
    const top = Math.max(...rows.map((r) => r[0][1][1]));
    assert.strictEqual(await text('.gscai-pager span'), `1-25 of ${rows.length}`);
    assert.strictEqual((await texts('.gscai-pages tbody tr:first-child td'))[1], format(top));

    await run("[...document.querySelectorAll('.gscai-pages th button')].find((b) => b.textContent.startsWith('Web clicks')).click();");
    const least = Math.min(...rows.map((r) => r[0][1][1]));
    assert.strictEqual((await texts('.gscai-pages tbody tr:first-child td'))[1], format(least));

    await run("const s = document.querySelector('.gscai-search'); s.value = 'guide/'; s.dispatchEvent(new Event('input'));");
    const urls = await texts('.gscai-pages tbody td.gscai-url');
    assert.ok(urls.length > 0 && urls.every((u) => u.includes('guide/')));
  });

  await t.test('Export comparison: all rows, whatever the panel shows', async () => {
    // Catch the file in the page instead of saving it.
    await run(`window.__files = []; const make = URL.createObjectURL;
      URL.createObjectURL = (blob) => { window.__blob = blob; return make.call(URL, blob); };
      HTMLAnchorElement.prototype.click = function () { window.__files.push({ name: this.download, blob: window.__blob }); };`);
    await press('Web minus AI (estimate)');
    await wait("document.querySelector('.gscai-export')", 'the menu entry');
    assert.strictEqual(await count('.gscai-export'), 1);
    await click('.gscai-export');
    await wait('window.__files.length', 'the file');
    const file = await run('return { name: window.__files[0].name, text: await window.__files[0].blob.text() };');
    const lines = file.text.replace(/^﻿/, '').trimEnd().split('\r\n');
    const e = expected([null, null, 28]);
    const rows = mock.pageRows(1, e.bounds, mock.profile([]));
    assert.strictEqual(file.name, 'example.com-Web-vs-AI-Pages-2026-11-04_2026-12-01.csv');
    assert.strictEqual(lines.length - 1, rows.length, 'the URL filter does not shorten the file');
    assert.match(lines[0], /^Page,Web clicks \(2026-11-04 to 2026-12-01\),AI clicks/);
    assert.strictEqual(lines[1].split(',')[1], String(Math.max(...rows.map((r) => r[0][1][1]))), 'normal Web numbers, not the estimate');
    await press('Web (includes AI)');
  });

  await t.test('the panel follows a new date range, but not a change of the table tab', async () => {
    await open('&num_of_days=28');
    await goTo('&num_of_days=7');
    const e = expected([null, null, 7]);
    await wait(`document.querySelector('.gscai-card .gscai-now')?.title === ${js(format(e.web.clicks))}`, 'the 7 day totals');
    await run("window.__panelCards = document.querySelector('.gscai-cards');");
    await goTo('&num_of_days=7&breakdown=page');
    await sleep(900);
    assert.strictEqual(await run('return window.__panelCards.isConnected;'), true, 'nothing was loaded again');
  });

  await t.test('date comparison: both periods, change and dashed lines', async () => {
    await open('&num_of_days=28&compare_date=PREV');
    const now = expected([null, null, 28]);
    const before = expected([null, null, 28, null, 1], { current: now.bounds });
    assert.deepStrictEqual(await card('clicks', '.gscai-now'), [format(now.web.clicks), format(now.ai.clicks)]);
    assert.deepStrictEqual(await card('clicks', '.gscai-then'), [format(before.web.clicks), format(before.ai.clicks)]);
    const change = (now.ai.clicks / before.ai.clicks - 1) * 100;
    assert.strictEqual((await texts('.gscai-card[data-metric="clicks"] .gscai-change'))[1], `${change > 0 ? '+' : ''}${change.toFixed(1)}%`);
    assert.ok(await count('.gscai-chart .gscai-line.gscai-prev') > 0);
    await tableReady();
    assert.ok((await texts('.gscai-pages th')).includes('Change'));
  });

  await t.test('year over year without AI data says "no data"', async () => {
    await open('&num_of_days=28&compare_date=YOY');
    assert.strictEqual((await texts('.gscai-card[data-metric="clicks"] .gscai-then'))[1], 'vs. no data');
    assert.strictEqual((await texts('.gscai-card[data-metric="clicks"] .gscai-change'))[1], 'no data');
    assert.doesNotMatch(await text('.gscai-panel'), /n\/a|NaN|undefined/);
  });

  await t.test('page comparison: two sets, table on request', async () => {
    await open('&num_of_days=28&page=*rental&compare_page=*contact');
    const first = expected([null, null, 28], { filters: ['rental'] });
    const second = expected([null, null, 28], { filters: ['contact'] });
    assert.deepStrictEqual(await card('clicks', '.gscai-now'), [format(first.web.clicks), format(first.ai.clicks)]);
    assert.deepStrictEqual(await card('clicks', '.gscai-then'), [format(second.web.clicks), format(second.ai.clicks)]);
    assert.deepStrictEqual(await texts('.gscai-key'), ['Solid: Page contains rental', 'Dashed: Page contains contact']);
    assert.strictEqual(await count('.gscai-pages'), 0, 'no table before it is asked for');
    await click('.gscai-load');
    await tableReady();
    await run("document.querySelectorAll('.gscai-set-picker .gscai-toggle button')[1].click();");
    assert.strictEqual(await count('.gscai-pages'), 0, 'the second set has its own button');
  });

  await t.test('views that cannot be compared explain themselves', async () => {
    const cases = [
      ['&query=*x', /no query dimension/],
      ['&last_24_hours=true&time_granularity=HOUR', /24 hours view is not supported/],
      ['&search_type=IMAGE', /Web search only/],
      ['&compare_country=deu', /Only date and page comparisons/],
      ['&start_date=20260301&end_date=20260331', /No Generative AI data/],
    ];
    for (const [query, message] of cases) {
      await open(query);
      assert.match(await text('.gscai-panel .gscai-message'), message, query);
      assert.strictEqual(await count('.gscai-card'), 0, query);
    }
  });

  await t.test('a failing request shows a message with a way to retry', async () => {
    await open('&num_of_days=28', 'sc-domain%3Abroken.example');
    assert.match(await text('.gscai-message[role=alert]'), /HTTP 500/);
    assert.strictEqual(await count('.gscai-retry'), 1);
  });

  await t.test('daily export: menu entries and the day the background asks for', async () => {
    // Stand-in for the extension APIs; the service worker is tested in schedule.test.js.
    await browser.send('Page.enable');
    const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__sent = []; const jobs = [];
        window.chrome = window.chrome || {};
        window.chrome.runtime = { id: 'test', getURL: (p) => 'chrome-extension://test/' + p, onMessage: { addListener: (f) => { window.__listen = f; } },
          sendMessage: async (m) => {
            window.__sent.push(m);
            if (m.type === 'gscai-access') return { ok: true, result: window.__granted ? true : null };
            if (window.__refuse && (m.type === 'gscai-schedule' || m.type === 'gscai-allow')) {
              window.__refuse = false;
              return { ok: false, error: 'Access to Google Drive files was not granted. Try again: tick the checkbox if Google shows one, otherwise just click Continue.' };
            }
            const at = jobs.findIndex((j) => j.query === m.job.query);
            if (m.type === 'gscai-schedule' && at < 0) jobs.push({ ...m.job, spreadsheetId: 'abc', lastRun: null });
            if (m.type === 'gscai-stop' && at >= 0) jobs.splice(at, 1);
            if (window.__needsAccess && at >= 0) jobs[at].lastRun = { time: 't', ok: false, message: 'm', needsAccess: true };
            jobs.forEach((j) => { j.next = 'next export in around 3 hours'; });
            if (m.type === 'gscai-allow') { window.__needsAccess = false; jobs.forEach((j) => { j.lastRun = null; }); }
            return { ok: true, result: jobs.slice() };
          } };`,
    });
    const entries = () => texts('.gscai-export');
    const has = (label) => wait(`[...document.querySelectorAll('.gscai-export')].some((e) => e.textContent.includes(${js(label)}))`, label);
    const choose = (label) => run(`[...document.querySelectorAll('.gscai-export')].find((e) => e.textContent.includes(${js(label)})).click();`);
    await open('&num_of_days=28&page=*rental');
    await has('Schedule daily export');
    assert.strictEqual((await entries()).length, 2);
    assert.strictEqual(await run(`const menu = document.querySelector('[role="menu"]').getBoundingClientRect();
      return [...document.querySelectorAll('.gscai-export')].every((e) => e.scrollWidth <= e.clientWidth
        && e.getBoundingClientRect().right <= menu.right && e.getBoundingClientRect().bottom <= menu.bottom);`), true, 'no label is cut off');
    const about = async (selector) => {
      await run(`document.querySelector(${js(selector)}).focus();`);
      const shown = await text('.gscai-hint-box');
      await run(`document.querySelector(${js(selector)}).blur();`);
      return shown;
    };
    assert.match(await about('.gscai-export .gscai-hint'), /nothing is lost.*writes all missed days one by one/);
    await click('.gscai-export .gscai-hint');
    await sleep(300);
    assert.strictEqual(await run("return window.__sent.filter((m) => m.type === 'gscai-schedule').length;"), 0, 'the "i" schedules nothing');
    // Without access an explanation comes first, and nothing happens without a click on it.
    const asked = () => run("return window.__sent.filter((m) => m.type === 'gscai-schedule').length;");
    await choose('Schedule daily export');
    await wait("document.querySelector('.gscai-consent[open]')", 'the explanation');
    assert.match(await text('.gscai-consent'), /checkbox for Google Drive files, tick it/);
    assert.strictEqual(await run("return document.querySelector('.gscai-consent-picture').getAttribute('src');"), 'chrome-extension://test/images/consent-checkbox.png');
    assert.strictEqual(await asked(), 0);
    await click('.gscai-consent-cancel');
    await wait("!document.querySelector('.gscai-consent')", 'the explanation to close');
    assert.strictEqual(await asked(), 0, 'cancelled: nothing is created');

    // A missed checkbox is reported in the same box, which offers another try.
    await run('window.__refuse = true; document.body.click();');
    await has('Schedule daily export');
    await choose('Schedule daily export');
    await wait("document.querySelector('.gscai-consent[open]')", 'the explanation');
    await click('.gscai-consent-go');
    await wait("/Drive files was not granted/.test(document.querySelector('.gscai-consent-status')?.textContent)", 'the missed checkbox');
    assert.strictEqual(await text('.gscai-consent-go'), 'Try again');
    assert.strictEqual(await count('.gscai-schedules div > span'), 0);
    await click('.gscai-consent-go');
    await wait("!document.querySelector('.gscai-consent')", 'access granted');
    const box = () => texts('.gscai-schedules div > span:first-child');
    const rows = (n) => wait(`document.querySelectorAll('.gscai-schedules div').length === ${n}`, `${n} exports`);
    await rows(1);
    assert.match(await text('.gscai-toast'), /Daily export is on for example\.com with the filters/);
    const sent = await run("return window.__sent.find((m) => m.type === 'gscai-schedule').job;");
    assert.deepStrictEqual(sent, { account: '100000000000000000001', resource: 'sc-domain:example.com', prefix: '', query: 'page=*rental' });
    await wait("document.querySelectorAll('.gscai-export').length === 1", 'no second schedule for the same filters');
    assert.deepStrictEqual(await box(), ['Export 1: active filter "Page contains rental"']);

    // A second export without filters; the list shows both. With access there already,
    // no explanation appears.
    await run('window.__granted = true;');
    await goTo('&num_of_days=28');
    await has('Schedule daily export');
    await choose('Schedule daily export');
    await rows(2);
    assert.deepStrictEqual(await box(), ['Export 1: active filter "Page contains rental"', 'Export 2: no active filter']);
    assert.strictEqual(await text('.gscai-schedules strong'), 'Active scheduled exports:');
    assert.deepStrictEqual(await texts('.gscai-next'), ['next export in around 3 hours', 'next export in around 3 hours']);
    assert.doesNotMatch(await text('.gscai-schedules'), /failed/);
    assert.match(await about('.gscai-schedules .gscai-hint'), /must be signed in; no tab needs to be open/);
    assert.strictEqual(await run("return document.querySelector('.gscai-schedules a').href;"), 'https://docs.google.com/spreadsheets/d/abc/edit?authuser=0');

    // With the panel closed the list stays, and any export can be stopped from it,
    // whatever the filters of the report are.
    await press('Close comparison');
    await run('document.body.click();');
    await sleep(700);
    assert.strictEqual((await entries()).length, 0);
    assert.strictEqual((await box()).length, 2);
    await click('.gscai-stop'); // the first one, with the rental filter
    assert.strictEqual(await text('.gscai-stop'), 'Click again to stop');
    await sleep(900);
    assert.strictEqual((await box()).length, 2, 'one click stops nothing');
    assert.strictEqual(await text('.gscai-stop'), 'Click again to stop');
    await click('.gscai-stop');
    await rows(1);
    assert.deepStrictEqual(await box(), ['Export 1: no active filter']);
    assert.match(await text('.gscai-toast'), /Daily export stopped/);

    // An export that has no access offers to ask for it.
    assert.strictEqual(await count('.gscai-allow'), 0);
    await run('window.__needsAccess = true; document.body.click();');
    await goTo('&num_of_days=28');
    await run('document.body.click();');
    await wait("document.querySelector('.gscai-allow')", 'the Allow access button');
    await click('.gscai-allow');
    await wait("document.querySelector('.gscai-consent[open]')", 'the explanation');
    await click('.gscai-consent-go');
    await wait("!document.querySelector('.gscai-allow')", 'access granted');
    assert.strictEqual(await run("return window.__sent.filter((m) => m.type === 'gscai-allow').length;"), 1);

    const day = await run(`return await new Promise((resolve) => window.__listen(
      { type: 'gscai-collect', href: ${js(address('&start_date=20261120&end_date=20261120'))} }, null, resolve));`);
    const e = expected(['20261120', '20261120']);
    assert.strictEqual(day.ok, true, day.error);
    const pong = await run("let answer; window.__listen({ type: 'gscai-ping' }, null, (a) => { answer = a; }); return answer;");
    assert.deepStrictEqual(pong, { ok: true, account: '100000000000000000001', report: true });
    assert.deepStrictEqual(day.day.totals.web, e.web);
    assert.deepStrictEqual(day.day.totals.ai, e.ai);
    assert.strictEqual(day.day.rows.length, mock.pageRows(1, e.bounds, mock.profile([])).length);
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  });

  await t.test('no script errors on any of the pages', () => {
    // The deliberate server error above is reported by the browser, not by a script.
    assert.deepStrictEqual(browser.errors, []);
  });
});
