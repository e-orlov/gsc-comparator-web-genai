// The page table: Web and Generative AI side by side for each URL.
(function (root) {
  'use strict';

  const { data } = root.GSCAI;
  const PAGE_SIZE = 25;
  const whole = new Intl.NumberFormat('en-US');
  const count = (v) => (v == null ? '\u2013' : whole.format(v));
  const percent = (v, digits) => (v == null ? '\u2013' : `${(v * 100).toFixed(digits)}%`);
  const change = (v) => {
    if (v == null) return '\u2013';
    const rounded = Number((v * 100).toFixed(1)) || 0;
    return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
  };
  const divide = (a, b) => (a != null && b ? a / b : null);

  function columns(table, baseline) {
    const v = (row, series, metric, period) => data.pageValue(row, period, series, metric, baseline);
    const webName = baseline === 'rest' ? 'Web minus AI' : 'Web';
    const meaning = (series) => (series === 'ai' ? 'AI Overviews and AI Mode'
      : baseline === 'rest' ? 'Web with Generative AI subtracted (estimate)' : 'the Web report, which includes Generative AI');
    const number = (id, label, series, metric) => ({
      id, label, cls: `gscai-${series}`, get: (r) => v(r, series, metric), text: count,
      help: `${label}: ${meaning(series)}`,
    });
    const share = (id, metric) => ({
      id, label: 'AI share', get: (r) => divide(r.ai && r.ai[metric], r.web && r.web[metric]), text: (x) => percent(x, 1),
      help: `Generative AI ${metric} divided by Web ${metric}`,
    });
    const ctr = (id, label, series) => ({
      id, label, cls: `gscai-${series}`,
      get: (r) => divide(v(r, series, 'clicks'), v(r, series, 'impressions')), text: (x) => percent(x, 2),
      help: `Clicks divided by impressions: ${meaning(series)}`,
    });
    // Full Web periods compare as totals; AI and Web minus AI may compare daily averages.
    const byDay = (series) => table.daily && (series === 'ai' || baseline === 'rest');
    const delta = (id, series, metric) => ({
      id, label: byDay(series) ? 'Change per day' : 'Change',
      get: (r) => data.pageChange(v(r, series, metric), v(r, series, metric, 'then'), byDay(series) ? table.scale : 1),
      text: change,
      help: byDay(series) ? 'Change against the other period, comparing daily averages' : 'Change against the other period',
      title: (r) => `Before: ${count(v(r, series, metric, 'then'))}`,
    });
    if (table.then) {
      return [
        number('wc', `${webName} clicks`, 'web', 'clicks'), delta('wcd', 'web', 'clicks'),
        number('ac', 'AI clicks', 'ai', 'clicks'), delta('acd', 'ai', 'clicks'),
        number('wi', `${webName} impressions`, 'web', 'impressions'), delta('wid', 'web', 'impressions'),
        number('ai', 'AI impressions', 'ai', 'impressions'), delta('aid', 'ai', 'impressions'),
      ];
    }
    return [
      number('wc', `${webName} clicks`, 'web', 'clicks'), number('ac', 'AI clicks', 'ai', 'clicks'), share('sc', 'clicks'),
      number('wi', `${webName} impressions`, 'web', 'impressions'), number('ai', 'AI impressions', 'ai', 'impressions'), share('si', 'impressions'),
      ctr('wr', `${webName} CTR`, 'web'), ctr('ar', 'AI CTR', 'ai'),
    ];
  }

  // Unknown values go to the end in both directions.
  function sortRows(rows, column, ascending) {
    return rows
      .map((row) => ({ row, key: column.get(row) }))
      .sort((a, b) => {
        if (a.key == null || b.key == null) return (a.key == null) - (b.key == null);
        return (ascending ? a.key - b.key : b.key - a.key) || a.row.url.localeCompare(b.row.url);
      })
      .map((x) => x.row);
  }

  // view keeps the search text, sort order and page number between redraws.
  function section({ h, hint, table, view, baseline }) {
    const cols = columns(table, baseline);
    const body = h('div', { class: 'gscai-table-body' });

    function update() {
      const sortBy = cols.find((c) => c.id === view.sort) || cols[0];
      const needle = view.search.trim().toLowerCase();
      const rows = sortRows(table.rows.filter((r) => r.url.toLowerCase().includes(needle)), sortBy, view.ascending);
      const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      view.page = Math.min(view.page, pages - 1);
      const first = view.page * PAGE_SIZE;

      const head = h('tr', null, h('th', { scope: 'col' }, 'Page'), ...cols.map((c) => h('th', {
        scope: 'col',
        'aria-sort': c === sortBy ? (view.ascending ? 'ascending' : 'descending') : null,
      }, h('button', {
        type: 'button',
        class: c.cls,
        title: c.help,
        onclick: () => {
          view.ascending = c === sortBy ? !view.ascending : false;
          view.sort = c.id;
          view.page = 0;
          update();
        },
      }, `${c.label}${c === sortBy ? (view.ascending ? ' \u2191' : ' \u2193') : ''}`))));

      const lines = rows.slice(first, first + PAGE_SIZE).map((r) => h('tr', null,
        h('td', { class: 'gscai-url' }, /^https?:\/\//i.test(r.url)
          ? h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.url) : r.url),
        ...cols.map((c) => h('td', { class: c.cls, title: c.title ? c.title(r) : null }, c.text(c.get(r))))));

      const step = (label, by, disabled) => h('button', {
        type: 'button', disabled, onclick: () => { view.page += by; update(); },
      }, label);

      body.replaceChildren(
        h('div', { class: 'gscai-table-scroll' }, h('table', null, h('thead', null, head), h('tbody', null, ...lines))),
        h('div', { class: 'gscai-pager' },
          h('span', null, rows.length ? `${first + 1}-${Math.min(first + PAGE_SIZE, rows.length)} of ${rows.length}` : 'No pages match'),
          step('Previous', -1, view.page === 0),
          step('Next', 1, view.page >= pages - 1)));
    }

    const search = h('input', {
      type: 'search', class: 'gscai-search', placeholder: 'Filter by URL', 'aria-label': 'Filter pages by URL', value: view.search,
      oninput: (event) => { view.search = event.target.value; view.page = 0; update(); },
    });

    const span = (r) => `${r.from} to ${r.to}`;
    const notes = [];
    if (table.then) {
      notes.push('Hover a change to see the earlier value.');
      if (!table.then.hasAi) notes.push('The earlier period has no Generative AI data.');
      else notes.push(`AI covers ${span(table.now)} and ${span(table.then)}.`);
      if (table.daily && table.then.hasAi) {
        notes.push(`AI changes compare daily averages (${table.now.days} and ${table.then.days} days). Web columns cover the full periods.`);
      }
    } else {
      notes.push(`Covers ${span(table.now)}, the days with AI data.`);
    }
    notes.push('Pages are counted by URL, so their sums can differ from the totals above.');
    const above = (web, ai) => web && ai && (ai.clicks > web.clicks || ai.impressions > web.impressions);
    if (table.rows.some((r) => above(r.web, r.ai))) {
      notes.push('For some pages Search Console reports more AI than Web clicks or impressions. Their AI share is above 100% and "Web minus AI (estimate)" shows a dash.');
    }
    if (table.capped) notes.push('Search Console returns at most 1,000 pages per list. A dash can mean that a page is not in a list, which is not the same as zero.');
    if (baseline === 'rest') notes.push('"Web minus AI" columns are estimates. AI share still refers to Web including AI.');

    update();
    return h('div', { class: 'gscai-pages' },
      h('div', { class: 'gscai-pages-head' },
        h('div', { class: 'gscai-titled' }, h('h3', null, `Pages: ${baseline === 'rest' ? 'Web minus AI' : 'Web'} vs. Generative AI`), hint),
        search),
      body,
      h('p', { class: 'gscai-notes' }, notes.join(' ')));
  }

  root.GSCAI = Object.assign(root.GSCAI, { pages: { section, columns, sortRows } });
  if (typeof module !== 'undefined') module.exports = { columns, sortRows };
})(globalThis);
