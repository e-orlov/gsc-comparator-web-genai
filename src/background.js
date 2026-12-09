// Service worker: runs the daily export. It opens the Search Console report in a tab of
// its own, lets the content script read one day there, appends it to the spreadsheet and
// closes the tab. A fresh tab cannot be asleep, and the user's tabs stay untouched.
(function (root) {
  'use strict';

  if (typeof importScripts === 'function') importScripts('schedule.js');
  const schedule = root.GSCAI?.schedule || require('./schedule.js');

  const ALARM = 'gscai-daily';
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  // Access to Google Sheets comes from the web sign-in, for the same account as Search
  // Console. Chrome's own sign-in plays no part. The client ID is a public value.
  const CLIENT_ID = '175047471053-l0rma1cnasirv8pek1m0c742qvhr5npj.apps.googleusercontent.com';
  const DRIVE = 'https://www.googleapis.com/auth/drive.file';
  const SCOPES = `${DRIVE} openid`;
  // Google lets the user sign in and leave the box for Drive files unticked.
  const NOT_TICKED = 'Access to Google Drive files was not granted. Try again: tick the checkbox if Google shows one, otherwise just click Continue.';
  const SIGN_IN_AGAIN = 'No access to Google Sheets for the account of this export. Click "Allow access", and sign in to Search Console if asked.';
  const DAYS_PER_RUN = 10;   // keeps one run well within the lifetime of a service worker
  const WAIT_AFTER = 7;      // days: how long missing data counts as "not there yet"
  const NOT_OPENED = 'Search Console did not open. Check that this Chrome is still signed in to the property.';
  const SIGNED_OUT = 'The Google account of this export is not signed in to this Chrome. Sign in to it again.';
  const NO_ACCESS = 'The Google account of this export can no longer open the property.';
  const PREFIXES = ['', ...Array.from({ length: 9 }, (_, i) => `/u/${i + 1}`)];

  function createRunner({ chrome, fetch, now, sleep }) {
    let running = null;

    // A schedule without an account can only be left over from a development build. It is
    // dropped: taking it over could replace the schedule the account has for the same report.
    const jobs = async () => Object.fromEntries(Object.values((await chrome.storage.local.get('jobs')).jobs || {})
      .filter((job) => job.account)
      .map((job) => [schedule.jobId(job), job]));
    // Changes the stored schedules one after the other, so that no change overwrites another
    // one made at the same time. edit() works on the object it gets and returns a result.
    let queue = Promise.resolve();
    function mutate(edit) {
      const done = queue.then(async () => {
        const all = await jobs();
        const result = edit(all);
        await chrome.storage.local.set({ jobs: all });
        return result;
      });
      queue = done.catch(() => {});
      return done;
    }
    // Changes one job. A job that was stopped meanwhile stays stopped.
    const update = (id, change) => mutate((all) => (all[id] ? Object.assign(all[id], change) : null));

    const tokens = new Map(); // account -> { value, expires }

    // Asks Google for an access token of one account, by its ID. Silent unless interactive.
    async function signIn(account, interactive) {
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: chrome.identity.getRedirectURL(),
        response_type: 'token',
        scope: SCOPES,
        login_hint: account,
        // A window always shows the consent again, so a box left unticked can be ticked.
        prompt: interactive ? 'consent' : 'none',
      })}`;
      // A service worker is stopped when idle; the user may take a while in that window.
      const awake = interactive && setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
      let answer;
      try {
        answer = await chrome.identity.launchWebAuthFlow(interactive
          ? { url, interactive: true }
          : { url, interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 15000 });
      } finally {
        if (awake) clearInterval(awake);
      }
      const result = new URLSearchParams(new URL(answer).hash.slice(1));
      const value = result.get('access_token');
      if (!value) throw new Error(`Google did not grant access to Google Sheets (${result.get('error') || 'no token'}).`);

      const granted = result.get('scope');
      if (granted && !granted.split(' ').includes(DRIVE)) throw new Error(NOT_TICKED);

      // The hint is only a hint: check whose token this is before using it.
      const who = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${value}` } });
      if (!who.ok || (await who.json()).sub !== account) {
        throw new Error('Access was granted for another Google account than the one of this Search Console.');
      }
      tokens.set(account, { value, expires: now().getTime() + (Number(result.get('expires_in')) || 3600) * 1000 });
      return value;
    }

    async function token(account) {
      const cached = tokens.get(account);
      if (cached && cached.expires - now().getTime() > 60000) return cached.value;
      return signIn(account, false).catch(() => { throw new Error(SIGN_IN_AGAIN); });
    }

    // For a new schedule: without a window where possible, with one where Google needs it.
    const grant = (account) => token(account).catch(() => signIn(account, true));

    async function sheets(account, path, body, retried) {
      const access = await token(account);
      const response = await fetch(`${SHEETS}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status === 401 && !retried) {
        tokens.delete(account);
        return sheets(account, path, body, true);
      }
      if (!response.ok) {
        const detail = await response.json().then((j) => j.error?.message, () => null);
        if (response.status === 403 && /insufficient authentication scopes/i.test(detail)) {
          tokens.delete(account);
          throw new Error(SIGN_IN_AGAIN);
        }
        throw new Error(`Google Sheets answered with HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      }
      return response.json();
    }

    const write = (job, requests) => sheets(job.account, `/${job.spreadsheetId}:batchUpdate`, { requests });

    // Protects against writing a day twice, whatever happened to the stored state.
    async function alreadyWritten(job, day) {
      const answer = await sheets(job.account, `/${job.spreadsheetId}/values/Totals!B2:B?valueRenderOption=UNFORMATTED_VALUE`);
      return (answer.values || []).some((row) => row[0] === schedule.serial(day));
    }

    async function openTab(url) {
      try {
        return await chrome.tabs.create({ url, active: false });
      } catch {
        // Chrome can run without any window, for instance on a server.
        const window = await chrome.windows.create({ url, focused: false });
        return window.tabs[0];
      }
    }

    // Waits for the content script to say whose page this is. Null if it never does.
    async function whoIsThere(tabId, seconds) {
      for (let i = 0; i < seconds; i++) {
        await sleep(1000);
        const answer = await chrome.tabs.sendMessage(tabId, { type: 'gscai-ping' }).catch(() => null);
        if (answer?.ok) return answer;
      }
      return null;
    }

    // A tab with the report, signed in as the account of the job. Which number that
    // account has today is found by looking: first the last one, then the others.
    async function openReport(job, day) {
      const prefixes = [...new Set([job.prefix, ...PREFIXES])];
      const seen = new Set();
      let silent = 0;
      for (const prefix of prefixes) {
        const tab = await openTab(schedule.reportUrl({ ...job, prefix }, day));
        let keep = false;
        try {
          await chrome.tabs.update(tab.id, { autoDiscardable: false });
          const page = await whoIsThere(tab.id, prefix === job.prefix ? 60 : 20);
          if (!page) {
            if (++silent === 3) break;
            continue;
          }
          if (page.account === job.account) {
            if (!page.report) throw new Error(NO_ACCESS);
            keep = true;
            return { tab, prefix };
          }
          // An unused number leads back to an account already seen: no more to try.
          if (seen.has(page.account) && prefix !== job.prefix && prefix !== '') break;
          seen.add(page.account);
        } finally {
          if (!keep) await chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
      throw new Error(seen.size ? SIGNED_OUT : NOT_OPENED);
    }

    // Opens the report, calls work(collect, found) and closes the tab again.
    async function withReport(job, day, work) {
      const { tab, prefix } = await openReport(job, day);
      try {
        return await work(async (href) => {
          const answer = await chrome.tabs.sendMessage(tab.id, { type: 'gscai-collect', href });
          if (!answer?.ok) throw new Error(answer?.error || 'Search Console did not answer.');
          return answer.day;
        }, { prefix });
      } finally {
        await chrome.tabs.remove(tab.id).catch(() => {});
      }
    }

    async function runJob(id) {
      let job = (await jobs())[id];
      if (!job) return;
      const days = schedule.pendingDays(job.lastDay, now()).slice(0, DAYS_PER_RUN);
      if (!days.length) return;
      let day = days[0];
      try {
        await withReport(job, day, async (collect, found) => {
          // Remember where the account was found.
          job = await update(id, { prefix: found.prefix });
          if (!job) return;
          for (day of days) {
            // One day, one write.
            if (!(await alreadyWritten(job, day))) {
              const collected = await collect(schedule.reportUrl(job, day));
              const { web, ai } = collected.totals;
              if ((!web || !ai) && schedule.age(day, now()) <= WAIT_AFTER) {
                await update(id, { lastRun: { time: schedule.localTime(now()), ok: true, message: `Waiting for the data of ${day}.` } });
                return;
              }
              if (!(await jobs())[id]) return;
              // A failure that could not be logged then is logged with the next write.
              const missed = job.unlogged
                ? schedule.logRequests(new Date(job.unlogged.at), job.unlogged.day, 'failed', job.unlogged.message) : [];
              await write(job, [...missed, ...schedule.dayRequests(collected, now())]);
              if (missed.length) job = (await update(id, { unlogged: null })) || job;
            }
            job = await update(id, { lastDay: day, lastRun: { time: schedule.localTime(now()), ok: true, message: `Written up to ${day}.` } });
            if (!job) return;
          }
        });
      } catch (error) {
        const previous = (await jobs())[id];
        if (!previous) return;
        const failed = {
          time: schedule.localTime(now()), ok: false, message: error.message, day: schedule.localDay(now()),
          needsAccess: error.message === SIGN_IN_AGAIN,
        };
        const repeat = previous.lastRun && !previous.lastRun.ok
          && previous.lastRun.message === failed.message && previous.lastRun.day === failed.day;
        await update(id, { lastRun: failed });
        // One line per problem and day in the log tab, not one per hour.
        if (!repeat) {
          // Without a sign-in the sheet cannot be written either: remember the line.
          await write(previous, schedule.logRequests(now(), day, 'failed', error.message))
            .catch(() => update(id, { unlogged: previous.unlogged || { at: now().getTime(), day, message: error.message } }));
        }
      }
    }

    // All due exports, one after the other. Calls that overlap share one run.
    function runDue() {
      running ||= (async () => {
        const done = new Set();
        // Looks again after each job: a schedule created during a run is part of it.
        for (;;) {
          const id = Object.keys(await jobs()).find((key) => !done.has(key));
          if (!id) return;
          done.add(id);
          await runJob(id);
        }
      })().finally(() => { running = null; });
      return running;
    }

    async function ensureAlarm() {
      if (!Object.keys(await jobs()).length) return chrome.alarms.clear(ALARM);
      if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
      return true;
    }

    // Asks for access to Google Sheets once and creates the spreadsheet of a new schedule.
    async function start(job) {
      if (!job.account) throw new Error('Could not tell which Google account is open. Reload the page.');
      const id = schedule.jobId(job);
      const all = await jobs();
      if (all[id]) return all[id];
      await grant(job.account);
      const created = await sheets(job.account, '', schedule.spreadsheetBody(job));
      const saved = {
        account: job.account, resource: job.resource, prefix: job.prefix, query: job.query,
        spreadsheetId: created.spreadsheetId, lastDay: null, lastRun: null,
      };
      await mutate((current) => { current[id] = saved; });
      await ensureAlarm();
      return saved;
    }

    async function stop(job) {
      await mutate((all) => { delete all[schedule.jobId(job)]; });
      await ensureAlarm();
    }

    const status = async (job) => (await jobs())[schedule.jobId(job)] || null;

    // The schedules of one property that this account created, oldest first. The request
    // comes from an open report, so the address it names works for the account.
    async function list(job) {
      const alarm = await chrome.alarms.get(ALARM);
      const listed = await mutate((all) => {
        const own = [];
        for (const other of Object.values(all)) {
          if (other.account !== job.account || other.resource !== job.resource) continue;
          other.prefix = job.prefix;
          own.push(other);
        }
        return own;
      });
      // Worked out for the answer only, not stored.
      return listed.map((one) => ({
        ...one,
        next: schedule.nextLabel(schedule.nextExport(one, now(), alarm?.scheduledTime), now()),
      }));
    }

    // Shows Google's window again for an export that lost, or never had, its access.
    async function allow(job) {
      await signIn(job.account, true);
      await update(schedule.jobId(job), { lastRun: null });
    }

    // Whether Google would hand out access without showing a window.
    const hasAccess = (account) => token(account).then(() => true, () => false);

    function handle(message, sender, respond) {
      const actions = {
        'gscai-schedule': () => start(message.job),
        'gscai-stop': () => stop(message.job),
        'gscai-list': () => list(message.job),
        'gscai-allow': () => allow(message.job),
        'gscai-access': () => hasAccess(message.job.account),
      };
      const action = actions[message?.type];
      if (!action) return false;
      action().then(
        (result) => {
          respond({ ok: true, result: result || null });
          if (message.type === 'gscai-schedule' || message.type === 'gscai-allow') runDue();
        },
        (error) => respond({ ok: false, error: error.message }),
      );
      return true; // the answer comes later
    }

    return { start, stop, status, list, allow, hasAccess, runDue, ensureAlarm, handle };
  }

  // What wakes the export: the hourly alarm, the start of Chrome, an update of the extension.
  function connect(chrome, runner) {
    const wake = () => runner.ensureAlarm().then(runner.runDue);
    chrome.runtime.onMessage.addListener(runner.handle);
    chrome.alarms.onAlarm.addListener((alarm) => (alarm.name === ALARM ? runner.runDue() : undefined));
    chrome.runtime.onStartup.addListener(wake);
    chrome.runtime.onInstalled.addListener(wake);
    // Switching the extension off drops its alarm, and switching it on again fires none of
    // the events above. So every start of the service worker looks for the alarm.
    runner.ensureAlarm().catch(() => {});
  }

  if (root.chrome?.alarms) {
    connect(root.chrome, createRunner({
      chrome: root.chrome,
      fetch: (...args) => fetch(...args),
      now: () => new Date(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }));
  }

  if (typeof module !== 'undefined') module.exports = { createRunner, connect };
})(globalThis);
