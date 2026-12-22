// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import type { CalendarEvent } from '../data/EventRepository';
import type { CustomEvent } from '../data/Storage';
import { CalendarWords, L } from '../data/i18n';
import { TodayTimeZone, dateTimeInZone, eventInstant, localOffsetLabel, namedTimeZone } from '../domain/DateTime';

// Lists project one-offs into the display zone. Edit them in their own zone
// when known. Older one-offs have only an instant and keep the displayed clock.
export function eventEditorStart(existing: CustomEvent | undefined, preference: TodayTimeZone) {
  const saved = existing?.time ? existing.repeat?.timeZone ?? existing.sourceTimeZone : undefined;
  const zone = namedTimeZone(saved ?? preference);
  const event = existing?.instant && !existing.repeat
    ? { ...existing, ...dateTimeInZone(new Date(existing.instant), zone) }
    : existing;
  return { zone, event };
}

// Keep the exact instant for text-only edits and when ending a series. Some
// historic offsets contain seconds which the editor's HH:mm cannot represent.
export function editedEventTime(existing: CustomEvent | undefined, date: string, time: string,
  zone: string, repeat: CustomEvent['repeat'], initialZone = zone) {
  if (!time) return {};
  const selected = namedTimeZone(repeat?.timeZone ?? zone);
  const source = existing?.repeat?.timeZone ?? existing?.sourceTimeZone;
  // Changing only the zone keeps the typed clock and resolves a new instant.
  if (existing?.instant && (source ?? initialZone) === selected && date === existing.date && time === existing.time) {
    return { instant: existing.instant, sourceTimeZone: repeat ? undefined : source };
  }
  return { instant: eventInstant(date, time, selected), sourceTimeZone: repeat ? undefined : selected };
}

export interface EventTimeRow {
  time: string;
  label: string;
  dateSuffix?: string;
}

export interface CustomEventTimeInfo {
  isDifferentZone: boolean;
  activeZoneLabel: string;
  rows: EventTimeRow[];
}

// A list row needs only the zone label. Convert both clocks and shifted dates
// once the user opens a particular event.
function zoneLabels(
  event: Pick<CalendarEvent, 'date' | 'time' | 'instant'>,
  khmer: boolean,
  zone: TodayTimeZone
) {
  const instantIso = event.instant ?? eventInstant(event.date, event.time!, zone);
  const instantDate = instantIso ? new Date(instantIso) : new Date(`${event.date}T${event.time}:00Z`);
  const localOffset = localOffsetLabel(instantDate);
  const isDifferentZone = localOffset !== 'UTC+7';

  const localLabel = `${L.text('ui.local_time.541b44', khmer)} (${localOffset})`;
  const cambodiaLabel = L.text('ui.cambodia_time_utc_7.6b9f2d', khmer);

  const activeZoneLabel = isDifferentZone
    ? (zone === 'cambodia' ? cambodiaLabel : localLabel)
    : '';
  return { instantDate, isDifferentZone, localLabel, cambodiaLabel, activeZoneLabel };
}

export function getCustomEventTimeInfo(
  event: Pick<CalendarEvent, 'date' | 'time' | 'instant'>,
  khmer: boolean,
  zone: TodayTimeZone
): CustomEventTimeInfo {
  if (!event.time) {
    return { isDifferentZone: false, activeZoneLabel: '', rows: [] };
  }
  const { instantDate, isDifferentZone, localLabel, cambodiaLabel, activeZoneLabel } = zoneLabels(event, khmer, zone);
  if (!isDifferentZone) {
    const singleLabel = zone === 'cambodia' ? cambodiaLabel : L.text('ui.local_time.541b44', khmer);
    return {
      isDifferentZone: false,
      activeZoneLabel,
      rows: [{ time: event.time, label: singleLabel }]
    };
  }

  const localDt = dateTimeInZone(instantDate, 'local');
  const cambodiaDt = dateTimeInZone(instantDate, 'cambodia');

  const formatShortDate = (dateStr: string) => {
    const [, m, d] = dateStr.split('-').map(Number);
    return khmer
      ? `${CalendarWords.number(d, true)} ${CalendarWords.month(m, true, true)}`
      : `${CalendarWords.month(m, false, true)} ${CalendarWords.number(d, false)}`;
  };

  const rows: EventTimeRow[] = [
    {
      time: localDt.time,
      label: localLabel,
      dateSuffix: localDt.date !== event.date ? formatShortDate(localDt.date) : undefined
    },
    {
      time: cambodiaDt.time,
      label: cambodiaLabel,
      dateSuffix: cambodiaDt.date !== event.date ? formatShortDate(cambodiaDt.date) : undefined
    }
  ];

  return { isDifferentZone: true, activeZoneLabel, rows };
}

export function formatEventSubtitle(
  event: Pick<CalendarEvent, 'kind' | 'date' | 'time' | 'instant'>,
  khmer: boolean,
  zone: TodayTimeZone,
  includeTime: boolean = true
): string {
  const kindLabel = event.kind === 'HOLIDAY'
    ? `${L.text('ui.observance.5b9a87', khmer)} · ${L.text('ui.holiday.253332', khmer)}`
    : L.text(
        event.kind === 'HOLY_DAY' ? 'ui.holy_day.28786d' :
        event.kind === 'OBSERVANCE' ? 'ui.observance.5b9a87' : 'ui.custom.917053',
        khmer
      );

  if (!event.time) {
    return kindLabel;
  }

  if (event.kind !== 'CUSTOM') {
    return includeTime ? `${kindLabel} · ${event.time}` : kindLabel;
  }

  const { activeZoneLabel } = zoneLabels(event, khmer, zone);
  if (activeZoneLabel) {
    return `${kindLabel}${includeTime ? ` · ${event.time}` : ''} · ${activeZoneLabel}`;
  }

  return includeTime ? `${kindLabel} · ${event.time}` : kindLabel;
}

export function eventTitleWithTime(event: Pick<CalendarEvent, 'titleKm' | 'titleEn' | 'time'>, khmer: boolean): string {
  const title = khmer ? event.titleKm : event.titleEn;
  return event.time ? `${event.time} ${title}` : title;
}
