const test = require('node:test');
const assert = require('node:assert');
const schedule = require('../src/schedule.js');
require('../src/data.js');
const { createRunner } = require('../src/background.js');
const data = require('../src/data.js');

const at = (text) => new Date(text); // local time

test('the newest day to export moves on at noon', () => {
  assert.strictEqual(schedule.targetDay(at('2026-12-08T11:59:00')), '2026-12-04');
  assert.strictEqual(schedule.targetDay(at('2026-12-08T12:00:00')), '2026-12-05');
});

test('a new schedule starts with one day, a paused one catches up day by day', () => {
  const now = at('2026-12-08T13:00:00');
  assert.deepStrictEqual(schedule.pendingDays(null, now), ['2026-12-05']);
  assert.deepStrictEqual(schedule.pendingDays('2026-12-02', now), ['2026-12-03', '2026-12-04', '2026-12-05']);
  assert.deepStrictEqual(schedule.pendingDays('2026-12-05', now), []);
});

test('a schedule keeps account, property and filters, not dates or view settings', () => {
  const job = schedule.jobFromHref('https://search.google.com/u/1/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com&num_of_months=6&compare_date=PREV&breakdown=page&page=*rental&country=deu&search_type=WEB-MULTIMODAL');
  assert.strictEqual(job.prefix, '/u/1');
  assert.strictEqual(job.resource, 'sc-domain:example.com');
  assert.strictEqual(job.query, 'page=*rental&country=deu&search_type=WEB-MULTIMODAL');
  const url = new URL(schedule.reportUrl(job, '2026-12-05'));
  assert.strictEqual(url.origin + url.pathname, 'https://search.google.com/u/1/search-console/performance/search-analytics');
  const view = data.parseView(url.href);
  assert.deepStrictEqual(view.dates, [['20261205', '20261205']]);
  assert.strictEqual(view.compare, false);
  assert.strictEqual(view.filters.length, 3);
});

test('the spreadsheet is named after the property', () => {
  const title = (resource) => schedule.spreadsheetBody({ resource }).properties.title;
  assert.strictEqual(title('sc-domain:example.com'), 'example.com_organic_genai_gsc_export');
  assert.strictEqual(title('https://www.example.com/'), 'www.example.com_organic_genai_gsc_export');
  assert.strictEqual(title('https://www.example.com/blog/'), 'www.example.com-blog_organic_genai_gsc_export');
});

test('a stored account prefix cannot leave Search Console', () => {
  const url = schedule.reportUrl({ prefix: '//evil.example', resource: 'sc-domain:example.com', query: '' }, '2026-12-05');
  assert.ok(url.startsWith('https://search.google.com/search-console/'));
});

test('one day: zero only from a complete list, unknown otherwise', () => {
  const series = [{ date: '2026-12-05', clicks: 10, impressions: 100 }];
  const day = data.dayData('2026-12-05', series, series,
    [{ url: 'https://example.com/a', clicks: 8, impressions: 80 }],
    [{ url: 'https://example.com/b', clicks: 2, impressions: 20 }]);
  assert.deepStrictEqual(day.rows[0].ai, { clicks: 0, impressions: 0 });
  assert.deepStrictEqual(day.rows[1].web, { clicks: 0, impressions: 0 });
  assert.strictEqual(day.capped, false);

  const full = Array.from({ length: 1000 }, (_, i) => ({ url: `https://example.com/${i}`, clicks: 1, impressions: 9 }));
  const capped = data.dayData('2026-12-05', series, series, full, [{ url: 'https://example.com/only-ai', clicks: 2, impressions: 20 }]);
  assert.strictEqual(capped.rows.find((r) => r.url.endsWith('only-ai')).web, null);
  assert.strictEqual(capped.capped, true);

  const noAi = data.dayData('2026-12-05', series, [], [{ url: 'https://example.com/a', clicks: 8, impressions: 80 }], []);
  assert.strictEqual(noAi.totals.ai, null);
  assert.strictEqual(noAi.rows[0].ai, null);
});

const values = (request) => request.appendCells.rows.map((row) => row.values.map((c) => c.userEnteredValue
  ? c.userEnteredValue.numberValue ?? c.userEnteredValue.stringValue : null));

test('rows: dates as dates, shares as numbers, URLs never as formulas', () => {
  const now = at('2026-12-08T12:05:00');
  const [pages, totals, log] = schedule.dayRequests({
    day: '2026-12-05',
    totals: { web: { clicks: 100, impressions: 1000 }, ai: { clicks: 25, impressions: 200 } },
    rows: [
      { url: '=HYPERLINK("x")', web: null, ai: { clicks: 1, impressions: 4 } },
      { url: 'https://example.com/', web: { clicks: 50, impressions: 400 }, ai: { clicks: 10, impressions: 100 } },
    ],
    capped: false,
  }, now);
  const serial = schedule.serial('2026-12-05');
  assert.deepStrictEqual(values(pages), [
    [serial + 3, serial, 'https://example.com/', 50, 400, 10, 100, 0.2, 0.25],
    [serial + 3, serial, '=HYPERLINK("x")', null, null, 1, 4, null, null],
  ]);
  assert.ok(pages.appendCells.rows[1].values[2].userEnteredValue.stringValue.startsWith('='), 'stored as text');
  assert.deepStrictEqual(values(totals), [[serial + 3, serial, 100, 1000, 25, 200, 0.25, 0.2]]);
  assert.deepStrictEqual(values(log), [['2026-12-08 12:05', serial, 'ok', 2, '']]);
  assert.strictEqual(schedule.serial('1900-01-01'), 2);
  for (const [i, tab] of schedule.TABS.entries()) {
    assert.strictEqual([pages, totals, log][i].appendCells.rows[0].values.length, tab.columns.length);
  }
});

