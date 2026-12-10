import {parseDate, parseDateAndTime, parseZonedDate, parseZonedDateAndTime} from '../index.js';
import {Temporal as TemporalPolyfill} from '@js-temporal/polyfill';

// Match the library: use the runtime's native Temporal when it has one, and
// fall back to the polyfill only when it does not. Asserting instanceof
// against a different copy than the parser returns would always fail.
const Temporal = globalThis.Temporal || TemporalPolyfill;

import {createRequire} from 'module';

const require = createRequire(import.meta.url);
const test = require('ava');

// The legacy wrappers answer in the machine zone, so a test that needs another
// zone sets TZ. process.env.TZ is process-wide, so those tests must not overlap
// each other.
function withTimeZone(timeZone, assertions) {
  const originalTimeZone = process.env.TZ;
  try {
    process.env.TZ = timeZone;
    assertions();
  } finally {
    if (originalTimeZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTimeZone;
    }
  }
}

// A legacy wrapper must return the instant its ZonedDateTime counterpart
// returns, and nothing when that counterpart finds no date.
function expectSameInstant(t, label, zoned, legacy) {
  if (zoned === null || zoned === undefined) {
    t.falsy(legacy, label);
    return;
  }
  t.true(zoned instanceof Temporal.ZonedDateTime, label);
  t.true(legacy instanceof Date, label);
  t.is(legacy.getTime(), zoned.epochMilliseconds, label);
}

function expectWrapperParity(t, input, options) {
  expectSameInstant(t, `parseDateAndTime(${JSON.stringify(input)})`, parseZonedDateAndTime(input, options), parseDateAndTime(input, options));
  expectSameInstant(t, `parseDate(${JSON.stringify(input)})`, parseZonedDate(input, options), parseDate(input, options));
}

// --- The shapes the fast path answers ---

test('legacy date: every separator form returns the zoned instant', t => {
  const inputs = ['2026-04-10', '2026/04/10', '2026/4/10', '2026\\04\\10', '2026.04.10', '2026,04,10', '2026;04;10', '2026-4-10', '2026-04-1'];
  for (const input of inputs) {
    expectWrapperParity(t, input);
  }
  const result = parseDateAndTime('2026-04-10');
  t.is(result.getMonth() + 1, 4);
  t.is(result.getDate(), 10);
  t.is(result.getHours(), 0);
});

test('legacy date: day clamping matches the zoned parse', t => {
  const inputs = ['2026-02-31', '2024-02-30', '2026-04-31', '1900-02-29', '2026-01-31', '2024-02-29'];
  for (const input of inputs) {
    expectWrapperParity(t, input);
  }
  const clamped = parseDate('2026-04-31');
  t.is(clamped.getMonth() + 1, 4);
  t.is(clamped.getDate(), 30);
  t.is(parseDate('2024-02-30').getDate(), 29);
});

test('legacy date: leading and trailing spaces are trimmed', t => {
  expectWrapperParity(t, '  2026-04-10  ');
  expectWrapperParity(t, '\t2026-04-10\n');
  t.is(parseDate(' 2026-04-10 ').getTime(), parseDate('2026-04-10').getTime());
});

test('legacy date: a year below 100 keeps the year the input names', t => {
  const result = parseDateAndTime('0050-04-10');
  t.is(result.getFullYear(), 50);
  t.is(result.getMonth() + 1, 4);
  t.is(result.getDate(), 10);
  t.is(parseDate('0000-02-29').getFullYear(), 0);
  t.is(parseDate('0000-02-29').getDate(), 29);
  for (const input of ['0050-04-10', '0000-02-29', '0001-01-01', '0099-12-31']) {
    expectWrapperParity(t, input);
  }
});

test('legacy date: an impossible month throws the parser RangeError', t => {
  for (const input of ['2026-13-01', '2026-00-01']) {
    for (const parse of [parseDate, parseDateAndTime]) {
      const zonedError = t.throws(() => parseZonedDate(input), {instanceOf: RangeError}, input);
      const legacyError = t.throws(() => parse(input), {instanceOf: RangeError}, input);
      t.is(legacyError.message, zonedError.message, input);
    }
  }
});

