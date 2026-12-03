// CSV export of the page table. Always the full lists: the URL search box, the sort order,
// the pager and the "Web minus AI" switch of the panel do not change the file.
(function (root) {
  'use strict';

  const { data } = root.GSCAI;
  const METRICS = ['clicks', 'impressions'];
  const NAMES = { web: 'Web', ai: 'AI' };

  const percent = (v) => (v == null ? '' : `${(v * 100).toFixed(2)}%`);
  const divide = (a, b) => (a != null && b ? a / b : null);
  const get = (row, series, metric, period) => data.pageValue(row, period, series, metric, 'all');

  // A column is [title, dates, value]. dates names the range from periods() that goes into
  // the header, or is null for a column that is not tied to one range.

  // One period: the columns of the table on screen.
  const single = () => [
    ...METRICS.flatMap((m) => [
      [`Web ${m}`, 'web', (r) => get(r, 'web', m)],
      [`AI ${m}`, 'ai', (r) => get(r, 'ai', m)],
      [`AI share of Web ${m}`, 'ai', (r) => percent(divide(get(r, 'ai', m), get(r, 'web', m)))],
    ]),
    ...['web', 'ai'].map((s) => [`${NAMES[s]} CTR`, s, (r) => percent(divide(get(r, s, 'clicks'), get(r, s, 'impressions')))]),
  ];

  // Date comparison: both periods and the change. Web covers the full periods; the AI change
  // compares daily averages when AI data is missing on some days.
  const compared = (table) => [
    ...METRICS.flatMap((m) => ['web', 'ai'].flatMap((s) => {
      const byDay = s === 'ai' && table.daily;
      return [
        [`${NAMES[s]} ${m}`, s, (r) => get(r, s, m)],
        [`${NAMES[s]} ${m} before`, `${s}Then`, (r) => get(r, s, m, 'then')],
        [`${NAMES[s]} ${m} change${byDay ? ' per day' : ''}`, null,
          (r) => percent(data.pageChange(get(r, s, m), get(r, s, m, 'then'), byDay ? table.scale : 1))],
      ];
    })),
    ...['web', 'ai'].flatMap((s) => [
      [`${NAMES[s]} CTR`, s, (r) => percent(divide(get(r, s, 'clicks'), get(r, s, 'impressions')))],
      [`${NAMES[s]} CTR before`, `${s}Then`, (r) => percent(divide(get(r, s, 'clicks', 'then'), get(r, s, 'impressions', 'then')))],
    ]),
  ];

  // The dates behind the Web and AI numbers of a table. On its own, a period is counted over
  // the days with AI data. In a date comparison Web covers the full selected periods.
  function periods(table) {
    const { now, then, requests } = table;
    const ai = (r) => (r && r.hasAi !== false ? r : null);
    return {
      web: then ? requests.web.range : now,
      ai: ai(now),
      webThen: then ? requests.webThen.range : null,
      aiThen: ai(then),
    };
  }

  const span = (r, between) => (r ? `${r.from}${between}${r.to}` : null);

  // For example "AI clicks before (2026-05-18 to 2026-06-01)". If the two sets of a page
  // comparison have different dates, both are listed in the order of the sets.
  function header([title, key], parts) {
    if (!key) return title;
    const ranges = new Set(parts.map((p) => span(periods(p.table)[key], ' to ') || 'no data'));
    return `${title} (${[...ranges].join(' / ')})`;
  }

  // Writes a URL the way the native Search Console export does, so the files can be joined:
  // encoded non-ASCII characters are spelled out, and characters such as { } are encoded.
  function exportUrl(url) {
    return url
      .replace(/(?:%[89A-F][0-9A-F])+/gi, (run) => {
        try { return decodeURIComponent(run); } catch { return run; } // not UTF-8: leave it
      })
      .replace(/[ "<>\^`{|}]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  }

  // Text that a spreadsheet could read as a formula gets a leading apostrophe.
  function field(value) {
    if (value == null) return '';
    if (typeof value === 'number') return String(value);
    const text = /^[=+@\t\r]|^-(?!\d)/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  // parts: [{ set, table }]. set names a set of URLs in a page comparison, otherwise it is null.
  function toCsv(parts) {
    const withSet = parts.some((p) => p.set != null);
    const columns = parts[0].table.then ? compared(parts[0].table) : single();
    const lines = [[...(withSet ? ['Set'] : []), 'Page', ...columns.map((column) => header(column, parts))]];
    for (const { set, table } of parts) {
      const rows = table.rows.slice().sort((a, b) => (get(b, 'web', 'clicks') ?? -1) - (get(a, 'web', 'clicks') ?? -1)
        || a.url.localeCompare(b.url));
      for (const row of rows) {
        lines.push([...(withSet ? [set] : []), exportUrl(row.url), ...columns.map(([, , value]) => value(row))]);
      }
    }
    return `${lines.map((line) => line.map(field).join(',')).join('\r\n')}\r\n`;
  }

  // For example example.com-Web-vs-AI-Pages-2026-11-04_2026-12-01.csv
  // The dates are those of the Web columns. In a date comparison these are the full selected
  // periods, which can be longer than the days with AI data.
  function fileName(resource, parts) {
    const site = resource.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '')
      .replace(/[^a-z0-9.-]+/gi, '-').replace(/^-+|-+$/g, '');
    const { table } = parts[0];
    const { web, webThen } = periods(table);
    const name = (r) => span(r, '_') || 'no-data';
    const kind = parts.length > 1 ? '-two-sets' : '';
    return `${site}-Web-vs-AI-Pages${kind}-${name(web)}${table.then ? `-vs-${name(webThen)}` : ''}.csv`;
  }

  function download(name, text) {
    // The byte order mark lets Excel read umlauts correctly.
    const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  root.GSCAI = Object.assign(root.GSCAI, { csv: { toCsv, fileName, download, exportUrl } });
  if (typeof module !== 'undefined') module.exports = { toCsv, fileName, exportUrl };
})(globalThis);
