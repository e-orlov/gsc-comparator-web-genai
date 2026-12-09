# Web vs. AI Compare for Google Search Console™

An unofficial Chrome extension that puts the Web (organic) performance report of Google Search Console next to the Generative AI report: totals, daily charts, pages, date comparisons, page comparisons and a CSV export.

The screenshots below come from the demo page in `tests/` and show made-up data. The panel is the real one. The Search Console elements around it (the dialog and the Export menu) are simplified imitations.

## Requirements

- Chrome on a desktop computer.
- A Google account with access to the Search Console property.
- A property that has the Generative AI report. According to [Google's help page](https://support.google.com/webmasters/answer/16984139?hl=en), the report may not appear if a property has not received enough impressions in generative AI features.
- The Search Console interface in English.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Reload any open Search Console tab.

To share the extension, give a colleague a copy of this folder. After the files change, click the reload icon on the extension's card in `chrome://extensions` and reload the Search Console tab.

## Web already includes Generative AI

According to Google's documentation, Web already includes Generative AI: the help page for the [Generative AI performance report](https://support.google.com/webmasters/answer/16984139?hl=en) says that the report "includes data from the Web search type in the Performance report (Search results)".

So the comparison sets a part against the whole. **Do not add the two numbers.** Google does not state in so many words that every AI click and impression is in the Web totals, and with filters some pages show more AI than Web.

## Open the comparison

1. Open **Performance > Search results**.
2. Click **Search type**, then the **Compare** tab.
3. Click **Web vs. Generative AI** below the two dropdowns.

![The Search type dialog with the extra option Web vs. Generative AI](docs/images/01-open-comparison.png)

The panel replaces the native chart until you click **Close comparison**. It follows the date range, the search type (Web text or multimodal) and the page, country and device filters of the report. The Search Console tables below the panel keep showing the Web report only.

## Web and Generative AI over time

![Cards for clicks, impressions and CTR with daily charts for Web and Generative AI](docs/images/02-web-vs-ai.png)

- The cards show Web next to AI, and the AI share of Web. For CTR they show the difference in percentage points.
- There is one chart per selected metric, with one point per day. Hover a chart for the exact values.
- Without a date comparison, totals cover only the days that have Generative AI data, for Web as well, so both sides use the same days. AI data does not go back as far as Web data. The note under the charts names the dates.

## Panel options

![The panel with Web minus AI, two axes and the explanation box open](docs/images/06-settings.png)

| Option | What it does |
|---|---|
| **Clicks**, **Impressions**, **CTR** cards | Select which metrics are charted. |
| **Web (includes AI)** | The normal Web report. |
| **Web minus AI (estimate)** | Web with the AI numbers subtracted, in the cards, charts and page table. |
| **i** next to that switch | Opens an explanation of the numbers, with a link to Google's help page. |
| **Shared axis** / **Two axes** | One scale for both lines, or a separate scale for AI on the right. CTR always uses one scale. |
| Small **i** buttons | Explain the dialog entry, the panel, the cards, the axes, the charts and the page table. Column headings explain themselves on hover. |
| **Close comparison** | Brings back the native chart. |

## Pages: Web vs. Generative AI

![Table of pages with Web and AI clicks, impressions, AI share and CTR](docs/images/03-pages-table.png)

- Each URL is listed with Web and AI clicks, impressions, AI share and CTR. In a date comparison the table shows the change instead, and the earlier value on hover.
- Click a column to sort. **Filter by URL** narrows the list. The table shows 25 rows per page.
- The table loads after the charts.

## Compare two periods

Pick a comparison in the report (**More > Compare**): previous period, year over year or custom dates.

![Date comparison with the earlier period drawn dashed](docs/images/04-date-comparison.png)

- Cards show both periods, the change for Web and AI, and the change of the AI share. The earlier period is drawn dashed. Both periods are aligned day by day from their first day.
- **Web covers the full periods**, as in the native report. AI covers the days that have AI data.
- If AI data is missing on some days of a period, the AI change compares daily averages and is marked "per day". The AI share covers only those days.
- If a period has no AI data, there is no AI change figure. A year over year comparison has an AI figure only once AI data exists for both years.
- Periods of different length are compared as totals. The note under the charts says so.

## Compare two sets of pages

Use **Add filter > Page > Compare** in the report. Every condition works: URLs containing, not containing, exact URL, matches regex and doesn't match regex.

![Comparison of two sets of URLs with a button to load the page table](docs/images/05-page-comparison.png)

- The first set is solid, the second dashed. Both cover the same dates. There is no change figure, because these are different pages.
- A page that matches both conditions counts in both sets.
- The page table loads only when you click **Load pages**, one set at a time.
- A page comparison cannot be combined with a date comparison.

## Export to CSV

While the panel is open, the native **Export** menu of the Search results report has one more entry, **Export comparison**.

![The Export menu with the extra entry Export comparison](docs/images/07-export-menu.png)

It downloads the table **Pages: Web vs. Generative AI**. The entry is not there on the Generative AI report page: the native export there contains AI data only.

| Mode | Columns after `Page` |
|---|---|
| One period | Web clicks, AI clicks, AI share of Web clicks, the same three for impressions, Web CTR, AI CTR |
| Date comparison | Clicks and impressions of Web and AI for both periods with their changes, CTR for both periods |
| Page comparison | The columns of one period, with a `Set` column first and both sets in one file |

- **What changes the file:** the date range and the filters of the report. **What does not:** the URL box, the sort order and the pager of the panel, and the **Web minus AI** switch. The file always holds all rows of the table, with the normal Web numbers.
- Each column header carries the dates its numbers cover, for example `AI clicks before (2026-05-18 to 2026-06-01)`. `(no data)` means there is no AI data for that period. If the two sets of a page comparison cover different dates, both are listed with a `/`.
- The file name carries the property and the dates of the Web columns, for example `example.com-Web-vs-AI-Pages-2026-11-04_2026-12-01.csv`. A date comparison adds `-vs-` and the second period. A page comparison adds `two-sets`.
- Rows are sorted by Web clicks. Unknown values are empty cells.
- The file is comma separated UTF-8. A German Excel may put everything into one column when you double-click the file; use the data import instead.
- URLs are written as in the native Search Console export, so the files can be joined by URL.
- For a period that lies entirely before the AI data, the panel says there is no AI data, but the export still works: it holds the Web values, and the AI columns are empty and marked `(no data)`.

## Daily export to Google Sheets

While the panel is open, the **Export** menu also has **Schedule daily export**. Signing in to Search Console does not let an extension write to your Drive, so Google asks for that once per Google account. The extension explains this before Google’s window opens: if there is a checkbox for Google Drive files, tick it. Google does not always show one, so no checkbox is fine.

![Google’s window with the checkbox for Google Drive files](images/consent-checkbox.png)

The checkbox appears in the first window for an account. If you click **Continue** without it, the next window has no checkbox: it only asks for Drive, and **Continue** there grants it. It creates a spreadsheet in your Google Drive and then appends one day of data at a time, for the property and the filters of the report at the moment you click. Changing the filters later does not change that export. Build a time series on it, for example in Looker Studio.

- **Sign-in is needed, an open tab is not.** To read a day, the Google account of the export must be signed in to Search Console in this Chrome. It does not have to be the active or first one, and no Search Console tab needs to be open: the extension opens one in the background and closes it again.
- **If nobody is signed in, the export of that day does not happen, but nothing is lost.** The list in the Export menu keeps showing when the next export is due. The extension checks again every hour and, once you have signed in, writes all missed days one by one, with a line about the gap in the Log tab. So you can sign in whenever it suits you; the data simply arrives later.
- **Chrome must be running**, for instance on a server. The export becomes due at 12:00 local time and is checked every hour. For each run the extension opens the report in a background tab and closes it again.
- **Data is three days old.** Newer numbers can still change.
- **Missed days are caught up**, each written on its own, oldest first. A new schedule starts with one day; it does not load older history.
- **Everything runs on your Search Console sign-in.** The first time, Google asks you to allow that account access to the files this extension creates. The spreadsheet belongs to the same account. Whether Chrome itself is signed in, and with which address, does not matter.
- **An export belongs to the Google account it was created in.** It is listed only there. Signing out and in again, another order of accounts (`/u/1/` becoming `/u/0/`) or a restart do not change that: the export looks for its account among the signed-in ones and never uses another one, even with access to the same property. While that account is signed out, the export waits and says so in the Log tab.
- Removing the extension deletes the schedules. Switching it off keeps them.
- If an export has no access to Google Sheets, its line shows **Allow access**, which explains the step and opens Google’s window again.
- **Which exports run** is listed at the bottom of the **Export** menu for the open property, with their filters, whether the panel is open or not. Each line has **Open** for its spreadsheet and **Stop**, which asks for a second click. Each line shows roughly when the next export happens, for example “in around 3 hours”; Chrome decides the exact minute. Hover a line to see the last run. Stopping keeps the spreadsheet; scheduling again starts a new one.
- **One schedule per set of filters.** Filter the report by `/folder-1/` and schedule, then by `/folder-2/` and schedule again: each gets its own spreadsheet, with its own top 1,000 pages and its own totals. The spreadsheet name shows the filter, for example `example.com_folder-1_organic_genai_gsc_export`.

| Tab | Columns |
|---|---|
| **Pages** | `export_date`, `data_date`, `page`, `web_clicks`, `web_impressions`, `ai_clicks`, `ai_impressions`, `ai_share_clicks`, `ai_share_impressions` |
| **Totals** | The same without `page`, one row per day for the whole property |
| **Log** | One line per written day, and one per day on which something failed |

- Use `data_date` as the time axis.
- Do not average the share columns. Add a calculated field instead, as described below.
- **Pages** holds the top 1,000 URLs of the Web report and of the Generative AI report together. A URL missing from a list that was cut off has empty cells, not zeros. The Log tab says when that happened.
- A spreadsheet holds at most 10 million cells. At 1,000 URLs a day that is about three years.

### AI share over weeks and months in Looker Studio

A share is a fraction, so a weekly share is not the average of seven daily shares: busy days weigh more. Looker Studio has no ready setting for this, so it needs a **calculated field** (a custom formula) that sums first and divides afterwards. In the data source choose **Add a field**, enter the formula and set its type to **Percent**. A field created in the data source can be used in every chart of the report.

| Field | Formula |
|---|---|
| `ai_share_clicks_calc` | `SUM(ai_clicks) / SUM(web_clicks)` |
| `ai_share_impressions_calc` | `SUM(ai_impressions) / SUM(web_impressions)` |

Use the **Totals** tab for the share of the whole property. Its rows are complete, while the **Pages** tab holds at most the top 1,000 URLs a day, so its sums can fall short of the property totals. Example with made-up numbers for three days:

| data_date | web_clicks | ai_clicks | `ai_share_clicks` (daily column) |
|---|---|---|---|
| 2026-12-04 | 6,000 | 1,500 | 25.00% |
| 2026-12-05 | 3,000 | 900 | 30.00% |
| 2026-12-06 | 4,000 | 1,000 | 25.00% |
| **Three days** | **13,000** | **3,400** | **26.15%** with `SUM(ai_clicks) / SUM(web_clicks)`, but **26.67%** if the three daily shares are averaged |

On a time series chart with daily steps both fields show the same value for each day. The calculated field becomes necessary as soon as the steps are weeks or months, or the chart is a scorecard or table over a period. Looker Studio can change a field back to **Number** when a report is copied; if values appear as `0.2481`, set the type to **Percent** again.

Setting up your own build needs a Google Cloud project with the Google Sheets API enabled and an OAuth client of the type "Web application" whose authorized redirect URI is `https://<extension id>.chromiumapp.org/`. Its client ID goes into `CLIENT_ID` in `src/background.js`; no client secret is used.

## Reading the numbers

- **Web minus AI is an estimate.** Google does not say how an impression is counted when your site appears both in an AI answer and in the classic results. Where Search Console reports more AI than Web, the value is a dash.
- **AI share above 100%** can appear for single pages, mostly with filters. Search Console itself reports these numbers.
- **Page sums differ from the totals.** The table counts by URL, the cards and charts by property.
- **Search Console returns at most 1,000 pages per list.** A URL missing from a complete list counts as zero. A URL missing from a list that was cut off is unknown and shown as a dash.
- With filters applied, Search Console may report partial totals.

## Not supported

- Query filters and query comparisons. The Generative AI report has no queries.
- Search appearance filters.
- Country and device comparisons, search type comparisons, and country filters other than a single included country.
- The 24 hours view.
- The Image, Video and News search types.
- Weekly or monthly charts. The panel always shows days.
- Tables for countries and devices.

## If something goes wrong

- **A message in the panel** names a view that cannot be compared. Change the filter it mentions.
- **Loading takes long.** Search Console sometimes answers slowly, and the native report is slow then too. The chart appears before the page table.
- **"Export failed: The report changed."** The report changed while the table was loading. Choose the export again.
- **"Unexpected response from Search Console."** Google may have changed its internal format. See Maintenance.
- **The option is missing in the Search type dialog.** Check that the interface is in English, that the extension is on, and reload the tab.

## Privacy

The extension has no server and no analytics. It requests data only from `search.google.com`, in your own session. A CSV export saves a file to your downloads folder. Each user sees only what their Google account can already see.

If you schedule the daily export, the data goes to the spreadsheet in your own Google Drive, through `sheets.googleapis.com`. The browser then stores the schedule: the numeric ID of the Google account, property, filters, spreadsheet ID and the result of the last run. Without a schedule nothing is stored.

## Maintenance

Search Console has no public API for the Generative AI report, so the extension uses the internal requests that the interface itself sends. Google can change them without notice. The request and response formats live in `src/data.js`.

| File | Content |
|---|---|
| `src/data.js` | Reads the report address, requests the data, calculates totals and changes |
| `src/content.js` | Dialog entry, panel, Export menu entry |
| `src/chart.js` | Line chart |
| `src/pages.js` | Page table |
| `src/export.js` | CSV file |
| `src/schedule.js` | Days, rows and cells of the daily export |
| `src/background.js` | Service worker that runs the daily export |
| `src/hints.js` | Texts of the **i** buttons |
| `src/panel.css` | Styles |

The interface hooks rely on English texts such as "Total clicks", "Cancel" and the Export menu entries. A second signed-in Google account (addresses with `/u/1/`) works too.

## Tests

Tests, the demo page and the screenshots need Node.js (22 or newer) and no packages.

```
node --test tests/*.test.js
node tests/mock-server.js
node tests/screenshots.js
```

- The first command runs the tests of the logic and the interface test (`tests/gui.test.js`).
- `tests/outage.test.js` plays several days of the daily export hour by hour with a virtual clock: weekends off, a month off, a power cut during a write, no network, a lost alarm. Chrome and Google are stand-ins, so it checks the logic, not how a real Chrome wakes up.
- The interface test loads the extension files on the demo page in your installed Chrome, headless and with a throwaway profile. It checks the dialog entry, the panel and its totals, the switches, the page table, the CSV export, date and page comparisons and the error messages. Without Chrome it is skipped; set `CHROME` to the browser's path if it is not found.
- The interface test cannot notice that Google changed its page or its data format. After such a change, or before a release, check a real report as well.

The demo page runs at http://localhost:4173/search-console/performance/search-analytics?resource_id=sc-domain%3Aexample.com

## License

[MIT](LICENSE)

Google Search Console is a trademark of Google LLC. Use of this trademark is subject to Google Permissions. This extension is not affiliated with or endorsed by Google.
