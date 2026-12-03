// Takes the README screenshots from the local demo page (made-up data) with the installed
// Chrome in headless mode, using a throwaway profile. Run: node tests/screenshots.js
// Set CHROME to the browser's path if it is not in the default Windows location.
const fs = require('node:fs');
const path = require('node:path');
const { launch, sleep } = require('./browser.js');
const { createServer } = require('./mock-server.js');

const OUT = path.join(__dirname, '..', 'docs', 'images');

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com`;
  let browser;
  try {
    browser = await launch();
    const { send, run } = browser;
    await send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 900, deviceScaleFactor: 1.5, mobile: false });

    const open = async (query, { panel = true } = {}) => {
      await browser.navigate(base + query);
      if (panel) {
        await run("document.querySelector('.gscai-entry').click();");
        await sleep(1200);
        // The demo's own Export menu would sit above the panel.
        await run("document.querySelector('.top').style.display = 'none';");
      }
    };
    // area: JavaScript returning [top element, bottom element or bottom pixel].
    const shot = async (name, area, pad = 0) => {
      const clip = await run(`const [a, b] = ${area};
        const r = a.getBoundingClientRect();
        const bottom = typeof b === 'number' ? r.top + b : (b || a).getBoundingClientRect().bottom;
        return { x: r.left + scrollX - ${pad}, y: r.top + scrollY - ${pad}, width: r.width + ${2 * pad}, height: bottom - r.top + ${2 * pad}, scale: 1 };`);
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
      console.log(name, Math.round(clip.width), 'x', Math.round(clip.height));
    };
    const press = (label) => run(`[...document.querySelectorAll('.gscai-panel button')].find((b) => b.textContent === ${JSON.stringify(label)}).click(); await new Promise((r) => setTimeout(r, 300));`);
    const q = (selector) => `document.querySelector('${selector}')`;
    const untilCharts = `[${q('.gscai-panel')}, ${q('.gscai-panel > .gscai-notes')}]`;

    await open('&num_of_months=6', { panel: false });
    await shot('01-open-comparison.png', `[${q('#dialog')}]`, 12);

    await open('&num_of_months=6');
    await shot('02-web-vs-ai.png', untilCharts);
    await shot('03-pages-table.png', `[${q('.gscai-pages')}, 470]`, 12);

    await open('&num_of_days=28&compare_date=PREV');
    await shot('04-date-comparison.png', untilCharts);

    await open('&num_of_days=28&page=*rental&compare_page=*contact');
    await shot('05-page-comparison.png', `[${q('.gscai-panel')}, ${q('.gscai-sets')}]`);

    await open('&num_of_days=28');
    await press('Web minus AI (estimate)');
    await press('Two axes');
    await run(`${q('.gscai-info')}.click(); await new Promise((r) => setTimeout(r, 300));`);
    await shot('06-settings.png', `[${q('.gscai-panel')}, ${q('.gscai-chart')}.getBoundingClientRect().bottom - ${q('.gscai-panel')}.getBoundingClientRect().top + 3]`);

    await open('&num_of_days=28');
    await run(`${q('.top')}.style.display = 'flex'; ${q('#dialog')}.hidden = true; await new Promise((r) => setTimeout(r, 600));`);
    await shot('07-export-menu.png', `[${q('#export')}]`, 12);
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
