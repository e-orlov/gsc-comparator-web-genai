// Small "i" buttons with a short explanation, shown on hover, keyboard focus or click.
(function (root) {
  'use strict';

  const TEXT = {
    entry: 'Added by the Web vs. AI Compare extension. Opens a comparison panel in place of the chart, for the property, dates and filters of this report.',
    panel: 'Search Console\u2019s Web report next to its Generative AI report, for the property, dates and filters selected above. Your browser reads both in your own session.',
    clicks: 'Clicks to your site from Google Search: Web next to AI Overviews and AI Mode. In the chart the blue line is Web, the orange one AI.',
    impressions: 'How often links to your site were shown: Web next to AI Overviews and AI Mode. In the chart the blue line is Web, the orange one AI.',
    ctr: 'Clicks divided by impressions. A difference between two CTR values is given in percentage points (pp).',
    periods: 'The large number is the selected period, "vs." the other one. "per day" means daily averages are compared, because some days have no data.',
    sets: 'The large number is the first set of URLs, "vs." the second one.',
    setPages: 'The URLs of one set, with Web and Generative AI numbers. The lists are large, so they load only when you ask.',
    axis: 'Shared axis: both lines use one scale. Two axes: Generative AI gets its own scale on the right. CTR always uses one scale.',
    chart: 'One point per day. Hover the chart for exact values. The dashed line is the other period in a date comparison, aligned from its first day, or the second set of URLs in a page comparison.',
    schedule: 'Appends one day of data a day to a Google Sheet, after 12:00, while Chrome is running. The Search Console account must be signed in; no tab needs to be open. If it is signed out, nothing is lost: the list of exports shows when the next one is tried, the extension checks again every hour and, once you sign in, writes all missed days one by one and notes the gap in the Log tab. The sheet belongs to that same Search Console account; the sign-in of Chrome itself does not matter.',
    pages: 'Web and Generative AI numbers for each URL. Click a column to sort. Search Console returns at most 1,000 pages per list, and a dash means the value is unknown.',
  };

  let box = null;
  let owner = null;

  function hide() {
    box?.remove();
    box = null;
    owner = null;
  }

  function show(button, text) {
    hide();
    box = document.createElement('div');
    box.className = 'gscai-hint-box';
    box.setAttribute('role', 'tooltip');
    box.textContent = text;
    document.body.append(box);
    owner = button;
    const at = button.getBoundingClientRect();
    const left = Math.min(at.left, window.innerWidth - box.offsetWidth - 12);
    const below = at.bottom + 6 + box.offsetHeight < window.innerHeight;
    box.style.left = `${Math.max(12, left)}px`;
    box.style.top = `${below ? at.bottom + 6 : at.top - box.offsetHeight - 6}px`;
  }

  function create(label, text) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gscai-hint';
    button.textContent = 'i';
    button.setAttribute('aria-label', `About ${label}: ${text}`);
    button.addEventListener('mouseenter', () => show(button, text));
    button.addEventListener('focus', () => show(button, text));
    button.addEventListener('mouseleave', hide);
    button.addEventListener('blur', hide);
    button.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      show(button, text);
    });
    return button;
  }

  // Removes a box whose button has gone, for example because a dialog closed.
  function tidy() {
    if (owner && (!owner.isConnected || !owner.getClientRects().length)) hide();
  }

  root.GSCAI = Object.assign(root.GSCAI || {}, { hints: { TEXT, create, hide, tidy } });
})(globalThis);
