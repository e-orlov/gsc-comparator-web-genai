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

test('the list says when the next export happens', () => {
  const alarm = at('2026-12-08T10:07:00').getTime();
  const label = (lastDay, time) => schedule.nextLabel(schedule.nextExport({ lastDay }, at(time), alarm), at(time));
  assert.strictEqual(label('2026-12-04', '2026-12-08T09:30:00'), 'next export in around 3 hours', 'first tick after noon');
  assert.strictEqual(label('2026-12-05', '2026-12-08T14:00:00'), 'next export in around 22 hours');
  assert.strictEqual(label('2026-12-01', '2026-12-08T14:30:00'), 'next export in around 1 hour', 'days still due: the next tick');
  assert.strictEqual(label('2026-12-01', '2026-12-08T14:50:00'), 'next export in less than an hour');
});

test('a schedule keeps account, property and filters, not dates or view settings', () => {
  const job = schedule.jobFromHref('https://search.google.com/u/1/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com&num_of_months=6&compare_date=PREV&breakdown=page&page=*rental&country=deu&search_type=WEB-MULTIMODAL');
  assert.strictEqual(job.prefix, '/u/1');
  assert.strictEqual(job.resource, 'sc-domain:example.com');
  assert.strictEqual(job.query, 'country=deu&page=*rental&search_type=WEB-MULTIMODAL');
  const url = new URL(schedule.reportUrl(job, '2026-12-05'));
  assert.strictEqual(url.origin + url.pathname, 'https://search.google.com/u/1/search-console/performance/search-analytics');
  const view = data.parseView(url.href);
  assert.deepStrictEqual(view.dates, [['20261205', '20261205']]);
  assert.strictEqual(view.compare, false);
  assert.strictEqual(view.filters.length, 3);
});

test('the spreadsheet is named after the property', () => {
  const title = (resource, query = '') => schedule.spreadsheetBody({ resource, query }).properties.title;
  assert.strictEqual(title('sc-domain:example.com'), 'example.com_organic_genai_gsc_export');
  assert.strictEqual(title('https://www.example.com/'), 'www.example.com_organic_genai_gsc_export');
  assert.strictEqual(title('https://www.example.com/blog/'), 'www.example.com-blog_organic_genai_gsc_export');
  assert.strictEqual(title('sc-domain:example.com', 'page=*/folder-1/'), 'example.com_folder-1_organic_genai_gsc_export');
  assert.strictEqual(title('sc-domain:example.com', 'page=-https://www.example.com/blog/&country=deu'),
    'example.com_not-blog_deu_organic_genai_gsc_export');
});

test('each set of filters is a schedule of its own, whatever the order', () => {
  const id = (query) => schedule.jobId(schedule.jobFromHref(
    `https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com${query}`));
  assert.notStrictEqual(id('&page=*%2Ffolder-1%2F'), id('&page=*%2Ffolder-2%2F'));
  assert.notStrictEqual(id('&page=*%2Ffolder-1%2F'), id(''));
  assert.strictEqual(id('&page=*a&country=deu&num_of_days=7'), id('&country=deu&search_type=WEB&page=*a'));
});

test('filters are described in words', () => {
  assert.strictEqual(schedule.describeFilters(''), 'no active filter');
  assert.strictEqual(schedule.describeFilters('page=*/kontakt/'), 'active filter "Page contains /kontakt/"');
  assert.strictEqual(schedule.describeFilters('country=deu&device=MOBILE&page=-blog&search_type=WEB-MULTIMODAL'),
    'active filter "Country = deu, Device = mobile, Page does not contain blog, Search type = Web: multimodal"');
});