test('legacy date: day zero fails the way the parser fails it', t => {
  for (const [parse, parseZoned] of [[parseDate, parseZonedDate], [parseDateAndTime, parseZonedDateAndTime]]) {
    const zonedError = t.throws(() => parseZoned('2026-04-00'), {instanceOf: RangeError});
    const legacyError = t.throws(() => parse('2026-04-00'), {instanceOf: RangeError});
    t.is(legacyError.message, zonedError.message);
  }
});

test('legacy date: a date-time string still goes through the parser', t => {
  expectWrapperParity(t, '2026-04-10 12:30');
  t.is(parseDateAndTime('2026-04-10 12:30').getHours(), 12);
  t.is(parseDateAndTime('2026-04-10T12:30:00').getHours(), 12);
});

test('legacy date: non-string input is untouched', t => {
  const date = new Date(2026, 3, 10, 12, 30);
  t.is(parseDateAndTime(date).getTime(), date.getTime());
  t.is(parseDate(date.getTime()).getTime(), date.getTime());
  const zoned = Temporal.ZonedDateTime.from('2026-04-10T09:15:00[America/Denver]');
  t.is(parseDateAndTime(zoned).getTime(), zoned.epochMilliseconds);
});

// --- Caller rules and reject rules ---

// Keli's parseDateTime always passes one rule for a stamped date-time such as
// "2026-04-10 12:00:00.123 CST", which never matches a bare date. Passing
// rules must not send a bare date back to the full parser.
const keliZoneRule = {
  regex: /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3,}) (CST|PDT)$/,
  parse: (matches) => new Date(`${matches[1]}T${matches[2]}${matches[3] === 'CST' ? '-06:00' : '-07:00'}`)
};

test('legacy date: a rule that does not match the date leaves the fast path alone', t => {
  const options = {rules: [keliZoneRule]};
  expectWrapperParity(t, '2026-04-10', options);
  t.is(parseDateAndTime('2026-04-10', options).getHours(), 0);
});

test('legacy date: the Keli zone rule still parses a stamped date-time', t => {
  const result = parseDateAndTime('2026-04-10 12:00:00.123 CST', {rules: [keliZoneRule]});
  t.is(result.getTime(), Date.UTC(2026, 3, 10, 18, 0, 0, 123));
});

test('legacy date: a user rule that claims the date wins over the fast path', t => {
  const options = {rules: [{regex: /^(\d{4})-(\d{2})-(\d{2})$/, parse: () => new Date(0)}]};
  t.is(parseDateAndTime('2026-04-10', options).getTime(), 0);
  t.is(parseDate('2026-04-10', options).getTime(), 0);
});

test('legacy date: a claimed date with an unusable value still falls through', t => {
  const options = {rules: [{regex: /^2026-04-10$/, parse: () => 'not a date'}]};
  t.is(parseDateAndTime('2026-04-10', options), null);
  t.is(parseDate('2026-04-10', options), 'not a date');
});

test('legacy date: a user rule runs before the calendar checks', t => {
  const options = {rules: [{regex: /^2026-13-01$/, parse: () => new Date(0)}]};
  t.is(parseDate('2026-13-01', options).getTime(), 0);
});

test('legacy date: a reject rule stops the parse without a calendar throw', t => {
  const options = {reject: [{regex: /^2026/}]};
  t.falsy(parseDateAndTime('2026-04-10', options));
  t.falsy(parseDate('2026-04-10', options));
  t.falsy(parseDateAndTime('2026-13-01', options));
  t.falsy(parseDate('2026-13-01', options));
});

test('legacy date: reading a global rule leaves its lastIndex alone', t => {
  const ruleRegex = /zzz/g;
  ruleRegex.lastIndex = 3;
  t.is(parseDate('2026-04-10', {rules: [{regex: ruleRegex, parse: () => new Date(0)}]}).getTime(), parseZonedDate('2026-04-10').epochMilliseconds);
  t.is(ruleRegex.lastIndex, 3);

  const rejectRegex = /zzz/g;
  rejectRegex.lastIndex = 1;
  t.is(parseDateAndTime('2026-04-10', {reject: [{regex: rejectRegex}]}).getHours(), 0);
  t.is(rejectRegex.lastIndex, 1);
});

// --- Options that keep the full parser ---

