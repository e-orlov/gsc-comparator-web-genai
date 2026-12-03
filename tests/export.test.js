const test = require('node:test');
const assert = require('node:assert');
const data = require('../src/data.js');
globalThis.GSCAI = { data };
const csv = require('../src/export.js');

const now = { from: '2026-11-04', to: '2026-12-01' };
const row = (url, clicks, ai) => ({ url, web: { clicks, impressions: clicks * 10 }, ai: ai == null ? null : { clicks: ai, impressions: ai * 20 } });

test('one period: all rows, sorted by Web clicks, unknown values stay empty', () => {
  const table = { now, then: null, rows: [row('https://example.com/b', 10, null), row('https://example.com/a,x', 40, 4)] };
  const lines = csv.toCsv([{ set: null, table }]).trimEnd().split('\r\n');
  const d = '(2026-11-04 to 2026-12-01)';
  assert.strictEqual(lines[0], ['Page', `Web clicks ${d}`, `AI clicks ${d}`, `AI share of Web clicks ${d}`,
    `Web impressions ${d}`, `AI impressions ${d}`, `AI share of Web impressions ${d}`, `Web CTR ${d}`, `AI CTR ${d}`].join(','));
  assert.strictEqual(lines[1], '"https://example.com/a,x",40,4,10.00%,400,80,20.00%,10.00%,5.00%');
  assert.strictEqual(lines[2], 'https://example.com/b,10,,,100,,,10.00%,');
});

test('date comparison: both periods and the change, AI per day when data is missing', () => {
  const table = {
    now, then: { from: '2026-05-18', to: '2026-06-01' }, daily: true, scale: 0.5,
    requests: { web: { range: now }, webThen: { range: { from: '2026-05-04', to: '2026-06-01' } } },
    rows: [{ url: 'https://example.com/', web: { clicks: 90, impressions: 900 }, webThen: { clicks: 100, impressions: 900 },
      ai: { clicks: 40, impressions: 400 }, aiThen: { clicks: 20, impressions: 400 } }],
  };
  const [head, line] = csv.toCsv([{ set: null, table }]).trimEnd().split('\r\n').map((l) => l.split(','));
  const value = (name) => line[head.indexOf(name)];
  assert.strictEqual(value('Web clicks change'), '-10.00%');
  assert.strictEqual(value('Web clicks before (2026-05-04 to 2026-06-01)'), '100');
  assert.strictEqual(value('AI clicks (2026-11-04 to 2026-12-01)'), '40');
  assert.strictEqual(value('AI clicks before (2026-05-18 to 2026-06-01)'), '20');
  assert.strictEqual(value('AI clicks change per day'), '0.00%');
});

test('two sets of URLs get a Set column and one file', () => {
  const part = (set, url) => ({ set, table: { now, then: null, rows: [row(url, 1, 1)] } });
  const parts = [part('Page contains a', 'https://example.com/a'), part('Page contains b', 'https://example.com/b')];
  const lines = csv.toCsv(parts).trimEnd().split('\r\n');
  assert.ok(lines[0].startsWith('Set,Page,'));
  assert.ok(lines[2].startsWith('Page contains b,https://example.com/b,'));
  assert.strictEqual(csv.fileName('sc-domain:example.com', parts), 'example.com-Web-vs-AI-Pages-two-sets-2026-11-04_2026-12-01.csv');
  assert.strictEqual(csv.fileName('https://www.example.com/', [parts[0]]), 'www.example.com-Web-vs-AI-Pages-2026-11-04_2026-12-01.csv');
});

test('text that looks like a formula is neutralised', () => {
  const table = { now, then: null, rows: [row('=HYPERLINK("x")', 1, 1)] };
  assert.ok(csv.toCsv([{ set: null, table }]).includes('\'=HYPERLINK(%22x%22),'));
  const sets = [{ set: '=a,"b"', table: { ...table, rows: [row('https://example.com/', 1, 1)] } }];
  assert.ok(csv.toCsv(sets).includes('"\'=a,""b"""'));
});

// The pairs were taken from the data Search Console sends and its own CSV export.
test('URLs are written like in the native Search Console export', () => {
  const base = 'https://example.com/';
  assert.strictEqual(csv.exportUrl(`${base}grunds%C3%A4tze/`), `${base}grundsätze/`);
  assert.strictEqual(csv.exportUrl(`${base}%C3%84rzt_unfa%CC%88hig.pdf`), `${base}Ärzt_unfähig.pdf`);
  assert.strictEqual(csv.exportUrl(`${base}suche/?q={q}`), `${base}suche/?q=%7Bq%7D`);
  assert.strictEqual(csv.exportUrl(`${base}a%20b%2Fc%3F`), `${base}a%20b%2Fc%3F`); // encoded ASCII stays
  assert.strictEqual(csv.exportUrl(`${base}f%FCr`), `${base}f%FCr`); // not UTF-8
  const table = { now: { from: 'a', to: 'b' }, then: null, rows: [{ url: `${base}f%C3%BCr`, web: null, ai: null }] };
  assert.ok(csv.toCsv([{ set: null, table }]).includes(`${base}für,`));
});

test('in a date comparison the file name shows the full periods of the Web columns', () => {
  const days = (dates, ai) => dates.map((date) => ({ date, web: { impressions: 1 }, ai: { impressions: ai(date) } }));
  const table = data.pagePlan({
    days: days(['2026-06-02', '2026-12-01'], () => 1),
    previous: { days: days(['2025-12-02', '2026-05-18', '2026-06-01'], (d) => (d < '2026-05-18' ? null : 1)) },
  });
  assert.strictEqual(table.then.from, '2026-05-18'); // AI starts later than the period
  assert.strictEqual(csv.fileName('sc-domain:example.com', [{ set: null, table }]),
    'example.com-Web-vs-AI-Pages-2026-06-02_2026-12-01-vs-2025-12-02_2026-06-01.csv');
});

test('headers say when a period has no AI data, and list both dates when two sets differ', () => {
  const noAi = { from: '2025-11-04', to: '2025-12-01', hasAi: false };
  const compare = { now, then: noAi, requests: { web: { range: now }, webThen: { range: noAi } }, rows: [row('https://example.com/', 1, 1)] };
  const head = csv.toCsv([{ set: null, table: compare }]).split('\r\n')[0];
  assert.ok(head.includes('Web clicks before (2025-11-04 to 2025-12-01)'));
  assert.ok(head.includes('AI clicks before (no data)'));

  const set = (name, from) => ({ set: name, table: { now: { from, to: '2026-12-01' }, then: null, rows: [] } });
  const two = csv.toCsv([set('a', '2026-11-04'), set('b', '2026-11-06')]).split('\r\n')[0];
  assert.ok(two.includes('AI clicks (2026-11-04 to 2026-12-01 / 2026-11-06 to 2026-12-01)'));
});
