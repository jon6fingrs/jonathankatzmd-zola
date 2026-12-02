/* Eye Drop Schedule Builder: tapers.
 *
 * Turns the form's rows into dated segments. Rows are normally used at the
 * same time, from today until their stop date. When the same medication is
 * listed more than once for the same eye, the rows are read as a taper:
 * sorted by stop date, each step starts the day after the previous one
 * stops. A "Both Eyes" row counts once for each eye, so "both eyes 4x until
 * Oct 22, then right eye 2x until Nov 5" tapers the right eye and stops the
 * left.
 *
 * A group is only treated as a taper if it reads as one: different stop
 * dates, at most one row without a stop date (it comes last), and the dose
 * going down at every step. Anything else is returned as a question for the
 * form ("was this supposed to be a taper?"); if the answer is no, those rows
 * are used at the same time, as they always were.
 *
 * No DOM access, so it runs in the browser (window.JKDropPlan) and under
 * Node for tests/dropform-plan.test.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JKDropPlan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 86400000;
  function parseISO(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(d, n) { return new Date(d.getTime() + n * DAY); }

  // ---------- frequency ----------
  // "How often" is once a day in the morning or the evening, 2-8 times a
  // day, every hour / every 2 hours while awake, or once every other day.
  // An every-other-day step doses on its first day and every second day
  // after that. A bare 1 (links made before morning/evening existed) is
  // still read as once a day.
  var FREQ = {
    qam: { label: '1x a day, morning', times: ['09:00'] },
    qpm: { label: '1x a day, evening', times: ['21:00'] },
    qod: { label: 'Every other day', every: 2 },
    q1h: { label: 'Every hour', step: 60 },
    q2h: { label: 'Every 2 hours', step: 120 }
  };
  // form/URL value -> 1..8 or 'qam'/'qpm'/'q1h'/'q2h'/'qod'
  function parseFreq(v) {
    if (FREQ[v]) return v;
    return Math.min(8, Math.max(1, (+v) | 0 || 1));
  }
  // days between dose days: 2 for every other day, else 1
  function everyDays(times) { return (FREQ[times] && FREQ[times].every) || 1; }
  // average doses a day; orders taper steps (every other day < 1x a day)
  function dosesPerDay(times) {
    var f = FREQ[times];
    if (!f) return +times;
    if (f.every) return 1 / f.every;
    return f.step ? stepTimes(f.step, DAY_DEFAULT).length : f.times.length;
  }
  // doses on a dose day (1 for every other day)
  function dosesOnDoseDay(times) { return FREQ[times] && FREQ[times].every ? 1 : dosesPerDay(times); }
  function freqLabel(times) { return FREQ[times] ? FREQ[times].label : times + 'x a day'; }
  // set times for morning/evening and q1h/q2h on `day`, else null (the
  // caller spreads N doses and fits them with fitDay)
  function fixedTimes(times, day) {
    var f = FREQ[times];
    if (f && f.step) return stepTimes(f.step, day || DAY_DEFAULT);
    return f && f.times ? fitDay(f.times, day) : null;
  }

  // ---------- the patient's day ----------
  // Dose times are written for a day from 8 AM to 10 PM: the morning dose
  // at 9, an hour after waking, and the evening dose at 9 PM, an hour
  // before bed. For another day those two move with wake-up and bedtime
  // and the doses between them are spaced to fit, so moving the wake-up
  // time from 8 to 7 moves the morning dose to 8 and the midday doses a
  // little, but leaves the evening alone.
  // A day can run past midnight (night shifts): `day.bed` is minutes after
  // the midnight before waking, so up to 2 days' worth, and dose times
  // after midnight are written past 24:00 ("26:30" = 2:30 AM the next
  // morning). They still sort in the order of the patient's day.
  // Bedtime is 8 to 20 hours after waking.
  var DAY_DEFAULT = { wake: 8 * 60, bed: 22 * 60 };
  var AWAKE_MIN = 8 * 60, AWAKE_MAX = 20 * 60;
  function toMin(hhmm) { var p = hhmm.split(':'); return (+p[0]) * 60 + (+p[1]); }
  function toHHMM(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  // base times ("HH:MM", for an 8 AM-10 PM day) moved onto `day`, to the
  // nearest quarter hour, never before waking or after bedtime
  function fitDay(base, day) {
    day = day || DAY_DEFAULT;
    var a = DAY_DEFAULT.wake + 60, b = DAY_DEFAULT.bed - 60;
    var from = day.wake + 60, scale = (day.bed - 60 - from) / (b - a);
    return base.map(function (t) {
      var m = Math.round((from + (toMin(t) - a) * scale) / 15) * 15;
      return toHHMM(Math.max(day.wake, Math.min(day.bed, m)));
    });
  }
  // every `step` minutes from waking up until bedtime
  function stepTimes(step, day) {
    var out = [];
    for (var m = day.wake; m <= day.bed; m += step) out.push(toHHMM(m));
    return out;
  }
  // wake-up and a bedtime clock time ("0730", minutes after midnight or as
  // a URL value) -> a day; a bedtime too soon or too long after waking
  // becomes 14 hours after it, the length of the default day
  function makeDay(wake, bedClock) {
    var awake = ((bedClock - wake) % 1440 + 1440) % 1440;
    if (awake < AWAKE_MIN || awake > AWAKE_MAX) awake = DAY_DEFAULT.bed - DAY_DEFAULT.wake;
    return { wake: wake, bed: wake + awake };
  }
  function parseDay(w, b) {
    function m(s) { var x = /^(\d{2})(\d{2})$/.exec(s || ''); return x && +x[1] < 24 && +x[2] < 60 ? (+x[1]) * 60 + (+x[2]) : null; }
    var wake = m(w), bed = m(b);
    if (wake === null || bed === null) return { wake: DAY_DEFAULT.wake, bed: DAY_DEFAULT.bed };
    return makeDay(wake, bed);
  }
  // minutes -> "0730", as a clock time
  function dayParam(m) { m %= 1440; return pad(Math.floor(m / 60)) + pad(m % 60); }
  function isDefaultDay(day) { return day.wake === DAY_DEFAULT.wake && day.bed === DAY_DEFAULT.bed; }

  // last dose day of a segment with a stop date: the stop date, or for
  // every other day the dose day on or before it
  function lastDoseDay(seg) {
    var every = everyDays(seg.entry.times);
    return addDays(seg.end, -(Math.round((seg.end - seg.start) / DAY) % every));
  }
  // first dose day of segment `seg` on or after `day`
  function firstDoseDay(seg, day) {
    if (day <= seg.start) return seg.start;
    var every = everyDays(seg.entry.times);
    var n = Math.ceil(Math.round((day - seg.start) / DAY) / every) * every;
    return addDays(seg.start, n);
  }

  // ---------- eyes ----------
  var SIDES = { 'Right Eye': ['R'], 'Left Eye': ['L'], 'Both Eyes': ['R', 'L'], 'By mouth': ['M'] };
  var SIDE_NAME = { R: 'Right Eye', L: 'Left Eye', M: 'By mouth' };
  // a set of sides back to the label the patient sees
  function eyeLabel(sides) {
    var has = {};
    sides.forEach(function (s) { has[s] = true; });
    if (has.R && has.L) return 'Both Eyes';
    return SIDE_NAME[sides[0]];
  }

  /*
   * entries: [{ generic, times, eye, stop: "YYYY-MM-DD" | "" , ... }] in row
   *          order (other fields are carried through untouched)
   * today:   Date, UTC midnight
   *
   * Returns {
   *   segs:      [{ row, entry, side, start, end (Date | null = ongoing),
   *                 taper (bool) }]  -- only what is still to come
   *   questions: [{ generic, eye, rows: [1-based row numbers] }]
   *   past:      [1-based rows whose stop date is before today]
   * }
   * Segments that already finished (stop date before today) are left out,
   * so a schedule reopened mid-taper starts at the current step.
   */
  function plan(entries, today) {
    var groups = {}, order = [], past = [];
    entries.forEach(function (e, i) {
      var stop = parseISO(e.stop);
      if (stop && stop < today) past.push(i + 1);
      (SIDES[e.eye] || SIDES['Both Eyes']).forEach(function (side) {
        var k = e.generic + '|' + side;
        if (!groups[k]) { groups[k] = []; order.push(k); }
        groups[k].push({ row: i + 1, entry: e, side: side, stop: stop });
      });
    });

    var segs = [], questions = [], asked = {};
    order.forEach(function (k) {
      var g = groups[k];
      var sorted = g.slice().sort(function (a, b) {
        if (!a.stop || !b.stop) return a.stop ? -1 : b.stop ? 1 : a.row - b.row;
        return a.stop - b.stop || a.row - b.row;
      });
      var taper = g.length > 1 && isTaper(sorted);
      if (g.length > 1 && !taper) {
        // "Both Eyes" rows put the same question to each eye; ask it once
        var rows = g.map(function (x) { return x.row; });
        var key = g[0].entry.generic + '|' + rows.join(',');
        if (asked[key]) asked[key].sides.push(g[0].side);
        else {
          asked[key] = { generic: g[0].entry.generic, rows: rows, sides: [g[0].side] };
          questions.push(asked[key]);
        }
      }
      if (taper) {
        var start = today;
        sorted.forEach(function (x) {
          if (x.stop && x.stop < start) { start = maxDate(start, addDays(x.stop, 1)); return; }
          segs.push({ row: x.row, entry: x.entry, side: x.side, start: start, end: x.stop, taper: true });
          if (x.stop) start = addDays(x.stop, 1);
        });
      } else {
        g.forEach(function (x) {
          if (x.stop && x.stop < today) return;
          segs.push({ row: x.row, entry: x.entry, side: x.side, start: today, end: x.stop, taper: false });
        });
      }
    });
    questions.forEach(function (q) { q.eye = eyeLabel(q.sides); delete q.sides; });
    return { segs: segs, questions: questions, past: past };
  }

  // sorted by stop date: all different, only the last may be open-ended,
  // and the dose goes down at every step
  function isTaper(sorted) {
    for (var i = 1; i < sorted.length; i++) {
      var a = sorted[i - 1], b = sorted[i];
      if (!a.stop) return false;                                  // two open-ended rows
      if (b.stop && b.stop.getTime() === a.stop.getTime()) return false;
      if (dosesPerDay(b.entry.times) >= dosesPerDay(a.entry.times)) return false;
    }
    return true;
  }
  function maxDate(a, b) { return a > b ? a : b; }

  /*
   * Split the schedule into periods with the same daily routine. The
   * routine changes when a taper steps down, and the day after a drop's
   * last day while other drops go on, so the printed routine never lists a
   * drop the patient has already stopped.
   * Returns [{ start, end (Date | null = open), segs: [active at start] }];
   * one open period when nothing is tapered.
   */
  function periods(segs, today) {
    var seen = {}, cuts = [];
    function cut(day) {
      var t = day.getTime();
      if (day > today && !seen[t]) { seen[t] = true; cuts.push(day); }
    }
    segs.forEach(function (s) {
      if (s.taper) cut(s.start);
      // a drop that stops while others go on: the routine changes the next day
      if (s.end) {
        var next = addDays(s.end, 1);
        if (segs.some(function (o) { return o !== s && o.start <= next && (!o.end || o.end >= next); })) cut(next);
      }
    });
    cuts.sort(function (a, b) { return a - b; });
    var starts = [today].concat(cuts);
    return starts.map(function (start, i) {
      var active = segs.filter(function (s) { return s.start <= start && (!s.end || s.end >= start); });
      // the last period runs until its last stop date, or stays open
      var end = i + 1 < starts.length ? addDays(starts[i + 1], -1)
        : active.every(function (s) { return s.end; }) && active.length
          ? new Date(Math.max.apply(null, active.map(function (s) { return lastDoseDay(s).getTime(); }))) : null;
      return { start: start, end: end, segs: active };
    }).filter(function (p) { return p.segs.length; });
  }

  /*
   * Default "How often" for a drug from the reference table (d: an
   * eye-drops.json entry; oral: it is a pill). The first "Nx/day" in its
   * dosage ("4x/day", "Up to 4x/day" -> 4), or the lower end of a range
   * ("2-3x/day" -> 2); anything else ("Variable", "As needed") -> once a day.
   * So timolol ("1-2x/day") defaults to once a day, in the morning.
   * Once a day is the evening for glaucoma drops (prostaglandins,
   * netarsudil and their combinations are taken at bedtime) and the
   * morning for everything else, including beta-blockers such as timolol,
   * which lower pressure little overnight.
   */
  var BETA_BLOCKER = /timolol|carteolol|betaxolol|levobunolol|metipranolol/i;
  function onceDaily(d, oral) {
    if (oral || !/Glaucoma/.test((d && d.use) || '')) return 'qam';
    return BETA_BLOCKER.test((d && d.generic) || '') ? 'qam' : 'qpm';
  }
  function onceADay(d, oral, times) { return times === 1 ? onceDaily(d, oral) : times; }
  function defaultTimes(d, oral) {
    var m = /(\d+)(?:\s*-\s*\d+)?x\/day/i.exec((d && d.dosage) || '');
    return onceADay(d, oral, Math.min(8, Math.max(1, m ? +m[1] : 1)));
  }

  /*
   * Five-minute spacing within one time slot. The wait is between drops in
   * the same eye, so drops in different eyes can go in together. sides: for
   * each drop in priority order, the eyes it goes in (['R'], ['L'],
   * ['R','L']). Returns each drop's step (0, 1, 2 ...): the earliest step
   * where no drop already placed shares an eye with it.
   */
  function staggerSteps(sides) {
    var taken = [];   // taken[step] = { R: true, L: true }
    return sides.map(function (eyes) {
      for (var k = 0; ; k++) {
        var at = taken[k] = taken[k] || {};
        if (!eyes.some(function (e) { return at[e]; })) {
          eyes.forEach(function (e) { at[e] = true; });
          return k;
        }
      }
    });
  }

  /*
   * Moving one dose. On the schedule each line of the daily routine has a
   * menu that moves it up to TIME_RANGE minutes either way from the
   * suggested time, in TIME_STEP steps. doseWarnings then flags times that
   * need a second look. The limits are clinical choices, kept here:
   *   SPACING      different drops in the same eye closer than this
   *   GAP_LOW/HIGH a gap between two doses of the same drop in the same
   *                eye under GAP_LOW or over GAP_HIGH times the suggested gap
   *   BEDTIME_MAX  a bedtime drop (glaucoma drops taken once in the
   *                evening, see onceDaily) more than this before bedtime;
   *                the suggested time is already an hour before
   *   and any dose before waking up or after bedtime.
   * Only lines the patient moved (or that a moved line now sits too close
   * to) are flagged, so an untouched schedule never shows a warning.
   */
  var CHECK = { TIME_RANGE: 60, TIME_STEP: 5, SPACING: 5, GAP_LOW: 0.5, GAP_HIGH: 1.5, BEDTIME_MAX: 90 };
  // 110 -> "1 hr 50 min"
  function fmtGap(m) {
    var h = Math.floor(m / 60), r = m % 60;
    return (h ? h + ' hr' : '') + (h && r ? ' ' : '') + (r || !h ? r + ' min' : '');
  }
  // "26:30" -> "2:30 AM"
  function clock(m) {
    var h = Math.floor(m / 60) % 24, mm = pad(m % 60), ap = h >= 12 ? 'PM' : 'AM';
    h %= 12;
    return (h || 12) + ':' + mm + ' ' + ap;
  }
  /*
   * lines: [{ id, time, base ("HH:MM", base = the suggested time), drug
   *          (same key = the same medication on the same days), name,
   *          sides (['R'], ['L'], ['R','L'] or ['M']), bedtime (bool) }]
   * day:   { wake, bed } in minutes
   * Returns { id: [message, ...] } for the lines that need a look.
   */
  function doseWarnings(lines, day) {
    var out = {};
    function warn(id, msg) {
      var a = out[id] = out[id] || [];
      if (a.indexOf(msg) < 0) a.push(msg);
    }
    var L = lines.map(function (l) {
      return { l: l, t: toMin(l.time), b: toMin(l.base), moved: l.time !== l.base, oral: l.sides.indexOf('M') >= 0 };
    });
    L.forEach(function (x) {
      if (!x.moved) return;
      if (x.t < day.wake) warn(x.l.id, 'Before your wake-up time (' + clock(day.wake) + ').');
      if (x.t > day.bed) warn(x.l.id, 'After your bedtime (' + clock(day.bed) + ').');
      else if (x.l.bedtime && x.t < day.bed - CHECK.BEDTIME_MAX) warn(x.l.id, 'This drop works best at bedtime; this is more than ' + fmtGap(CHECK.BEDTIME_MAX) + ' before bed.');
    });
    // different drops in the same eye too close together
    L.forEach(function (x, i) {
      if (x.oral) return;
      L.slice(i + 1).forEach(function (y) {
        // two doses of the same drop are the spacing check's below
        if (y.oral || x.l.drug === y.l.drug || !(x.moved || y.moved) || Math.abs(x.t - y.t) >= CHECK.SPACING) return;
        if (!x.l.sides.some(function (s) { return y.l.sides.indexOf(s) >= 0; })) return;
        var msg = function (o) { return 'Less than ' + CHECK.SPACING + ' minutes from ' + o.l.name + ' in the same eye.'; };
        warn(x.l.id, msg(y));
        warn(y.l.id, msg(x));
      });
    });
    // uneven spacing between doses of one drop in one eye (or of one pill)
    var groups = {};
    L.forEach(function (x) {
      x.l.sides.forEach(function (s) { (groups[x.l.drug + '|' + s] = groups[x.l.drug + '|' + s] || []).push(x); });
    });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k].slice().sort(function (a, b) { return a.b - b.b; });
      for (var i = 1; i < g.length; i++) {
        var a = g[i - 1], b = g[i];
        if (!a.moved && !b.moved) continue;
        var want = b.b - a.b, got = b.t - a.t;
        if (got >= want * CHECK.GAP_LOW && got <= want * CHECK.GAP_HIGH) continue;
        var usual = '; usually about ' + fmtGap(want) + '.';
        var gap = got <= 0 ? 'At or before the previous dose of ' + b.l.name : fmtGap(got) + ' after the previous dose of ' + b.l.name;
        if (b.moved) warn(b.l.id, gap + usual);
        else warn(a.l.id, (got <= 0 ? 'At or after the next dose of ' + a.l.name : fmtGap(got) + ' before the next dose of ' + a.l.name) + usual);
      }
    });
    return out;
  }

  return {
    CHECK: CHECK, doseWarnings: doseWarnings, fmtGap: fmtGap,
    staggerSteps: staggerSteps,
    onceDaily: onceDaily, onceADay: onceADay, defaultTimes: defaultTimes,
    parseFreq: parseFreq, dosesPerDay: dosesPerDay, dosesOnDoseDay: dosesOnDoseDay, freqLabel: freqLabel,
    fixedTimes: fixedTimes, fitDay: fitDay, DAY_DEFAULT: DAY_DEFAULT, AWAKE_MIN: AWAKE_MIN, AWAKE_MAX: AWAKE_MAX, makeDay: makeDay, parseDay: parseDay, dayParam: dayParam, isDefaultDay: isDefaultDay,
    everyDays: everyDays, firstDoseDay: firstDoseDay, lastDoseDay: lastDoseDay,
    eyeLabel: eyeLabel, SIDE_NAME: SIDE_NAME,
    plan: plan, periods: periods
  };
});