test('the sheet opens as the account of the page that links to it', () => {
  const report = 'search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com';
  assert.strictEqual(schedule.sheetUrl('abc', `https://search.google.com/u/1/${report}`),
    'https://docs.google.com/spreadsheets/d/abc/edit?authuser=1');
  assert.strictEqual(schedule.sheetUrl('abc', `https://search.google.com/${report}`),
    'https://docs.google.com/spreadsheets/d/abc/edit?authuser=0');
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

// accounts: which Google account each address number leads to today. owners: who may
// open the property.
function world({ time = '2026-12-08T13:00:00', collect, status = {}, accounts = { '': '111' }, owners = ['111'] } = {}) {
  let opened = '';
  const log = { batches: [], opened: [], closed: 0, collected: [], auth: [], interactive: 0, alarm: false };
  const sheets = {};
  const written = [];
  const store = {};
  let clock = at(time);
  const chrome = {
    storage: { local: { get: async () => structuredClone(store), set: async (v) => Object.assign(store, structuredClone(v)) } },
    runtime: { getPlatformInfo: async () => ({}) },
    identity: {
      getRedirectURL: () => 'https://id.chromiumapp.org/',
      launchWebAuthFlow: async ({ url, interactive }) => {
        const asked = new URL(url).searchParams;
        if (status.signedOut) throw new Error('interaction_required');
        if (!interactive && !status.consented) throw new Error('consent_required');
        if (interactive) { log.interactive++; status.consented = true; }
        log.auth.push(asked);
        const scope = status.unticked ? 'openid' : asked.get('scope');
        return `https://id.chromiumapp.org/#access_token=${status.grants || asked.get('login_hint')}&expires_in=3600&scope=${encodeURIComponent(scope)}`;
      },
    },
    tabs: {
      create: async ({ url }) => { log.opened.push(url); opened = url; return { id: 7 }; },
      update: async () => {},
      remove: async () => { log.closed++; },
      sendMessage: async (id, message) => {
        if (message.type === 'gscai-ping') {
          if (status.signedOut) return undefined;
          const prefix = (new URL(opened).pathname.match(/^\/u\/\d+/) || [''])[0];
          const account = accounts[prefix] || accounts['']; // an unused number leads to the first
          return { ok: true, account, report: owners.includes(account) };
        }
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
    const bearer = options.headers.authorization.slice('Bearer '.length);
    if (url.includes('/userinfo')) return answer({ sub: bearer });
    if (url.endsWith('/spreadsheets')) {
      const spreadsheetId = `sheet${Object.keys(sheets).length + 1}`;
      sheets[spreadsheetId] = spreadsheetId === 'sheet1' ? written : [];
      return answer({ spreadsheetId });
    }
    const days = sheets[url.match(/sheet\d+/)[0]];
    if (url.includes('/values/Totals')) return answer({ values: days.map((v) => [v]) });
    const { requests } = JSON.parse(options.body);
    log.batches.push(requests);
    const totals = requests.find((r) => r.appendCells.sheetId === 2);
    if (totals) days.push(totals.appendCells.rows[0].values[1].userEnteredValue.numberValue);
    return answer({});
  };
  const make = () => createRunner({ chrome, fetch, now: () => clock, sleep: async () => {} });
  const runner = make();
  return { make, runner, log, store, sheets, written, setTime: (t) => { clock = at(t); } };
}

const createRunnerAgain = (w) => w.make();

const job = { account: '111', resource: 'sc-domain:example.com', prefix: '', query: '' };
const dayNames = (written) => written.map((v) => schedule.addDays('1899-12-30', v));
const status = (w) => w.store.jobs['111|sc-domain:example.com|'];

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
  w.store.jobs['111|sc-domain:example.com|'].lastDay = '2026-12-06'; // stored state lost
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
  state.signedOut = false;
  await w.runner.start(job);
  state.signedOut = true;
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

test('folders are exported side by side, each into its own spreadsheet', async () => {
  const w = world();
  const first = { ...job, query: 'page=*folder-1' };
  const second = { ...job, query: 'page=*folder-2' };
  await w.runner.start(first);
  const run = w.runner.runDue();
  await w.runner.start(second); // created while the first one is running
  await run;
  await w.runner.runDue();
  assert.deepStrictEqual(Object.keys(w.sheets), ['sheet1', 'sheet2']);
  assert.deepStrictEqual(Object.values(w.sheets).map(dayNames), [['2026-12-05'], ['2026-12-05']]);
  assert.ok(w.log.opened.some((url) => url.includes('page=*folder-2')));
  await w.runner.stop(first);
  assert.strictEqual(await w.runner.status(first), null);
  assert.strictEqual((await w.runner.status(second)).spreadsheetId, 'sheet2');
  assert.deepStrictEqual((await w.runner.list(job)).map((j) => j.query), ['page=*folder-2']);
  assert.deepStrictEqual(await w.runner.list({ ...job, resource: 'sc-domain:other.example' }), []);
  assert.strictEqual(w.log.alarm, true);
});

test('an export is listed only for the account that created it', async () => {
  const w = world();
  await w.runner.start(job);
  assert.strictEqual((await w.runner.list(job)).length, 1);
  assert.deepStrictEqual(await w.runner.list({ ...job, account: '222' }), []);
  assert.deepStrictEqual(await w.runner.list({ ...job, account: null }), []);
});

test('after signing in again in another order the export finds its account', async () => {
  const accounts = { '': '111' };
  const w = world({ accounts });
  await w.runner.start(job);
  await w.runner.runDue();
  Object.assign(accounts, { '': '999', '/u/1': '222', '/u/2': '111' }); // other accounts come first now
  w.setTime('2026-12-09T13:00:00');
  await w.runner.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05', '2026-12-06']);
  assert.strictEqual((await w.runner.status(job)).prefix, '/u/2');
  assert.strictEqual(w.log.closed, w.log.opened.length, 'every tab that was tried is closed');
});

test('another account with access to the property is never used instead', async () => {
  const w = world({ accounts: { '': '222' }, owners: ['111', '222'] });
  await w.runner.start(job);
  await w.runner.runDue();
  assert.strictEqual(w.written.length, 0);
  assert.match((await w.runner.status(job)).lastRun.message, /not signed in/);
  assert.ok(w.log.opened.length <= 4, 'it stops looking once the numbers run out');
  assert.strictEqual(w.log.closed, w.log.opened.length);
});

test('an account that lost access to the property is reported', async () => {
  const w = world({ owners: [] });
  await w.runner.start(job);
  await w.runner.runDue();
  assert.match((await w.runner.status(job)).lastRun.message, /can no longer open/);
});

test('access comes from the web sign-in of the Search Console account', async () => {
  const w = world();
  await w.runner.start(job);
  await w.runner.runDue();
  const asked = w.log.auth[0];
  assert.strictEqual(asked.get('login_hint'), '111');
  assert.strictEqual(asked.get('client_id').endsWith('.apps.googleusercontent.com'), true);
  assert.strictEqual(asked.get('scope'), 'https://www.googleapis.com/auth/drive.file openid');
  assert.strictEqual(w.log.interactive, 1, 'one window, at the first schedule');
});

test('a token of another account is not used', async () => {
  const w = world({ status: { grants: '222' } });
  await assert.rejects(w.runner.start(job), /another Google account/);
  assert.deepStrictEqual(Object.keys(w.sheets), []);
  assert.strictEqual(await w.runner.status(job), null);
});

test('signed out: nothing can be written, the gap is logged once signed in again', async () => {
  const state = {};
  const w = world({ status: state });
  await w.runner.start(job);
  await w.runner.runDue();
  state.signedOut = true;
  w.setTime('2026-12-09T13:00:00');
  const later = createRunnerAgain(w);
  await later.runDue();
  assert.strictEqual(w.written.length, 1);
  assert.strictEqual(status(w).lastRun.ok, false);
  state.signedOut = false;
  w.setTime('2026-12-09T14:00:00');
  await later.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05', '2026-12-06']);
  const log = w.log.batches.at(-1).filter((r) => r.appendCells.sheetId === 3).flatMap(values);
  assert.deepStrictEqual(log.map((row) => [row[0], row[2]]), [['2026-12-09 13:00', 'failed'], ['2026-12-09 14:00', 'ok']]);
  assert.strictEqual(status(w).unlogged, null);
});

test('an export without consent asks for it on request and then catches up', async () => {
  const state = {};
  const w = world({ status: state });
  await w.runner.start(job);
  state.consented = false; // for instance a new OAuth client, or access removed in the account
  const worker = w.make();
  await worker.runDue();
  assert.strictEqual(w.written.length, 0);
  assert.strictEqual(status(w).lastRun.needsAccess, true);
  assert.strictEqual(w.log.interactive, 1, 'no window without a click');
  await worker.allow(job);
  assert.strictEqual(w.log.interactive, 2);
  await worker.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05']);
});

test('a leftover without an account never replaces the schedule of the account', async () => {
  const w = world();
  await w.runner.start(job);
  const mine = status(w).spreadsheetId;
  const { account, ...leftover } = status(w);
  w.store.jobs['old key'] = { ...leftover, prefix: job.prefix, spreadsheetId: 'old-sheet' };
  const listed = await w.runner.list(job);
  assert.deepStrictEqual(listed.map((one) => one.spreadsheetId), [mine]);
  await w.runner.runDue();
  assert.deepStrictEqual(Object.values(w.store.jobs).map((one) => one.spreadsheetId), [mine]);
});

test('a sign-in without the box for Drive files is not accepted', async () => {
  const state = { unticked: true };
  const w = world({ status: state });
  await assert.rejects(w.runner.start(job), /Drive files was not granted/);
  assert.strictEqual(await w.runner.status(job), null);
  state.unticked = false;
  await w.runner.start(job);
  state.unticked = true;
  const worker = w.make();
  await worker.runDue();
  assert.strictEqual(status(w).lastRun.needsAccess, true, 'offers to ask again');
  await assert.rejects(worker.allow(job), /Drive files was not granted/);
  assert.strictEqual(w.log.auth.at(-1).get('prompt'), 'consent');
  state.unticked = false;
  await worker.allow(job);
  await worker.runDue();
  assert.deepStrictEqual(dayNames(w.written), ['2026-12-05']);
});

test('access that is already there is noticed without a window', async () => {
  const w = world();
  assert.strictEqual(await w.runner.hasAccess('111'), false);
  assert.strictEqual(w.log.interactive, 0);
  await w.runner.start(job);
  assert.strictEqual(await w.make().hasAccess('111'), true);
  assert.strictEqual(w.log.interactive, 1);
});

test('the picture in the consent dialog is shipped and may be loaded by Search Console', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const shared = manifest.web_accessible_resources.flatMap((entry) => entry.resources);
  assert.ok(shared.includes('images/consent-checkbox.png'));
  assert.ok(fs.existsSync(path.join(root, 'images/consent-checkbox.png')));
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