// ---------- the service worker, with stand-ins for Chrome and Google ----------

function world({ time = '2026-12-08T13:00:00', collect, status = {} } = {}) {
  const log = { batches: [], opened: [], closed: 0, collected: [], interactive: 0, alarm: false };
  const written = [];
  const store = {};
  let clock = at(time);
  const chrome = {
    storage: { local: { get: async () => structuredClone(store), set: async (v) => Object.assign(store, structuredClone(v)) } },
    identity: {
      getAuthToken: async ({ interactive }) => { if (interactive) log.interactive++; return { token: 'test-token' }; },
      removeCachedAuthToken: async () => {},
    },
    tabs: {
      create: async ({ url }) => { log.opened.push(url); return { id: 7 }; },
      update: async () => {},
      remove: async () => { log.closed++; },
      sendMessage: async (id, message) => {
        if (message.type === 'gscai-ping') return status.signedOut ? undefined : { ok: true };
        const day = new URL(message.href).searchParams.get('start_date').replace(/(....)(..)(..)/, '$1-$2-$3');
        log.collected.push(day);
        const number = { clicks: 1, impressions: 2 };
        return { ok: true, day: collect ? collect(day) : { day, totals: { web: number, ai: number }, rows: [{ url: 'https://example.com/', web: number, ai: number }], capped: false } };
      },
    },
    windows: { create: async () => ({ tabs: [{ id: 7 }] }) },
    alarms: { get: async () => log.alarm || undefined, create: async () => { log.alarm = true; }, clear: async () => { log.alarm = false; } },
  };
  const answer = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetch = async (url, options) => {
    if (url.endsWith('/spreadsheets')) return answer({ spreadsheetId: 'sheet1' });
    if (url.includes('/values/Totals')) return answer({ values: written.map((v) => [v]) });
    const { requests } = JSON.parse(options.body);
    log.batches.push(requests);
    const totals = requests.find((r) => r.appendCells.sheetId === 2);
    if (totals) written.push(totals.appendCells.rows[0].values[1].userEnteredValue.numberValue);
    return answer({});
  };
  const runner = createRunner({ chrome, fetch, now: () => clock, sleep: async () => {} });
  return { runner, log, store, written, setTime: (t) => { clock = at(t); } };
}

const job = { resource: 'sc-domain:example.com', prefix: '', query: '' };
const dayNames = (written) => written.map((v) => schedule.addDays('1899-12-30', v));
const status = (w) => w.store.jobs['|sc-domain:example.com'];

test('scheduling asks for access once, creates a sheet and writes one day', async () => {
  const w = world();
  await w.runner.start(job);
  await w.runner.start(job);
  assert.strictEqual(w.log.interactive, 1);
  assert.strictEqual(w.log.alarm, true);
  await w.runner.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05']);
  assert.strictEqual(status(w).lastDay, '2026-12-05');
  assert.strictEqual(w.log.closed, w.log.opened.length);
});

test('after a pause every missing day is written on its own, none twice', async () => {
  const w = world();
  await w.runner.start(job);
  await w.runner.runDue();
  w.setTime('2026-12-11T13:00:00');
  await Promise.all([w.runner.runDue(), w.runner.runDue()]);
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
  assert.strictEqual(w.log.batches.length, 4, 'one request per day');
  w.store.jobs['|sc-domain:example.com'].lastDay = '2026-12-06'; // stored state lost
  await w.runner.runDue();
  assert.strictEqual(w.written.length, 4);
});

test('data that is not there yet is waited for, not written', async () => {
  const w = world({ collect: (day) => ({ day, totals: { web: null, ai: null }, rows: [], capped: false }) });
  await w.runner.start(job);
  await w.runner.runDue();
  assert.strictEqual(w.written.length, 0);
  assert.strictEqual(status(w).lastDay, null);
  assert.match(status(w).lastRun.message, /Waiting for the data of 2026-12-05/);
});

test('a lost sign-in is logged once a day and does not lose days', async () => {
  const state = { signedOut: true };
  const w = world({ status: state });
  await w.runner.start(job);
  await w.runner.runDue();
  await w.runner.runDue();
  assert.strictEqual(w.log.batches.length, 1, 'one log line');
  assert.match(values(w.log.batches[0][0])[0][4], /signed in/);
  assert.strictEqual(status(w).lastRun.ok, false);
  assert.strictEqual(w.log.closed, w.log.opened.length);
  state.signedOut = false;
  await w.runner.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05']);
});

test('stopping ends the schedule and the alarm', async () => {
  const w = world();
  await w.runner.start(job);
  await w.runner.stop(job);
  assert.strictEqual(await w.runner.status(job), null);
  assert.strictEqual(w.log.alarm, false);
  await w.runner.runDue();
  assert.strictEqual(w.written.length, 0);
});
