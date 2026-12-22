// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { Icons } from './Icons';
import { CalendarWords, L } from '../data/i18n';
import { Storage, CustomEvent, enabledAstrologyFeatures } from '../data/Storage';
import { CalendarEvent } from '../data/EventRepository';
import { firstVisibleEventTime } from '../data/CustomEventOccurrences';
import { calendarCatalog, knowledgeForOccurrence, summaryForOccurrence } from '../data/RecurringEvents';
import { KhmerDateDetails } from '../domain/KhmerDateDetails';
import { calendarEngine } from '../domain/KhmerCalendar';
import { Zodiac } from '../domain/Zodiac';
import { DEFAULT_EVENT_TIME, dateTimeInZone, eventInstant, isSupportedDate, namedTimeZone, timeZoneOffsetLabel } from '../domain/DateTime';
import { escapeHtml } from './html';
import { setupModal, showModal, hideModal } from './Modal';
import { prefersNativeTimePicker } from './Platform';
import { setupTimeField } from './TimeField';
import { settingsPicker, setupSettingsPickers } from './SettingsPicker';
import { setupCopyButton } from './CopyButton';
import { holyDayLotus } from './HolyDayLotus';
import { EventRepeatField, repeatDateLabel } from './EventRepeatField';
import { ganzhiAnimalLabel, ganzhiColumns, type GanzhiColumn } from '../domain/Ganzhi';
import { westernZodiacColumns, westernZodiacLabel, westernZodiacTooltip, type WesternZodiacColumn } from '../domain/WesternZodiac';
import { TimeAndLocationModal, timeAndLocationTitle } from './BirthplacePicker';
import type { BirthplaceSelection } from '../data/Birthplaces';
import { AstrologyDetailsModal, astrologyTitle, bindAstrologyTable, type AstrologyKind } from './AstrologyDetails';
import { askAiButton, launchAiSearch } from './AskAi';
import { editedEventTime, eventEditorStart, formatEventSubtitle, getCustomEventTimeInfo } from './EventTime';
import { setupEventDateField } from './EventDateField';
import { bindEventSharing } from './PersonalEventTransfer';

function renderLocationEmoji(place: BirthplaceSelection | null): string {
  const country = place?.countryCode;
  const hasFlag = country && /^[A-Z]{2}$/.test(country) && country !== 'AN' && country !== 'CS';
  const emoji = hasFlag
    ? Array.from(country, letter => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65)).join('')
    : '🗺️';
  return `<span aria-hidden="true">${emoji}</span>`;
}

function renderTimePickButton(label: string, icon: string): string {
  const escapedLabel = escapeHtml(label);
  return `<button type="button" class="btn-time-pick" aria-label="${escapedLabel}" title="${escapedLabel}">${icon}</button>`;
}

/**
 * Maintainer-certified PWA date-details table (docs/maintainer-certified-calendar-ui.md).
 * Keep `☯️ 四柱` in the first column header, followed by year/month/day and
 * the selected hour; the two body rows are sign and clash. `useEmoji`
 * controls this table only, while the date summary always uses emoji.
 */
function renderGanzhiTable(
  year: number,
  columns: readonly GanzhiColumn[],
  khmer: boolean,
  useEmoji: boolean
): string {
  const label = (key: string) => L.text(`ui.ganzhi_${key}`, khmer);
  const solarSupported = year >= 1900 && year <= 2100;
  const animal = (index: number, clash: boolean) => {
    const col = columns[index];
    const pillar = col.pillar;
    if (!pillar) return '—';
    const branch = clash ? pillar.clashBranch : pillar.branch;
    const name = ganzhiAnimalLabel(branch, khmer, useEmoji);
    return `<span title="${escapeHtml(khmer ? branch.khmerAnimal : branch.animal)}">${escapeHtml(name)}</span>`;
  };
  return `
    <div class="ganzhi-table-wrap">
      <table class="ganzhi-table${useEmoji ? ' emoji-animals' : ''}" aria-label="${escapeHtml(astrologyTitle('ganzhi', khmer))}">
        <thead><tr><th scope="col"><span class="ganzhi-heading"><span class="date-details-symbol" aria-hidden="true">☯️</span><span>四柱</span></span></th>${columns.map(column => `<th scope="col">${label(column.key === 'day' ? 'day_column' : column.key === 'hour' ? 'hour_column' : column.key)}</th>`).join('')}</tr></thead>
        <tbody>
          <tr><th scope="row">${label('sign')}</th>${columns.map((col, index) => `<td${col.key === 'year' ? ' class="highlight-cell"' : ''}>${animal(index, false)}</td>`).join('')}</tr>
          <tr><th scope="row">${label('clash')}</th>${columns.map((col, index) => `<td${col.key === 'year' ? ' class="highlight-cell"' : ''}>${animal(index, true)}</td>`).join('')}</tr>
        </tbody>
      </table>
      ${!solarSupported ? `<p class="ganzhi-range-note">${label('solar_range')}</p>` : ''}
    </div>`;
}

/**
 * Maintainer-certified PWA date-details Western Zodiac Big 3 table (docs/maintainer-certified-calendar-ui.md).
 * Keep `☸️ Big 3` in the first column header, followed by Sun, Moon, and Rising sign;
 * the single body row is Sign. `useEmoji` toggles between emoji symbols and English sign names.
 */
function renderWesternZodiacTable(
  columns: readonly WesternZodiacColumn[],
  khmer: boolean,
  useEmoji: boolean
): string {
  const label = (key: string) => L.text(`ui.western_zodiac_${key}`, khmer);
  const signCell = (col: WesternZodiacColumn) => {
    if (!col.sign) return '—';
    const textContent = westernZodiacLabel(col.sign, khmer, useEmoji);
    const titleContent = westernZodiacTooltip(col.sign, khmer, useEmoji);
    return `<span title="${escapeHtml(titleContent)}">${escapeHtml(textContent)}</span>`;
  };

  return `
    <div class="western-zodiac-table-wrap">
      <table class="western-zodiac-table ganzhi-table${useEmoji ? ' emoji-animals' : ''}" aria-label="${escapeHtml(label('big3'))}">
        <thead><tr><th scope="col"><span class="ganzhi-heading"><span class="date-details-symbol" aria-hidden="true">☸️</span><span>${escapeHtml(label('big3'))}</span></span></th>${columns.map(column => `<th scope="col">${escapeHtml(label(column.key))}</th>`).join('')}</tr></thead>
        <tbody>
          <tr><th scope="row">${escapeHtml(label('sign'))}</th>${columns.map(col => `<td${col.key === 'sun' ? ' class="highlight-cell"' : ''}>${signCell(col)}</td>`).join('')}</tr>
        </tbody>
      </table>
    </div>`;
}

