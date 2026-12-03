const test = require('node:test');
const assert = require('node:assert');
const data = require('../src/data.js');
globalThis.GSCAI = { data };
const pages = require('../src/pages.js');

const view = data.parseView('https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com&page=*abc');
const cell = (entries) => {
  const c = [];
  for (const [index, value] of entries) c[index] = value;
  return c;
};
const row = (url, clicks, impressions) => [[
  cell([[16, true], [40, url]]),
  cell([[1, clicks], [8, 5]]),
  cell([[1, impressions], [8, 6]]),
  cell([[8, 7], [44, 0.5]]),
]];
const response = (rows) => `)]}'\n\n9\n${JSON.stringify([['wrb.fr', 'nDAfwb', JSON.stringify([null, [rows]])]])}\n`;

test('table request: page dimension, one range, same filters, two sources', () => {
  const args = data.buildTableArgs(view, ['20261104', '20261201'], 'ai');
  assert.strictEqual(args[1], 32);
  assert.deepStrictEqual(args[5][0], [3]);
  assert.deepStrictEqual(args[5][2], [['20261104', '20261201']]);
  assert.deepStrictEqual(args[5][3], view.filters);
  assert.strictEqual(args[5].at(-1), 4);
});

test('table parsing', () => {
  assert.deepStrictEqual(data.parseTable(response([row('https://example.com/', 3, 40)])),
    [{ url: 'https://example.com/', clicks: 3, impressions: 40 }]);
  assert.deepStrictEqual(data.parseTable(response(null)), []);
  assert.throws(() => data.parseTable(response([[[[], []]]])), /table format/);
});

test('a missing page is zero in a complete list and unknown in a cut off one', () => {
  const one = (url) => ({ url, clicks: 1, impressions: 2 });
  const full = Array.from({ length: 1000 }, (_, i) => one(`u${i}`));
  const rows = data.joinPages({ web: [one('a')], ai: [one('b')], webThen: full, aiThen: null });
  const a = rows.find((r) => r.url === 'a');
  assert.deepStrictEqual(a.ai, { clicks: 0, impressions: 0 });
  assert.strictEqual(a.webThen, null);
  assert.strictEqual(a.aiThen, null);
});

test('table range keeps to the days with AI data', () => {
  const day = (date, ai) => ({ date, web: { impressions: 1 }, ai: { impressions: ai } });
  const range = data.tableRange([day('2026-05-17', null), day('2026-05-18', 1), day('2026-05-19', 1)]);
  assert.deepStrictEqual(range, { from: '2026-05-18', to: '2026-05-19', days: 2, hasAi: true, complete: false });
  assert.strictEqual(data.tableRange([day('2025-01-01', null)]).hasAi, false);
  assert.strictEqual(data.tableRange([]), null);
});

test('page values, change and sorting', () => {
  const r = { url: 'a', web: { clicks: 10, impressions: 100 }, ai: { clicks: 4, impressions: 20 }, webThen: { clicks: 5, impressions: 100 }, aiThen: null };
  assert.strictEqual(data.pageValue(r, 'now', 'web', 'clicks', 'rest'), 6);
  assert.strictEqual(data.pageValue(r, 'then', 'ai', 'clicks', 'all'), null);
  assert.strictEqual(data.pageChange(10, 5, 1), 1);
  assert.strictEqual(data.pageChange(10, 5, 0.5), 0);
  assert.strictEqual(data.pageChange(10, 0, 1), null);
  const column = { get: (x) => x.n };
  const list = [{ url: 'x', n: 1 }, { url: 'y', n: null }, { url: 'z', n: 3 }];
  assert.deepStrictEqual(pages.sortRows(list, column, false).map((x) => x.url), ['z', 'x', 'y']);
  assert.deepStrictEqual(pages.sortRows(list, column, true).map((x) => x.url), ['x', 'z', 'y']);
  assert.strictEqual(pages.columns({ then: null }, 'all').length, 8);
  assert.strictEqual(pages.columns({ then: {}, daily: true, scale: 1 }, 'all')[3].label, 'Change per day');
  assert.strictEqual(pages.columns({ then: {}, daily: true, scale: 1 }, 'rest')[1].label, 'Change per day');
});

test('rest is unknown when AI exceeds Web, and uses the list over the AI days', () => {
  const over = { web: { clicks: 3 }, ai: { clicks: 5 } };
  assert.strictEqual(data.pageValue(over, 'now', 'web', 'clicks', 'rest'), null);
  const split = { webThen: { clicks: 100 }, webRestThen: { clicks: 10 }, aiThen: { clicks: 4 } };
  assert.strictEqual(data.pageValue(split, 'then', 'web', 'clicks', 'all'), 100);
  assert.strictEqual(data.pageValue(split, 'then', 'web', 'clicks', 'rest'), 6);
});

test('page requests: Web keeps full periods in a date comparison only', () => {
  const day = (date, ai) => ({ date, web: { impressions: 1 }, ai: { impressions: ai } });
  const now = [day('2026-07-01', 1), day('2026-07-02', 1)];
  const earlier = [day('2026-05-17', null), day('2026-05-18', 1)];

  const single = data.pagePlan({ days: earlier, previous: null });
  assert.strictEqual(single.requests.web.range.from, '2026-05-18');
  assert.strictEqual('webRest' in single.requests, false);

  const both = data.pagePlan({ days: now, previous: { days: earlier } });
  assert.strictEqual(both.requests.webThen.range.from, '2026-05-17');
  assert.strictEqual(both.requests.webRestThen.range.from, '2026-05-18');
  assert.strictEqual(both.requests.aiThen.range.from, '2026-05-18');
  assert.strictEqual('webRest' in both.requests, false);
  assert.strictEqual(both.daily, true);
  assert.strictEqual(both.scale, 0.5);

  const columns = pages.columns(both, 'all');
  assert.deepStrictEqual([columns[1].label, columns[3].label], ['Change', 'Change per day']);

  const noAi = data.pagePlan({ days: now, previous: { days: [day('2025-07-01', null)] } });
  assert.strictEqual(noAi.requests.aiThen, null);
  assert.strictEqual(noAi.daily, false);
});

test('columns say "Web minus AI" when they show the estimate', () => {
  const names = (baseline) => pages.columns({ then: null }, baseline).map((c) => c.label);
  assert.deepStrictEqual(names('all').filter((n) => n.startsWith('Web')), ['Web clicks', 'Web impressions', 'Web CTR']);
  assert.deepStrictEqual(names('rest').filter((n) => n.startsWith('Web')),
    ['Web minus AI clicks', 'Web minus AI impressions', 'Web minus AI CTR']);
  const compared = pages.columns({ then: {}, daily: false, scale: 1 }, 'rest').map((c) => c.label);
  assert.ok(compared.includes('Web minus AI clicks') && compared.includes('Web minus AI impressions'));
});
