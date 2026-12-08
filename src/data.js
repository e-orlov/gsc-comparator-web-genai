// Reads Search Console data through the same internal RPC the UI uses.
// The format is undocumented: it was recorded from the live UI on 2026-12-03.
(function (root) {
  'use strict';

  const RPC_ID = 'OLiH4d';           // performance chart
  const REPORT = 27;
  const TABLE_RPC_ID = 'nDAfwb';     // the tables under the chart
  const TABLE_REPORT = 32;
  const PAGE_DIMENSION = 3;
  const ROW_LIMIT = 1000;            // Search Console returns at most this many rows
  const METRIC = { clicks: 5, impressions: 6 };
  const SOURCE = { web: 1, ai: 4 };  // the only difference between the two reports
  const FILTER_DIM = { query: 2, page: 3, country: 4, device: 7 };
  const SEARCH_TYPE = { WEB: 'WEB', 'WEB-MULTIMODAL': 'LENS' };

  class UnsupportedView extends Error {}

  // "!x" is exactly, "*x" contains, "-x" does not contain, "~x" matches regex,
  // "_x" does not match regex.
  function textFilter(dimension, value) {
    const operators = { '!': [1, 0], '*': [2, 0], '-': [2, 1], '~': [3, 0], _: [3, 1] };
    const op = operators[value[0]];
    if (!op) throw new UnsupportedView(`This ${dimension} filter type is not supported yet.`);
    return [FILTER_DIM[dimension], [value.slice(1)], op[0], op[1]];
  }

  // A short name for a page filter, used to tell two sets of URLs apart.
  function filterName(value) {
    const verbs = { '!': 'is', '*': 'contains', '-': 'does not contain', '~': 'matches', _: 'does not match' };
    const text = value.slice(1).replace(/^https?:\/\/[^/]+(?=\/.)/i, '');
    return `Page ${verbs[value[0]]} ${text.length > 40 ? `${text.slice(0, 39)}\u2026` : text}`;
  }

  // Date comparison asks for two ranges at once. "Previous period" and "year over year"
  // repeat the relative range with a marker; custom comparisons send two fixed ranges.
  function comparisonRange(p, current) {
    const keys = [...p.keys()].filter((k) => k.startsWith('compare') && k !== 'compare_page');
    if (!keys.length) return null;
    if (keys.some((k) => !['compare_date', 'compare_start_date', 'compare_end_date'].includes(k))) {
      throw new UnsupportedView('Only date and page comparisons are supported. Turn off the other comparison.');
    }
    const relative = { PREV: 1, YOY: 2 }[p.get('compare_date')];
    if (relative && !p.has('start_date')) {
      const [, , days, months] = current;
      return months ? [null, null, null, months, relative] : [null, null, days, null, relative];
    }
    if (p.has('start_date') && p.has('compare_start_date') && p.has('compare_end_date')) {
      return [p.get('compare_start_date'), p.get('compare_end_date')];
    }
    throw new UnsupportedView('This date comparison is not supported yet.');
  }

  // Turns the report URL into the request parameters.
  function parseView(href) {
    const url = new URL(href);
    const p = url.searchParams;
    const keys = [...p.keys()];

    const resource = p.get('resource_id');
    if (!resource) throw new UnsupportedView('Select a property first.');
    if (p.has('last_24_hours') || p.has('num_of_hours') || p.get('time_granularity') === 'HOUR') {
      throw new UnsupportedView('The 24 hours view is not supported. Pick 7 days or longer.');
    }
    if (p.has('query')) {
      throw new UnsupportedView('The Generative AI report has no query dimension. Remove the query filter.');
    }
    if (keys.some((k) => /appearance/i.test(k) && k !== 'breakdown')) {
      throw new UnsupportedView('The Generative AI report cannot filter by search appearance. Remove that filter.');
    }

    let dates;
    if (p.has('start_date') && p.has('end_date')) {
      dates = [[p.get('start_date'), p.get('end_date')]];
    } else if (p.has('num_of_days')) {
      dates = [[null, null, Number(p.get('num_of_days'))]];
    } else {
      dates = [[null, null, null, Number(p.get('num_of_months') || 3)]];
    }

    const other = comparisonRange(p, dates[0]);
    if (other) dates.push(other);

    const type = (p.get('search_type') || 'WEB').toUpperCase();
    if (!SEARCH_TYPE[type]) {
      throw new UnsupportedView('Generative AI data exists for Web search only. Switch the search type to Web.');
    }

    const filters = [[6, [SEARCH_TYPE[type]]]];
    const comparedPage = p.get('compare_page');
    if (comparedPage != null && (other || !p.get('page') || !comparedPage)) {
      throw new UnsupportedView('This page comparison is not supported yet.');
    }
    if (comparedPage == null) {
      for (const value of p.getAll('page')) filters.push(textFilter('page', value));
    }
    for (const value of p.getAll('country')) {
      if (!/^[a-z]{3}$/i.test(value)) throw new UnsupportedView('This country filter type is not supported yet.');
      filters.push([FILTER_DIM.country, [value.toLowerCase()], 6]);
    }
    for (const value of p.getAll('device')) {
      if (!/^[A-Z]+$/i.test(value)) throw new UnsupportedView('This device filter type is not supported yet.');
      filters.push([FILTER_DIM.device, [value.toUpperCase()], 6]);
    }

    const grouped = ['WEEK', 'MONTH'].includes(p.get('time_granularity'));
    // A page comparison is two requests that differ only in their page filter.
    const pageSets = comparedPage == null ? null : [p.get('page'), comparedPage].map((value) => ({
      name: filterName(value),
      filters: [...filters, textFilter('page', value)],
    }));
    const common = pageSets ? pageSets[0].filters : filters;
    return {
      resource, dates, filters: common, searchType: type, filtered: common.length > 1, grouped, compare: Boolean(other), pageSets,
    };
  }

  function buildArgs(view, source) {
    return [
      view.resource, REPORT, null, null, null,
      [[1], null, view.dates, view.filters, null, null, null, null, null, null, 1, null, null, 2, null, SOURCE[source]],
      null, null, [null, 2],
    ];
  }

  function payload(text, rpcId) {
    for (const line of text.split('\n')) {
      if (!line.startsWith('[[')) continue;
      for (const row of JSON.parse(line)) {
        if (row[0] !== 'wrb.fr' || row[1] !== rpcId) continue;
        if (!row[2]) throw new Error(`Search Console rejected the request (code ${row[5] && row[5][0]}).`);
        return JSON.parse(row[2]);
      }
    }
    throw new Error('Unexpected response from Search Console. Its internal format may have changed.');
  }

  function parseResponse(text, compare) {
    const data = payload(text, RPC_ID);
    // The comparison period arrives in the fifth block, in the same shape as the second.
    return { current: parseSeries(data[1]), previous: compare ? parseSeries(data[4]) : null };
  }

  function buildTableArgs(view, range, source) {
    return [
      view.resource, TABLE_REPORT, null, null, null,
      [[PAGE_DIMENSION], null, [range], view.filters, null, null, null, null, null, null, 1, null, null, 2, null, SOURCE[source]],
    ];
  }

  // A row is a list of cells. The key cell holds the URL at index 40. A metric cell
  // names its metric at index 8 and holds the value at index 1.
  function parseTable(text) {
    const data = payload(text, TABLE_RPC_ID);
    const rows = (data[1] && data[1][0]) || [];
    return rows.map((row) => {
      const [key, ...cells] = row[0];
      const url = key && key[40];
      if (typeof url !== 'string') throw new Error('Unexpected table format from Search Console.');
      const metric = (id) => {
        const cell = cells.find((c) => c && c[8] === id);
        return cell ? Number(cell[1] || 0) : 0;
      };
      return { url, clicks: metric(METRIC.clicks), impressions: metric(METRIC.impressions) };
    });
  }

  function parseSeries(block) {
    const rows = (block && block[0]) || [];
    return rows.map((r) => ({
      date: new Date(r[0]).toISOString().slice(0, 10),
      clicks: r[1] && r[1][0] != null ? Number(r[1][0]) : null,
      impressions: r[1] && r[1][1] != null ? Number(r[1][1]) : null,
    }));
  }

  function ratio(a, b) {
    return a != null && b ? a / b : null;
  }

  // Joins both series by date. Days before the first AI value stay empty, never zero.
  function merge(web, ai) {
    const aiByDate = new Map(ai.map((r) => [r.date, r]));
    const aiDates = ai.filter((r) => r.impressions != null).map((r) => r.date).sort();
    const aiStart = aiDates[0] || null;
    const days = web
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((w) => {
        const a = aiByDate.get(w.date);
        return {
          date: w.date,
          web: { clicks: w.clicks, impressions: w.impressions },
          ai: a ? { clicks: a.clicks, impressions: a.impressions } : { clicks: null, impressions: null },
        };
      });
    return { days, aiStart };
  }

  // metric: clicks | impressions | ctr. baseline: all | rest (Web minus AI).
  function value(day, series, metric, baseline) {
    const pick = (key) => {
      if (series === 'ai') return day.ai[key];
      if (baseline !== 'rest') return day.web[key];
      return day.web[key] == null || day.ai[key] == null ? null : Math.max(0, day.web[key] - day.ai[key]);
    };
    return metric === 'ctr' ? ratio(pick('clicks'), pick('impressions')) : pick(metric);
  }

  // Totals cover only the days that have AI data, so both sides use the same period.
  function totals(days, baseline) {
    const common = days.filter((d) => d.ai.impressions != null && d.web.impressions != null);
    const sum = (series, key) => common.reduce((n, d) => n + (value(d, series, key, baseline) || 0), 0);
    const side = (series) => {
      const clicks = sum(series, 'clicks');
      const impressions = sum(series, 'impressions');
      return { clicks, impressions, ctr: ratio(clicks, impressions) };
    };
    const allWeb = (key) => common.reduce((n, d) => n + (d.web[key] || 0), 0);
    const ai = side('ai');
    return {
      web: side('web'),
      ai,
      share: {
        clicks: ratio(ai.clicks, allWeb('clicks')),
        impressions: ratio(ai.impressions, allWeb('impressions')),
      },
      from: common.length ? common[0].date : null,
      to: common.length ? common[common.length - 1].date : null,
      count: common.length,
    };
  }

  // Puts two lists of days on one date axis. A day missing from a list is null there.
  function alignDays(first, second) {
    const dates = [...new Set([...first, ...second].map((d) => d.date))].sort();
    const pick = (list) => {
      const byDate = new Map(list.map((d) => [d.date, d]));
      return dates.map((date) => byDate.get(date) || null);
    };
    return { dates, first: pick(first), second: pick(second) };
  }

  // Change between two periods for one side of the comparison.
  // "total": no days are missing. "daily": some days have no data, so daily averages
  // are compared. null: one period has no data at all.
  function periodChange(days, earlier, series, baseline) {
    const side = (list) => {
      const needsAi = series === 'ai' || baseline === 'rest';
      const used = list.filter((d) => d.web.impressions != null && (!needsAi || d.ai.impressions != null));
      const sum = (key) => used.reduce((n, d) => n + (value(d, series, key, baseline) || 0), 0);
      const clicks = sum('clicks');
      const impressions = sum('impressions');
      const has = used.length > 0;
      return {
        clicks: has ? clicks : null,
        impressions: has ? impressions : null,
        ctr: ratio(clicks, impressions),
        count: used.length,
        length: list.length,
        from: list.length ? list[0].date : null,
        to: list.length ? list[list.length - 1].date : null,
      };
    };
    const now = side(days);
    const then = side(earlier);
    const complete = (s) => s.count === s.length;
    const mode = !now.count || !then.count ? null : complete(now) && complete(then) ? 'total' : 'daily';
    const relative = (key) => {
      if (!mode || !then[key]) return null;
      const scale = mode === 'daily' ? then.count / now.count : 1;
      return (now[key] / then[key]) * scale - 1;
    };
    return {
      now,
      then,
      mode,
      change: {
        clicks: relative('clicks'),
        impressions: relative('impressions'),
        ctr: mode && now.ctr != null && then.ctr != null ? now.ctr - then.ctr : null, // a difference, not a ratio
      },
    };
  }

  // The dates a table covers: the days of a period that have AI data, so that Web and AI
  // are counted over the same days. Without any AI data it is the whole period.
  function tableRange(days) {
    if (!days.length) return null;
    const covered = days.filter((d) => d.ai.impressions != null);
    const used = covered.length ? covered : days;
    const from = used[0].date;
    const to = used[used.length - 1].date;
    return {
      from,
      to,
      days: days.filter((d) => d.date >= from && d.date <= to).length,
      hasAi: covered.length > 0,
      complete: from === days[0].date && to === days[days.length - 1].date,
    };
  }

  // Which lists to request. On its own, a period is cut to the days with AI data for both
  // sources, so that the AI share is fair. In a date comparison Web keeps the full periods,
  // like the cards and the native report; a second Web list over the AI days serves
  // "Web minus AI".
  function pagePlan(result) {
    const now = tableRange(result.days);
    const then = result.previous ? tableRange(result.previous.days) : null;
    const requests = {};
    const add = (suffix, range, days) => {
      const full = then && !range.complete
        ? { from: days[0].date, to: days[days.length - 1].date } : null;
      requests[`web${suffix}`] = { source: 'web', range: full || range };
      requests[`ai${suffix}`] = range.hasAi ? { source: 'ai', range } : null;
      if (full) requests[`webRest${suffix}`] = { source: 'web', range };
    };
    if (now) add('', now, result.days);
    if (then) add('Then', then, result.previous.days);
    const daily = Boolean(now && then) && !(now.complete && then.complete);
    // scale turns the AI change (and the change of Web minus AI) into one of daily averages.
    return { now, then, daily, scale: daily ? then.days / now.days : 1, requests };
  }

  // Joins the lists by URL. A URL missing from a list counts as zero, unless that list was
  // cut off at the row limit: then its value is unknown (null).
  function joinPages(lists) {
    const names = Object.keys(lists);
    const maps = {};
    const urls = new Set();
    for (const name of names) {
      maps[name] = lists[name] && new Map(lists[name].map((r) => [r.url, r]));
      if (lists[name]) lists[name].forEach((r) => urls.add(r.url));
    }
    return [...urls].map((url) => {
      const row = { url };
      for (const name of names) {
        const list = lists[name];
        if (!list) row[name] = null;
        else row[name] = maps[name].get(url) || (list.length >= ROW_LIMIT ? null : { clicks: 0, impressions: 0 });
      }
      return row;
    });
  }

  // One number of the page table. series: web | ai.
  function pageValue(row, period, series, metric, baseline) {
    const suffix = period === 'then' ? 'Then' : '';
    const ai = row[`ai${suffix}`];
    if (series === 'ai') return ai ? ai[metric] : null;
    if (baseline !== 'rest') return row[`web${suffix}`] ? row[`web${suffix}`][metric] : null;
    // Subtraction needs Web over the same days as AI, which can be a separate list.
    const key = `webRest${suffix}` in row ? `webRest${suffix}` : `web${suffix}`;
    const web = row[key];
    // Search Console sometimes reports more AI than Web for a page. The rest is then unknown.
    return web && ai && web[metric] >= ai[metric] ? web[metric] - ai[metric] : null;
  }

  // Change of a page value. scale turns totals into daily averages when needed.
  function pageChange(now, then, scale) {
    if (now == null || then == null || !then) return null;
    return (now / then) * scale - 1;
  }

  // Session values that Search Console embeds in its own page.
  function pageTokens(doc) {
    const source = [...doc.scripts].map((s) => s.textContent).find((t) => t.includes('WIZ_global_data'));
    const read = (key) => {
      const m = source && source.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`));
      return m ? JSON.parse(m[1]) : null;
    };
    const tokens = { at: read('SNlM0e'), sid: read('FdrFJe'), build: read('cfb2h'), base: read('eptZe') };
    if (!tokens.at || !tokens.base) throw new Error('Could not read the Search Console session. Reload the page.');
    return tokens;
  }

  // The permanent ID of the Google account that this Search Console page belongs to.
  function accountId(doc) {
    const source = [...doc.scripts].map((s) => s.textContent).find((t) => t.includes('WIZ_global_data'));
    const found = source && source.match(/"S06Grb":"(\d+)"/);
    return found ? found[1] : null;
  }

  async function call(rpcId, args) {
    const t = pageTokens(document);
    // The base path must stay on this origin.
    if (!/^\/(?!\/)/.test(t.base)) throw new Error('Unexpected Search Console base path.');
    const query = new URLSearchParams({
      rpcids: rpcId,
      'source-path': location.pathname,
      'f.sid': t.sid || '',
      bl: t.build || '',
      hl: 'en',
      _reqid: String(100000 + Math.floor(Math.random() * 800000)),
      rt: 'c',
    });
    const body = new URLSearchParams({
      'f.req': JSON.stringify([[[rpcId, JSON.stringify(args), null, 'generic']]]),
      at: t.at,
    });
    const response = await fetch(`${location.origin}${t.base}data/batchexecute?${query}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'x-same-domain': '1' },
      body,
    });
    if (!response.ok) throw new Error(`Search Console answered with HTTP ${response.status}. Reload the page.`);
    return response.text();
  }

  async function fetchSeries(view, source) {
    return parseResponse(await call(RPC_ID, buildArgs(view, source)), view.compare);
  }

  async function fetchPages(view, range, source) {
    const dates = [range.from.replace(/-/g, ''), range.to.replace(/-/g, '')];
    return parseTable(await call(TABLE_RPC_ID, buildTableArgs(view, dates, source)));
  }

  // The page table for a result of load(): one period, or two for a date comparison.
  async function loadPages(result) {
    const plan = pagePlan(result);
    const names = Object.keys(plan.requests);
    const answers = await Promise.all(names.map((name) => {
      const request = plan.requests[name];
      return request ? fetchPages(result.view, request.range, request.source) : Promise.resolve(null);
    }));
    const lists = Object.fromEntries(names.map((name, i) => [name, answers[i]]));
    return {
      ...plan,
      capped: answers.some((l) => l && l.length >= ROW_LIMIT),
      rows: joinPages(lists),
    };
  }

  async function loadSets(view) {
    const sets = await Promise.all(view.pageSets.map(async (set) => {
      const own = { ...view, filters: set.filters };
      const [web, ai] = await Promise.all([fetchSeries(own, 'web'), fetchSeries(own, 'ai')]);
      return { ...set, ...merge(web.current, ai.current) };
    }));
    return { view, days: sets[0].days, aiStart: sets[0].aiStart, previous: null, sets };
  }

  // The page table of one set of a page comparison.
  function loadSetPages(result, index) {
    const set = result.sets[index];
    return loadPages({ view: { ...result.view, filters: set.filters }, days: set.days, previous: null });
  }

  async function load(href) {
    const view = parseView(href);
    if (view.pageSets) return loadSets(view);
    const [web, ai] = await Promise.all([fetchSeries(view, 'web'), fetchSeries(view, 'ai')]);
    return {
      view,
      ...merge(web.current, ai.current),
      previous: view.compare ? merge(web.previous, ai.previous) : null,
    };
  }

  // One day for the scheduled export: the totals and the page lists of both reports.
  async function loadDay(href) {
    const view = parseView(href);
    const [from] = view.dates[0];
    const day = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const range = { from: day, to: day };
    const [web, ai, webPages, aiPages] = await Promise.all([
      fetchSeries(view, 'web'), fetchSeries(view, 'ai'), fetchPages(view, range, 'web'), fetchPages(view, range, 'ai'),
    ]);
    return dayData(day, web.current, ai.current, webPages, aiPages);
  }

  // A report without a value for the day has no numbers at all: unknown, not zero.
  function dayData(day, web, ai, webPages, aiPages) {
    const total = (series) => {
      const row = series.find((r) => r.date === day && r.impressions != null);
      return row ? { clicks: row.clicks || 0, impressions: row.impressions } : null;
    };
    const totals = { web: total(web), ai: total(ai) };
    const rows = joinPages({ web: webPages, ai: aiPages }).map((r) => ({
      url: r.url,
      web: totals.web ? r.web : null,
      ai: totals.ai ? r.ai : null,
    }));
    return { day, totals, rows, capped: webPages.length >= ROW_LIMIT || aiPages.length >= ROW_LIMIT };
  }

  const api = {
    loadDay, dayData, accountId,
    UnsupportedView, parseView, buildArgs, parseResponse, merge, value, totals, periodChange, load,
    buildTableArgs, parseTable, tableRange, pagePlan, joinPages, alignDays, loadSetPages, pageValue, pageChange, loadPages,
  };
  root.GSCAI = Object.assign(root.GSCAI || {}, { data: api });
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
