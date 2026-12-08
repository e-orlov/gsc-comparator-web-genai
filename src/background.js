// Service worker: runs the daily export. It opens the Search Console report in a tab of
// its own, lets the content script read one day there, appends it to the spreadsheet and
// closes the tab. A fresh tab cannot be asleep, and the user's tabs stay untouched.
(function (root) {
  'use strict';

  if (typeof importScripts === 'function') importScripts('schedule.js');
  const schedule = root.GSCAI?.schedule || require('./schedule.js');

  const ALARM = 'gscai-daily';
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  const DAYS_PER_RUN = 10;   // keeps one run well within the lifetime of a service worker
  const WAIT_AFTER = 7;      // days: how long missing data counts as "not there yet"
  const NOT_OPENED = 'Search Console did not open. Check that this Chrome is still signed in to the property.';
  const SIGNED_OUT = 'The Google account of this export is not signed in to this Chrome. Sign in to it again.';
  const NO_ACCESS = 'The Google account of this export can no longer open the property.';
  const PREFIXES = ['', ...Array.from({ length: 9 }, (_, i) => `/u/${i + 1}`)];

  function createRunner({ chrome, fetch, now, sleep }) {
    let running = null;

    // Keyed again on reading, so schedules stored under an older kind of key are still found.
    const jobs = async () => Object.fromEntries(Object.values((await chrome.storage.local.get('jobs')).jobs || {})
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

    async function token(interactive) {
      const result = await chrome.identity.getAuthToken({ interactive });
      const value = typeof result === 'string' ? result : result?.token;
      if (!value) throw new Error('Google did not grant access to Google Sheets.');
      return value;
    }

    async function sheets(path, body, retried) {
      const access = await token(false);
      const response = await fetch(`${SHEETS}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status === 401 && !retried) {
        await chrome.identity.removeCachedAuthToken({ token: access });
        return sheets(path, body, true);
      }
      if (!response.ok) {
        const detail = await response.json().then((j) => j.error?.message, () => null);
        throw new Error(`Google Sheets answered with HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      }
      return response.json();
    }

    const write = (job, requests) => sheets(`/${job.spreadsheetId}:batchUpdate`, { requests });

    // Protects against writing a day twice, whatever happened to the stored state.
    async function alreadyWritten(job, day) {
      const answer = await sheets(`/${job.spreadsheetId}/values/Totals!B2:B?valueRenderOption=UNFORMATTED_VALUE`);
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
          if (job.account ? page.account === job.account : page.report) {
            if (!page.report) throw new Error(NO_ACCESS);
            keep = true;
            return { tab, prefix, account: page.account };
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
      const { tab, prefix, account } = await openReport(job, day);
      try {
        return await work(async (href) => {
          const answer = await chrome.tabs.sendMessage(tab.id, { type: 'gscai-collect', href });
          if (!answer?.ok) throw new Error(answer?.error || 'Search Console did not answer.');
          return answer.day;
        }, { prefix, account });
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
          // Remember where the account was found. A job from before accounts were
          // recorded gets its account here, which also changes its key.
          job = await mutate((all) => {
            if (!all[id]) return null;
            const moved = { ...all[id], prefix: found.prefix, account: all[id].account || found.account };
            delete all[id];
            id = schedule.jobId(moved);
            all[id] = moved;
            return { ...moved };
          });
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
              await write(job, schedule.dayRequests(collected, now()));
            }
            job = await update(id, { lastDay: day, lastRun: { time: schedule.localTime(now()), ok: true, message: `Written up to ${day}.` } });
            if (!job) return;
          }
        });
      } catch (error) {
        const previous = (await jobs())[id];
        if (!previous) return;
        const failed = { time: schedule.localTime(now()), ok: false, message: error.message, day: schedule.localDay(now()) };
        const repeat = previous.lastRun && !previous.lastRun.ok
          && previous.lastRun.message === failed.message && previous.lastRun.day === failed.day;
        await update(id, { lastRun: failed });
        // One line per problem and day in the log tab, not one per hour.
        if (!repeat) await write(previous, schedule.logRequests(now(), day, 'failed', error.message)).catch(() => {});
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
      await token(true);
      const created = await sheets('', schedule.spreadsheetBody(job));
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
    function list(job) {
      return mutate((all) => {
        const own = [];
        for (const [key, other] of Object.entries(all)) {
          if (!job.account || other.resource !== job.resource) continue;
          // Stored before accounts were recorded: it belongs to whoever sees it at its address.
          if (!other.account && other.prefix === job.prefix) {
            delete all[key];
            other.account = job.account;
            all[schedule.jobId(other)] = other;
          }
          if (other.account !== job.account) continue;
          other.prefix = job.prefix;
          own.push(other);
        }
        return own;
      });
    }

    function handle(message, sender, respond) {
      const actions = {
        'gscai-schedule': () => start(message.job),
        'gscai-stop': () => stop(message.job),
        'gscai-list': () => list(message.job),
      };
      const action = actions[message?.type];
      if (!action) return false;
      action().then(
        (result) => {
          respond({ ok: true, result: result || null });
          if (message.type === 'gscai-schedule') runDue();
        },
        (error) => respond({ ok: false, error: error.message }),
      );
      return true; // the answer comes later
    }

    return { start, stop, status, list, runDue, ensureAlarm, handle };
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
