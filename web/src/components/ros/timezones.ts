import type { SelectOption } from '../Select';

const FALLBACK_TIMEZONES = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Bangkok',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Europe/Zurich',
  'Europe/Moscow',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Australia/Sydney',
  'Pacific/Auckland',
];

function formatUTCOffset(tz: string, refDate: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(refDate);
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    if (!raw || raw === 'GMT' || raw === 'UTC') return 'UTC+00:00';
    const m = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(raw);
    if (!m) return raw.replace('GMT', 'UTC');
    const sign = m[1];
    const hh = m[2].padStart(2, '0');
    const mm = (m[3] || '00').padStart(2, '0');
    return `UTC${sign}${hh}:${mm}`;
  } catch {
    return '';
  }
}

let cachedOptions: SelectOption[] | null = null;

/** Returns all IANA time zones supported by the browser runtime, annotated with current UTC offset. */
export function getTimeZoneOptions(): SelectOption[] {
  if (cachedOptions) return cachedOptions;
  let zones: string[];
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    const list = intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : [];
    zones = list.length > 0 ? list : FALLBACK_TIMEZONES;
  } catch {
    zones = FALLBACK_TIMEZONES;
  }

  const set = new Set<string>(zones);
  set.add('UTC');
  set.add('Asia/Shanghai');

  const now = new Date();
  const options = Array.from(set).map((tz) => {
    const offset = formatUTCOffset(tz, now);
    return {
      value: tz,
      label: offset ? `${tz} (${offset})` : tz,
      description: offset ? `${offset} · ${tz.replace(/_/g, ' ')}` : tz.replace(/_/g, ' '),
    };
  });

  options.sort((a, b) => {
    if (a.value === 'Asia/Shanghai') return -1;
    if (b.value === 'Asia/Shanghai') return 1;
    if (a.value === 'UTC') return -1;
    if (b.value === 'UTC') return 1;
    return a.value.localeCompare(b.value);
  });

  cachedOptions = options;
  return options;
}
