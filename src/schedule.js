// Rules of the daily export to Google Sheets: which days are due, what a row holds and
// how it is written. No browser APIs here, so it runs in the service worker and in tests.
(function (root) {
  'use strict';

  const FINAL_AFTER_DAYS = 3;  // newer data can still change
  const RUN_HOUR = 12;         // local time
  const MAX_BACKFILL = 480;    // Search Console keeps about 16 months
  const DAY = 86400000;
  const SHEET_EPOCH = Date.UTC(1899, 11, 30);
  const REPORT_PATH = '/search-console/performance/search-analytics';
  // Parameters of the report address that the export sets itself or ignores.
  const NOT_FILTERS = /^(resource_id|start_date|end_date|num_of_|compare_|breakdown|metrics|time_granularity|last_24_hours)/;

  const TABS = [
    { id: 1, title: 'Pages', columns: ['export_date', 'data_date', 'page', 'web_clicks', 'web_impressions', 'ai_clicks', 'ai_impressions', 'ai_share_clicks', 'ai_share_impressions'] },
    { id: 2, title: 'Totals', columns: ['export_date', 'data_date', 'web_clicks', 'web_impressions', 'ai_clicks', 'ai_impressions', 'ai_share_clicks', 'ai_share_impressions'] },
    { id: 3, title: 'Log', columns: ['time', 'data_date', 'status', 'page_rows', 'message'] },
  ];

  const pad = (n) => String(n).padStart(2, '0');
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const utc = (day) => Date.parse(`${day}T00:00:00Z`);
  const addDays = (day, n) => iso(utc(day) + n * DAY);
  const localDay = (now) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const localTime = (now) => `${localDay(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const age = (day, now) => Math.round((utc(localDay(now)) - utc(day)) / DAY);

  // The newest day to export. It moves on at 12:00 local time.
  const targetDay = (now) => addDays(localDay(now), -(FINAL_AFTER_DAYS + (now.getHours() < RUN_HOUR ? 1 : 0)));

  // Every day since the last written one, oldest first. A new schedule starts with one day.
  function pendingDays(lastDay, now) {
    const target = targetDay(now);
    if (!lastDay) return [target];
    const days = [];
    for (let day = addDays(lastDay, 1); day <= target; day = addDays(day, 1)) days.push(day);
    return days.slice(-MAX_BACKFILL);
  }

  // When the next export happens. The alarm ticks hourly from alarmTime: a day that is
  // already due goes out with the next tick, otherwise with the first one after 12:00.
  function nextExport(job, now, alarmTime) {
    const HOUR = 3600000;
    let tick = alarmTime || now.getTime() + HOUR;
    while (tick < now.getTime()) tick += HOUR;
    if (pendingDays(job.lastDay, now).length) return new Date(tick);
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (now.getHours() < RUN_HOUR ? 0 : 1), RUN_HOUR);
    return new Date(tick + Math.max(0, Math.ceil((noon.getTime() - tick) / HOUR)) * HOUR);
  }

  // For example "next export in around 3 hours". The exact minute is not promised: Chrome
  // decides when the hourly alarm rings.
  function nextLabel(next, now) {
    const hours = Math.round((next.getTime() - now.getTime()) / 3600000);
    if (hours < 1) return 'next export in less than an hour';
    return `next export in around ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }

  // What a schedule remembers of the open report: account, property and filters.
  function jobFromHref(href) {
    const url = new URL(href);
    const prefix = (url.pathname.match(/^\/u\/\d+(?=\/)/) || [''])[0];
    const resource = url.searchParams.get('resource_id');
    return { resource, prefix, query: filterQuery(url.searchParams) };
  }

  // The filters in a fixed order, so that the same set is always recognised.
  function filterQuery(params) {
    const filters = [...new URLSearchParams(params)]
      .filter(([key, value]) => !NOT_FILTERS.test(key) && !(key === 'search_type' && value.toUpperCase() === 'WEB'))
      .sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y));
    return new URLSearchParams(filters).toString();
  }

  // One schedule per Google account, property and set of filters. The account is its
  // permanent ID: the number in the address (/u/1/) changes with the order of sign-ins.
  const jobId = (job) => `${job.account}|${job.resource}|${filterQuery(job.query)}`;

  function reportUrl(job, day) {
    const prefix = /^(\/u\/\d+)?$/.test(job.prefix) ? job.prefix : '';
    const compact = day.replace(/-/g, '');
    const params = new URLSearchParams(job.query);
    params.set('resource_id', job.resource);
    params.set('start_date', compact);
    params.set('end_date', compact);
    return `https://search.google.com${prefix}${REPORT_PATH}?${params}`;
  }

  const siteName = (resource) => resource.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/+$/, '');

  const slug = (value) => value.replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/^-+|-+$/g, '');

  // A short word for each filter: "*/folder-1/" becomes folder-1, "-blog" becomes not-blog.
  function filterLabel(query) {
    return [...new URLSearchParams(query)].map(([key, value]) => {
      if (key === 'search_type') return value === 'WEB-MULTIMODAL' ? 'multimodal' : slug(value);
      if (key !== 'page') return slug(value).toLowerCase();
      const not = value[0] === '-' || value[0] === '_' ? 'not-' : '';
      return not + (slug(value.slice(1).replace(/^https?:\/\/[^/]+/i, '')) || 'home');
    }).join('_').slice(0, 60);
  }

  const PAGE_OPERATORS = { '!': 'is', '*': 'contains', '-': 'does not contain', '~': 'matches regex', _: 'does not match regex' };

  // The filters of a schedule in words, for the list of active exports.
  function describeFilters(query) {
    const words = [...new URLSearchParams(query)].map(([key, value]) => {
      if (key === 'page') return `Page ${PAGE_OPERATORS[value[0]] || '='} ${value.slice(1)}`;
      if (key === 'search_type') return `Search type = ${value === 'WEB-MULTIMODAL' ? 'Web: multimodal' : value}`;
      return `${key[0].toUpperCase()}${key.slice(1)} = ${value.toLowerCase()}`;
    });
    return words.length ? `active filter "${words.join(', ')}"` : 'no active filter';
  }

  // The spreadsheet, opened as the account of the Search Console page that links to it.
  // Without this, Google Docs takes the first signed-in account, whoever that is.
  function sheetUrl(spreadsheetId, reportHref) {
    const number = (new URL(reportHref).pathname.match(/^\/u\/(\d+)\//) || [])[1] || '0';
    return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit?authuser=${number}`;
  }

  // For example example.com_folder-1_organic_genai_gsc_export
  const sheetTitle = (job) => [slug(siteName(job.resource)), filterLabel(job.query || ''), 'organic_genai_gsc_export']
    .filter(Boolean).join('_');

  // ---------- cells ----------

  const text = (v) => (v == null ? {} : { userEnteredValue: { stringValue: String(v) } });
  const number = (v) => (v == null ? {} : { userEnteredValue: { numberValue: v } });
  const formatted = (v, type, pattern) => (v == null ? {}
    : { userEnteredValue: { numberValue: v }, userEnteredFormat: { numberFormat: { type, pattern } } });
  const serial = (day) => (utc(day) - SHEET_EPOCH) / DAY;
  const date = (day) => formatted(serial(day), 'DATE', 'yyyy-mm-dd');
  const share = (part, whole) => formatted(part != null && whole ? part / whole : null, 'PERCENT', '0.00%');

  // web and ai are { clicks, impressions }, or null where the number is unknown.
  const metrics = (web, ai) => [
    number(web && web.clicks), number(web && web.impressions),
    number(ai && ai.clicks), number(ai && ai.impressions),
    share(ai && ai.clicks, web && web.clicks), share(ai && ai.impressions, web && web.impressions),
  ];

  const append = (tab, rows) => ({
    appendCells: { sheetId: tab, rows: rows.map((values) => ({ values })), fields: 'userEnteredValue,userEnteredFormat.numberFormat' },
  });

  const logRow = (now, day, status, rows, message) => [text(localTime(now)), day ? date(day) : {}, text(status), number(rows), text(message)];

  // One day in one request: Search Console data for both tabs and its log line. The
  // request is applied as a whole or not at all, so a day is never written half.
  function dayRequests(collected, now) {
    const stamp = [date(localDay(now)), date(collected.day)];
    const pages = collected.rows.slice()
      .sort((a, b) => ((b.web && b.web.clicks) ?? -1) - ((a.web && a.web.clicks) ?? -1) || a.url.localeCompare(b.url))
      .map((r) => [...stamp, text(r.url), ...metrics(r.web, r.ai)]);
    const totals = [...stamp, ...metrics(collected.totals.web, collected.totals.ai)];
    const note = collected.capped ? 'A list reached 1,000 rows: pages below that are not included.' : '';
    return [
      ...(pages.length ? [append(1, pages)] : []),
      append(2, [totals]),
      append(3, [logRow(now, collected.day, 'ok', pages.length, note)]),
    ];
  }

  const logRequests = (now, day, status, message) => [append(3, [logRow(now, day, status, null, message)])];

  // A new spreadsheet with its three tabs and header rows. The grids are only as wide as
  // needed, because empty cells count towards the limit of a spreadsheet.
  const spreadsheetBody = (job) => ({
    properties: { title: sheetTitle(job) },
    sheets: TABS.map((tab) => ({
      properties: { sheetId: tab.id, title: tab.title, gridProperties: { rowCount: 2, columnCount: tab.columns.length, frozenRowCount: 1 } },
      data: [{ rowData: [{ values: tab.columns.map(text) }] }],
    })),
  });

  const api = {
    FINAL_AFTER_DAYS, TABS, targetDay, pendingDays, addDays, age, localDay, localTime, serial,
    jobFromHref, jobId, reportUrl, sheetUrl, nextExport, nextLabel, siteName, describeFilters, dayRequests, logRequests, spreadsheetBody,
  };
  root.GSCAI = Object.assign(root.GSCAI || {}, { schedule: api });
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
