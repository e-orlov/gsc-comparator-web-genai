// Local stand-in for Search Console with made-up numbers, for checking the UI without an
// account and for taking the README screenshots. It imitates only what the extension needs.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const DAY = 86400000;
const FIRST = Date.UTC(2025, 7, 2, 12);
const LAST = Date.UTC(2026, 11, 1, 12);
const AI_START = Date.UTC(2026, 4, 18, 12);

const nativeItem = (icon, text) => `<span role="menuitem" class="item"><i>${icon}</i>${text}</span>`;
const page = `<!doctype html><html><head><meta charset="utf-8"><title>Mock report</title>
<link rel="stylesheet" href="/src/panel.css">
<script>window.WIZ_global_data = {"SNlM0e":"mock","S06Grb":"100000000000000000001","FdrFJe":"1","cfb2h":"mock","eptZe":"/_/SearchConsoleAggReportUi/"};</script>
<style>
body{background:#f0f4f9;font-family:Roboto,Arial,sans-serif;margin:24px;color:#202124}
.card{background:#fff;border-radius:8px;padding:16px;margin-bottom:16px}
.top{display:flex;gap:24px;align-items:flex-start;margin-bottom:16px}
#dialog{background:#fff;border-radius:12px;box-shadow:0 4px 18px rgba(60,64,67,.3);padding:20px 24px;width:380px}
#dialog h2{font-weight:400;font-size:20px;margin:0 0 14px}
.tabs{display:flex;gap:24px;font-size:14px;border-bottom:1px solid #dadce0;margin-bottom:16px}
.tabs span{padding-bottom:8px}.tabs .on{color:#1a73e8;border-bottom:3px solid #1a73e8}
.select{border:1px solid #bdc1c6;border-radius:4px;padding:12px 14px;font-size:14px;display:flex;justify-content:space-between}
.vs{font-size:13px;color:#5f6368;margin:10px 0}
.cancel{display:inline-block;margin-top:14px;color:#1a73e8;font-size:14px;cursor:pointer}
#export{width:230px}
#export .button{display:block;margin-left:auto;width:96px;text-align:center;background:#dadce0;border-radius:4px;padding:9px 0;font-size:14px;color:#3c4043;margin-bottom:4px}
#menu{width:192px;max-height:152px;background:#fff;box-shadow:0 3px 12px rgba(60,64,67,.35);margin-left:auto}
.item{display:flex;align-items:center;position:relative;height:40px;padding-left:64px;font-size:14px;color:#222}
.item i{position:absolute;left:24px;width:20px;height:20px;border-radius:3px;background:#80868b;color:#fff;font:700 8px/20px Arial;text-align:center}
</style></head><body>
<div class="top">
<div id="dialog" role="dialog"><h2>Search type</h2><div class="tabs"><span>Filter</span><span class="on">Compare</span></div>
<div role="tabpanel"><div class="select">Web: text <span>&#9662;</span></div><div class="vs">vs.</div>
<div role="listbox" class="select">Image <span hidden>Web: multimodal</span><span>&#9662;</span></div></div>
<div role="button" tabindex="0" class="cancel" onclick="document.getElementById('dialog').hidden=true">Cancel</div></div>
<div id="export"><span class="button">&#11015; EXPORT</span>
<div id="menu" role="menu" style="max-height:152px"><div style="max-height:152px;overflow:auto"><div style="padding:16px 0">
${nativeItem('+', 'Google Sheets')}${nativeItem('X', 'Download Excel')}${nativeItem('CSV', 'Download CSV')}
</div></div></div></div>
</div>
<div role="main"><div class="card"><c-wiz><div><span>Total clicks</span></div><div>native chart</div></c-wiz></div><div class="card">Search Console tables</div></div>
<script src="/src/data.js"></script><script src="/src/chart.js"></script><script src="/src/hints.js"></script><script src="/src/pages.js"></script><script src="/src/export.js"></script><script src="/src/schedule.js"></script><script src="/src/content.js"></script></body></html>`;

const noise = (a, b) => 1 + 0.045 * Math.sin(a * 12.9898 + b * 78.233) + 0.025 * Math.sin(a * 0.73 + b);

// Size of a set of URLs, depending on the page filter.
function profile(filters) {
  const text = JSON.stringify(filters);
  if (text.includes('rental')) return { size: 0.3, ai: 1.35, seed: 2 };
  if (text.includes('contact')) return { size: 0.17, ai: 0.55, seed: 5 };
  return { size: 1, ai: 1, seed: 1 };
}

