const Temporal = globalThis.Temporal;

if (!Temporal) {
  throw new Error('Temporal is not defined. Please install @js-temporal/polyfill to globalThis.Temporal or use a runtime that supports Temporal.');
}

// Temporal.Now.timeZoneId() rebuilds an Intl.DateTimeFormat on every call in
// the polyfill. Cache it, and re-resolve when Node's TZ environment variable
// changes so a zone change is honored (tests, long-running workers).
let cachedSystemTimeZone;
let cachedSystemTimeZoneEnvironment;

function systemTimeZone() {
  const environmentTimeZone = typeof process === 'undefined' ? undefined : process.env?.TZ;
  if (cachedSystemTimeZone === undefined || environmentTimeZone !== cachedSystemTimeZoneEnvironment) {
    cachedSystemTimeZone = Temporal.Now.timeZoneId();
    cachedSystemTimeZoneEnvironment = environmentTimeZone;
  }
  return cachedSystemTimeZone;
}

function resolveTimeZone(options) {
  return options?.timeZone || systemTimeZone();
}

function normalizeOffset(offset) {
  if (offset.length === 3) return offset + ':00';
  if (offset.length === 5) return offset.substring(0, 3) + ':' + offset.substring(3);
  return offset;
}

const abbreviationTimeZones = {
  ADT: 'America/Halifax',
  AST: 'America/Halifax',
  CDT: 'America/Chicago',
  CST: 'America/Chicago',
  CPT: 'America/Chicago',
  CWT: 'America/Chicago',
  EDT: 'America/New_York',
  EST: 'America/New_York',
  EPT: 'America/New_York',
  EWT: 'America/New_York',
  MDT: 'America/Denver',
  MST: 'America/Denver',
  MPT: 'America/Denver',
  MWT: 'America/Denver',
  PDT: 'America/Los_Angeles',
  PST: 'America/Los_Angeles',
  PPT: 'America/Los_Angeles',
  PWT: 'America/Los_Angeles',
  AKDT: 'America/Anchorage',
  AKST: 'America/Anchorage',
  HDT: 'Pacific/Honolulu',
  HST: 'Pacific/Honolulu',
  HWT: 'Pacific/Honolulu',
  GMT: 'UTC',
  UT: 'UTC',
  UTC: 'UTC'
};

// Zone tokens. The parse rules and hasZoneDesignator() share these pieces, so
// "what counts as a zone" is defined once.

// A named zone: an IANA id (contains "/"), or an abbreviation of two to five
// letters. am/pm and a/p are meridiems, not zones.
const zoneNameSource = '(?![ap]m?$)(?:[A-Za-z][A-Za-z0-9_+\\-]*(?:\\/[A-Za-z0-9_+\\-]+)+|[A-Za-z]{2,5})';

// A named zone at the end of the input, as a whole word, so the tail of a
// longer word ("January") or of an IANA id ("Buenos_Aires") does not count.
const trailingZoneNamePattern = new RegExp(`(?:^|[^A-Za-z/_])(${zoneNameSource})$`, 'i');

// A numeric offset after a time, so date dashes ("2025-01-15", "-3") are not
// read as offsets.
const offsetAfterTimeSource = '\\d{1,2}:\\d{2}[^+-]*[+-]\\d{1,4}(?::?\\d{2})?';

// Date.prototype.toString() emits a weekday, month, day, year, time,
// GMT offset, and a display name in parentheses. The offset fixes the instant.
const dateToStringPattern = /^[A-Za-z]{3} [A-Za-z]{3} \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4}(?:\s*\([^)]*\))?$/;

// Z (not as the end of a word) or a numeric offset after a time.
const trailingOffsetPattern = new RegExp(`(?:(?<![A-Za-z])Z|${offsetAfterTimeSource})$`, 'i');

// The parse-rule patterns assembled from the shared pieces above. They are
// module level so each is compiled once at load rather than on every parse.

