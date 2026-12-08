// Several days of the daily export on a computer that is not always on, played through
// hour by hour with a virtual clock. The real service worker code runs; Chrome, Search
// Console and Google Sheets are stand-ins.
const test = require('node:test');
const assert = require('node:assert');
const schedule = require('../src/schedule.js');
const { createRunner, connect } = require('../src/background.js');

const HOUR = 3600000;
const at = (text) => new Date(`${text}:00`); // local time
const stamp = (date) => schedule.localTime(date);
const job = { account: '111', resource: 'sc-domain:example.com', prefix: '', query: '' };
const days = (from, to) => {
  const list = [];
  for (let day = from; day <= to; day = schedule.addDays(day, 1)) list.push(day);
  return list;
};

function computer(start) {
  const store = {};            // survives a shutdown, like chrome.storage.local
  const sheets = {};           // spreadsheetId -> [{ day, written }]
  const logs = [];
  let alarm = false;           // Chrome keeps alarms, but not always
  let clock = at(start);
  let on = false;
  let worker = null;           // the service worker of the current Chrome session
  const faults = { cut: null, signedOut: false, offline: false, dataDelay: 2 };

  const alive = () => { if (!on) throw new Error('the computer is off'); };

  // A new Chrome session: a fresh service worker over the same stored state.
  function session() {
    const listeners = {};
    const event = (name) => ({ addListener: (listener) => { listeners[name] = listener; } });
    const chrome = {
      storage: {
        local: {
          get: async () => structuredClone(store),
          set: async (values) => { alive(); Object.assign(store, structuredClone(values)); },
        },
      },
      identity: {
        getRedirectURL: () => 'https://id.chromiumapp.org/',
        launchWebAuthFlow: async ({ url }) => {
          if (faults.signedOut) throw new Error('interaction_required');
          return `https://id.chromiumapp.org/#access_token=${new URL(url).searchParams.get('login_hint')}&expires_in=3600`;
        },
      },
      runtime: { getPlatformInfo: async () => ({}), onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed') },
      alarms: {
        onAlarm: event('alarm'),
        get: async () => (alarm ? { name: 'gscai-daily' } : undefined),
        create: async () => { alarm = true; },
        clear: async () => { alarm = false; },
      },
      windows: { create: async () => ({ tabs: [{ id: 1 }] }) },
      tabs: {
        create: async () => ({ id: 1 }),
        update: async () => {},
        remove: async () => {},
        sendMessage: async (id, message) => {
          if (message.type === 'gscai-ping') return faults.signedOut ? undefined : { ok: true, account: '111', report: true };
          alive();
          const day = new URL(message.href).searchParams.get('start_date').replace(/(....)(..)(..)/, '$1-$2-$3');
          // Search Console has a day only some time after it is over.
          const number = schedule.age(day, clock) >= faults.dataDelay ? { clicks: 1, impressions: 9 } : null;
          return { ok: true, day: { day, totals: { web: number, ai: number }, rows: [], capped: false } };
        },
      },
    };
    const answer = (body) => ({ ok: true, status: 200, json: async () => body });
    const fetch = async (url, options) => {
      alive();
      if (faults.offline) throw new Error('Failed to fetch');
      if (url.includes('/userinfo')) return answer({ sub: options.headers.authorization.slice('Bearer '.length) });
      if (url.endsWith('/spreadsheets')) {
        const spreadsheetId = `sheet${Object.keys(sheets).length + 1}`;
        sheets[spreadsheetId] = [];
        return answer({ spreadsheetId });
      }
      const sheet = sheets[url.match(/sheet\d+/)[0]];
      if (url.includes('/values/Totals')) return answer({ values: sheet.map((row) => [schedule.serial(row.day)]) });
      const { requests } = JSON.parse(options.body);
      const totals = requests.find((r) => r.appendCells.sheetId === 2);
      if (!totals) {
        logs.push(requests[0].appendCells.rows[0].values[4].userEnteredValue.stringValue);
        return answer({});
      }
      const cut = faults.cut;
      if (cut && cut.write === sheet.length + 1) faults.cut = null;
      const dies = cut && cut.write === sheet.length + 1 ? cut.when : null;
      if (dies === 'before') { on = false; alive(); }
      sheet.push({ day: schedule.addDays('1899-12-30', totals.appendCells.rows[0].values[1].userEnteredValue.numberValue), written: stamp(clock) });
      if (dies === 'after') { on = false; alive(); } // Google has the row, we never learn it
      return answer({});
    };
    const runner = createRunner({ chrome, fetch, now: () => new Date(clock), sleep: async () => {} });
    connect(chrome, runner);
    return { runner, listeners };
  }

  async function switchOn({ keepsAlarm = true } = {}) {
    if (!keepsAlarm) alarm = false;
    on = true;
    worker = session();
    await worker.listeners.startup().catch(() => {});
  }
  const switchOff = () => { on = false; worker = null; };

  // The switch in chrome://extensions: the alarm is gone, and switching it on again
  // starts the service worker without telling it why.
  const disable = () => { switchOff(); alarm = false; };
  async function enable() {
    on = true;
    worker = session();
    await new Promise((resolve) => setImmediate(resolve));
  }

  // Lets time pass. While the computer is on, the alarm fires every hour.
  async function until(text) {
    const end = at(text);
    while (clock < end) {
      clock = new Date(Math.min(end.getTime(), clock.getTime() + HOUR));
      if (on && alarm) await worker.listeners.alarm({ name: 'gscai-daily' })?.catch(() => {});
    }
  }

  // The user clicks "Schedule daily export".
  async function add(filters = '') {
    await worker.runner.start({ ...job, query: filters });
    await worker.runner.runDue();
  }

  const written = (sheet = 'sheet1') => sheets[sheet].map((row) => row.day);
  const when = (day) => sheets.sheet1.find((row) => row.day === day).written;
  const lastRun = () => store.jobs['111|sc-domain:example.com|'].lastRun;
  return { switchOn, switchOff, disable, enable, until, add, written, when, lastRun, logs, faults, sheets };
}

// Monday, 2026-12-07, 09:00. The first day written is 2026-12-03.
async function scheduled() {
  const pc = computer('2026-12-07T09:00');
  await pc.switchOn();
  await pc.add();
  return pc;
}

test('always on: one day a day, shortly after noon', async () => {
  const pc = await scheduled();
  await pc.until('2026-12-14T18:00');
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-11'));
  assert.strictEqual(pc.when('2026-12-05'), '2026-12-08 12:00');
  assert.strictEqual(pc.when('2026-12-11'), '2026-12-14 12:00');
});

test('off over a weekend: the missed days arrive at the next start', async () => {
  const pc = await scheduled();
  await pc.until('2026-12-11T18:00'); // Friday evening
  pc.switchOff();
  await pc.until('2026-12-14T08:00'); // Monday morning
  assert.strictEqual(pc.written().at(-1), '2026-12-08');
  await pc.switchOn();
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-10'), 'all days that were due, at once');
  assert.strictEqual(pc.when('2026-12-09'), '2026-12-14 08:00');
  await pc.until('2026-12-14T13:00');
  assert.strictEqual(pc.written().at(-1), '2026-12-11', 'and the new one after noon');
});

test('a computer that is never on at noon loses nothing', async () => {
  for (const [from, to] of [['07', '10'], ['18', '23']]) {
    const pc = await scheduled();
    pc.switchOff();
    for (const day of days('2026-12-08', '2026-12-18')) {
      await pc.until(`${day}T${from}:00`);
      await pc.switchOn();
      await pc.until(`${day}T${to}:00`);
      pc.switchOff();
    }
    const last = from === '07' ? '2026-12-14' : '2026-12-15'; // mornings run one day behind
    assert.deepStrictEqual(pc.written(), days('2026-12-03', last), `on from ${from}:00 to ${to}:00`);
  }
});

test('a month off: ten days per run, then hour by hour until complete', async () => {
  const pc = await scheduled();
  pc.switchOff();
  await pc.until('2027-01-07T14:00');
  await pc.switchOn();
  assert.strictEqual(pc.written().length, 1 + 10);
  await pc.until('2027-01-07T17:00');
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2027-01-04'), 'complete, in order, nothing twice');
});

test('Chrome forgets the alarm across a restart: starting it sets it again', async () => {
  const pc = await scheduled();
  pc.switchOff();
  await pc.until('2026-12-09T09:00');
  await pc.switchOn({ keepsAlarm: false });
  await pc.until('2026-12-11T13:00');
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-08'));
});

test('extension switched off for two days, then on again: it carries on by itself', async () => {
  const pc = await scheduled();
  pc.disable();
  await pc.until('2026-12-09T14:00');
  await pc.enable();
  await pc.until('2026-12-09T15:00');
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-06'));
});

test('power cut while catching up, before or after Google got the row', async () => {
  for (const when of ['before', 'after']) {
    const pc = await scheduled();
    pc.switchOff();
    await pc.until('2026-12-14T14:00');
    pc.faults.cut = { write: 4, when };
    await pc.switchOn();
    assert.strictEqual(pc.written().length, when === 'before' ? 3 : 4);
    await pc.until('2026-12-15T09:00');
    await pc.switchOn();
    assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-11'), `cut ${when} the write: no gap, no duplicate`);
  }
});

test('back on without a network or signed out: reported, then caught up', async () => {
  for (const fault of ['offline', 'signedOut']) {
    const pc = await scheduled();
    pc.switchOff();
    await pc.until('2026-12-10T14:00');
    pc.faults[fault] = true;
    await pc.switchOn();
    await pc.until('2026-12-10T17:00');
    assert.deepStrictEqual(pc.written(), ['2026-12-03']);
    assert.strictEqual(pc.lastRun().ok, false);
    pc.faults[fault] = false;
    await pc.until('2026-12-10T18:00');
    assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-07'), fault);
    assert.strictEqual(pc.lastRun().ok, true);
    assert.ok(pc.logs.length <= 1, 'at most one failure line a day');
  }
});

test('data that arrives late is waited for, not skipped', async () => {
  const pc = await scheduled();
  pc.faults.dataDelay = 5;
  await pc.until('2026-12-09T23:00');
  assert.deepStrictEqual(pc.written(), ['2026-12-03', '2026-12-04']);
  assert.match(pc.lastRun().message, /Waiting for the data of 2026-12-05/);
  pc.faults.dataDelay = 2;
  await pc.until('2026-12-10T13:00');
  assert.deepStrictEqual(pc.written(), days('2026-12-03', '2026-12-07'));
});

test('two exports catch up side by side', async () => {
  const pc = await scheduled();
  await pc.add('page=*folder');
  pc.switchOff();
  await pc.until('2026-12-20T15:00');
  await pc.switchOn();
  await pc.until('2026-12-20T18:00');
  assert.deepStrictEqual(pc.written('sheet1'), days('2026-12-03', '2026-12-17'));
  assert.deepStrictEqual(pc.written('sheet2'), days('2026-12-03', '2026-12-17'));
});