function day(t, source, kind) {
  const i = Math.round((t - FIRST) / DAY);
  const weekday = new Date(t).getUTCDay();
  const week = [0.72, 1.1, 1.08, 1.05, 1.0, 0.9, 0.68][weekday];
  const trend = 460000 - i * 330 + 22000 * Math.sin(i / 23);
  const impressions = Math.round(trend * week * kind.size * noise(i, kind.seed));
  if (source === 1) {
    const clicks = Math.round(impressions * 0.024 * noise(i, kind.seed + 9));
    return [t, [clicks, impressions, clicks / impressions, 7]];
  }
  if (t < AI_START) return null;
  const share = (0.19 + 0.09 * Math.min(1, (t - AI_START) / (200 * DAY))) * kind.ai * noise(i, kind.seed + 3);
  const ai = Math.round(impressions * share);
  const clicks = Math.round(ai * 0.0205 * noise(i, kind.seed + 4));
  return [t, [clicks, ai, clicks / ai]];
}

const parseDate = (s) => Date.UTC(s.slice(0, 4), s.slice(4, 6) - 1, s.slice(6, 8), 12);

// The first and last day of a requested range, as Search Console encodes it.
function bounds(range, current) {
  if (typeof range[0] === 'string') return [parseDate(range[0]), parseDate(range[1])];
  const [, , days, months, comparison] = range;
  const length = days || Math.round(months * 30.4);
  if (!comparison) return [LAST - (length - 1) * DAY, LAST];
  const shift = comparison === 2 ? 364 : length;
  return [current[0] - shift * DAY, current[1] - shift * DAY];
}

function series(source, [from, to], kind) {
  const rows = [];
  for (let t = Math.max(from, FIRST); t <= Math.min(to, LAST); t += DAY) {
    const row = day(t, source, kind);
    if (row) rows.push(row);
  }
  return rows;
}

const SLUGS = ['', 'insurance/legal/', 'my-account/', 'contact/', 'service/cancellation/', 'insurance/legal/rental/',
  'insurance/health/', 'service/find-a-lawyer/', 'guide/rent-increase/', 'guide/deposit-refund/', 'guide/waiting-period/',
  'insurance/dental/', 'guide/legal-costs/', 'contact/locations/', 'guide/subletting/', 'insurance/employment/',
  'service/claims/', 'guide/neighbour-law/', 'insurance/liability/car/', 'guide/pension-income/', 'insurance/package/',
  'guide/viewing-rights/', 'contact/email/', 'guide/noise-complaints/', 'insurance/landlord/', 'guide/maintenance/',
  'service/downloads/', 'guide/garden-rules/'];

function pageRows(source, [from, to], kind) {
  const cell = (entries) => entries.reduce((c, [i, v]) => { c[i] = v; return c; }, []);
  const days = (to - from) / DAY + 1;
  const earlier = to < LAST - 20 * DAY;
  return SLUGS.map((slug, i) => {
    const drift = earlier ? noise(i, 11) * (1 + 0.3 * Math.sin(i * 2.1)) : 1;
    const web = Math.round((1900 * days * kind.size * drift) / (i * 0.8 + 1));
    const impressions = Math.round(web / (0.03 + 0.05 * Math.abs(Math.sin(i * 0.9))));
    const impressionShare = (0.1 + 0.35 * Math.abs(Math.cos(i * 1.3))) * (earlier ? 0.9 : 1);
    const share = impressionShare * (0.55 + 0.4 * Math.abs(Math.sin(i * 1.7 + 0.4)));
    const clicks = source === 1 ? web : Math.round(web * share);
    const shown = source === 1 ? impressions : Math.round(impressions * impressionShare);
    return [[cell([[40, `https://www.example.com/${slug}`]]), cell([[1, clicks], [8, 5]]), cell([[1, shown], [8, 6]])]];
  });
}

const answer = (id, payload) => `)]}'\n\n1\n${JSON.stringify([['wrb.fr', id, JSON.stringify(payload)]])}\n`;

const createServer = () => http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.endsWith('/data/batchexecute')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      // A property named "broken" answers with a server error, to test the error message.
      if (body.includes('broken')) { res.statusCode = 500; return res.end(); }
      const args = JSON.parse(JSON.parse(new URLSearchParams(body).get('f.req'))[0][0][1]);
      const [, , dates, filters] = args[5];
      const source = args[5].at(-1);
      const kind = profile(filters);
      const current = bounds(dates[0]);
      if (args[1] === 32) return res.end(answer('nDAfwb', [args, [pageRows(source, current, kind)]]));
      const payload = [args, [series(source, current, kind), [null, [0, 0, 0]]]];
      if (dates[1]) payload.push(1, [0], [series(source, bounds(dates[1], current), kind), [null, [0, 0, 0]]]);
      return res.end(answer('OLiH4d', payload));
    });
    return;
  }
  if (url.pathname.startsWith('/src/')) {
    const file = path.join(root, 'src', path.basename(url.pathname));
    res.setHeader('content-type', file.endsWith('.css') ? 'text/css' : 'text/javascript; charset=utf-8');
    return fs.createReadStream(file).on('error', () => { res.statusCode = 404; res.end(); }).pipe(res);
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(page);
});

if (require.main === module) createServer().listen(4173, '127.0.0.1');

module.exports = { createServer, bounds, series, profile, pageRows, AI_START };