// Full date, a T or space, a time, then a zone name after a space or "@"
// separator, for example "2000-01-01 00:00:00 @ America/Chicago".
const zonedDateTimeWithZoneNamePattern = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?)\\s+(?:@\\s+)?(${zoneNameSource})$`, 'i');

// A full date, time, and trailing offset that Date.parse can own entirely,
// such as "2000-01-01 11:19:16 GMT+0".
const fullDateWithTrailingOffsetPattern = new RegExp(`^\\d{4}-\\d{2}-\\d{2}.*\\s${offsetAfterTimeSource}$`, 'i');

// Shorthand time with an optional trailing zone name: "9:30pm CST".
const timeWithZoneNamePattern = new RegExp(`^(\\d{1,2})[:.,;\\-]?(\\d{1,2})?[:.,;\\-]?(\\d{1,2})?[:.,;\\-]?(\\d{1,3})?[:.,;\\-]?\\s*([ap]m?(?=\\s|$))?(?:\\s+(${zoneNameSource}))?$`, 'i');

function trailingZoneName(input) {
  return input.match(trailingZoneNamePattern)?.[1];
}

// Returns the IANA id a zone name stands for: an IANA id as written, or the
// mapped zone for a known abbreviation. Returns undefined for anything else.
function resolveZoneName(zoneName) {
  return zoneName.includes('/') ? zoneName : abbreviationTimeZones[zoneName.toUpperCase()];
}

// True when the input ends in some kind of zone: a bracket annotation, Z, a
// numeric offset, or a zone name (including after an "@" separator). A zone
// name the parser cannot resolve still counts; the rules return null for it.
function hasZoneDesignator(input) {
  return /\[[^\]]*\]$/.test(input) || trailingOffsetPattern.test(input) || trailingZoneNamePattern.test(input) || dateToStringPattern.test(input);
}

function calculateFullYear(input, timeZone = systemTimeZone()) {
  const currentYear = Temporal.Now.plainDateISO(timeZone).year.toString();
  const currentShortPrefix = parseInt(currentYear.substring(0, 2), 10);
  const currentShortSuffix = parseInt(currentYear.substring(2), 10);
  const inputAsInt = parseInt(input, 10);
  const prefix = (inputAsInt > currentShortSuffix + 10 ? currentShortPrefix - 1 : currentShortPrefix);
  return `${prefix}${input}`;
}

function systemParseDate(input, timeZone) {
  let parsed = new Date(input);
  if (isDate(parsed)) {
    return dateToZonedDateTime(parsed, timeZone);
  } else {
    parsed = Date.parse(input);
    if (Number.isInteger(parsed)) {
      return dateToZonedDateTime(new Date(parsed), timeZone);
    }
  }
  return null;
}

function dateToZonedDateTime(legacyDate, timeZone) {
  return Temporal.Instant.fromEpochMilliseconds(legacyDate.getTime()).toZonedDateTimeISO(timeZone);
}

function zonedDateTimeToDate(zonedDateTime) {
  return new Date(zonedDateTime.epochMilliseconds);
}

function isDate(input) {
  return input instanceof Date && !isNaN(input.valueOf());
}

function isZonedDateTime(input) {
  return input instanceof Temporal.ZonedDateTime;
}

function isPlainDateTime(input) {
  return input instanceof Temporal.PlainDateTime;
}

function isInstant(input) {
  return input instanceof Temporal.Instant;
}

// Private tags for plain date and wall-clock time results returned by built-in
// rules, so parseZonedDateAndTime can combine date + time with a single zone
// conversion while preserving user-rule return values untouched.
const plainDateResultTag = Symbol('plainDateResult');
const plainTimeResultTag = Symbol('plainTimeResult');

function makePlainDateResult(plainDate) {
  return {
    [plainDateResultTag]: true,
    plainDate
  };
}

function isPlainDateResult(input) {
  return Boolean(input && input[plainDateResultTag]);
}

function makePlainTimeResult(hour, minute, second, millisecond, timeZone, namedZone, disambiguation) {
  // Clamp out-of-range clock fields to match the default overflow: 'constrain'
  // behavior of ZonedDateTime.prototype.with() (for example "99:99" -> 23:59).
  return {
    [plainTimeResultTag]: true,
    hour: Math.min(hour, 23),
    minute: Math.min(minute, 59),
    second: Math.min(second, 59),
    millisecond: Math.min(millisecond, 999),
    timeZone,
    namedZone,
    disambiguation
  };
}

function isPlainTimeResult(input) {
  return Boolean(input && input[plainTimeResultTag]);
}

function isParsedTime(input) {
  return isPlainTimeResult(input) || isZonedDateTime(input);
}

function combineDateAndTime(dateFields, timeFields, timeZone, disambiguation) {
  return new Temporal.PlainDateTime(
    dateFields.year,
    dateFields.month,
    dateFields.day,
    timeFields.hour,
    timeFields.minute,
    timeFields.second,
    timeFields.millisecond
  ).toZonedDateTime(timeZone, {disambiguation});
}

function isTimeStamp(input) {
  return Number.isFinite(input);
}

function isNotValid(input) {
  return (!isTimeStamp(input) && !input);
}

function isLikelyDateFormat(input) {
  return (input.includes('-') || input.includes('/'));
}

function isLikelyISOFormat(input) {
  // We only want this to match full formats that include full date, separator, and something after the time.
  // YYYY-MM-DDTHH:MM:SSZ
  if (input.length >= 20 && isLikelyDateFormat(input)) {
    // Check for the "T" delimiter
    if (/\d{2}T\d{2}/.test(input)) {
      return true;
    }
    // See if it ends in a zone name only Date might parse, Z, or a numeric
    // offset. Zone names we resolve must fall through to the space split,
    // which applies zone rules instead of the machine zone. Check the name
    // first so an IANA id such as Etc/GMT+5 is not read as an offset.
    const zoneName = trailingZoneName(input);
    if (zoneName) {
      return !resolveZoneName(zoneName);
    }
    if (trailingOffsetPattern.test(input)) {
      return true;
    }
  }
  return false;
}

function adjustForBusinessHours(hour) {
  hour = parseInt(hour, 10);
  if (hour >= 1 && hour <= 6) {
    return hour + 12;
  }
  return hour;
}

function adjustForMeridiem(hours, meridiem) {
  const intHours = parseInt(hours, 10);
  if (meridiem && meridiem.toLowerCase().startsWith('p') && intHours < 12) {
    hours = intHours + 12;
  }
  if (meridiem && meridiem.toLowerCase().startsWith('a') && intHours === 12) {
    hours = intHours - 12;
  }
  if (!meridiem && !hours.startsWith('0')) {
    hours = adjustForBusinessHours(hours);
  }
  return hours.toString();
}

// Gregorian month lengths, February adjusted for leap years below.
const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

// Clamps the day to the last day of the month. An invalid year or month
// throws, as the Temporal.PlainYearMonth this replaces did, so a bad month
// fails the parse instead of quietly moving the date. Every year the rules
// build is a four-digit year, so the ISO year range cannot be exceeded here.
function limitDayToLastOfMonth(year, month, day) {
  const parsedYear = parseInt(year, 10);
  const parsedMonth = parseInt(month, 10);
  if (!Number.isInteger(parsedYear)) {
    throw new RangeError(`Invalid year: ${year}`);
  }
  if (!Number.isInteger(parsedMonth) || parsedMonth < 1 || parsedMonth > 12) {
    throw new RangeError(`Invalid month: ${month}`);
  }
  const lastDay = parsedMonth === 2 && isLeapYear(parsedYear) ? 29 : monthLengths[parsedMonth - 1];
  return Math.min(day, lastDay);
}

function nowZoned(timeZone) {
  return Temporal.Now.zonedDateTimeISO(timeZone);
}

function todayPlainDate(timeZone) {
  return Temporal.Now.plainDateISO(timeZone);
}

function zonedStartOfDay(plainDate, timeZone) {
  return plainDate.toZonedDateTime(timeZone);
}

// A ZonedDateTime reports its zone id in the form Temporal normalizes it to
// (identifier case, offset spelling), so an option such as "europe/london" or
// "+0500" needs the same normalization before it can be compared with a parsed
// time's zone id. Cache string inputs with a bounded size so object TimeZoneLike
// values (such as ZonedDateTime instances) are never retained.
const MAX_CANONICAL_TIME_ZONE_CACHE_SIZE = 256;
const canonicalTimeZoneIds = new Map();

function canonicalTimeZoneId(timeZone) {
  if (typeof timeZone !== 'string') {
    return nowZoned(timeZone).timeZoneId;
  }
  let canonicalId = canonicalTimeZoneIds.get(timeZone);
  if (!canonicalId) {
    canonicalId = nowZoned(timeZone).timeZoneId;
    if (canonicalTimeZoneIds.size >= MAX_CANONICAL_TIME_ZONE_CACHE_SIZE) {
      canonicalTimeZoneIds.delete(canonicalTimeZoneIds.keys().next().value);
    }
    canonicalTimeZoneIds.set(timeZone, canonicalId);
  }
  return canonicalId;
}

function missingTimeZoneError(input) {
  return new Error(`Date/time missing time zone: ${input}`);
}

// Returns 'compatible' when the token is not a known abbreviation.
function abbreviationDisambiguation(abbreviation) {
  const code = abbreviation?.toUpperCase();
  if (!abbreviationTimeZones[code]) {
    return 'compatible';
  }
  // Daylight, war-time, and peace-time codes name the summer offset, which is
  // the earlier occurrence of a repeated fall-back hour. CPT is peace time and
  // kept the war offset (-05:00 in Chicago), it is not standard time.
  if (code.endsWith('DT') || code.endsWith('WT') || code.endsWith('PT')) {
    return 'earlier';
  }
  return 'later';
}

// Callers must pass a ZonedDateTime. Returns it unchanged when no resultTimeZone was requested.
function projectResultTimeZone(zonedDateTime, resultTimeZone) {
  if (!resultTimeZone) {
    return zonedDateTime;
  }
  return zonedDateTime.withTimeZone(resultTimeZone);
}

function startOfDay(zonedDateTime) {
  return zonedDateTime.startOfDay();
}

// A shared empty list for the parse functions that have no reject rules, so
// their call sites keep the same signature without allocating a list.
const noRejectRules = [];

function anyRuleMatches(rules, input) {
  for (const rule of rules) {
    if (rule.regex.test(input)) {
      return true;
    }
  }
  return false;
}

// Returns the regex match for one rule, or null. A non-global regex is exec'd
// once so the match is used as is; a global regex goes through String.match,
// which returns every match and leaves lastIndex at zero, as it did before.
function matchRule(rule, input) {
  return rule.regex.global ? input.match(rule.regex) : rule.regex.exec(input);
}

// Returns {matched, value}. matched says whether any rule claimed the input;
// value is the rule's parse result, null when the input was rejected or could
// not be parsed. Callers use matched to tell a claimed-but-unparseable input
// (a final null) apart from one no rule claimed (fall through to looser rules).
// User rules run before the system rules and keep their (matches, input)
// signature; system rules also receive the context they parse against.
function testForMatches(input = '', userRules = [], systemRules = [], userRejectRules = [], systemRejectRules = [], context = {}) {
  if (anyRuleMatches(userRejectRules, input) || anyRuleMatches(systemRejectRules, input)) {
    return {matched: true, value: null};
  }
  for (const rule of userRules) {
    const matches = matchRule(rule, input);
    if (matches) {
      return {matched: true, value: rule.parse(matches, input)};
    }
  }
  for (const rule of systemRules) {
    const matches = matchRule(rule, input);
    if (matches) {
      return {matched: true, value: rule.parse(matches, input, context)};
    }
  }
  return {matched: false, value: null};
}

// Parse rules for parseZonedDateAndTime, run in order. Each takes
// (matches, input, context) where context holds the resolved timeZone.
const dateAndTimeRules = [
  {
    regex: /^c$/i,
    parse: (matches, input, context) => {
      return nowZoned(context.timeZone);
    }
  },
  {
    // Full date, a T or space, a time, then a zone introduced by a space or
    // "@" separator, for example "2000-01-01 00:00:00 @ America/Chicago".
    // Must run before the ISO rule below: Temporal.Instant.from throws on
    // trailing text and brackets, and that throw falls back to
    // systemParseDate, which drops the zone. A zone name we cannot resolve
    // returns null.
    regex: zonedDateTimeWithZoneNamePattern,
    parse: (matches) => {
      const zoneName = matches[2];
      const ianaTimeZone = resolveZoneName(zoneName);
      if (!ianaTimeZone) {
        return null;
      }
      try {
        return Temporal.ZonedDateTime.from(`${matches[1]}[${ianaTimeZone}]`, {
          disambiguation: abbreviationDisambiguation(zoneName)
        });
      } catch {
        return null;
      }
    }
  },
  {
    // Must run before the ISO rule below: Temporal.Instant.from throws on bracket
    // annotations, and that throw falls back to systemParseDate which drops the zone.
    regex: /\[.+]$/,
    parse: (matches, input) => {
      try {
        return Temporal.ZonedDateTime.from(input);
      } catch {
        return null;
      }
    }
  },
  {
    regex: /^\d{4}-\d{2}-\d{2}T.+$/,
    parse: (matches, input, context) => {
      let instant;
      let plainDateTime;
      try {
        instant = Temporal.Instant.from(input);
      } catch {
        // Instant.from failed: the string names no offset, or is malformed.
        try {
          plainDateTime = Temporal.PlainDateTime.from(input);
        } catch {
          return null;
        }
      }
      if (instant) {
        // A bad timeZone option throws here on purpose: the input named an
        // offset, so a zone the caller cannot resolve is a caller error.
        return instant.toZonedDateTimeISO(context.timeZone);
      }
      // Zoneless ISO: interpret in timeZone, never in the machine zone.
      return plainDateTime.toZonedDateTime(context.timeZone);
    }
  },
  {
    regex: /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*(Z|[+-]\d{2}(?::?\d{2})?)$/i,
    parse: (matches, input, context) => {
      const offset = matches[3].toUpperCase() === 'Z' ? '+00:00' : normalizeOffset(matches[3]);
      let instant;
      try {
        instant = Temporal.Instant.from(`${matches[1]}T${matches[2]}${offset}`);
      } catch {
        return null;
      }
      // A bad timeZone option throws here on purpose: the input named an
      // offset, so a zone the caller cannot resolve is a caller error.
      return instant.toZonedDateTimeISO(context.timeZone);
    }
  },
  {
    // Date.parse accepts offsets such as GMT+0 that the offset rule does
    // not. The regex claims only shapes it can fully own: a full date, a
    // time, and a trailing offset. Anything else must not match so it can
    // fall through to the space split below.
    regex: fullDateWithTrailingOffsetPattern,
    parse: (matches, input, context) => {
      return systemParseDate(input, context.timeZone);
    }
  },
  {
    // Date.prototype.toString() is one full value, and Date parses it.
    regex: dateToStringPattern,
    parse: (matches, input, context) => {
      return systemParseDate(input, context.timeZone);
    }
  }
];

export function parseZonedDateAndTime(input, options = {rules: [], reject: [], preferTime: false, defaultDate: null}) {
  const timeZone = resolveTimeZone(options);
  const resultTimeZone = options?.resultTimeZone;
  const requireTimeZone = options?.requireTimeZone;

  let resolvedZonedDateTime;
  if (isZonedDateTime(input)) {
    resolvedZonedDateTime = input;
  } else if (isInstant(input)) {
    resolvedZonedDateTime = input.toZonedDateTimeISO(timeZone);
  } else if (isDate(input)) {
    resolvedZonedDateTime = dateToZonedDateTime(input, timeZone);
  } else if (isTimeStamp(input)) {
    resolvedZonedDateTime = Temporal.Instant.fromEpochMilliseconds(input).toZonedDateTimeISO(timeZone);
  } else if (isPlainDateTime(input)) {
    if (requireTimeZone) {
      throw missingTimeZoneError(input);
    }
    resolvedZonedDateTime = input.toZonedDateTime(timeZone);
  }
  if (resolvedZonedDateTime) {
    return projectResultTimeZone(resolvedZonedDateTime, resultTimeZone);
  }

  if (isNotValid(input)) {
    return input;
  }

  input = input.toString().trim();

  // With requireTimeZone, fail fast when the input names no zone at all,
  // rather than relying on each parse rule to check for itself (easy to miss
  // one). Input that names a zone it cannot resolve still returns null below.
  if (requireTimeZone && !hasZoneDesignator(input)) {
    throw missingTimeZoneError(input);
  }

  const {matched, value: ruleResult} = testForMatches(input, options.rules, dateAndTimeRules, options.reject, noRejectRules, {timeZone});
  if (matched) {
    // A rule claimed the input, so its result is final: a value, or null when
    // the input could not be parsed. Falling through could drop a zone.
    if (isZonedDateTime(ruleResult) || isDate(ruleResult)) {
      const zoned = isDate(ruleResult) ? dateToZonedDateTime(ruleResult, timeZone) : ruleResult;
      return projectResultTimeZone(zoned, resultTimeZone);
    }
    return null;
  }

  // "3 pm" is one time, not day 3 followed by a time part.
  const parts = input.replace(/  +/g, ' ').replace(/^(\d{1,4}) ([ap]m?)(?= |$)/i, '$1$2').split(' ');

  let datePart = parts.shift() || input;
  const hasTimePart = parts.length > 0;
  let timePart = hasTimePart ? parts.join(' ') : null;

  const likelyISO = isLikelyISOFormat(input);
  if (likelyISO) {
    datePart = input;
    timePart = null;
  }

  // Child parses reuse the resolved zone, so they never resolve it again (or
  // resolve a different one if the system zone changes mid-parse). Inputs that
  // returned above never need this copy.
  const childOptions = options?.timeZone ? options : {...options, timeZone};

  if (options.preferTime && !isLikelyDateFormat(input)) {
    const likelyTime = parseTimeInternal(input, childOptions);
    if (isParsedTime(likelyTime)) {
      if (options.defaultDate) {
        datePart = options.defaultDate;
      } else {
        datePart = null;
      }
      timePart = likelyTime;
    }
  }

  let parsedDate = datePart !== null ? parseDateInternal(datePart, childOptions) : null;
  if (!parsedDate && !isParsedTime(timePart)) {
    const likelyTime = parseTimeInternal(input, childOptions);
    if (isParsedTime(likelyTime)) {
      const targetZone = isZonedDateTime(likelyTime) ? likelyTime.timeZoneId : likelyTime.timeZone;
      parsedDate = makePlainDateResult(todayPlainDate(targetZone));
      timePart = likelyTime;
    }
  }

  // If datePart was null (preferTime with no defaultDate), use today in the
  // time part's zone, which the time rules may have named.
  if (!parsedDate && isParsedTime(timePart)) {
    const targetZone = isZonedDateTime(timePart) ? timePart.timeZoneId : timePart.timeZone;
    parsedDate = makePlainDateResult(todayPlainDate(targetZone));
  }

  // A date-only input carries no time part (and was not parsed as a time-only
  // input or full ISO timestamp). Built-in date rules return a tagged PlainDate
  // result, which converts directly to the start of the day; a system Date
  // fallback for a partial date such as "2026" or "2026-04" returns a
  // ZonedDateTime that may carry a time of day, so normalize it to the start
  // of the day here.
  if (!hasTimePart && !likelyISO && timePart === null) {
    if (isPlainDateResult(parsedDate)) {
      return projectResultTimeZone(zonedStartOfDay(parsedDate.plainDate, timeZone), resultTimeZone);
    }
    if (isZonedDateTime(parsedDate)) {
      return projectResultTimeZone(startOfDay(parsedDate), resultTimeZone);
    }
    return null;
  }

  const parsedTime = isParsedTime(timePart)
    ? timePart
    : (timePart !== null ? parseTimeInternal(timePart, childOptions) : null);
  if (hasTimePart && !likelyISO && !isParsedTime(parsedTime)) {
    // The input carried a time part that no rule could parse, so the parse
    // failed. Returning the date alone would silently drop the time.
    return null;
  }
  if (parsedDate && isParsedTime(parsedTime)) {
    if (!isPlainDateResult(parsedDate) && !isZonedDateTime(parsedDate)) {
      throw new TypeError(`Cannot combine unsupported date value with time: ${parsedDate}`);
    }
    // A time that named a zone in the input (an abbreviation or IANA id) owns
    // the result's zone and disambiguation. Otherwise the result stays in the
    // date's zone, which matters when defaultDate is a ZonedDateTime in another
    // zone.
    const dateFields = isPlainDateResult(parsedDate) ? parsedDate.plainDate : parsedDate.toPlainDate();
    const dateZone = isPlainDateResult(parsedDate) ? timeZone : parsedDate.timeZoneId;

    let timeFields;
    let targetZone;
    let disambiguation;
    if (isPlainTimeResult(parsedTime)) {
      timeFields = parsedTime;
      targetZone = parsedTime.namedZone ? parsedTime.timeZone : dateZone;
      disambiguation = parsedTime.disambiguation;
    } else {
      const timeNamedZone = parsedTime.timeZoneId !== canonicalTimeZoneId(timeZone);
      timeFields = parsedTime.toPlainTime();
      targetZone = timeNamedZone ? parsedTime.timeZoneId : dateZone;
      disambiguation = typeof timePart === 'string' ? abbreviationDisambiguation(trailingZoneName(timePart)) : 'compatible';
    }

    const combined = combineDateAndTime(dateFields, timeFields, targetZone, disambiguation);
    return projectResultTimeZone(combined, resultTimeZone);
  }

  if (isPlainDateResult(parsedDate)) {
    return projectResultTimeZone(zonedStartOfDay(parsedDate.plainDate, timeZone), resultTimeZone);
  }
  if (isZonedDateTime(parsedDate)) {
    return projectResultTimeZone(parsedDate, resultTimeZone);
  }
  return parsedDate;
}

// Parse rules for parseZonedDate, run in order. Built-in calendar rules return
// a tagged PlainDate result so callers can convert to a ZonedDateTime once
// without affecting user-rule return values; the system Date fallback returns
// a ZonedDateTime (or null).
const dateRules = [
  {
    regex: /^c$/i,
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone));
    }
  },
  {
    regex: /^t$/i,
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone).add({days: 1}));
    }
  },
  {
    regex: /^y$/i,
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone).subtract({days: 1}));
    }
  },
  {
    regex: /^f$/i,
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone).with({day: 1}));
    }
  },
  {
    regex: /^l$/i,
    parse: (matches, input, context) => {
      const today = todayPlainDate(context.timeZone);
      return makePlainDateResult(today.with({day: today.daysInMonth}));
    }
  },
  {
    regex: /^\+(\d+)/, // +#
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone).add({days: parseInt(matches[1], 10)}));
    }
  },
  {
    regex: /^-(\d+)/, // -#
    parse: (matches, input, context) => {
      return makePlainDateResult(todayPlainDate(context.timeZone).subtract({days: parseInt(matches[1], 10)}));
    }
  },
  {
    regex: /^(\d{1,2})$/, // DD
    parse: (matches, input, context) => {
      const today = todayPlainDate(context.timeZone);
      const parsedDay = parseInt(matches[1], 10);
      const clampedDay = limitDayToLastOfMonth(today.year, today.month, parsedDay);
      return makePlainDateResult(new Temporal.PlainDate(today.year, today.month, clampedDay));
    }
  },
  {
    regex: /^(\d{1,2})[\/\\\-.,;](\d{1,2})?$/, // MM/ or MM/DD
    parse: (matches, input, context) => {
      const today = todayPlainDate(context.timeZone);
      const parsedMonth = parseInt(matches[1], 10);
      const parsedDay = parseInt(matches[2] || 1, 10);
      const clampedDay = limitDayToLastOfMonth(today.year, parsedMonth, parsedDay);
      return makePlainDateResult(new Temporal.PlainDate(today.year, parsedMonth, clampedDay));
    }
  },
  {
    regex: /^(\d{1,2})[\/\\\-.,;](\d{1,2})[\/\\\-.,;](\d{2,4})?$/, // MM/DD/ or MM/DD/YYYY or MM/DD/YY
    parse: (matches, input, context) => {
      let year = matches[3];
      if (year?.length === 2) {
        year = calculateFullYear(year, context.timeZone);
      }

      const resolvedYear = year ? parseInt(year, 10) : todayPlainDate(context.timeZone).year;
      const parsedMonth = parseInt(matches[1], 10);
      const parsedDay = parseInt(matches[2], 10);
      const clampedDay = limitDayToLastOfMonth(resolvedYear, parsedMonth, parsedDay);
      return makePlainDateResult(new Temporal.PlainDate(resolvedYear, parsedMonth, clampedDay));
    }
  },
  {
    regex: /^(\d{4})[\/\\\-.,;](\d{1,2})[\/\\\-.,;](\d{1,2})$/, // YYYY-MM-DD
    parse: (matches) => {
      const parsedYear = parseInt(matches[1], 10);
      const parsedMonth = parseInt(matches[2], 10);
      const parsedDay = parseInt(matches[3], 10);
      const clampedDay = limitDayToLastOfMonth(parsedYear, parsedMonth, parsedDay);
      return makePlainDateResult(new Temporal.PlainDate(parsedYear, parsedMonth, clampedDay));
    }
  },
  {
    regex: /^(\d{8})$/,
    parse: (matches, input) => {
      // YYYYMMDD
      let year = parseInt(input.substring(0, 4), 10);
      let month = parseInt(input.substring(4, 6), 10);
      let day = parseInt(input.substring(6, 8), 10);

      // MMDDYYYY
      if (month > 12 || day > 31) {
        year = parseInt(input.substring(4, 8), 10);
        month = parseInt(input.substring(0, 2), 10);
        day = parseInt(input.substring(2, 4), 10);
      }

      // DDMMYYYY
      if (month > 12 || day > 31) {
        year = parseInt(input.substring(4, 8), 10);
        month = parseInt(input.substring(2, 4), 10);
        day = parseInt(input.substring(0, 2), 10);
      }

      const clampedDay = limitDayToLastOfMonth(year, month, day);
      return makePlainDateResult(new Temporal.PlainDate(year, month, clampedDay));
    }
  },
  {
    regex: /.*/,
    parse: (matches, input, context) => {
      return systemParseDate(input, context.timeZone);
    }
  }
];

function parseDateInternal(input, options = {rules: [], reject: []}) {
  const timeZone = resolveTimeZone(options);

  if (isZonedDateTime(input)) {
    return input;
  }

  if (isDate(input)) {
    return dateToZonedDateTime(input, timeZone);
  }

  if (isTimeStamp(input)) {
    return Temporal.Instant.fromEpochMilliseconds(input).toZonedDateTimeISO(timeZone);
  }

  if (isNotValid(input)) {
    return input;
  }

  input = input.toString().trim();

  const {value: result} = testForMatches(input, options.rules, dateRules, options.reject, noRejectRules, {timeZone});
  if (isDate(result)) {
    return dateToZonedDateTime(result, timeZone);
  }
  return result;
}

export function parseZonedDate(input, options = {rules: [], reject: []}) {
  const result = parseDateInternal(input, options);
  if (isPlainDateResult(result)) {
    return zonedStartOfDay(result.plainDate, resolveTimeZone(options));
  }
  return result;
}

// Reject rules for parseZonedTime: a value shaped like a full date belongs to
// the date parser, not the time parser.
const timeRejectRules = [
  {regex: /^(\d+)[\/\\\-](\d+)[\/\\\-](\d{2,})$/}
];

// Parse rules for parseZonedTime, run in order. Each takes
// (matches, input, context) where context holds the resolved timeZone and the
// requireTimeZone option.
const timeRules = [
  {
    regex: /^c$/i,
    parse: (matches, input, context) => {
      if (context.requireTimeZone) {
        throw missingTimeZoneError(input);
      }
      return nowZoned(context.timeZone);
    }
  },
  {
    regex: /^-(\d+)/, // -#
    parse: (matches, input, context) => {
      if (context.requireTimeZone) {
        throw missingTimeZoneError(input);
      }
      const now = nowZoned(context.timeZone);
      return now.subtract({minutes: parseInt(matches[1], 10)})
        .with({second: 0, millisecond: 0, microsecond: 0, nanosecond: 0});
    }
  },
  {
    regex: /^\+(\d+)/, // +#
    parse: (matches, input, context) => {
      if (context.requireTimeZone) {
        throw missingTimeZoneError(input);
      }
      const now = nowZoned(context.timeZone);
      return now.add({minutes: parseInt(matches[1], 10)})
        .with({second: 0, millisecond: 0, microsecond: 0, nanosecond: 0});
    }
  },
  {
    regex: /^(\d{1,4})\s*([ap]m?)?$/i,
    parse: (matches, input, context) => {
      if (context.requireTimeZone) {
        throw missingTimeZoneError(input);
      }
      const numbers = matches[1];
      const meridiem = matches[2];
      let hour;
      let minutes = 0;
      switch (numbers.length) {
        case 1:
        case 2:
          hour = numbers;
          break;
        case 3:
          hour = numbers.substring(0, 1);
          minutes = numbers.substring(1);
          break;
        case 4:
          hour = numbers.substring(0, 2);
          minutes = numbers.substring(2)
      }

      hour = adjustForMeridiem(hour, meridiem);

      return makePlainTimeResult(
        parseInt(hour, 10),
        parseInt(minutes, 10),
        0,
        0,
        context.timeZone,
        false,
        'compatible'
      );
    }
  },
  {
    regex: /^(\d{2}):(\d{2}):(\d{2})([.]\d{1,3})?([-+]\d{1,4})$/, // ISO 8601 Time Part
    parse: (matches, input, context) => {
      const today = todayPlainDate(systemTimeZone()).toString();
      let offset = matches[5];
      if (offset.length === 3) {
        offset += ':00';
      } else if (offset.length === 5) {
        offset = offset.substring(0, 3) + ':' + offset.substring(3);
      }
      // A numeric offset names an absolute moment: keep the instant and
      // express it in timeZone, like every other offset-bearing input.
      const instant = Temporal.Instant.from(`${today}T${matches[1]}:${matches[2]}:${matches[3]}${matches[4] || ''}${offset}`);
      return instant.toZonedDateTimeISO(context.timeZone);
    }
  },
  {
    regex: timeWithZoneNamePattern,
    parse: (matches, input, context) => {
      let hours = matches[1];
      const minutes = parseInt(matches[2] || 0, 10);
      const seconds = parseInt(matches[3] || 0, 10);
      const milliseconds = parseInt(matches[4] || 0, 10);
      const meridiem = matches[5];
      const zoneToken = matches[6];

      hours = adjustForMeridiem(hours, meridiem);

      let zone = context.timeZone;
      if (zoneToken) {
        zone = resolveZoneName(zoneToken);
        if (!zone) {
          // An unknown zone token must fail, not drop the zone.
          return null;
        }
        if (zoneToken.includes('/')) {
          try {
            canonicalTimeZoneId(zone);
          } catch {
            // The IANA zone came from the input and does not exist.
            return null;
          }
        }
      } else if (context.requireTimeZone) {
        throw missingTimeZoneError(input);
      }

      return makePlainTimeResult(
        parseInt(hours, 10),
        minutes,
        seconds,
        milliseconds,
        zone,
        Boolean(zoneToken),
        zoneToken ? abbreviationDisambiguation(zoneToken) : 'compatible'
      );
    }
  }
];

function parseTimeInternal(input, options = {rules: [], reject: []}) {
  const timeZone = resolveTimeZone(options);
  const requireTimeZone = options?.requireTimeZone;

  if (isZonedDateTime(input)) {
    return input;
  }

  if (isDate(input)) {
    return dateToZonedDateTime(input, timeZone);
  }

  if (isTimeStamp(input)) {
    return Temporal.Instant.fromEpochMilliseconds(input).toZonedDateTimeISO(timeZone);
  }

  if (isNotValid(input)) {
    return input;
  }

  input = input.toString().trim();

  const {value: result} = testForMatches(input, options.rules, timeRules, options.reject, timeRejectRules, {timeZone, requireTimeZone});
  if (isDate(result)) {
    return dateToZonedDateTime(result, timeZone);
  }
  return result;
}

export function parseZonedTime(input, options = {rules: [], reject: []}) {
  const result = parseTimeInternal(input, options);
  if (isPlainTimeResult(result)) {
    return combineDateAndTime(todayPlainDate(result.timeZone), result, result.timeZone, result.disambiguation);
  }
  return result;
}

// Legacy Date wrappers — thin conversions over the ZonedDateTime API

export function parseDateAndTime(input, options) {
  const result = parseZonedDateAndTime(input, options);
  if (isZonedDateTime(result)) {
    return zonedDateTimeToDate(result);
  }
  return result;
}

export function parseDate(input, options) {
  const result = parseZonedDate(input, options);
  if (isZonedDateTime(result)) {
    return zonedDateTimeToDate(result);
  }
  return result;
}

export function parseTime(input, options) {
  const result = parseZonedTime(input, options);
  if (isZonedDateTime(result)) {
    return zonedDateTimeToDate(result);
  }
  return result;
}