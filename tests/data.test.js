const test = require('node:test');
const assert = require('node:assert');
const data = require('../src/data.js');

const base = 'https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com';

// The expected parameters were recorded from the Search Console UI.
test('date ranges', () => {
  assert.deepStrictEqual(data.parseView(base).dates, [[null, null, null, 3]]);
  assert.deepStrictEqual(data.parseView(`${base}&num_of_days=7`).dates, [[null, null, 7]]);
  assert.deepStrictEqual(data.parseView(`${base}&num_of_months=16`).dates, [[null, null, null, 16]]);
  assert.deepStrictEqual(data.parseView(`${base}&start_date=20261101&end_date=20261107`).dates, [['20261101', '20261107']]);
});

test('weekly and monthly views are flagged, because the panel stays daily', () => {
  assert.strictEqual(data.parseView(base).grouped, false);
  assert.strictEqual(data.parseView(`${base}&time_granularity=WEEK`).grouped, true);
  assert.strictEqual(data.parseView(`${base}&time_granularity=MONTH`).grouped, true);
});

test('filters and search type', () => {
  const view = data.parseView(`${base}&page=*abc&country=deu&device=MOBILE`);
  assert.deepStrictEqual(view.filters, [[6, ['WEB']], [3, ['abc'], 2, 0], [4, ['deu'], 6], [7, ['MOBILE'], 6]]);
  assert.deepStrictEqual(data.parseView(`${base}&page=!https%3A%2F%2Fexample.com%2F`).filters[1], [3, ['https://example.com/'], 1, 0]);
  assert.deepStrictEqual(data.parseView(`${base}&page=-abc`).filters[1], [3, ['abc'], 2, 1]);
  assert.deepStrictEqual(data.parseView(`${base}&page=~a%7Cb`).filters[1], [3, ['a|b'], 3, 0]);
  assert.deepStrictEqual(data.parseView(`${base}&page=_a%7Cb`).filters[1], [3, ['a|b'], 3, 1]); // does not match regex
  assert.deepStrictEqual(data.parseView(`${base}&search_type=WEB-MULTIMODAL`).filters, [[6, ['LENS']]]);
});

test('views that cannot be compared are refused', () => {
  for (const extra of ['&query=*abc', '&search_type=IMAGE', '&last_24_hours=true', '&compare_page=*x', '&page=*a&compare_page=*b&compare_date=PREV', '&compare_country=deu', '&compare_date=OTHER', '&page=%5Eabc', '&search_appearance=X']) {
    assert.throws(() => data.parseView(base + extra), data.UnsupportedView, extra);
  }
});

test('the two requests differ only in the data source', () => {
  const view = data.parseView(base);
  const web = data.buildArgs(view, 'web');
  const ai = data.buildArgs(view, 'ai');
  assert.strictEqual(web[5].at(-1), 1);
  assert.strictEqual(ai[5].at(-1), 4);
  web[5][web[5].length - 1] = 4;
  assert.deepStrictEqual(web, ai);
});

test('response parsing', () => {
  const payload = [null, [[[1796126400000, [1928, 91762, 0.021]]], [null, [1928, 91762, 0.021]]]];
  const text = `)]}'\n\n99\n${JSON.stringify([['wrb.fr', 'OLiH4d', JSON.stringify(payload)]])}\n`;
  assert.deepStrictEqual(data.parseResponse(text).current, [{ date: '2026-12-01', clicks: 1928, impressions: 91762 }]);
  assert.strictEqual(data.parseResponse(text).previous, null);
  // The comparison period is in the fifth block; it has no rows when there is no data.
  const two = [null, payload[1], 1, [0], [null, [null, [0, 0, 'NaN']]]];
  const empty = `)]}'\n\n99\n${JSON.stringify([['wrb.fr', 'OLiH4d', JSON.stringify(two)]])}\n`;
  assert.deepStrictEqual(data.parseResponse(empty, true).previous, []);
  const rejected = JSON.stringify([['wrb.fr', 'OLiH4d', null, null, null, [13]]]);
  assert.throws(() => data.parseResponse(rejected), /code 13/);
});

