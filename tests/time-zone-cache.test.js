import {parseZonedDate, parseZonedDateAndTime} from '../index.js';
import {Temporal as TemporalPolyfill} from '@js-temporal/polyfill';

// Match the library: use the runtime's native Temporal when it has one, and
// fall back to the polyfill only when it does not.
const Temporal = globalThis.Temporal || TemporalPolyfill;

import {createRequire} from 'module';

const require = createRequire(import.meta.url);
const test = require('ava');

// process.env.TZ is process-wide, so these tests must not overlap each other.
function withTimeZone(timeZone, assertions) {
  const originalTimeZone = process.env.TZ;
  try {
    if (timeZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = timeZone;
    }
    assertions();
  } finally {
    if (originalTimeZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTimeZone;
    }
  }
}

// --- The cached system time zone must follow runtime TZ changes ---

test.serial('zoned date: system time zone re-resolves when TZ changes', t => {
  withTimeZone('UTC', () => {
    t.is(parseZonedDate('2025-01-01').timeZoneId, 'UTC');
  });
  withTimeZone('America/New_York', () => {
    t.is(parseZonedDate('2025-01-01').timeZoneId, 'America/New_York');
  });
  // Back to the process zone, re-resolved from the restored environment.
  t.is(parseZonedDate('2025-01-01').timeZoneId, Temporal.Now.timeZoneId());
});

test.serial('zoned datetime: system time zone re-resolves when TZ changes', t => {
  withTimeZone('UTC', () => {
    const result = parseZonedDateAndTime('2025-01-01 12:00:00');
    t.is(result.timeZoneId, 'UTC');
    t.is(result.epochMilliseconds, Date.UTC(2025, 0, 1, 12, 0, 0));
  });
  withTimeZone('America/Chicago', () => {
    const result = parseZonedDateAndTime('2025-01-01 12:00:00');
    t.is(result.timeZoneId, 'America/Chicago');
    t.is(result.epochMilliseconds, Date.UTC(2025, 0, 1, 18, 0, 0));
  });
});

test.serial('zoned date: explicit timeZone ignores TZ changes', t => {
  withTimeZone('UTC', () => {
    t.is(parseZonedDate('2025-01-01', {timeZone: 'America/Denver'}).timeZoneId, 'America/Denver');
  });
  withTimeZone('America/New_York', () => {
    t.is(parseZonedDate('2025-01-01', {timeZone: 'America/Denver'}).timeZoneId, 'America/Denver');
  });
});

// --- A time zone option in another spelling is not a zone named by the input ---
// A defaultDate in a third zone shows which zone won: a zoneless time must keep
// the date's zone, while a time that named a zone in the input keeps its own.

const denverMidnight = Temporal.ZonedDateTime.from('2025-01-01T00:00:00[America/Denver]');

function expectTimeInDateZone(t, timeZone) {
  const result = parseZonedDateAndTime('14:30', {
    preferTime: true,
    defaultDate: denverMidnight,
    timeZone
  });
  t.is(result.timeZoneId, 'America/Denver');
  t.is(result.hour, 14);
  t.is(result.minute, 30);
}

test('zoned datetime: alias timeZone option is not mistaken for a zone in the input', t => {
  expectTimeInDateZone(t, 'US/Central');
});

test('zoned datetime: lowercase timeZone option is not mistaken for a zone in the input', t => {
  expectTimeInDateZone(t, 'us/central');
});

test('zoned datetime: offset timeZone option is not mistaken for a zone in the input', t => {
  expectTimeInDateZone(t, '+0500');
});

test('zoned datetime: ZonedDateTime timeZone option is not mistaken for a zone in the input', t => {
  const chicagoZoneObject = Temporal.ZonedDateTime.from('2025-01-01T00:00:00[America/Chicago]');
  expectTimeInDateZone(t, chicagoZoneObject);
});

test('zoned datetime: a time that named a zone still keeps its own zone', t => {
  const result = parseZonedDateAndTime('2025-01-01 14:30 CST', {
    timeZone: 'us/central'
  });
  t.is(result.timeZoneId, 'America/Chicago');
  t.is(result.epochMilliseconds, Date.UTC(2025, 0, 1, 20, 30, 0));
});

test('zoned datetime: alias timeZone option parses the same instant as its canonical zone', t => {
  const options = {timeZone: 'US/Central'};
  const canonical = parseZonedDateAndTime('2025-01-01 12:00:00', {timeZone: 'America/Chicago'});
  const alias = parseZonedDateAndTime('2025-01-01 12:00:00', options);
  t.is(alias.epochMilliseconds, canonical.epochMilliseconds);
  t.is(alias.hour, canonical.hour);
  t.is(alias.timeZoneId, Temporal.ZonedDateTime.from('2025-01-01T12:00:00[US/Central]').timeZoneId);
});