/* ==========================================================================
   1. MONTH / YEAR PICKER MODAL
   ========================================================================== */
export { MonthPickerModal } from './MonthPicker';

/* ==========================================================================
   2. DATE DETAILS DIALOG MODAL (matching DateDetailsDialog in CalendarApp.kt)
   ========================================================================== */
export class DateDetailsDialogModal {
  private overlay: HTMLElement;
  private onOpenEvent: (event: CalendarEvent) => void;
  private onAddEvent: (dateStr: string) => void;
  private cleanupDateCopy?: () => void;
  private timeAndLocationModal?: TimeAndLocationModal;
  private astrologyModal?: AstrologyDetailsModal;
  private customTime: string | null = null;
  private birthplace: BirthplaceSelection | null = null;
  private openTimeAndLocation?: () => void;
  private updateInteractiveContent?: () => void;

  constructor(onOpenEvent: (event: CalendarEvent) => void, onAddEvent: (dateStr: string) => void) {
    this.onOpenEvent = onOpenEvent;
    this.onAddEvent = onAddEvent;

    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay';
    setupModal(this.overlay, () => this.close());
    this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });
    document.body.appendChild(this.overlay);

  }

  setTime(time: string | null) {
    this.customTime = time;
    this.updateInteractiveContent?.();
  }

  open(dateStr: string, events: CalendarEvent[], isKhmer: boolean) {
    this.astrologyModal?.dispose();
    this.astrologyModal = undefined;
    this.cleanupDateCopy?.();
    const parts = dateStr.split('-').map(Number);
    const info = KhmerDateDetails.fromGregorian(parts[0], parts[1], parts[2]);
    const fullDate = isKhmer ? CalendarWords.fullKhmerDate(info)
      : `${CalendarWords.weekday(new Date(`${dateStr}T00:00:00Z`).getUTCDay(), false)}\n${CalendarWords.fullEnglishDate(info)}`;
    const settings = Storage.getSettings();
    const astrology = enabledAstrologyFeatures(settings);
    const showWesternZodiac = astrology.western;
    const showGanzhi = astrology.ganzhi;
    this.birthplace = settings.risingPlace;
    const canPickTime = (showGanzhi || showWesternZodiac)
      && info.year >= 1800 && info.year <= 2200;
    /** The Today clock uses the same zone as the calendar's Today date.
     * A Rising place changes the horoscope's location, never this displayed clock. */
    const zonedNow = canPickTime ? dateTimeInZone(new Date(), settings.todayTimeZone) : null;
    this.customTime = zonedNow?.date === dateStr ? zonedNow.time : canPickTime ? settings.pastFutureTime : null;

    const animalImg = Zodiac.getAnimalDrawable(info.animalYear, true);
    const showHolyDay = settings.holyDayMarkers && (info.lunar.isHolyDay || info.lunar.isShavingDay);
    const showAstrology = showWesternZodiac || showGanzhi;
    const dateTitle = L.text('calendar.gregorian_label', false, {
      month: CalendarWords.month(info.month, false),
      day: info.day,
      year: info.year
    });
    const dialogTitle = dateTitle;
    const renderHeaderTimeControl = () => {
      if (!canPickTime) return '';
      const label = showWesternZodiac ? timeAndLocationTitle(isKhmer)
        : L.text('ui.select_time.eacac3', isKhmer);
      const icon = showWesternZodiac ? renderLocationEmoji(this.birthplace) : '<span aria-hidden="true">🕒</span>';
      return this.customTime
        ? `<button type="button" class="btn-time-chip" aria-label="${escapeHtml(label)}">${icon}<span class="btn-time-chip-text">${escapeHtml(this.customTime)}</span></button>`
        : renderTimePickButton(label, icon);
    };
    const getEffectiveTime = () => {
      if (this.customTime) {
        return {
          hour: Number(this.customTime.slice(0, 2)),
          minute: Number(this.customTime.slice(3, 5))
        };
      }
      return { hour: undefined, minute: undefined };
    };

    let western: WesternZodiacColumn[] = [];
    let ganzhi: GanzhiColumn[] = [];
    let westernZodiacHtml = '', ganzhiHtml = '';
    const calculateTables = () => {
      const { hour, minute } = getEffectiveTime();
      western = showWesternZodiac ? westernZodiacColumns({ year: info.year, month: info.month, day: info.day,
        hour, minute, timeZone: this.birthplace?.timeZone ?? settings.todayTimeZone,
        latitude: this.birthplace?.latitude, longitude: this.birthplace?.longitude }) : [];
      ganzhi = showGanzhi ? ganzhiColumns(info.year, info.month, info.day, hour) : [];
      westernZodiacHtml = showWesternZodiac ? renderWesternZodiacTable(western, isKhmer, settings.useEmojiForWesternZodiac) : '';
      ganzhiHtml = showGanzhi ? renderGanzhiTable(info.year, ganzhi, isKhmer, settings.useEmojiForGanzhiAnimals) : '';
    };
    calculateTables();
    const clickableTable = (kind: AstrologyKind, html: string) => html
      ? `<div class="astrology-table-trigger" data-astrology="${kind}" role="button" tabindex="0" aria-haspopup="dialog" aria-label="${escapeHtml(astrologyTitle(kind, isKhmer))}">${html}</div>` : '';

    this.overlay.innerHTML = `
      <div class="modal-dialog-surface date-details-dialog" style="position: relative; overflow: hidden; max-width: 480px; width: 92%;">
        <!-- Watermarks -->
        <span class="dialog-watermark-animal tinted-watermark" style="--watermark-image: url('${animalImg}')" aria-hidden="true"></span>
        ${showWesternZodiac ? `<span class="dialog-watermark-western tinted-watermark" style="--watermark-image: url('${Zodiac.getWesternDrawable(info.zodiac)}')" aria-hidden="true"></span>` : ''}

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; position: relative; z-index: 1;">
          <span style="font-size: calc(16px * var(--font-scale)); font-weight: 400; color: var(--accent);">
            ${escapeHtml(dialogTitle)}
          </span>
          <div class="date-details-header-badge">
            ${renderHeaderTimeControl()}
          </div>
        </div>

        <div class="card-divider" style="margin: 0 0 16px 0;"></div>

        <div class="date-details-content" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 14px; max-height: 60vh; overflow-y: auto;">
          <!-- Lunar date and Buddhist day -->
          <div style="display: flex; flex-direction: column; gap: 9px;">
            <div class="date-description">
              <div class="date-description-row">
                <div class="full-lunar-date${isKhmer ? '' : ' english-date-description'}">${escapeHtml(fullDate)}</div>
                <button type="button" class="btn-copy-text btn-copy-date" aria-label="${L.text('ui.copy_full_date', isKhmer)}">
                  <span aria-hidden="true">${Icons.copy}</span>
                </button>
              </div>
              <p class="copy-status date-copy-status" role="status" aria-atomic="true"></p>
            </div>
            ${showHolyDay ? `
              <div class="date-details-symbol-row" style="font-size: calc(14px * var(--font-scale)); font-weight: 500; color: var(--secondary);">
                ${info.lunar.isHolyDay ? `
                  <span class="date-details-symbol" aria-hidden="true"><img src="${holyDayLotus(info.lunar)}" alt="" /></span>
                  ${L.text('ui.thngai_sil_buddhist_holy_day.89de73', isKhmer)}
                ` : `
                  <span class="date-details-symbol" aria-hidden="true">🙏</span>
                  ${L.text('ui.thngai_kaor_before_a_holy_day.d02977', isKhmer)}
                `}
              </div>
            ` : ''}
          </div>

          <!-- Western Zodiac and Four Pillars -->
          ${showHolyDay || showAstrology ? `
            <div class="card-divider" style="margin: 0;"></div>
          ` : ''}
          ${showAstrology ? `
            <div style="display: flex; flex-direction: column; gap: 9px;">
              ${clickableTable('big3', westernZodiacHtml)}
              ${clickableTable('ganzhi', ganzhiHtml)}
            </div>
          ` : ''}

          <!-- Events on this day -->
          ${events.length > 0 ? `
            ${showAstrology || !showHolyDay ? '<div class="card-divider" style="margin: 0;"></div>' : ''}
            <div style="display: flex; flex-direction: column; gap: 6px;">
              ${events.map(e => {
                const subtitle = formatEventSubtitle(e, isKhmer, settings.todayTimeZone, false);
                return `
                <button class="dialog-event-item" data-ev-id="${escapeHtml(e.id)}" style="display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 10px; background: color-mix(in srgb, var(--bg-surface-variant) 50%, transparent); cursor: pointer;">
                  <span class="mark-shape ${e.kind.toLowerCase()}"></span>
                  <div class="dialog-event-content" style="flex: 1; display: flex; flex-direction: column; gap: 3px;">
                    <span class="dialog-event-title" style="font-size: calc(14px * var(--font-scale)); font-weight: 500; color: var(--text-primary); line-height: 1.4;">${e.time ? `<span class="event-row-time">${escapeHtml(e.time)}</span>` : ''}<span>${escapeHtml(isKhmer ? e.titleKm : e.titleEn)}</span></span>
                    <span class="dialog-event-kind ${e.kind.toLowerCase()}" style="font-size: calc(11px * var(--font-scale)); line-height: 1.3;">${escapeHtml(subtitle)}</span>
                  </div>
                  <span style="font-size: calc(18px * var(--font-scale)); color: var(--on-surface-variant);">›</span>
                </button>
              `;}).join('')}
            </div>
          ` : ''}
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 30px; position: relative; z-index: 1;">
          <button class="btn-today-pill btn-dialog-add" style="border: 1px solid var(--outline); background: transparent; color: var(--text-primary);">
            + ${L.text('ui.add_event.bf2f10', isKhmer)}
          </button>
          <button class="btn-today-pill btn-dialog-close" style="background: var(--accent); color: var(--on-accent); padding: 8px 20px; border-radius: 20px;">
            ${L.text('ui.close.7df7dc', isKhmer)}
          </button>
        </div>
      </div>
    `;

    const bindTimePickers = () => {
      const onPick = () => this.openTimeAndLocation?.();
      this.overlay.querySelectorAll('.btn-time-pick, .btn-time-chip').forEach(el => {
        el.addEventListener('click', onPick);
      });
    };

    const updateTables = () => {
      this.astrologyModal?.close();
      calculateTables();
      const ganzhiTable = this.overlay.querySelector<HTMLElement>('.ganzhi-table-wrap:not(.western-zodiac-table-wrap)');
      if (ganzhiTable && showGanzhi) {
        ganzhiTable.outerHTML = ganzhiHtml;
      }
      const westernTable = this.overlay.querySelector<HTMLElement>('.western-zodiac-table-wrap');
      if (westernTable && showWesternZodiac) {
        westernTable.outerHTML = westernZodiacHtml;
      }
      const headerBadge = this.overlay.querySelector<HTMLElement>('.date-details-header-badge');
      const restoreHeaderFocus = headerBadge?.contains(document.activeElement);
      if (headerBadge) {
        headerBadge.innerHTML = renderHeaderTimeControl();
      }
      bindTimePickers();
      if (restoreHeaderFocus) headerBadge?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    };

    this.openTimeAndLocation = canPickTime ? () => {
      const onSelect = (time: string | null, place: BirthplaceSelection | null) => {
        this.customTime = time;
        if (showWesternZodiac) {
          this.birthplace = place;
        }
        updateTables();
      };
      this.timeAndLocationModal ??= new TimeAndLocationModal(onSelect);
      this.timeAndLocationModal.setOnSelect(onSelect);
      void this.timeAndLocationModal.open(this.customTime, this.birthplace, isKhmer, settings.todayTimeZone,
        showWesternZodiac ? 'both' : 'time');
    } : undefined;
    this.updateInteractiveContent = () => updateTables();
    bindTimePickers();
    this.overlay.querySelectorAll<HTMLElement>('.astrology-table-trigger').forEach(element => {
      const kind = element.dataset.astrology as AstrologyKind;
      bindAstrologyTable(element, () => {
        this.astrologyModal ??= new AstrologyDetailsModal();
        this.astrologyModal.open({ kind, khmer: isKhmer, western, ganzhi,
          date: { year: info.year, month: info.month, day: info.day },
          time: this.customTime,
          tableHtml: kind === 'big3' ? westernZodiacHtml : ganzhiHtml });
      });
    });

    this.cleanupDateCopy = setupCopyButton(
      this.overlay.querySelector<HTMLButtonElement>('.btn-copy-date')!,
      this.overlay.querySelector<HTMLElement>('.date-copy-status')!,
      fullDate,
      {
        copied: L.text('ui.full_date_copied', isKhmer),
        failed: L.text('ui.could_not_copy_date', isKhmer)
      }
    );

    this.overlay.querySelector('.btn-dialog-close')!.addEventListener('click', () => this.close());
    this.overlay.querySelector('.btn-dialog-add')!.addEventListener('click', () => {
      this.close();
      this.onAddEvent(dateStr);
    });

    this.overlay.querySelectorAll('.dialog-event-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = (item as HTMLElement).dataset.evId;
        const ev = events.find(e => e.id === id);
        if (ev) {
          this.onOpenEvent(ev);
        }
      });
    });

    showModal(this.overlay, dialogTitle);
  }

  close() {
    this.astrologyModal?.dispose();
    this.astrologyModal = undefined;
    this.cleanupDateCopy?.();
    this.cleanupDateCopy = undefined;
    this.timeAndLocationModal?.dispose();
    this.timeAndLocationModal = undefined;
    this.openTimeAndLocation = undefined;
    this.updateInteractiveContent = undefined;
    hideModal(this.overlay);
    this.overlay.innerHTML = '';
  }
}