test('legacy date: a timeZone option keeps the result out of the machine zone', t => {
  const timeZone = 'Asia/Tokyo';
  const expected = Temporal.PlainDate.from('2026-04-10').toZonedDateTime(timeZone).epochMilliseconds;
  t.is(parseDateAndTime('2026-04-10', {timeZone}).getTime(), expected);
  t.is(parseDate('2026-04-10', {timeZone}).getTime(), expected);
});

test('legacy date: resultTimeZone answers the same instant', t => {
  expectWrapperParity(t, '2026-04-10', {resultTimeZone: 'Asia/Tokyo'});
});

test('legacy datetime: requireTimeZone still rejects a zoneless date', t => {
  const error = t.throws(() => parseDateAndTime('2026-04-10', {requireTimeZone: true}), {instanceOf: Error});
  t.is(error.message, 'Date/time missing time zone: 2026-04-10');
  // parseZonedDate ignores the option, so the legacy date wrapper does too.
  t.is(parseDate('2026-04-10', {requireTimeZone: true}).getTime(), parseZonedDate('2026-04-10').epochMilliseconds);
});

test('legacy datetime: preferTime keeps its reading of a dot-separated date', t => {
  // parseZonedDateAndTime reads "2026.04.10" as a time when preferTime is set.
  expectWrapperParity(t, '2026.04.10', {preferTime: true});
  expectWrapperParity(t, '2026;04;10', {preferTime: true});
  // A dash or slash date is a date with or without preferTime.
  expectWrapperParity(t, '2026-04-10', {preferTime: true});
  expectWrapperParity(t, '2026/04/10', {preferTime: true});
  t.is(parseDateAndTime('2026-04-10', {preferTime: true}).getHours(), 0);
});

// --- Daylight transitions in the machine zone ---
// new Date(year, month - 1, day) has to land on the same instant Temporal does:
// a midnight a spring-forward skips moves to 01:00, and a midnight a fall-back
// repeats takes the earlier occurrence.

const daylightCases = [
  ['America/Santiago', '2022-09-11'],
  ['America/Havana', '2023-03-12'],
  ['America/Sao_Paulo', '2018-11-04'],
  ['Asia/Beirut', '2023-03-26'],
  ['America/Havana', '2023-11-05'],
  ['America/Chicago', '2023-03-12'],
  ['America/Chicago', '2023-11-05'],
  ['UTC', '2026-04-10']
];

test.serial('legacy date: a midnight daylight transition matches the parser', t => {
  for (const [timeZone, input] of daylightCases) {
    withTimeZone(timeZone, () => {
      const expected = Temporal.PlainDate.from(input).toZonedDateTime(Temporal.Now.timeZoneId());
      t.is(parseDateAndTime(input).getTime(), expected.epochMilliseconds, `${timeZone} ${input}`);
      t.is(parseDate(input).getTime(), expected.epochMilliseconds, `${timeZone} ${input}`);
      expectWrapperParity(t, input);
    });
  }
});

test.serial('legacy date: a skipped midnight starts the day at 01:00', t => {
  withTimeZone('America/Santiago', () => {
    t.is(parseDateAndTime('2022-09-11').getHours(), 1);
  });
  withTimeZone('America/Sao_Paulo', () => {
    t.is(parseDateAndTime('2018-11-04').getHours(), 1);
  });
});

test.serial('legacy date: a repeated midnight takes the earlier occurrence', t => {
  withTimeZone('America/Havana', () => {
    const result = parseDateAndTime('2023-11-05');
    t.is(result.getHours(), 0);
    // The earlier midnight is 00:00 at -04:00, not the repeat at -05:00.
    t.is(result.getTime(), Date.UTC(2023, 10, 5, 4, 0, 0));
  });
});

test.serial('legacy date: every day of two years in a midnight-transition zone matches', t => {
  for (const timeZone of ['America/Havana', 'America/Santiago']) {
    withTimeZone(timeZone, () => {
      const last = Temporal.PlainDate.from('2025-12-31');
      for (let day = Temporal.PlainDate.from('2024-01-01'); Temporal.PlainDate.compare(day, last) <= 0; day = day.add({days: 1})) {
        const input = day.toString();
        t.is(parseDateAndTime(input).getTime(), parseZonedDateAndTime(input).epochMilliseconds, `${timeZone} ${input}`);
        t.is(parseDate(input).getTime(), parseZonedDate(input).epochMilliseconds, `${timeZone} ${input}`);
      }
    });
  }
});
