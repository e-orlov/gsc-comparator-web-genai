// Small SVG line chart. Built with DOM calls only, no HTML strings and no libraries.
(function (root) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const HEIGHT = 190;
  const PAD = { top: 14, right: 62, bottom: 24, left: 62 };

  function svg(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    if (text != null) node.textContent = text;
    return node;
  }

  function niceMax(v) {
    if (!v) return 1;
    const step = Math.pow(10, Math.floor(Math.log10(v)));
    return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * step).find((m) => m >= v);
  }

  // Date labels sit a whole number of days apart, counted back from the last day,
  // so neighbours never get closer than LABEL_SPACE.
  const LABEL_SPACE = 100;

  function labelIndexes(count, width) {
    if (count < 2) return count ? [0] : [];
    const step = Math.max(1, Math.ceil((LABEL_SPACE * (count - 1)) / width));
    const indexes = [];
    for (let i = count - 1; i >= 0; i -= step) indexes.unshift(i);
    return indexes;
  }

  // series: [{ cls, axis, values }], all aligned with dates. axis is 0 (Web) or 1 (AI);
  // with dual, axis 1 gets its own scale on the right.
  function draw({ dates, series, dual, format, tooltip, width }) {
    const w = Math.max(320, width);
    const innerW = w - PAD.left - PAD.right;
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const el = svg('svg', { viewBox: `0 0 ${w} ${HEIGHT}`, width: w, height: HEIGHT, class: 'gscai-chart' });

    const peak = (list) => niceMax(Math.max(0, ...list.flatMap((s) => s.values.filter((v) => v != null))));
    const maxima = [0, 1].map((axis) => peak(dual ? series.filter((s) => s.axis === axis) : series));

    const x = (i) => PAD.left + (dates.length > 1 ? (i / (dates.length - 1)) * innerW : innerW / 2);
    const y = (v, max) => PAD.top + innerH - (v / max) * innerH;

    for (let t = 0; t <= 2; t++) {
      const gy = PAD.top + innerH - (t / 2) * innerH;
      el.append(svg('line', { x1: PAD.left, x2: w - PAD.right, y1: gy, y2: gy, class: 'gscai-grid' }));
      el.append(svg('text', { x: PAD.left - 8, y: gy + 4, 'text-anchor': 'end', class: dual ? 'gscai-tick gscai-web' : 'gscai-tick' }, format((maxima[0] * t) / 2)));
      if (dual) {
        el.append(svg('text', { x: w - PAD.right + 8, y: gy + 4, class: 'gscai-tick gscai-ai' }, format((maxima[1] * t) / 2)));
      }
    }

    for (const i of labelIndexes(dates.length, innerW)) {
      el.append(svg('text', { x: x(i), y: HEIGHT - 6, 'text-anchor': 'middle', class: 'gscai-tick' }, dates[i]));
    }

    series.forEach((s) => {
      let path = '';
      let open = false;
      s.values.forEach((v, i) => {
        if (v == null) { open = false; return; }
        path += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v, maxima[s.axis]).toFixed(1)}`;
        open = true;
        const alone = s.values[i - 1] == null && s.values[i + 1] == null;
        if (alone) el.append(svg('circle', { cx: x(i), cy: y(v, maxima[s.axis]), r: 3, class: `gscai-dot ${s.cls}` }));
      });
      el.append(svg('path', { d: path, class: `gscai-line ${s.cls}` }));
    });

    const cursor = svg('line', { y1: PAD.top, y2: PAD.top + innerH, class: 'gscai-cursor', visibility: 'hidden' });
    el.append(cursor);
    el.addEventListener('mousemove', (event) => {
      const box = el.getBoundingClientRect();
      const px = ((event.clientX - box.left) / box.width) * w;
      const i = Math.max(0, Math.min(dates.length - 1, Math.round(((px - PAD.left) / innerW) * (dates.length - 1))));
      cursor.setAttribute('x1', x(i));
      cursor.setAttribute('x2', x(i));
      cursor.setAttribute('visibility', 'visible');
      tooltip.show(i, event);
    });
    el.addEventListener('mouseleave', () => {
      cursor.setAttribute('visibility', 'hidden');
      tooltip.hide();
    });
    return el;
  }

  root.GSCAI = Object.assign(root.GSCAI || {}, { chart: { draw, labelIndexes } });
  if (typeof module !== 'undefined') module.exports = { labelIndexes };
})(globalThis);
