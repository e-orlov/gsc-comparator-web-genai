// Adds the comparison option to the "Search type" dialog and renders the result panel.
(function () {
  'use strict';

  const { data, chart, pages, hints, csv, schedule } = globalThis.GSCAI;
  const REPORT_PATH = /\/search-console\/performance\/search-analytics\/?$/;
  const DOCS = 'https://support.google.com/webmasters/answer/16984139?hl=en';
  const EXPLANATIONS = [
    ['Web (includes AI)', 'The normal Web report. According to Google\'s documentation, the Generative AI report includes data from the Web search type, so Web already contains Generative AI. Do not add the two numbers.'],
    ['Generative AI', 'Clicks and impressions from AI Overviews and AI Mode.'],
    ['Web minus AI (estimate)', 'Web with the Generative AI numbers subtracted. It is only an estimate: Google does not say how an impression is counted when your site appears both in an AI answer and in the classic results. With filters, some pages even show more AI than Web.'],
    ['AI share of Web', 'Generative AI divided by Web, over the days that have AI data.'],
  ];
  const METRICS = [
    { id: 'clicks', label: 'Clicks' },
    { id: 'impressions', label: 'Impressions' },
    { id: 'ctr', label: 'CTR' },
  ];

  const state = {
    active: false,
    metrics: new Set(['clicks', 'impressions']),
    baseline: 'all',
    dual: false,
    result: null,
    error: null,
    loading: false,
    href: location.href,
    request: 0,
    pages: null, // { loading } | { error } | { table }
    pageView: { search: '', sort: 'wc', ascending: false, page: 0 },
    info: false, // is the explanation box open
    set: 0, // page comparison: which set of URLs the table shows
    setPages: [], // page comparison: tables, loaded on request
    jobs: undefined, // daily exports of this property and account: { of, list }
  };
  let panel = null;
  let hiddenCard = null;

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v != null && v !== false) node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...children.filter((c) => c != null && c !== false));
    return node;
  }

  const visible = (el) => el.getClientRects().length > 0;
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat('en-US');
  const percent = (v, digits = 2) => (v == null ? 'no data' : `${(v * 100).toFixed(digits)}%`);
  const exact = (metric, v) => (v == null ? 'no data' : metric === 'ctr' ? percent(v) : whole.format(v));
  const short = (metric, v) => (v == null ? 'no data' : metric === 'ctr' ? percent(v) : compact.format(v));
  const webName = () => {
    const mode = state.result && state.result.view.searchType === 'WEB-MULTIMODAL' ? 'multimodal' : 'text';
    return state.baseline === 'rest' ? `Web: ${mode} minus AI (estimate)` : `Web: ${mode} (includes AI)`;
  };

  // ---------- entry in the "Compare" tab of the Search type dialog ----------

  function addDialogEntry() {
    if (!REPORT_PATH.test(location.pathname)) return;
    for (const list of document.querySelectorAll('[role="tabpanel"] [role="listbox"]')) {
      if (!/multimodal/i.test(list.textContent)) continue;
      const tab = list.closest('[role="tabpanel"]');
      if (tab.querySelector('.gscai-entry')) continue;
      const entry = h('button', {
        type: 'button',
        class: 'gscai-entry',
        onclick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          hints.hide();
          closeDialog(tab);
          open();
        },
      }, h('span', { class: 'gscai-entry-title' }, 'Web vs. Generative AI'),
      h('span', { class: 'gscai-entry-note' }, 'Compare organic results with AI Overviews and AI Mode'));
      tab.append(h('div', { class: 'gscai-entry-row' }, entry, hints.create('this option', hints.TEXT.entry)));
    }
  }

  function closeDialog(from) {
    for (let node = from.parentElement; node && node !== document.body; node = node.parentElement) {
      const cancel = [...node.querySelectorAll('[role="button"], button')]
        .find((b) => b.textContent.trim() === 'Cancel');
      if (cancel) { cancel.click(); return; }
    }
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  }

  // ---------- panel ----------

  // The native card with the metric tiles and the chart.
  function nativeCard(main) {
    const label = [...main.querySelectorAll('div, span')]
      .find((el) => el.childElementCount === 0 && el.textContent.trim() === 'Total clicks' && !el.closest('.gscai-panel'));
    const wiz = label && label.closest('c-wiz');
    return wiz && wiz.parentElement !== main.parentElement ? wiz.parentElement : null;
  }

  function mount() {
    const main = [...document.querySelectorAll('[role="main"]')].find(visible);
    if (!main) return;
    if (!panel) panel = h('section', { class: 'gscai-panel', 'aria-label': 'Web vs. Generative AI' });

    if (hiddenCard && (!hiddenCard.isConnected || !main.contains(hiddenCard))) restoreCard();
    const card = hiddenCard || nativeCard(main);
    if (card && card !== main) {
      if (panel.nextElementSibling !== card) {
        card.before(panel);
        render();
      }
      card.classList.add('gscai-hidden');
      hiddenCard = card;
    } else if (!main.contains(panel)) {
      main.prepend(panel);
      render();
    }
  }

  function restoreCard() {
    if (hiddenCard) hiddenCard.classList.remove('gscai-hidden');
    hiddenCard = null;
  }

  function open() {
    state.active = true;
    state.href = location.href;
    mount();
    refresh();
  }

  function close() {
    state.active = false;
    state.request++;
    restoreCard();
    panel?.remove();
    document.querySelector('.gscai-tooltip')?.remove();
    hints.hide();
    addExportItem();
  }

  async function refresh() {
    const id = ++state.request;
    Object.assign(state, { loading: true, error: null, result: null, pages: null, set: 0, setPages: [] });
    loadJobs();
    state.pageView.page = 0;
    render();
    try {
      const result = await data.load(location.href);
      if (id !== state.request) return;
      state.result = result;
    } catch (error) {
      if (id !== state.request) return;
      state.error = error.message;
    }
    state.loading = false;
    render();
    if (state.result && !state.result.sets) refreshPages(id);
  }

  // The page lists are large, so they load after the chart is on screen.
  async function refreshPages(id) {
    state.pages = { loading: true };
    render();
    let next;
    try {
      next = { table: await data.loadPages(state.result) };
    } catch (error) {
      next = { error: error.message };
    }
    if (id !== state.request) return;
    state.pages = next;
    render();
  }

  async function loadSet(index) {
    const id = state.request;
    state.setPages[index] = { loading: true };
    render();
    let next;
    try {
      next = { table: await data.loadSetPages(state.result, index) };
    } catch (error) {
      next = { error: error.message };
    }
    if (id !== state.request) return;
    state.setPages[index] = next;
    render();
  }

  // Page comparison: the two sets share few URLs, so the table shows one set at a time.
  function setSection() {
    const { sets } = state.result;
    const current = state.setPages[state.set];
    const picker = h('div', { class: 'gscai-set-picker' },
      toggle('Pages of which set', sets.map((s, i) => [i, s.name]), state.set, (i) => {
        state.set = i;
        state.pageView.page = 0;
      }),
      hints.create('the page table', hints.TEXT.setPages));
    let content;
    if (current?.table) {
      content = pages.section({
        h, table: current.table, view: state.pageView, baseline: state.baseline,
        hint: hints.create('the page table', hints.TEXT.pages),
      });
    } else if (current?.loading) {
      content = h('p', { class: 'gscai-message' }, 'Loading pages\u2026');
    } else {
      content = h('p', { class: 'gscai-message' },
        current?.error ? `Pages could not be loaded: ${current.error} ` : null,
        h('button', { type: 'button', class: 'gscai-load', onclick: () => loadSet(state.set) },
          current?.error ? 'Try again' : 'Load pages'));
    }
    return h('div', { class: 'gscai-sets' }, picker, content);
  }

  function pageSection() {
    if (state.result.sets) return setSection();
    const current = state.pages;
    if (!current) return null;
    if (current.loading) return h('p', { class: 'gscai-message' }, 'Loading pages\u2026');
    if (current.error) {
      return h('p', { class: 'gscai-message', role: 'alert' }, `Pages could not be loaded: ${current.error} `,
        h('button', { type: 'button', class: 'gscai-retry', onclick: () => refreshPages(state.request) }, 'Try again'));
    }
    return pages.section({
      h, table: current.table, view: state.pageView, baseline: state.baseline,
      hint: hints.create('the page table', hints.TEXT.pages),
    });
  }

  function toggle(label, options, current, onPick) {
    return h('div', { class: 'gscai-toggle', role: 'group', 'aria-label': label },
      ...options.map(([id, text]) => h('button', {
        type: 'button',
        'aria-pressed': String(id === current),
        onclick: () => { onPick(id); render(); },
      }, text)));
  }

  function render() {
    if (!panel || !state.active) return;
    document.querySelector('.gscai-tooltip')?.remove();
    hints.hide();

    const header = h('header', { class: 'gscai-header' },
      h('div', { class: 'gscai-titled' },
        h('h2', null, `${webName()} vs. Generative AI`), hints.create('this comparison', hints.TEXT.panel)),
      h('button', { type: 'button', class: 'gscai-close', onclick: close }, 'Close comparison'));

    if (state.loading) return panel.replaceChildren(header, h('p', { class: 'gscai-message' }, 'Loading both reports…'));
    if (state.error) {
      return panel.replaceChildren(header,
        h('p', { class: 'gscai-message', role: 'alert' }, state.error),
        h('p', { class: 'gscai-message' }, h('button', { type: 'button', class: 'gscai-retry', onclick: refresh }, 'Try again')));
    }
    if (!state.result) return panel.replaceChildren(header);

    if (state.result.sets) return renderSets(header);
    if (state.result.previous) return renderPeriods(header);

    const { days, aiStart, view } = state.result;
    const sums = data.totals(days, state.baseline);
    if (!aiStart || !sums.count) {
      return panel.replaceChildren(header, h('p', { class: 'gscai-message' }, 'No Generative AI data for this period and these filters.'));
    }

    const cards = h('div', { class: 'gscai-cards' }, ...METRICS.map(({ id, label }) => {
      const difference = sums.ai.ctr == null || sums.web.ctr == null ? null : sums.ai.ctr - sums.web.ctr;
      const compareLine = id === 'ctr'
        ? `AI vs. Web: ${changeText(id, difference)}`
        : `AI share of Web: ${percent(sums.share[id], 1)}`;
      // The cards are filled with the metric colour, so names tell Web and AI apart.
      const column = (name, v) => h('span', { class: 'gscai-column' },
        h('span', { class: 'gscai-column-name' }, name),
        h('span', { class: 'gscai-now', title: exact(id, v) }, short(id, v)));
      return card(id, label,
        h('span', { class: 'gscai-pair' },
          column(state.baseline === 'rest' ? 'Web minus AI' : 'Web', sums.web[id]), column('AI', sums.ai[id])),
        h('span', { class: 'gscai-card-note' }, compareLine));
    }));

    const legend = [
      h('span', { class: 'gscai-web' }, webName()),
      h('span', { class: 'gscai-ai' }, 'Generative AI'),
    ];

    const notes = [`Totals cover ${sums.from} to ${sums.to} (${sums.count} ${sums.count === 1 ? 'day' : 'days'} with AI data).`];
    if (view.grouped) notes.push('This comparison always shows daily values, not weekly or monthly ones.');
    if (days[0].date < aiStart) notes.push(`The AI line starts on ${aiStart}.`);
    if (state.baseline === 'rest') notes.push('"Web minus AI (estimate)" is calculated by subtraction.');
    if (view.filtered) notes.push('Search Console may report partial totals when filters are applied.');
    notes.push('The Search Console tables below the panel still show the Web report only.');

    show(header, cards, legend, notes, days.map((d) => d.date), (id) => {
      const line = (series) => days.map((d) => data.value(d, series, id, state.baseline));
      return {
        series: [{ cls: 'gscai-web', axis: 0, values: line('web') }, { cls: 'gscai-ai', axis: 1, values: line('ai') }],
        tooltip: tooltipFor(days, id),
      };
    });
  }

  function card(id, label, ...content) {
    const extra = state.result.sets ? hints.TEXT.sets : state.result.previous ? hints.TEXT.periods : null;
    const about = extra ? `${hints.TEXT[id]} ${extra}` : hints.TEXT[id];
    const tile = h('button', {
      type: 'button',
      class: 'gscai-card',
      'data-metric': id,
      'aria-pressed': String(state.metrics.has(id)),
      onclick: () => {
        if (!state.metrics.delete(id)) state.metrics.add(id);
        if (!state.metrics.size) state.metrics.add(id);
        render();
      },
    }, h('span', { class: 'gscai-card-title' }, label), ...content);
    // A button cannot hold another one, so the "i" sits on top of the card.
    return h('div', { class: 'gscai-card-wrap' }, tile, hints.create(label, about));
  }

  function explanation() {
    return h('div', { class: 'gscai-explanation', role: 'note' },
      h('dl', null, ...EXPLANATIONS.flatMap(([term, text]) => [h('dt', null, term), h('dd', null, text)])),
      h('a', { href: DOCS, target: '_blank', rel: 'noopener noreferrer' }, 'Google Help: Generative AI performance report'));
  }

  // Lays out cards, controls and one chart per selected metric.
  function show(header, cards, legend, notes, labels, plot) {
    const controls = h('div', { class: 'gscai-controls' },
      h('div', { class: 'gscai-legend' }, ...legend),
      h('div', { class: 'gscai-baseline' },
        toggle('Web baseline', [['all', 'Web (includes AI)'], ['rest', 'Web minus AI (estimate)']], state.baseline, (v) => { state.baseline = v; }),
        h('button', {
          type: 'button',
          class: 'gscai-info',
          'aria-label': 'What do these numbers mean?',
          title: 'What do these numbers mean?',
          'aria-expanded': String(state.info),
          onclick: () => { state.info = !state.info; render(); },
        }, 'i')),
      h('div', { class: 'gscai-baseline' },
        toggle('Axis', [[false, 'Shared axis'], [true, 'Two axes']], state.dual, (v) => { state.dual = v; }),
        hints.create('the axes', hints.TEXT.axis)));
    const charts = h('div', { class: 'gscai-charts' });
    panel.replaceChildren(...[header, cards, controls, state.info && explanation(), charts,
      h('p', { class: 'gscai-notes' }, notes.join(' ')), pageSection()].filter(Boolean));

    const width = charts.clientWidth || 900;
    for (const { id, label } of METRICS.filter((m) => state.metrics.has(m.id))) {
      charts.append(h('div', { class: 'gscai-titled' }, h('h3', null, label), hints.create(`the ${label} chart`, hints.TEXT.chart)), chart.draw({
        width,
        dates: labels,
        dual: state.dual && id !== 'ctr', // two percent scales would only mislead
        format: (v) => (id === 'ctr' ? percent(v, 1) : compact.format(v)),
        ...plot(id),
      }));
    }
  }

  // ---------- date comparison: the selected period against another one ----------

  const signed = (v, digits, unit) => {
    const rounded = Number(v.toFixed(digits)) || 0; // no "-0.00"
    return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}${unit}`;
  };
  const changeText = (metric, v) => (v == null ? 'no data' : metric === 'ctr' ? signed(v * 100, 2, ' pp') : signed(v * 100, 1, '%'));

  function renderPeriods(header) {
    const { days, aiStart, previous, view } = state.result;
    const earlier = previous.days;
    if (!aiStart && !previous.aiStart) {
      return panel.replaceChildren(header, h('p', { class: 'gscai-message' }, 'No Generative AI data in either period for these filters.'));
    }
    const web = data.periodChange(days, earlier, 'web', state.baseline);
    const ai = data.periodChange(days, earlier, 'ai', state.baseline);
    const shareNow = data.totals(days, 'all').share;
    const shareThen = data.totals(earlier, 'all').share;
    const range = (s) => (s.length ? `${s.from} to ${s.to}` : 'no data');
    const periodOf = (list) => ({ length: list.length, from: list[0]?.date, to: list[list.length - 1]?.date });

    const cards = h('div', { class: 'gscai-cards' }, ...METRICS.map(({ id, label }) => {
      const column = (name, side) => h('span', { class: 'gscai-column' },
        h('span', { class: 'gscai-column-name' }, name),
        h('span', { class: 'gscai-now', title: exact(id, side.now[id]) }, short(id, side.now[id])),
        h('span', { class: 'gscai-then', title: exact(id, side.then[id]) },
          side.then.count ? `vs. ${short(id, side.then[id])}` : 'vs. no data'),
        h('span', { class: 'gscai-change' },
          `${changeText(id, side.change[id])}${side.mode === 'daily' && id !== 'ctr' && side.change[id] != null ? ' per day' : ''}`));
      let note = null;
      if (id !== 'ctr') {
        const now = shareNow[id];
        const then = shareThen[id];
        note = `AI share of Web: ${percent(now, 1)}, before ${percent(then, 1)}`
          + (now != null && then != null ? ` (${signed((now - then) * 100, 1, ' pp')})` : '');
      }
      return card(id, label,
        h('span', { class: 'gscai-pair' },
          column(state.baseline === 'rest' ? 'Web minus AI' : 'Web', web), column('AI', ai)),
        note && h('span', { class: 'gscai-card-note' }, note));
    }));

    const legend = [
      h('span', { class: 'gscai-web' }, webName()),
      h('span', { class: 'gscai-ai' }, 'Generative AI'),
      h('span', { class: 'gscai-key' }, `Solid: ${range(periodOf(days))}`),
      h('span', { class: 'gscai-key gscai-key-dashed' }, `Dashed: ${range(periodOf(earlier))}`),
    ];

    const notes = ['Both periods are aligned day by day from their first day.'];
    if (!ai.then.count) notes.push('There is no Generative AI data for the dashed period, so AI has no change figure.');
    else if (!ai.now.count) notes.push('There is no Generative AI data for the solid period, so AI has no change figure.');
    else if (ai.mode === 'daily') {
      notes.push(`AI data covers ${ai.now.count} of ${ai.now.length} days (solid) and ${ai.then.count} of ${ai.then.length} days (dashed), so AI clicks and impressions compare daily averages. The AI totals and share cover only those days.`);
    }
    if (days.length !== earlier.length) notes.push(`The periods differ in length: ${days.length} and ${earlier.length} days.`);
    if (state.baseline === 'rest') notes.push('"Web minus AI (estimate)" is calculated by subtraction on days with AI data.');
    if (view.grouped) notes.push('This comparison always shows daily values, not weekly or monthly ones.');
    if (view.filtered) notes.push('Search Console may report partial totals when filters are applied.');
    notes.push('The Search Console tables below the panel still show the Web report only.');

    const length = Math.max(days.length, earlier.length);
    const labels = Array.from({ length }, (_, i) => (days[i] ? days[i].date : `day ${i + 1}`));
    show(header, cards, legend, notes, labels, (id) => {
      const line = (list, series) => labels.map((_, i) => (list[i] ? data.value(list[i], series, id, state.baseline) : null));
      return {
        series: [
          { cls: 'gscai-web gscai-prev', axis: 0, values: line(earlier, 'web') },
          { cls: 'gscai-ai gscai-prev', axis: 1, values: line(earlier, 'ai') },
          { cls: 'gscai-web', axis: 0, values: line(days, 'web') },
          { cls: 'gscai-ai', axis: 1, values: line(days, 'ai') },
        ],
        tooltip: tooltipFor(days, id, earlier),
      };
    });
  }

  // ---------- page comparison: one set of URLs against another ----------

  function renderSets(header) {
    const { sets, view } = state.result;
    const [first, second] = sets;
    if (!first.aiStart && !second.aiStart) {
      return panel.replaceChildren(header, h('p', { class: 'gscai-message' }, 'No Generative AI data for either set of URLs in this period.'));
    }
    const sums = sets.map((s) => data.totals(s.days, state.baseline));
    const webLabel = state.baseline === 'rest' ? 'Web minus AI' : 'Web';
    const value = (i, series, id) => (sums[i].count ? sums[i][series][id] : null);

    const cards = h('div', { class: 'gscai-cards' }, ...METRICS.map(({ id, label }) => {
      const column = (name, series) => h('span', { class: 'gscai-column' },
        h('span', { class: 'gscai-column-name' }, name),
        h('span', { class: 'gscai-now', title: exact(id, value(0, series, id)) }, short(id, value(0, series, id))),
        h('span', { class: 'gscai-then', title: exact(id, value(1, series, id)) },
          sums[1].count ? `vs. ${short(id, value(1, series, id))}` : 'vs. no data'));
      const note = id === 'ctr' ? null
        : `AI share of Web: ${percent(sums[0].share[id], 1)}, vs. ${percent(sums[1].share[id], 1)}`;
      return card(id, label,
        h('span', { class: 'gscai-pair' }, column(webLabel, 'web'), column('AI', 'ai')),
        note && h('span', { class: 'gscai-card-note' }, note));
    }));

    const legend = [
      h('span', { class: 'gscai-web' }, webName()),
      h('span', { class: 'gscai-ai' }, 'Generative AI'),
      h('span', { class: 'gscai-key' }, `Solid: ${first.name}`),
      h('span', { class: 'gscai-key gscai-key-dashed' }, `Dashed: ${second.name}`),
    ];

    const notes = ['Both sets cover the same dates. A page that matches both filters counts in both.'];
    sets.forEach((s, i) => {
      notes.push(sums[i].count
        ? `${s.name}: totals cover ${sums[i].count} ${sums[i].count === 1 ? 'day' : 'days'} with AI data, ${sums[i].from} to ${sums[i].to}.`
        : `${s.name}: no Generative AI data.`);
    });
    if (state.baseline === 'rest') notes.push('"Web minus AI (estimate)" is calculated by subtraction.');
    if (view.grouped) notes.push('This comparison always shows daily values, not weekly or monthly ones.');
    notes.push('Search Console may report partial totals when filters are applied.');
    notes.push('The Search Console tables below the panel still show the Web report only.');

    const axis = data.alignDays(first.days, second.days);
    show(header, cards, legend, notes, axis.dates, (id) => {
      const line = (list, series) => list.map((day) => (day ? data.value(day, series, id, state.baseline) : null));
      return {
        series: [
          { cls: 'gscai-web gscai-prev', axis: 0, values: line(axis.second, 'web') },
          { cls: 'gscai-ai gscai-prev', axis: 1, values: line(axis.second, 'ai') },
          { cls: 'gscai-web', axis: 0, values: line(axis.first, 'web') },
          { cls: 'gscai-ai', axis: 1, values: line(axis.first, 'ai') },
        ],
        tooltip: tooltipFor(axis.first, id, axis.second, [first.name, second.name]),
      };
    });
  }

  function tooltipFor(days, metric, earlier, names) {
    let box = null;
    const lines = (day, name) => {
      if (!day) return [name ? h('em', null, name) : null, h('span', null, 'No data for this day')].filter(Boolean);
      const web = data.value(day, 'web', metric, state.baseline);
      const ai = data.value(day, 'ai', metric, state.baseline);
      return [
        name ? h('em', null, name) : null,
        h('strong', null, day.date),
        h('span', { class: 'gscai-web' }, `${webName()}: ${exact(metric, web)}`),
        h('span', { class: 'gscai-ai' }, `Generative AI: ${exact(metric, ai)}`),
        metric !== 'ctr' && ai != null && day.web[metric]
          ? h('span', null, `AI share of Web: ${percent(ai / day.web[metric], 1)}`) : null,
      ].filter(Boolean);
    };
    return {
      show(i, event) {
        document.querySelector('.gscai-tooltip')?.remove();
        box = h('div', { class: 'gscai-tooltip' },
          ...lines(days[i], names?.[0]),
          ...(earlier ? [h('hr'), ...lines(earlier[i], names?.[1])] : []));
        document.body.append(box);
        const flip = event.clientX + box.offsetWidth + 24 > window.innerWidth;
        const above = event.clientY + box.offsetHeight + 24 > window.innerHeight;
        box.style.left = `${flip ? event.clientX - box.offsetWidth - 12 : event.clientX + 12}px`;
        box.style.top = `${above ? event.clientY - box.offsetHeight - 12 : event.clientY + 12}px`;
      },
      hide() { box?.remove(); },
    };
  }

  // ---------- daily export to Google Sheets (runs in the service worker) ----------

  // Missing on the demo page, and in a tab left over from before an extension reload.
  const extension = () => Boolean(globalThis.chrome?.runtime?.id);

  // The account, property and filters of the open report.
  const reportJob = () => ({ account: data.accountId(document), ...schedule.jobFromHref(location.href) });

  // Without a job, the question is about the open report.
  async function ask(type, job = reportJob()) {
    const answer = await chrome.runtime.sendMessage({ type, job });
    if (!answer?.ok) throw new Error(answer?.error || 'The extension did not answer. Reload the page.');
    return answer.result;
  }

  const propertyKey = () => {
    const { account, resource } = reportJob();
    return `${account}|${resource}`;
  };
  // The schedules of the property that is open, or undefined while they are unknown.
  const activeJobs = () => (state.jobs?.of === propertyKey() ? state.jobs.list : undefined);
  // The schedule with exactly the filters of the open report, null if there is none.
  const currentJob = () => {
    const list = activeJobs();
    if (!list) return undefined;
    const id = schedule.jobId(reportJob());
    return list.find((job) => schedule.jobId(job) === id) || null;
  };

  async function loadJobs() {
    if (!extension() || !REPORT_PATH.test(location.pathname)) return;
    const of = propertyKey();
    try {
      state.jobs = { of, list: await ask('gscai-list') };
    } catch {
      state.jobs = undefined;
    }
    addExportItem();
  }

  async function startSchedule() {
    try {
      const view = data.parseView(location.href);
      if (view.pageSets) throw new Error('Turn off the page comparison first.');
      toast('Setting up the daily export\u2026', true);
      const job = reportJob();
      const create = () => ask('gscai-schedule', job);
      // The explanation appears only if Google is going to ask.
      if (await ask('gscai-access', job)) {
        await create();
      } else {
        toast(null);
        if (!(await consent(create))) return;
      }
      const filters = view.filtered ? ' with the filters of this report' : '';
      toast(`Daily export is on for ${schedule.siteName(view.resource)}${filters}. The first day is being written now.`);
    } catch (error) {
      toast(`Daily export failed: ${error.message}`);
    }
    await loadJobs();
  }

  async function stopSchedule({ account, resource, prefix, query }) {
    try {
      await ask('gscai-stop', { account, resource, prefix, query });
      toast('Daily export stopped. The spreadsheet stays in your Google Drive.');
    } catch (error) {
      toast(`Could not stop the daily export: ${error.message}`);
    }
    await loadJobs();
  }

  if (extension()) {
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
      if (message?.type === 'gscai-ping') {
        respond({ ok: true, account: data.accountId(document), report: REPORT_PATH.test(location.pathname) });
        return false;
      }
      if (message?.type !== 'gscai-collect') return false;
      data.loadDay(message.href).then(
        (day) => respond({ ok: true, day: { ...day, rows: day.rows.map((r) => ({ ...r, url: csv.exportUrl(r.url) })) } }),
        (error) => respond({ ok: false, error: error.message }),
      );
      return true;
    });
  }

  // ---------- extra entries in the native Export menu ----------

  function menuEntries() {
    const entries = [{
      label: 'Export comparison', icon: 'AI', run: exportComparison,
      title: 'Download the table "Pages: Web vs. Generative AI" as CSV, all rows',
    }];
    // Only while no export runs with exactly these filters.
    if (extension() && currentJob() === null) {
      entries.push({
        label: 'Schedule daily export', icon: '1d', run: startSchedule,
        title: 'Append one day per day to a Google Sheet, after 12:00, while Chrome is running',
        hint: hints.create('the daily export', hints.TEXT.schedule),
      });
    }
    return entries;
  }

  function menuItem(list, { label, icon, title, run, hint }) {
    const item = h('div', {
      class: 'gscai-export',
      role: 'menuitem',
      tabindex: '0',
      title,
      onclick: (event) => {
        event.preventDefault();
        event.stopPropagation();
        list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
        run();
      },
      onkeydown: (event) => {
        // The "i" inside the entry handles its own keys.
        if (event.target !== item || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        item.click();
      },
    }, h('span', { class: 'gscai-export-icon', 'aria-hidden': 'true' }, icon), label, hint);
    return item;
  }

  // How the checkbox looks in Google's window, so that nobody has to guess.
  function consentPicture() {
    const src = chrome.runtime?.getURL?.('images/consent-checkbox.png');
    if (!src) return null;
    return h('img', { class: 'gscai-consent-picture', src, alt: "Google's window: the checkbox for Google Drive files is on the right" });
  }

  // Google asks for access once per account. This says beforehand what to expect, and stays
  // open until request() succeeds or the user gives up. Resolves to true on success.
  function consent(request) {
    return new Promise((resolve) => {
      let done = false;
      let waiting = false;
      const status = h('p', { class: 'gscai-consent-status', role: 'status' });
      const cancel = h('button', { type: 'button', class: 'gscai-consent-cancel', onclick: () => dialog.close() }, 'Cancel');
      const go = h('button', {
        type: 'button',
        class: 'gscai-consent-go',
        onclick: async () => {
          waiting = go.disabled = cancel.disabled = true;
          status.textContent = 'Waiting for your answer in the Google window\u2026';
          try {
            await request();
            done = true;
            dialog.close();
          } catch (error) {
            status.textContent = error.message;
            go.textContent = 'Try again';
          }
          waiting = go.disabled = cancel.disabled = false;
        },
      }, 'Continue');
      const dialog = h('dialog', {
        class: 'gscai-consent',
        'aria-labelledby': 'gscai-consent-title',
        // Clicks and keys stay here, out of reach of the page behind.
        onclick: (event) => event.stopPropagation(),
        onkeydown: (event) => event.stopPropagation(),
        // Leaving while Google's window is open could create an export unnoticed.
        oncancel: (event) => { if (waiting) event.preventDefault(); },
        onclose: () => { dialog.remove(); resolve(done); },
      },
      h('h2', { id: 'gscai-consent-title' }, 'Google will ask for access once'),
      h('p', null, 'The daily export writes to a spreadsheet in your Google Drive. Being signed in to Search Console does not include that permission.'),
      h('p', null, 'In the window that opens, use the account of this Search Console. ',
        h('strong', null, 'If Google shows a checkbox for Google Drive files, tick it.'), ' Google does not always show one, so no checkbox is fine. Then click Continue there.'),
      consentPicture(),
      h('p', null, 'The extension can reach only the files it creates itself.'),
      status,
      h('div', { class: 'gscai-consent-actions' }, cancel, go));
      document.body.append(dialog);
      dialog.showModal();
      go.focus();
    });
  }

  async function allowAccess({ account, resource, prefix, query }) {
    if (await consent(() => ask('gscai-allow', { account, resource, prefix, query }))) {
      toast('Access granted. The missing days are being written now.');
    }
    await loadJobs();
  }

  // A second click confirms: scheduling again would start a new spreadsheet.
  function stopButton(job, name) {
    const button = h('button', {
      type: 'button',
      class: 'gscai-stop',
      'aria-label': `Stop ${name}`,
      onclick: () => {
        if (button.dataset.sure) {
          stopSchedule(job);
          return;
        }
        button.dataset.sure = 'yes';
        button.textContent = 'Click again to stop';
      },
    }, 'Stop');
    return button;
  }

  // Below the entries: which daily exports run for this property, panel open or not.
  function scheduleBox(jobs) {
    return h('div', { class: 'gscai-schedules', role: 'group', 'aria-label': 'Active scheduled exports', onclick: (event) => event.stopPropagation() },
      h('span', { class: 'gscai-schedules-title' },
        h('strong', null, 'Active scheduled exports:'), hints.create('the daily export', hints.TEXT.schedule)),
      ...jobs.map((job, i) => {
        const name = `Export ${i + 1}`;
        return h('div', { title: job.lastRun ? `Last run ${job.lastRun.time}: ${job.lastRun.message}` : 'Not run yet' },
          h('span', null, `${name}: ${schedule.describeFilters(job.query)}`),
          job.next ? h('span', { class: 'gscai-next' }, job.next) : null,
          h('span', { class: 'gscai-schedule-actions' },
            h('a', {
              href: schedule.sheetUrl(job.spreadsheetId, location.href),
              target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Open the sheet of ${name}`,
            }, 'Open'),
            stopButton(job, name),
            job.lastRun?.needsAccess ? h('button', { type: 'button', class: 'gscai-allow', onclick: () => allowAccess(job) }, 'Allow access') : null));
      }));
  }

  function addExportItem() {
    const onReport = REPORT_PATH.test(location.pathname);
    const wanted = state.active && onReport;
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      const native = [...menu.querySelectorAll('[role="menuitem"]:not(.gscai-export)')];
      if (!native.some((i) => /CSV/.test(i.textContent)) || !native.some((i) => /Excel/.test(i.textContent))) continue;
      const list = native[0].parentElement;
      const added = [...list.querySelectorAll('.gscai-export, .gscai-schedules')];
      const jobs = (onReport && extension() && activeJobs()) || [];
      if (!wanted && !jobs.length) { added.forEach((i) => i.remove()); continue; }
      if (!visible(menu)) continue;
      const entries = wanted ? menuEntries() : [];
      const signature = JSON.stringify([entries.map((e) => [e.label, e.title]), jobs.map((j) => [j.query, j.spreadsheetId, j.lastRun, j.next])]);
      if (!added.length || list.dataset.gscai !== signature) {
        added.forEach((i) => i.remove());
        list.dataset.gscai = signature;
        list.append(...entries.map((entry) => menuItem(list, entry)), ...(jobs.length ? [scheduleBox(jobs)] : []));
      }
      // The menu is sized for the native entries only, so it has to grow.
      for (let node = list.parentElement; node && node !== menu.parentElement; node = node.parentElement) {
        if (node.style.maxHeight && parseFloat(node.style.maxHeight) < list.offsetHeight) {
          node.style.maxHeight = `${list.offsetHeight}px`;
        }
      }
    }
  }

  let toastTimer;
  function toast(text, lasting) {
    clearTimeout(toastTimer);
    document.querySelector('.gscai-toast')?.remove();
    if (!text) return;
    document.body.append(h('div', { class: 'gscai-toast', role: 'status' }, text));
    if (!lasting) toastTimer = setTimeout(() => toast(null), 6000);
  }

  async function waitUntil(done) {
    for (let i = 0; i < 600 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 200));
    if (!done()) throw new Error('Search Console takes too long to answer.');
  }

  // The tables to export, loading whatever is not on screen yet.
  async function exportParts() {
    await waitUntil(() => !state.loading);
    if (!state.result) throw new Error(state.error || 'There is no comparison to export.');
    const id = state.request;
    const { result } = state;
    const unchanged = () => {
      if (id !== state.request) throw new Error('The report changed. Choose the export again.');
    };
    if (!result.sets) {
      if (state.pages?.error) await refreshPages(id);
      await waitUntil(() => !state.pages?.loading);
      unchanged();
      if (!state.pages?.table) throw new Error(state.pages?.error || 'The page table is not available.');
      return [{ set: null, table: state.pages.table }];
    }
    const parts = [];
    for (let i = 0; i < result.sets.length; i++) {
      if (!state.setPages[i]?.table && !state.setPages[i]?.loading) await loadSet(i);
      await waitUntil(() => !state.setPages[i]?.loading);
      unchanged();
      if (!state.setPages[i]?.table) throw new Error(state.setPages[i]?.error || 'The page table is not available.');
      parts.push({ set: result.sets[i].name, table: state.setPages[i].table });
    }
    return parts;
  }

  let exporting = false;
  async function exportComparison() {
    if (exporting) return;
    exporting = true;
    toast('Preparing the comparison export\u2026', true);
    try {
      const parts = await exportParts();
      const rows = parts.reduce((n, p) => n + p.table.rows.length, 0);
      if (!rows) throw new Error('The page table is empty.');
      const name = csv.fileName(state.result.view.resource, parts);
      csv.download(name, csv.toCsv(parts));
      toast(`Exported ${whole.format(rows)} rows to ${name}`);
    } catch (error) {
      toast(`Export failed: ${error.message}`);
    }
    exporting = false;
  }

  // The menu opens on a click; look for it right after, not only on the next tick.
  document.addEventListener('click', () => {
    loadJobs(); // they may have changed in the background
    for (const delay of [0, 80, 250]) setTimeout(addExportItem, delay);
  }, true);

  // ---------- follow the single-page app ----------

  function tick() {
    addDialogEntry();
    addExportItem();
    hints.tidy();
    if (!state.active) return;
    if (!REPORT_PATH.test(location.pathname)) return close();
    mount();
    if (location.href !== state.href) {
      const before = viewKey(state.href);
      state.href = location.href;
      // Switching the table tab changes the URL but not the data.
      if (viewKey(location.href) !== before) refresh();
    }
  }

  function viewKey(href) {
    const url = new URL(href);
    for (const k of ['breakdown', 'metrics']) url.searchParams.delete(k);
    url.searchParams.sort();
    return url.pathname + url.search;
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 150);
  });
  setInterval(tick, 400);

  globalThis.GSCAI.ui = { open, close };
})();
