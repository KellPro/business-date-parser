import {parseZonedDate, parseZonedDateAndTime, parseZonedTime} from '../index.js';

import {createRequire} from 'module';

const require = createRequire(import.meta.url);
const test = require('ava');

// Day clamping is tested through the parsers, the only path into it. An
// explicit zone keeps the assertions independent of the machine's zone.
function expectZonedDay(t, input, year, month, day) {
  const result = parseZonedDate(input, {timeZone: 'UTC'});
  t.is(result.year, year);
  t.is(result.month, month);
  t.is(result.day, day);
}

// --- Gregorian month lengths and leap years ---

test('month length: a leap February keeps the 29th', t => {
  expectZonedDay(t, '2024-02-29', 2024, 2, 29);
  expectZonedDay(t, '2000-02-29', 2000, 2, 29);
});

test('month length: a leap February clamps the 30th and 31st to the 29th', t => {
  expectZonedDay(t, '2024-02-30', 2024, 2, 29);
  expectZonedDay(t, '2024-02-31', 2024, 2, 29);
  expectZonedDay(t, '2000-02-31', 2000, 2, 29);
});

test('month length: 1900 is a common year and clamps February to the 28th', t => {
  expectZonedDay(t, '1900-02-29', 1900, 2, 28);
  expectZonedDay(t, '1900-02-30', 1900, 2, 28);
  expectZonedDay(t, '1900-02-31', 1900, 2, 28);
});

test('month length: 2026 is a common year and clamps February to the 28th', t => {
  expectZonedDay(t, '2026-02-29', 2026, 2, 28);
  expectZonedDay(t, '2026-02-30', 2026, 2, 28);
  expectZonedDay(t, '2026-02-31', 2026, 2, 28);
});

test('month length: 30-day months clamp the 31st to the 30th', t => {
  expectZonedDay(t, '2026-04-31', 2026, 4, 30);
  expectZonedDay(t, '2026-06-31', 2026, 6, 30);
  expectZonedDay(t, '2026-09-31', 2026, 9, 30);
  expectZonedDay(t, '2026-11-31', 2026, 11, 30);
});

test('month length: 31-day months keep the 31st', t => {
  expectZonedDay(t, '2026-01-31', 2026, 1, 31);
  expectZonedDay(t, '2026-03-31', 2026, 3, 31);
  expectZonedDay(t, '2026-05-31', 2026, 5, 31);
  expectZonedDay(t, '2026-07-31', 2026, 7, 31);
  expectZonedDay(t, '2026-08-31', 2026, 8, 31);
  expectZonedDay(t, '2026-10-31', 2026, 10, 31);
  expectZonedDay(t, '2026-12-31', 2026, 12, 31);
});

test('month length: MM/DD/YYYY clamps through the same lengths', t => {
  expectZonedDay(t, '2/29/1900', 1900, 2, 28);
  expectZonedDay(t, '2/30/2024', 2024, 2, 29);
  expectZonedDay(t, '9/31/2026', 2026, 9, 30);
});

test('month length: eight-digit dates clamp through the same lengths', t => {
  expectZonedDay(t, '20240231', 2024, 2, 29); // YYYYMMDD
  expectZonedDay(t, '19000229', 1900, 2, 28); // YYYYMMDD
  expectZonedDay(t, '31022026', 2026, 2, 28); // DDMMYYYY
  expectZonedDay(t, '29022026', 2026, 2, 28); // DDMMYYYY
});

test('month length: a month outside 1-12 throws a RangeError', t => {
  for (const input of ['2026-13-01', '2026-00-01', '13/01/2026', '0/01/2026', '13/45']) {
    const error = t.throws(() => parseZonedDate(input, {timeZone: 'UTC'}));
    t.true(error instanceof RangeError);
  }
});

test('month length: an invalid month still throws through parseZonedDateAndTime', t => {
  const error = t.throws(() => parseZonedDateAndTime('2026-13-01 10:00', {timeZone: 'UTC'}));
  t.true(error instanceof RangeError);
});

// --- User rules and reject rules ---

test('rules: a user rule claims the input before the system rules and gets only (matches, input)', t => {
  let argumentCount;
  const result = parseZonedDate('4/26/1988', {
    timeZone: 'UTC',
    rules: [{
      regex: /^(\d+)\/(\d+)\/(\d+)$/,
      parse: (...args) => {
        argumentCount = args.length;
        const [matches, input] = args;
        return {input, month: matches[1], day: matches[2], year: matches[3]};
      }
    }]
  });
  t.is(argumentCount, 2);
  t.deepEqual(result, {input: '4/26/1988', month: '4', day: '26', year: '1988'});
});

test('rules: a user rule applies to parseZonedDateAndTime', t => {
  const result = parseZonedDateAndTime('unix epoch', {
    timeZone: 'America/Chicago',
    rules: [{
      regex: /^unix epoch$/i,
      parse: () => {
        return new Date(0);
      }
    }]
  });
  t.is(result.epochMilliseconds, 0);
  t.is(result.timeZoneId, 'America/Chicago');
});

test('rules: a global user regex receives every match on repeated calls', t => {
  const rule = {
    regex: /x/gi,
    parse: (matches) => {
      return matches.length;
    }
  };
  t.is(parseZonedDate('xx', {rules: [rule]}), 2);
  // A global regex must not keep state that would break the next call.
  t.is(parseZonedDate('xx', {rules: [rule]}), 2);
});

test('reject: a user reject rule stops the parse before any parse rule', t => {
  const result = parseZonedDate('4/26/1988', {
    timeZone: 'UTC',
    rules: [{regex: /^4/, parse: () => 'user rule ran'}],
    reject: [{regex: /^4/}]
  });
  t.falsy(result);
});

test('reject: a user reject rule stops parseZonedTime', t => {
  t.falsy(parseZonedTime('15', {timeZone: 'UTC', reject: [{regex: /^\d{2}$/}]}));
});

test('reject: the system date reject rule stops parseZonedTime', t => {
  t.falsy(parseZonedTime('4/26/1988', {timeZone: 'UTC'}));
});