test('totals use only days with AI data', () => {
  const web = [
    { date: '2026-05-17', clicks: 1000, impressions: 10000 },
    { date: '2026-05-18', clicks: 100, impressions: 1000 },
    { date: '2026-05-19', clicks: 200, impressions: 3000 },
  ];
  const ai = [
    { date: '2026-05-18', clicks: 20, impressions: 200 },
    { date: '2026-05-19', clicks: 40, impressions: 800 },
  ];
  const { days, aiStart } = data.merge(web, ai);
  assert.strictEqual(aiStart, '2026-05-18');
  assert.strictEqual(data.value(days[0], 'ai', 'clicks', 'all'), null);
  assert.strictEqual(data.value(days[0], 'web', 'clicks', 'rest'), null);
  const all = data.totals(days, 'all');
  assert.deepStrictEqual(all.web, { clicks: 300, impressions: 4000, ctr: 0.075 });
  assert.deepStrictEqual(all.ai, { clicks: 60, impressions: 1000, ctr: 0.06 });
  assert.strictEqual(all.share.clicks, 0.2);
  const rest = data.totals(days, 'rest');
  assert.deepStrictEqual(rest.web, { clicks: 240, impressions: 3000, ctr: 0.08 });
  assert.strictEqual(rest.share.clicks, 0.2);
});

// The expected ranges were recorded from the Search Console date comparison.
test('date comparisons ask for two ranges', () => {
  const dates = (extra) => data.parseView(base + extra).dates;
  assert.deepStrictEqual(dates('&num_of_days=28&compare_date=PREV'), [[null, null, 28], [null, null, 28, null, 1]]);
  assert.deepStrictEqual(dates('&num_of_days=28&compare_date=YOY'), [[null, null, 28], [null, null, 28, null, 2]]);
  assert.deepStrictEqual(dates('&compare_date=PREV'), [[null, null, null, 3], [null, null, null, 3, 1]]);
  assert.deepStrictEqual(
    dates('&start_date=20261104&end_date=20261201&compare_start_date=20251104&compare_end_date=20251201'),
    [['20261104', '20261201'], ['20251104', '20251201']]);
  assert.strictEqual(data.parseView(`${base}&compare_date=PREV`).compare, true);
  assert.strictEqual(data.parseView(base).compare, false);
});

test('period change: complete, partial and missing AI data', () => {
  const period = (rows) => data.merge(
    rows.map(([date, web]) => ({ date, clicks: web, impressions: web * 10 })),
    rows.filter((r) => r[2] != null).map(([date, , ai]) => ({ date, clicks: ai, impressions: ai * 20 }))).days;
  const now = period([['2026-07-01', 100, 20], ['2026-07-02', 100, 20]]);

  const full = data.periodChange(now, period([['2026-06-01', 80, 10], ['2026-06-02', 80, 10]]), 'ai', 'all');
  assert.strictEqual(full.mode, 'total');
  assert.strictEqual(full.change.clicks, 1);

  const earlier = period([['2026-05-17', 50, null], ['2026-05-18', 50, 10]]);
  const partial = data.periodChange(now, earlier, 'ai', 'all');
  assert.strictEqual(partial.mode, 'daily');
  assert.strictEqual(partial.change.clicks, 1); // 20 a day against 10 a day, not 40 against 10
  const web = data.periodChange(now, earlier, 'web', 'all');
  assert.strictEqual(web.mode, 'total');
  assert.strictEqual(web.change.clicks, 1);

  const none = data.periodChange(now, period([['2025-07-01', 50, null]]), 'ai', 'all');
  assert.strictEqual(none.mode, null);
  assert.strictEqual(none.then.clicks, null);
  assert.strictEqual(none.change.clicks, null);
});

test('a page comparison becomes two filter sets over the same dates', () => {
  const view = data.parseView(`${base}&num_of_days=28&country=deu&page=*miet&compare_page=!https%3A%2F%2Fexample.com%2Fkontakt%2F`);
  assert.strictEqual(view.compare, false);
  assert.deepStrictEqual(view.dates, [[null, null, 28]]);
  assert.deepStrictEqual(view.pageSets.map((s) => s.name), ['Page contains miet', 'Page is /kontakt/']);
  assert.deepStrictEqual(view.pageSets[0].filters, [[6, ['WEB']], [4, ['deu'], 6], [3, ['miet'], 2, 0]]);
  assert.deepStrictEqual(view.pageSets[1].filters, [[6, ['WEB']], [4, ['deu'], 6], [3, ['https://example.com/kontakt/'], 1, 0]]);
  assert.strictEqual(data.parseView(base).pageSets, null);
});

test('two sets share one date axis', () => {
  const day = (date) => ({ date });
  const axis = data.alignDays([day('2026-07-01'), day('2026-07-03')], [day('2026-07-02'), day('2026-07-03')]);
  assert.deepStrictEqual(axis.dates, ['2026-07-01', '2026-07-02', '2026-07-03']);
  assert.deepStrictEqual(axis.first.map((d) => d && d.date), ['2026-07-01', null, '2026-07-03']);
  assert.deepStrictEqual(axis.second.map((d) => d && d.date), [null, '2026-07-02', '2026-07-03']);
});
