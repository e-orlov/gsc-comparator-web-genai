# Privacy policy: Web vs. AI Compare for Google Search Console™

Last updated: December 8, 2026

This policy covers the Chrome extension "Web vs. AI Compare for Google Search Console™". The extension is unofficial and is not affiliated with or endorsed by Google.

## What the extension handles

The extension works only on Google Search Console pages at search.google.com. There it handles:

- the address of the open report, which names the property, the dates and the filters;
- parts of the page, so that it can add its option, panel and export entry;
- the request tokens contained in the Search Console page, which are needed to request data;
- the numeric ID of the signed-in Google account, as contained in that page, so that a scheduled export stays with its account;
- the performance data of the open property: clicks, impressions, CTR, position, dates and page URLs.

It does not read passwords or cookies. Your browser attaches your Google cookies to the requests, as it does for any request from that page.

If you schedule the daily export, it also handles a short-lived access token for Google Sheets, which Google issues to the Search Console account of the export after you allow it. The permission covers only files that the extension creates (scope drive.file). The openid scope is used to check that the token belongs to that account. The token is kept in memory only.

## How it is used

The data is used only to show the comparison of Web and Generative AI performance, to create the CSV file when you choose "Export comparison", and to write the daily export that you schedule.

## Where it goes

The data is processed in your browser. It is requested from search.google.com, over HTTPS, in your own signed-in session. The request tokens go nowhere else.

Only if you schedule the daily export, performance data is sent over HTTPS to sheets.googleapis.com and written to a spreadsheet in your own Google Drive. For the access token the extension contacts accounts.google.com and openidconnect.googleapis.com.

The developer receives no data. The extension has no server, no analytics and no advertising. Data is not sold, shared with third parties or used to determine creditworthiness or for lending.

## Storage

Without a scheduled export the extension stores nothing in your browser, and data it has loaded is gone when you reload or close the tab. With one, the browser stores the numeric ID of the Google account, the property, the filters, the ID of the spreadsheet and the date and result of the last run, until you stop the export or remove the extension.

A CSV file is saved to your downloads folder only when you export it. CSV files and spreadsheets stay under your control; removing the extension does not delete them.

## Limited use

The use of information received from Google services adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Removing the extension

You can turn off or remove the extension at any time in chrome://extensions.

## Changes and contact

Changes to this policy are published at this address with a new date. For questions, open an issue at https://github.com/e-orlov/gsc-comparator-web-genai/issues
