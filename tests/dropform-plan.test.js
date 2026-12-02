// Run with:  node --test tests/
// Guards the taper logic in static/js/dropform-plan.js (Eye Drop Schedule
// Builder) and the calendar export in static/js/schedule-common.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../static/js/dropform-plan.js');

const PRED = 'Prednisolone Acetate';
const d = s => new Date(s + 'T00:00:00Z');
const TODAY = d('2026-10-16');
const row = (times, eye, stop, generic = PRED) => ({ generic, brand: '', times, eye, stop });

// daily doses per "drug|side" on a date
function dosesOn(segs, day) {
  const out = {};
  for (const s of segs) {
    if (s.start <= day && (!s.end || day <= s.end)) {
      const k = s.entry.generic + '|' + s.side;
      out[k] = (out[k] || 0) + P.dosesPerDay(s.entry.times);
    }
  }
  return out;
}
const segList = segs => segs.map(s => `${s.row}${s.side} ${s.start.toISOString().slice(5, 10)}..${s.end ? s.end.toISOString().slice(5, 10) : 'on'}`);

test('3x -> 2x -> 1x taper steps run one after another', () => {
  const p = P.plan([row(3, 'Right Eye', '2026-10-22'), row(2, 'Right Eye', '2026-10-29'), row(1, 'Right Eye', '2026-11-06')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(segList(p.segs), ['1R 10-16..10-22', '2R 10-23..10-29', '3R 10-30..11-06']);
  assert.deepEqual(dosesOn(p.segs, d('2026-10-16')), { [PRED + '|R']: 3 });
  const per = P.periods(p.segs, TODAY);
  assert.deepEqual(per.map(x => x.start.toISOString().slice(5, 10)), ['10-16', '10-23', '10-30']);
  assert.equal(per[2].end.toISOString().slice(0, 10), '2026-11-06');   // last step ends with the taper
});

test('rows entered out of date order are sorted', () => {
  const p = P.plan([row(2, 'Right Eye', '2026-10-29'), row(4, 'Right Eye', '2026-10-22')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(segList(p.segs), ['2R 10-16..10-22', '1R 10-23..10-29']);
});

test('hourly start: q1h -> q2h -> 4x', () => {
  const p = P.plan([row('q1h', 'Left Eye', '2026-10-18'), row('q2h', 'Left Eye', '2026-10-22'), row(4, 'Left Eye', '2026-10-29')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(dosesOn(p.segs, d('2026-10-16')), { [PRED + '|L']: 15 });
  assert.deepEqual(dosesOn(p.segs, d('2026-10-20')), { [PRED + '|L']: 8 });
  assert.deepEqual(dosesOn(p.segs, d('2026-10-25')), { [PRED + '|L']: 4 });
});

test('both eyes, then right eye continues alone', () => {
  const p = P.plan([row(4, 'Both Eyes', '2026-10-22'), row(2, 'Right Eye', '2026-11-05')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(dosesOn(p.segs, d('2026-10-16')), { [PRED + '|R']: 4, [PRED + '|L']: 4 });
  assert.deepEqual(dosesOn(p.segs, d('2026-10-23')), { [PRED + '|R']: 2 });
});

test('a different taper in each eye', () => {
  const p = P.plan([
    row(4, 'Right Eye', '2026-10-22'), row(2, 'Right Eye', '2026-10-29'),
    row(2, 'Left Eye', '2026-10-25'), row(1, 'Left Eye', '2026-11-01')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(dosesOn(p.segs, d('2026-10-24')), { [PRED + '|R']: 2, [PRED + '|L']: 2 });
  assert.deepEqual(dosesOn(p.segs, d('2026-10-27')), { [PRED + '|R']: 2, [PRED + '|L']: 1 });
  // Oct 16, Oct 23, Oct 26, and Oct 30 when the right eye has finished
  assert.deepEqual(P.periods(p.segs, TODAY).map(x => x.start.toISOString().slice(5, 10)), ['10-16', '10-23', '10-26', '10-30']);
});

test('taper ending in an ongoing dose', () => {
  const p = P.plan([row(4, 'Left Eye', '2026-10-22'), row(1, 'Left Eye', '')], TODAY);
  assert.deepEqual(segList(p.segs), ['1L 10-16..10-22', '2L 10-23..on']);
  const per = P.periods(p.segs, TODAY);
  assert.equal(per[1].end, null);
});

test('rows that do not read as a taper become a question, and run together if used', () => {
  const cases = [
    [row(4, 'Right Eye', ''), row(2, 'Right Eye', '2026-10-29')],          // forgot step 1 stop date
    [row(4, 'Right Eye', ''), row(2, 'Right Eye', '')],                    // two open-ended
    [row(4, 'Both Eyes', '2026-10-22'), row(2, 'Right Eye', '2026-10-22')], // same stop date
    [row(1, 'Right Eye', '2026-10-22'), row(4, 'Right Eye', '2026-10-29')], // dose goes up
    [row(4, 'Right Eye', '2026-10-22'), row(4, 'Right Eye', '2026-10-29')]  // dose unchanged
  ];
  for (const entries of cases) {
    const p = P.plan(entries, TODAY);
    assert.equal(p.questions.length, 1, JSON.stringify(entries));
    assert.deepEqual(p.questions[0].rows, [1, 2]);
    assert.ok(p.segs.every(s => s.start.getTime() === TODAY.getTime() && !s.taper));
  }
});

test('a "Both Eyes" question is asked once', () => {
  const p = P.plan([row(4, 'Both Eyes', ''), row(2, 'Both Eyes', '')], TODAY);
  assert.equal(p.questions.length, 1);
  assert.equal(p.questions[0].eye, 'Both Eyes');
});

test('same drug in different eyes, or different drugs, are not a taper', () => {
  const p = P.plan([row(4, 'Right Eye', '2026-10-22'), row(2, 'Left Eye', '2026-10-29'), row(2, 'Right Eye', '2026-10-29', 'Ketorolac')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.ok(p.segs.every(s => s.start.getTime() === TODAY.getTime()));
  // no taper, but the routine still changes when the right-eye Pred stops
  assert.deepEqual(P.periods(p.segs, TODAY).map(x => x.start.toISOString().slice(5, 10)), ['10-16', '10-23']);
});

test('past stop dates are reported; reopening mid-taper starts at the current step', () => {
  const entries = [row(3, 'Right Eye', '2026-10-22'), row(2, 'Right Eye', '2026-10-29'), row(1, 'Right Eye', '2026-11-06')];
  assert.deepEqual(P.plan(entries, TODAY).past, []);
  const later = d('2026-10-25');
  const p = P.plan(entries, later);
  assert.deepEqual(p.past, [1]);
  assert.deepEqual(segList(p.segs), ['2R 10-25..10-29', '3R 10-30..11-06']);
  assert.deepEqual(P.periods(p.segs, later).map(x => x.start.toISOString().slice(5, 10)), ['10-25', '10-30']);
});

test('frequency values from the form and URL', () => {
  assert.equal(P.parseFreq('q1h'), 'q1h');
  assert.equal(P.parseFreq('3'), 3);
  assert.equal(P.parseFreq('99'), 8);
  assert.equal(P.parseFreq('junk'), 1);
  assert.equal(P.freqLabel('q2h'), 'Every 2 hours');
  assert.equal(P.freqLabel(2), '2x a day');
  assert.equal(P.dosesPerDay('q1h'), 15);
});

// ---------- calendar export ----------
function loadCommon() {
  const ctx = { window: { location: { search: '' } }, document: { title: '', querySelector: () => null }, history: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../static/js/schedule-common.js'), 'utf8'), ctx);
  return ctx.window.JK;
}

test('calendar: a stop date of tomorrow ends tomorrow; no stop date repeats forever', () => {
  const JK = loadCommon();
  const ics = JK.ics.build([
    { summary: 'a', start: TODAY, end: d('2026-10-17'), time: '09:00' },
    { summary: 'b', start: TODAY, end: null, time: '09:00' },
    { summary: 'c', start: TODAY, end: TODAY, time: '09:00' }
  ], 't');
  const rrules = ics.split('\r\n\r\n').join('').split('BEGIN:VEVENT').slice(1)
    .map(ev => (ev.match(/RRULE:[^\r]*/) || ['none'])[0]);
  assert.deepEqual(rrules, ['RRULE:FREQ=DAILY;UNTIL=20261017T235959', 'RRULE:FREQ=DAILY', 'none']);
});

test('the "use Safari" note shows on every iPhone/iPad browser, nowhere else', () => {
  const UA = {
    safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    duckduckgo: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15',
    chrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
    inApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
  };
  const ios = {};
  for (const [k, ua] of Object.entries(UA)) {
    const ctx = { window: { location: { search: '' } }, document: { title: '', querySelector: () => null }, history: {}, navigator: { userAgent: ua, maxTouchPoints: 0 } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../static/js/schedule-common.js'), 'utf8'), ctx);
    ios[k] = ctx.window.JK.ios.isIOS();
  }
  assert.deepEqual(ios, { safari: true, duckduckgo: true, chrome: true, inApp: true, android: false, mac: false });
});

test('a page opened from the copied link (safari=1) skips the note', () => {
  const run = (search, hash = '') => {
    const ctx = { window: { location: { search, hash } }, document: { title: '', querySelector: () => null }, history: {}, navigator: { userAgent: 'iPhone', maxTouchPoints: 0 } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../static/js/schedule-common.js'), 'utf8'), ctx);
    return ctx.window.JK.ios.fromCopy();
  };
  assert.equal(run('?r=x&safari=1'), true);
  assert.equal(run('?safari=1'), true);
  assert.equal(run('?r=x'), false);
  assert.equal(run('?r=x&safari=10'), false);
  assert.equal(run('', '#r=x&safari=1'), true);
  assert.equal(run('', '#safari=1'), true);
  assert.equal(run('', '#r=x'), false);
  assert.equal(run('', '#r=x&safari=10'), false);
});

test('every other day: last step of a taper, dosed from its first day', () => {
  const p = P.plan([row(2, 'Right Eye', '2026-10-22'), row(1, 'Right Eye', '2026-10-29'), row('qod', 'Right Eye', '2026-11-12')], TODAY);
  assert.deepEqual(p.questions, []);
  assert.deepEqual(segList(p.segs), ['1R 10-16..10-22', '2R 10-23..10-29', '3R 10-30..11-12']);
  const qod = p.segs[2];
  assert.equal(P.firstDoseDay(qod, d('2026-10-16')).toISOString().slice(0, 10), '2026-10-30');
  assert.equal(P.firstDoseDay(qod, d('2026-10-30')).toISOString().slice(0, 10), '2026-10-30');
  assert.equal(P.firstDoseDay(qod, d('2026-10-31')).toISOString().slice(0, 10), '2026-11-01');   // off day -> next dose day
  assert.equal(P.firstDoseDay(qod, d('2026-11-01')).toISOString().slice(0, 10), '2026-11-01');
  assert.equal(P.lastDoseDay(qod).toISOString().slice(0, 10), '2026-11-11');   // Nov 12 is an off day
  assert.equal(P.lastDoseDay(p.segs[1]).toISOString().slice(0, 10), '2026-10-29');   // daily: the stop date
  assert.equal(P.freqLabel('qod'), 'Every other day');
  assert.equal(P.parseFreq('qod'), 'qod');
  assert.equal(P.everyDays('qod'), 2);
  assert.equal(P.everyDays(1), 1);
  assert.equal(P.dosesOnDoseDay('qod'), 1);
  assert.equal(P.fixedTimes('qod'), null);
});

test('every other day ranks below once a day', () => {
  // qod -> 1x is the dose going up: asked, not tapered
  const up = P.plan([row('qod', 'Left Eye', '2026-10-22'), row(1, 'Left Eye', '2026-10-29')], TODAY);
  assert.equal(up.questions.length, 1);
});

test('calendar: every-other-day reminders repeat every 2 days', () => {
  const JK = loadCommon();
  const ics = JK.ics.build([
    { summary: 'a', start: d('2026-10-30'), end: d('2026-11-12'), time: '09:00', interval: 2 },
    { summary: 'b', start: d('2026-10-30'), end: null, time: '09:00', interval: 2 }
  ], 't');
  assert.deepEqual(ics.match(/RRULE:[^\r]*/g), ['RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261112T235959', 'RRULE:FREQ=DAILY;INTERVAL=2']);
});

test('once a day: morning and evening', () => {
  assert.equal(P.parseFreq('qam'), 'qam');
  assert.equal(P.parseFreq('qpm'), 'qpm');
  assert.equal(P.parseFreq('1'), 1);   // links made before morning/evening
  assert.equal(P.freqLabel('qam'), '1x a day, morning');
  assert.equal(P.freqLabel('qpm'), '1x a day, evening');
  assert.equal(P.dosesPerDay('qam'), 1);
  assert.deepEqual(P.fixedTimes('qam'), ['09:00']);
  assert.deepEqual(P.fixedTimes('qpm'), ['21:00']);
  // 2x -> 1x evening is a taper; morning -> evening is not
  assert.deepEqual(P.plan([row(2, 'Left Eye', '2026-10-22'), row('qpm', 'Left Eye', '')], TODAY).questions, []);
  assert.equal(P.plan([row('qam', 'Left Eye', '2026-10-22'), row('qpm', 'Left Eye', '')], TODAY).questions.length, 1);
});

test('the default day (8 AM to 10 PM) keeps the usual times', () => {
  const day = P.DAY_DEFAULT;
  assert.deepEqual(P.fitDay(['08:00', '12:00', '16:00', '20:00'], day), ['08:00', '12:00', '16:00', '20:00']);
  assert.deepEqual(P.fixedTimes('q2h', day), ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00']);
  assert.equal(P.fixedTimes('q1h', day).length, 15);
  assert.equal(P.dosesPerDay('q1h'), 15);
  assert.equal(P.dosesPerDay('q2h'), 8);
});

test('times move with wake-up and bedtime', () => {
  const early = { wake: 6 * 60, bed: 20 * 60 };   // whole day two hours earlier
  assert.deepEqual(P.fitDay(['09:00', '15:00', '21:00'], early), ['07:00', '13:00', '19:00']);
  assert.deepEqual(P.fixedTimes('q2h', early), ['06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']);
  // waking an hour earlier moves the morning most and bedtime not at all
  const sevenToTen = { wake: 7 * 60, bed: 22 * 60 };
  assert.deepEqual(P.fitDay(['09:00', '15:00', '21:00'], sevenToTen), ['08:00', '14:30', '21:00']);
  // midnight bedtime: the last hourly dose is at midnight
  const late = { wake: 9 * 60, bed: 24 * 60 };
  assert.equal(P.fixedTimes('q1h', late).slice(-1)[0], '24:00');
  assert.deepEqual(P.fixedTimes('qpm', late), ['23:00']);
});

test('wake-up / bedtime in the link', () => {
  assert.deepEqual(P.parseDay('0630', '2300'), { wake: 390, bed: 1380 });
  assert.deepEqual(P.parseDay('0700', '0000'), { wake: 420, bed: 1440 });   // midnight
  assert.deepEqual(P.parseDay('1500', '0700'), { wake: 900, bed: 1860 });   // night shift
  assert.deepEqual(P.parseDay(undefined, undefined), P.DAY_DEFAULT);
  assert.deepEqual(P.parseDay('2500', '0800'), P.DAY_DEFAULT);   // nonsense -> default
  assert.deepEqual(P.parseDay('0800', '1000'), { wake: 480, bed: 1320 });   // 2-hour day -> 14 hours
  assert.equal(P.dayParam(390), '0630');
  assert.equal(P.dayParam(1860), '0700');
  assert.equal(P.isDefaultDay(P.parseDay('0800', '2200')), true);
});

test('morning is an hour after waking, evening an hour before bed', () => {
  const day = { wake: 6 * 60 + 30, bed: 23 * 60 };
  assert.deepEqual(P.fixedTimes('qam', day), ['07:30']);
  assert.deepEqual(P.fixedTimes('qpm', day), ['22:00']);
  // 8 AM dose of 4x a day never lands before waking
  assert.deepEqual(P.fitDay(['08:00', '12:00', '16:00', '20:00'], day), ['06:30', '11:15', '16:00', '20:45']);
});

test('night shift: a day that runs past midnight', () => {
  const night = P.parseDay('1500', '0700');   // up at 3 PM, to bed at 7 AM
  assert.deepEqual(P.fixedTimes('qam', night), ['16:00']);
  assert.deepEqual(P.fixedTimes('qpm', night), ['30:00']);   // 6 AM the next morning
  assert.deepEqual(P.fitDay(['09:00', '15:00', '21:00'], night), ['16:00', '23:00', '30:00']);
  const q2h = P.fixedTimes('q2h', night);
  assert.equal(q2h[0], '15:00');
  assert.equal(q2h[q2h.length - 1], '31:00');
  // the times sort in the order of the patient's day
  assert.deepEqual(q2h.slice().sort(), q2h);
});

test('calendar: a dose after midnight is on the next date', () => {
  const JK = loadCommon();
  assert.equal(JK.fmtTime('26:30'), '2:30 AM');
  assert.equal(JK.fmtTime('24:00'), '12:00 AM');
  const ics = JK.ics.build([
    { summary: 'a', start: d('2026-10-24'), end: d('2026-10-30'), time: '26:30' },
    { summary: 'b', start: d('2026-10-24'), end: null, time: '23:55' }
  ], 't');
  assert.deepEqual(ics.match(/DTSTART:[^\r]*/g), ['DTSTART:20261025T023000', 'DTSTART:20261024T235500']);
  assert.deepEqual(ics.match(/DTEND:[^\r]*/g), ['DTEND:20261025T024000', 'DTEND:20261024T235900']);
  assert.match(ics, /UNTIL=20261031T235959/);
});

test('a drop that stops while others go on gets a routine without it', () => {
  // Pred 1x/day for a week alongside two ongoing glaucoma drops
  const p = P.plan([row(2, 'Right Eye', '', 'Combigan'), row(2, 'Right Eye', '', 'Simbrinza'), row(1, 'Right Eye', '2026-10-22')], TODAY);
  const per = P.periods(p.segs, TODAY);
  assert.deepEqual(per.map(x => x.start.toISOString().slice(5, 10)), ['10-16', '10-23']);
  assert.equal(per[0].end.toISOString().slice(0, 10), '2026-10-22');
  assert.equal(per[1].end, null);
  assert.ok(per[0].segs.some(s => s.entry.generic === PRED));
  assert.ok(!per[1].segs.some(s => s.entry.generic === PRED));
});

test('a taper that ends while other drops go on: each step, then a routine without it', () => {
  const p = P.plan([row(2, 'Right Eye', '', 'Combigan'), row(2, 'Right Eye', '2026-10-22'), row(1, 'Right Eye', '2026-10-29')], TODAY);
  const per = P.periods(p.segs, TODAY);
  assert.deepEqual(per.map(x => x.start.toISOString().slice(5, 10)), ['10-16', '10-23', '10-30']);
  assert.equal(per[1].end.toISOString().slice(0, 10), '2026-10-29');   // the last step has an end, not "from"
  assert.equal(per[2].end, null);
  assert.ok(!per[2].segs.some(s => s.entry.generic === PRED));
});

test('a drop that stops with nothing else going on does not add an empty routine', () => {
  const p = P.plan([row(1, 'Right Eye', '2026-10-22')], TODAY);
  assert.equal(P.periods(p.segs, TODAY).length, 1);
});

test('timolol defaults to once a day in the morning; other glaucoma drops once a day at bedtime', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'static', 'data', 'eye-drops.json'), 'utf8'));
  const by = Object.fromEntries(data.map((x) => [x.generic, x]));
  const oral = (x) => x.color === 'Tablet' || x.color === 'Capsule';
  const def = (g) => P.defaultTimes(by[g], oral(by[g]));
  assert.equal(def('Timolol'), 'qam');
  assert.equal(def('Timolol PF'), 'qam');
  for (const g of ['Timolol', 'Timolol PF', 'Carteolol', 'Brimonidine/Timolol', 'Dorzolamide/Timolol']) assert.equal(P.onceADay(by[g], false, 1), 'qam', g);
  // prostaglandins and netarsudil stay at bedtime
  for (const g of ['Latanoprost', 'Travoprost', 'Bimatoprost 0.01%', 'Netarsudil', 'Netarsudil/Latanoprost', 'Latanoprostene Bunod']) assert.equal(def(g), 'qpm', g);
  // other ranges still start at the lower end
  assert.equal(def('Brimonidine 0.1%'), 2);
  assert.equal(def('Acetazolamide 500 mg ER Capsule'), 'qam');
});

test('five-minute spacing is only between drops in the same eye', () => {
  // Simbrinza both eyes, then latanoprost left and Rocklatan right: the two go in together
  assert.deepEqual(P.staggerSteps([['R', 'L'], ['L'], ['R']]), [0, 1, 1]);
  // one drop per eye at bedtime: no wait at all
  assert.deepEqual(P.staggerSteps([['L'], ['R']]), [0, 0]);
  // same eye still waits
  assert.deepEqual(P.staggerSteps([['R'], ['R'], ['R']]), [0, 1, 2]);
  // a later drop fills an earlier gap in the other eye
  assert.deepEqual(P.staggerSteps([['R'], ['R'], ['L']]), [0, 1, 0]);
});

// moving one dose (doseWarnings)
const DAYW = { wake: 8 * 60, bed: 22 * 60 };
const ln = (id, time, base, drug, sides, bedtime = false) => ({ id, time, base, drug, name: drug, sides, bedtime });

test('an untouched routine has no warnings, even with odd suggested times', () => {
  // q1h staggered past bedtime is how the builder suggests it; not flagged
  assert.deepEqual(P.doseWarnings([ln('0.0', '22:00', '22:00', 'A', ['R']), ln('0.1', '22:05', '22:05', 'B', ['R'])], DAYW), {});
});

test('different drops in the same eye under five minutes apart are flagged', () => {
  const w = P.doseWarnings([ln('0.0', '09:00', '09:00', 'A', ['R']), ln('0.1', '09:00', '09:05', 'B', ['R', 'L'])], DAYW);
  assert.deepEqual(Object.keys(w).sort(), ['0.0', '0.1']);
  assert.match(w['0.1'][0], /Less than 5 minutes from A/);
  // exactly five minutes is fine
  assert.deepEqual(P.doseWarnings([ln('0.0', '09:00', '09:00', 'A', ['R']), ln('0.1', '09:05', '09:10', 'B', ['R'])], DAYW), {});
  // different eyes, or a pill, can go together
  assert.deepEqual(P.doseWarnings([ln('0.0', '09:00', '09:00', 'A', ['R']), ln('0.1', '09:00', '09:05', 'B', ['L'])], DAYW), {});
  assert.deepEqual(P.doseWarnings([ln('0.0', '09:00', '09:00', 'A', ['R']), ln('0.1', '09:00', '09:05', 'P', ['M'])], DAYW), {});
});

test('uneven spacing between doses of one drop is flagged on the moved dose', () => {
  // 8x a day, suggested about every 1 hr 50 min
  const base = ['08:00', '09:45', '11:45', '13:30', '15:30', '17:15', '19:15', '21:00'];
  const lines = base.map((t, i) => ln('0.' + i, t, t, 'A', ['R']));
  // moved an hour earlier: exactly half the 2 hr gap before it is still fine,
  // but the 2 hr 45 min gap after it is over 1.5x the usual 1 hr 45 min
  lines[2] = ln('0.2', '10:45', '11:45', 'A', ['R']);
  let w = P.doseWarnings(lines, DAYW);
  assert.deepEqual(w, { '0.2': ['2 hr 45 min before the next dose of A; usually about 1 hr 45 min.'] });
  // five minutes more and the gap before it is too short as well
  lines[2] = ln('0.2', '10:40', '11:45', 'A', ['R']);
  w = P.doseWarnings(lines, DAYW);
  assert.deepEqual(w, { '0.2': ['55 min after the previous dose of A; usually about 2 hr.', '2 hr 50 min before the next dose of A; usually about 1 hr 45 min.'] });
  // 4x a day can move an hour either way without a warning
  const qid = ['08:00', '12:00', '16:00', '20:00'].map((t, i) => ln('1.' + i, t, t, 'B', ['L']));
  qid[1] = ln('1.1', '13:00', '12:00', 'B', ['L']);
  qid[2] = ln('1.2', '15:00', '16:00', 'B', ['L']);
  assert.deepEqual(P.doseWarnings(qid, DAYW), {});
});

test('doses before waking, after bedtime, or a bedtime drop moved early are flagged', () => {
  assert.match(P.doseWarnings([ln('0.0', '07:30', '08:00', 'A', ['R'])], DAYW)['0.0'][0], /Before your wake-up time \(8:00 AM\)/);
  assert.match(P.doseWarnings([ln('0.0', '22:15', '21:45', 'A', ['R'])], DAYW)['0.0'][0], /After your bedtime \(10:00 PM\)/);
  // latanoprost suggested at 9 PM (an hour before bed): 8:30 is fine, 8:25 is not
  assert.deepEqual(P.doseWarnings([ln('0.0', '20:30', '21:00', 'L', ['R'], true)], DAYW), {});
  assert.match(P.doseWarnings([ln('0.0', '20:25', '21:00', 'L', ['R'], true)], DAYW)['0.0'][0], /best at bedtime/);
  // a night shift: bedtime past midnight
  assert.deepEqual(P.doseWarnings([ln('0.0', '25:30', '26:00', 'A', ['R'])], { wake: 16 * 60, bed: 26 * 60 + 60 }), {});
});

test('fmtGap', () => {
  assert.equal(P.fmtGap(110), '1 hr 50 min');
  assert.equal(P.fmtGap(120), '2 hr');
  assert.equal(P.fmtGap(5), '5 min');
});