/* ==========================================================================
   3. EVENT DETAILS DIALOG MODAL (matching EventDialog in CalendarApp.kt)
   ========================================================================== */
export class EventDetailsDialogModal {
  private overlay: HTMLElement;
  private onEdit: (event: CalendarEvent) => void;
  private onDelete: (id: string) => void;
  private cleanupTitleCopy?: () => void;
  private cleanupSharing?: () => void;
  private learnMoreModal = new LearnMoreModal();

  constructor(onEdit: (event: CalendarEvent) => void, onDelete: (id: string) => void) {
    this.onEdit = onEdit;
    this.onDelete = onDelete;

    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay';
    setupModal(this.overlay, () => this.close());
    this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });
    document.body.appendChild(this.overlay);
  }

  open(event: CalendarEvent, isKhmer: boolean) {
    this.cleanupTitleCopy?.();
    this.cleanupSharing?.();
    this.cleanupSharing = undefined;
    const title = isKhmer ? event.titleKm : event.titleEn;
    const parts = event.date.split('-').map(Number);
    const info = KhmerDateDetails.fromGregorian(parts[0], parts[1], parts[2]);
    const isCustom = event.kind === 'CUSTOM';
    const settings = Storage.getSettings();
    const animalImg = Zodiac.getAnimalDrawable(info.animalYear, true);
    const frequencyLabel = event.repeat
      ? (event.repeat.frequency === 'days'
          ? (isKhmer
              ? `រៀងរាល់ ${CalendarWords.number(event.repeat.interval || 1, true)} ថ្ងៃ`
              : `Every ${event.repeat.interval || 1} day${(event.repeat.interval || 1) > 1 ? 's' : ''}`)
          : L.text(`repeat.${event.repeat.frequency}`, isKhmer))
      : '';
    const translatedTitle = isKhmer ? event.titleEn : event.titleKm;
    const titleWithOriginYear = event.anniversaryBase !== undefined
      ? `${translatedTitle} (${CalendarWords.number(event.anniversaryBase, !isKhmer)})`
      : translatedTitle;

    let categoryDesc = '';
    let isEngineCalculated = false;
    if (isCustom) {
      categoryDesc = L.text('ui.a_custom_event_saved_on_your_device.96d6e7', isKhmer);
    } else if (event.kind === 'HOLY_DAY') {
      categoryDesc = L.text('ui.a_buddhist_observance_on_the_8th_and_15th_waxing_days_t.4bac2c', isKhmer);
    } else if (event.kind === 'HOLIDAY') {
      categoryDesc = L.text('ui.listed_in_cambodia_s_official_year_holiday_calendar.044398', isKhmer, { year: CalendarWords.number(parts[0], isKhmer) });
    } else {
      categoryDesc = L.text('events.engine_calculations', isKhmer, { version: calendarEngine.version });
      isEngineCalculated = true;
    }

    const cancelledLeave = event.kind === 'OBSERVANCE' ? event.cancelledLeave : undefined;
    const notice = event.kind === 'HOLIDAY' ? event.displayNote : cancelledLeave?.displayNote;
    const citationSource = event.kind === 'HOLIDAY' ? event : cancelledLeave;
    const citation = notice?.[isKhmer ? 'km' : 'en']
      || (isKhmer ? citationSource?.citationKm : citationSource?.citationEn)
      || (event.kind === 'HOLIDAY' ? event.citation : undefined);
    const timeInfo = isCustom && event.time ? getCustomEventTimeInfo(event, isKhmer, settings.todayTimeZone) : null;

    this.overlay.innerHTML = `
      <div class="modal-dialog-surface event-detail-dialog" style="position: relative; max-width: 480px; width: 92%;">
        <span class="dialog-watermark-animal tinted-watermark" style="--watermark-image: url('${animalImg}')" aria-hidden="true"></span>
        ${enabledAstrologyFeatures(settings).western ? `<span class="dialog-watermark-western tinted-watermark" style="--watermark-image: url('${Zodiac.getWesternDrawable(info.zodiac)}')" aria-hidden="true"></span>` : ''}

        <div class="event-detail-header" style="position: relative; z-index: 1;">
          <div class="event-title-copy">
            <div class="event-title-row">
              <span class="event-detail-title ${event.kind.toLowerCase()}">${escapeHtml(title)}</span><button type="button" class="btn-copy-text btn-copy-title" aria-label="${L.text('ui.copy_event_title', isKhmer)}">
                <span aria-hidden="true">${Icons.copy}</span>
              </button>
            </div>
            <p class="copy-status event-title-copy-status" role="status" aria-atomic="true"></p>
          </div>

          <div class="card-divider" style="margin: 0 0 14px 0;"></div>
        </div>

        <div class="event-detail-content" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 12px; font-size: calc(14px * var(--font-scale));">
          <!-- Date & Time -->
          <div style="font-weight: 500; color: var(--text-primary);">
            ${CalendarWords.date(parts[0], parts[1], parts[2], isKhmer)}${!isCustom && event.time ? ` · ${escapeHtml(event.time)}` : ''}
          </div>

          ${event.repeat ? `<p class="settings-subtitle">${frequencyLabel} · ${L.text('repeat.end', isKhmer)} ${repeatDateLabel(event.repeat.until, isKhmer)}</p>` : ''}

          <!-- Notes if any -->
          ${event.notes ? `<div style="white-space: pre-wrap; overflow-wrap: anywhere; color: var(--on-surface-variant); background: var(--bg-surface-variant); padding: 10px; border-radius: 8px;">${escapeHtml(event.notes)}</div>` : ''}

          <!-- Lunar info -->
          <div style="display: flex; flex-direction: column; gap: 2px;">
            <div style="color: var(--on-surface-variant); line-height: 1.5;">${CalendarWords.lunarSummary(info, isKhmer)}</div>
            <div style="color: var(--on-surface-variant); font-size: calc(13px * var(--font-scale));">
              ${L.text('ui.buddhist_era.ea617c', isKhmer)} ${CalendarWords.number(info.lunar.buddhistYear, isKhmer)}
            </div>
          </div>

          ${timeInfo ? `
            <div class="event-detail-time-block" style="display: flex; flex-direction: column; gap: 4px;">
              ${timeInfo.rows.map(r => `
                <div class="event-detail-time" style="color: var(--personal-event); font-size: calc(14px * var(--font-scale)); font-weight: 500;">
                  ${escapeHtml(r.time)} · ${escapeHtml(r.label)}${r.dateSuffix ? ` · ${escapeHtml(r.dateSuffix)}` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${isCustom ? '<button type="button" class="btn-today-pill btn-ev-share" aria-haspopup="dialog"></button>' : ''}
          <div class="card-divider" style="margin: 4px 0;"></div>

          <!-- Category & Description -->
          ${event.kind !== 'HOLY_DAY' ? `<div class="event-detail-category ${event.kind.toLowerCase()}" style="font-weight: 600;">
            ${event.basis === 'calculated' ? L.text('rules.calculated_label', isKhmer) :
              event.kind === 'HOLIDAY' ? L.text('ui.holiday.253332', isKhmer) :
              event.kind === 'OBSERVANCE' ? L.text('ui.observance.5b9a87', isKhmer) :
              L.text('ui.custom.917053', isKhmer)}
          </div>` : ''}
          ${!isCustom ? `
            <div style="font-size: calc(13px * var(--font-scale)); font-weight: 700; color: var(--on-surface-variant);">
              ${escapeHtml(titleWithOriginYear)}
            </div>
          ` : ''}
          ${categoryDesc ? `<div style="font-size: calc(${isEngineCalculated ? '10px' : '13px'} * var(--font-scale)); line-height: 1.6; color: var(--on-surface-variant);">${categoryDesc}</div>` : ''}

          ${cancelledLeave && !notice ? `<div>${L.text('events.leave_cancelled', isKhmer)}</div>` : ''}
          ${citation ? `
            <div class="event-citation" style="font-size: calc(13px * var(--font-scale)); line-height: 1.5; color: var(--on-surface-variant); margin-top: 2px;">
              ${escapeHtml(citation)}
            </div>
          ` : ''}
        </div>

        <div class="event-detail-footer" style="position: relative; z-index: 1; margin-top: 30px;">
          ${isCustom ? `<div class="event-delete-confirmation" hidden>
            <p class="form-error" role="alert">${L.text(event.seriesId ? 'repeat.delete_confirm' : 'ui.delete_this_event.925263', isKhmer)}</p>
            <div style="display: flex; justify-content: flex-end; gap: 12px; margin-top: 16px;">
              <button class="btn-today-pill btn-cancel-delete">${L.text('ui.cancel.5bf834', isKhmer)}</button>
              <button class="btn-today-pill btn-confirm-delete" style="color: var(--tertiary);">${L.text('ui.delete.4708f4', isKhmer)}</button>
            </div>
          </div>` : ''}
          <div class="event-detail-actions" style="display: flex; justify-content: space-between; align-items: center;">
            ${isCustom ? `
              <button class="btn-today-pill btn-ev-delete" ${event.seriesId ? 'data-series' : ''} style="color: #FF5252; background: transparent; border: 1px solid #FF5252;">
                ${L.text(event.seriesId ? 'repeat.delete_series' : 'ui.delete.4708f4', isKhmer)}
              </button>
              <div style="display: flex; gap: 8px;">
                <button class="btn-today-pill btn-ev-edit" style="border: 1px solid var(--outline); background: transparent;">
                  ${L.text(event.seriesId ? 'repeat.edit_series' : 'ui.edit.bbdcac', isKhmer)}
                </button>
                <button class="btn-today-pill btn-ev-close" style="background: var(--accent); color: var(--on-accent); padding: 8px 18px; border-radius: 20px;">
                  ${L.text('ui.close.7df7dc', isKhmer)}
                </button>
              </div>
            ` : `
              <button class="btn-today-pill btn-ev-learn-more" style="border: 1px solid var(--outline); background: transparent; color: var(--text-primary);">
                <span class="btn-icon" aria-hidden="true">${Icons.lightbulb}</span>
                ${L.text('ui.learn_more', isKhmer)}
              </button>
              <button class="btn-today-pill btn-ev-close" style="background: var(--accent); color: var(--on-accent); padding: 8px 20px; border-radius: 20px;">
                ${L.text('ui.close.7df7dc', isKhmer)}
              </button>
            `}
          </div>
        </div>
      </div>
    `;

    this.cleanupTitleCopy = setupCopyButton(
      this.overlay.querySelector<HTMLButtonElement>('.btn-copy-title')!,
      this.overlay.querySelector<HTMLElement>('.event-title-copy-status')!,
      title,
      {
        copied: L.text('ui.event_title_copied', isKhmer),
        failed: L.text('ui.could_not_copy_event_title', isKhmer)
      }
    );
    this.overlay.querySelector('.btn-ev-close')!.addEventListener('click', () => this.close());
    this.overlay.querySelector('.btn-ev-learn-more')?.addEventListener('click', () => {
      this.learnMoreModal.open(event, isKhmer);
    });

    if (isCustom) {
      this.cleanupSharing = bindEventSharing(this.overlay, event, settings, isKhmer);
      this.overlay.querySelector('.btn-ev-edit')?.addEventListener('click', () => {
        this.close();
        this.onEdit(event);
      });

      this.overlay.querySelector('.btn-ev-delete')?.addEventListener('click', () => {
        this.overlay.querySelector<HTMLElement>('.event-delete-confirmation')!.hidden = false;
        this.overlay.querySelector<HTMLElement>('.event-detail-actions')!.hidden = true;
        this.overlay.querySelector<HTMLElement>('.btn-cancel-delete')!.focus();
      });
      this.overlay.querySelector('.btn-cancel-delete')?.addEventListener('click', () => {
        this.overlay.querySelector<HTMLElement>('.event-delete-confirmation')!.hidden = true;
        this.overlay.querySelector<HTMLElement>('.event-detail-actions')!.hidden = false;
        this.overlay.querySelector<HTMLElement>('.btn-ev-delete')!.focus();
      });
      this.overlay.querySelector('.btn-confirm-delete')?.addEventListener('click', () => {
        try {
          this.onDelete(event.seriesId || event.id);
          this.close();
        } catch {
          this.overlay.querySelector('.form-error')!.textContent = L.text('ui.could_not_save_changes_please_try_again.140b3e', isKhmer);
        }
      });
    }

    // Event details can open from a date dialog created later in the DOM.
    document.body.appendChild(this.overlay);
    showModal(this.overlay, title);
  }

  close() {
    this.cleanupTitleCopy?.();
    this.cleanupTitleCopy = undefined;
    this.cleanupSharing?.();
    this.cleanupSharing = undefined;
    this.learnMoreModal.close();
    hideModal(this.overlay);
    this.overlay.innerHTML = '';
  }
}

/* ==========================================================================
   3b. LEARN MORE DIALOG MODAL (matching LearnMoreDialog in CalendarApp.kt)
   ========================================================================== */

/** Builds the semantic, category-aware search query from clean base catalog names: no raw dates,
 *  anniversary ordinals, or arrival clocks (they steer AI mode toward dated posts), and Cambodia-specific
 *  English searches append "Cambodia" so generic titles (Independence Day, Constitution Day) do not
 *  collide with US or other countries' events. Returns null when the event has no searchable title. */
const catalogEventsById = new Map(calendarCatalog.events.map(e => [e.id, e]));

function stripAnniversaryPlaceholder(raw: string): string {
  return raw
    .replace(/\s*ខួបលើកទី\s*\{anniversary\}/g, '')
    .replace(/\s*·\s*\{anniversary\}/g, '')
    .replace(/\s*\{anniversary\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildOnlineSearchQuery(event: CalendarEvent, isKhmer: boolean): string | null {
  if (event.kind === 'HOLIDAY' && !event.eventId && event.displayNote?.question) {
    const [year, month, day] = event.date.split('-').map(Number);
    const date = CalendarWords.date(year, month, day, isKhmer);
    return `${date} — ${event.displayNote.question[isKhmer ? 'km' : 'en']}`;
  }
  const category = knowledgeForOccurrence(event)?.category;
  const catalogEvent = (event.kind === 'OBSERVANCE' || event.eventId)
    ? catalogEventsById.get(event.eventId || event.id) : undefined;
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  const baseTitleKm = catalogEvent ? stripAnniversaryPlaceholder(catalogEvent.names.km) : normalize(event.titleKm);
  const baseTitleEn = catalogEvent ? stripAnniversaryPlaceholder(catalogEvent.names.en) : normalize(event.titleEn);

  if (isKhmer) {
    if (!baseTitleKm) return null;
    const suffix =
      category === 'unesco' ? 'បេតិកភណ្ឌយូណេស្កូ ប្រវត្តិ' :
      category === 'national_history' || category === 'milestone' ? 'ប្រវត្តិ សារៈសំខាន់' :
      category === 'royal' ? 'ព្រះរាជពិធី ប្រវត្តិ' :
      category === 'lunar_buddhist' || category === 'cultural' ? 'ប្រវត្តិ និងទំនៀមទម្លាប់' :
      'ប្រវត្តិ និងអត្ថន័យ';
    return `${baseTitleKm} ${suffix}`;
  }
  if (!baseTitleEn) return null;
  const cambodiaSpecific = ['national_history', 'royal', 'unesco', 'cultural', 'lunar_buddhist', 'milestone'].includes(category || '');
  const anchor = cambodiaSpecific ? 'Cambodia' : '';
  const suffix =
    category === 'unesco' ? 'UNESCO heritage history' :
    category === 'national_history' || category === 'milestone' ? 'history and significance' :
    category === 'royal' ? 'royal ceremony history' :
    category === 'lunar_buddhist' || category === 'cultural' ? 'tradition and history' :
    'history and significance';
  return [baseTitleEn, anchor, suffix].filter(Boolean).join(' ');
}

/** Opens the search in a new browser tab straight to Google AI mode; the app itself never opens a network connection. */
function launchOnlineSearch(event: CalendarEvent, isKhmer: boolean): void {
  launchAiSearch(buildOnlineSearchQuery(event, isKhmer), isKhmer);
}

export class LearnMoreModal {
  private overlay: HTMLElement;

  constructor() {
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay';
    setupModal(this.overlay, () => this.close());
    this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });
    document.body.appendChild(this.overlay);
  }

  open(event: CalendarEvent, isKhmer: boolean) {
    const title = isKhmer ? event.titleKm : event.titleEn;
    const summaries = summaryForOccurrence(event);
    const languages = isKhmer ? ['km', 'en'] as const : ['en', 'km'] as const;

    this.overlay.innerHTML = `
      <div class="modal-dialog-surface learn-more-dialog" style="position: relative; max-width: 480px; width: 92%;">
        <div class="learn-more-header" style="display: flex; align-items: center; gap: 8px; position: relative; z-index: 1;">
          <span class="learn-more-icon" aria-hidden="true">${Icons.lightbulb}</span>
          <span style="font-size: calc(16px * var(--font-scale)); font-weight: 600; color: var(--accent); flex: 1;">
            ${L.text('ui.learn_more', isKhmer)}
          </span>
        </div>

        <div class="card-divider" style="margin: 10px 0 14px 0;"></div>

        <div class="learn-more-body" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 12px;">
          <div style="font-size: calc(15px * var(--font-scale)); font-weight: 500; color: var(--text-primary);">${escapeHtml(title)}</div>
          ${summaries ? languages.map((lang, i) => `
            <div lang="${lang}" style="font-size: calc(14px * var(--font-scale)); line-height: 1.65; color: var(${i === 0 ? '--text-primary' : '--on-surface-variant'});">${escapeHtml(summaries[lang])}</div>
          `).join('') : ''}
        </div>

        <div class="learn-more-actions" style="display: flex; justify-content: space-between; align-items: center; margin-top: 18px; position: relative; z-index: 1;">
          ${askAiButton(isKhmer)}
          <button type="button" class="btn-today-pill btn-learn-close" style="background: var(--accent); color: var(--on-accent); padding: 8px 20px; border-radius: 20px;">
            ${L.text('ui.close.7df7dc', isKhmer)}
          </button>
        </div>
      </div>
    `;

    this.overlay.querySelector('.btn-search-online')!.addEventListener('click', () => launchOnlineSearch(event, isKhmer));
    this.overlay.querySelector('.btn-learn-close')!.addEventListener('click', () => this.close());

    // Overlays share a z-index, so re-append to stack above the event dialog that opened this one.
    document.body.appendChild(this.overlay);
    showModal(this.overlay, `${L.text('ui.learn_more', isKhmer)} — ${title}`);
  }

  close() {
    hideModal(this.overlay);
    this.overlay.innerHTML = '';
  }
}

/* ==========================================================================
   4. CUSTOM EVENT EDITOR MODAL (matching CustomEventEditor.kt)
   ========================================================================== */
export class CustomEventModal {
  private overlay: HTMLElement;
  private onSaved: (event: CustomEvent) => void;
  private cleanupTimeField?: () => void;
  private cleanupDateField?: () => void;
  private cleanupZone?: () => void;
  private repeatField?: EventRepeatField;

  constructor(onSaved: (event: CustomEvent) => void) {
    this.onSaved = onSaved;

    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay';
    setupModal(this.overlay, () => this.close());
    this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });
    document.body.appendChild(this.overlay);
  }

  open(dateStr: string, isKhmer: boolean, saved?: CustomEvent) {
    this.cleanupZone?.();
    this.cleanupDateField?.();
    this.cleanupTimeField?.();
    this.cleanupTimeField = undefined;
    this.repeatField?.dispose();
    const preference = Storage.getSettings().todayTimeZone;
    const { zone: initialZone, event: existing } = eventEditorStart(saved, preference);
    let editorZone = initialZone;
    const isEdit = !!existing;
    const initialTitle = existing?.title || '';
    const initialDate = existing?.date || dateStr;
    const defaultTime = DEFAULT_EVENT_TIME;
    const initialTime = existing?.time || defaultTime;
    const initialNotes = existing?.notes || '';
    const nativeTimePicker = prefersNativeTimePicker();

    this.overlay.innerHTML = `
      <div class="modal-dialog-surface event-editor-dialog ${nativeTimePicker ? '' : 'custom-time-editor'}">
        <div class="event-editor-header">
          <div class="event-editor-title">${L.text(existing?.repeat ? 'repeat.edit_series' : isEdit ? 'ui.edit_event.c29d7a' : 'ui.add_event.bf2f10', isKhmer)}</div>
          <span id="ev-zone-label" hidden>${isKhmer ? 'តំបន់ម៉ោង' : 'Time zone'}</span>
          <div class="event-time-zone"></div>
        </div>

        <form id="custom-event-form" class="event-editor-form" style="display: flex; flex-direction: column; gap: 14px;">
          <div>
            <label for="ev-title" style="display: block; font-size: calc(13px * var(--font-scale)); font-weight: 500; color: var(--on-surface-variant); margin-bottom: 4px;">
              ${L.text('ui.title.a4c172', isKhmer)} <span class="required-marker">*</span>
            </label>
            <input type="text" id="ev-title" required maxlength="120" value="${escapeHtml(initialTitle)}"
              style="width: 100%; padding: 10px 12px; border-radius: 8px; background: var(--bg-surface); color: var(--text-primary); font-size: calc(14px * var(--font-scale)); box-sizing: border-box;" />
          </div>

          <div class="event-datetime-fields">
            <div>
              <label for="ev-date" style="display: block; font-size: calc(13px * var(--font-scale)); font-weight: 500; color: var(--on-surface-variant); margin-bottom: 4px;">
                ${L.text('ui.event_date', isKhmer)} · ${CalendarWords.number(1800, isKhmer)}–${CalendarWords.number(2200, isKhmer)}
              </label>
              <div class="event-native-field">
                <input type="date" id="ev-date" required min="1800-01-01" max="2200-12-31" value="${escapeHtml(initialDate)}" />
              </div>
            </div>

            <label class="event-all-day">
              <span>${L.text('event.all_day', isKhmer)}</span>
              <input type="checkbox" class="settings-switch" role="switch" id="ev-all-day" ${isEdit && !existing?.time ? 'checked' : ''} />
            </label>

            <div id="ev-time-field">
              <label id="ev-time-label" ${nativeTimePicker ? 'for="ev-time"' : ''} style="display: block; font-size: calc(13px * var(--font-scale)); font-weight: 500; color: var(--on-surface-variant); margin-bottom: 4px;">
                ${L.text('ui.time_hh_mm.8cf351', isKhmer)} <span class="required-marker">*</span>
              </label>
              ${nativeTimePicker ? `<div class="event-native-field">
                <input type="time" id="ev-time" step="60" value="${escapeHtml(initialTime)}" />
              </div>` : `<input type="hidden" id="ev-time" value="${escapeHtml(initialTime)}" />
              <div class="custom-time-field" role="group" aria-labelledby="ev-time-label"></div>`}
            </div>
          </div>

          <div>
            <label for="ev-notes" style="display: block; font-size: calc(13px * var(--font-scale)); font-weight: 500; color: var(--on-surface-variant); margin-bottom: 4px;">
              ${L.text('ui.notes_optional.fde199', isKhmer)}
            </label>
            <textarea id="ev-notes" rows="2" maxlength="2000"
              style="width: 100%; padding: 10px 12px; border-radius: 8px; background: var(--bg-surface); color: var(--text-primary); font-size: calc(14px * var(--font-scale)); box-sizing: border-box; resize: vertical;">${escapeHtml(initialNotes)}</textarea>
          </div>

          <div class="event-repeat-block" role="group" aria-labelledby="ev-repeat-label"></div>

          ${existing?.repeat ? `<p class="settings-subtitle">${L.text('repeat.edit_hint', isKhmer)}</p>` : ''}
          <p class="form-error" role="alert"></p>

          <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 10px;">
            <button type="button" class="btn-today-pill btn-form-cancel" style="border: 1px solid var(--outline); background: transparent;">
              ${L.text('ui.cancel.5bf834', isKhmer)}
            </button>
            <button type="submit" class="btn-today-pill btn-form-save" style="background: var(--accent); color: var(--on-accent); padding: 8px 22px; border-radius: 20px;">
              ${L.text('ui.save.1b0623', isKhmer)}
            </button>
          </div>
        </form>
      </div>
    `;

    this.overlay.querySelector('.btn-form-cancel')!.addEventListener('click', () => this.close());

    const form = this.overlay.querySelector('#custom-event-form') as HTMLFormElement;
    const dateInput = form.querySelector<HTMLInputElement>('#ev-date')!;
    const timeInput = form.querySelector<HTMLInputElement>('#ev-time')!;
    const allDay = form.querySelector<HTMLInputElement>('#ev-all-day')!;
    const timeField = form.querySelector<HTMLElement>('#ev-time-field')!;
    const zoneHeader = this.overlay.querySelector<HTMLElement>('.event-time-zone')!;
    const error = form.querySelector('.form-error')!;
    const clearError = () => { error.textContent = ''; };
    form.addEventListener('input', clearError);
    form.addEventListener('change', clearError);
    this.repeatField = new EventRepeatField(form.querySelector('.event-repeat-block')!, dateInput, isKhmer, editorZone, existing?.repeat);
    this.cleanupDateField = setupEventDateField(dateInput, isKhmer);
    if (!nativeTimePicker) {
      this.cleanupTimeField = setupTimeField(form.querySelector('.custom-time-field')!, timeInput, isKhmer, defaultTime);
    }
    let closePicker: (() => void) | undefined;
    let choice: string = preference;
    const updateZonePicker = () => {
      if (allDay.checked) return;
      // Local resolves when chosen. Travelling while editing keeps the draft
      // in its original zone, with today's Local available as another choice.
      const local = namedTimeZone('local');
      const cambodia = namedTimeZone('cambodia');
      const options = [['local', local, L.text('ui.local_short', isKhmer)],
        ['cambodia', cambodia, L.text('ui.cambodia_short', isKhmer)]];
      for (const zone of new Set([initialZone, editorZone])) {
        if (zone !== local && zone !== cambodia) options.push([zone, zone, zone]);
      }
      const selected = options.find(([key, zone]) => key === choice && zone === editorZone)
        ?? options.find(([, zone]) => zone === editorZone)!;
      const labels = options.map(([key, zone, name]) => {
        const instant = existing?.instant && zone === initialZone && dateInput.value === existing.date && timeInput.value === existing.time
          ? existing.instant : eventInstant(dateInput.value, timeInput.value || '12:00', zone)
            ?? eventInstant(dateInput.value, '12:00', zone);
        return [key, `${name} (${timeZoneOffsetLabel(zone, instant ? new Date(instant) : new Date())})`];
      });
      closePicker?.();
      zoneHeader.innerHTML = settingsPicker('ev-zone', selected[0], labels);
      closePicker = setupSettingsPickers(zoneHeader, (_, key) => {
        choice = key;
        editorZone = namedTimeZone(key);
        clearError();
        updateZonePicker();
      });
    };
    for (const input of [dateInput, timeInput]) {
      input.addEventListener('input', updateZonePicker);
      input.addEventListener('change', updateZonePicker);
    }
    window.addEventListener('focus', updateZonePicker);
    document.addEventListener('visibilitychange', updateZonePicker);
    this.cleanupZone = () => {
      closePicker?.();
      window.removeEventListener('focus', updateZonePicker);
      document.removeEventListener('visibilitychange', updateZonePicker);
    };
    const updateTimeMode = () => {
      // Preserve the draft when the user temporarily turns on All day.
      timeField.hidden = zoneHeader.hidden = timeInput.disabled = allDay.checked;
      timeInput.required = nativeTimePicker && !allDay.checked;
      if (!allDay.checked && !timeInput.value) timeInput.value = defaultTime;
      clearError();
      updateZonePicker();
    };
    allDay.addEventListener('change', updateTimeMode);
    updateTimeMode();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = (this.overlay.querySelector('#ev-title') as HTMLInputElement).value.trim();
      const date = dateInput.value;
      const time = allDay.checked ? '' : timeInput.value;
      const notes = (this.overlay.querySelector('#ev-notes') as HTMLTextAreaElement).value.trim();

      if (!title || !isSupportedDate(date) || (!allDay.checked && !time)) return;
      if (!this.repeatField!.validate()) return;
      const repeat = this.repeatField!.value();
      // Date-only series keep their original metadata until given a time.
      if (repeat) repeat.timeZone = allDay.checked ? existing?.repeat?.timeZone ?? initialZone : editorZone;
      const { instant, sourceTimeZone } = editedEventTime(existing, date, time, editorZone, repeat, initialZone);
      if (time && !instant) {
        error.textContent = L.text('ui.this_time_does_not_exist_because_the_local_clock_change.49ab61', isKhmer);
        return;
      }

      const event: CustomEvent = {
        id: existing?.id || ('custom_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        title,
        date,
        time: time || undefined,
        notes: notes || undefined,
        instant,
        sourceTimeZone,
        remind: existing?.remind,
        repeat
      };

      if (instant && !firstVisibleEventTime(event, namedTimeZone(preference))) {
        error.textContent = L.text('event.outside_calendar_range', isKhmer);
        return;
      }
      try { Storage.saveCustomEventSync(event); }
      catch {
        error.textContent = L.text('ui.could_not_save_changes_please_try_again.140b3e', isKhmer);
        return;
      }
      this.close();
      this.onSaved(event);
    });

    showModal(this.overlay, L.text(existing?.repeat ? 'repeat.edit_series' : isEdit ? 'ui.edit_event.c29d7a' : 'ui.add_event.bf2f10', isKhmer));
  }

  close() {
    this.cleanupZone?.();
    this.cleanupZone = undefined;
    this.cleanupDateField?.();
    this.cleanupDateField = undefined;
    this.cleanupTimeField?.();
    this.cleanupTimeField = undefined;
    this.repeatField?.dispose();
    this.repeatField = undefined;
    hideModal(this.overlay);
    this.overlay.innerHTML = '';
  }
}
