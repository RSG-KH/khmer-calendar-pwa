// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import './styles/index.css';

import { KhmerCalendar, toEpochDay } from './domain/KhmerCalendar';
import { KhmerDateDetails } from './domain/KhmerDateDetails';
import { Zodiac } from './domain/Zodiac';
import { ganzhiEmojiSummary } from './domain/Ganzhi';
import { CalendarWords, L } from './data/i18n';
import { EventRepository, CalendarEvent } from './data/EventRepository';
import { Storage, AppSettings, enabledAstrologyFeatures } from './data/Storage';
import { Icons } from './ui/Icons';
import { MonthPickerModal, CustomEventModal, DateDetailsDialogModal, EventDetailsDialogModal } from './ui/Modals';
import { dateTimeInZone, todayInZone } from './domain/DateTime';
import { escapeHtml } from './ui/html';
import { renderSettings, type SettingsPage } from './ui/Settings';
import { isAndroid, isPhone, prefersNativeScrollbars } from './ui/Platform';
import { applyInstallMetadata } from './ui/InstallMetadata';
import { bindAutoHideScrollbars } from './ui/Scrollbars';
import { adjacentMonth, adjacentEventsYear, bindMonthSwipe, bindEventsYearSwipe, MonthDirection } from './ui/MonthSwipe';
import { AppUpdater } from './ui/AppUpdater';
import { appearanceBackground, effectiveTheme } from './ui/Appearance';
import { holyDayLotus } from './ui/HolyDayLotus';
import { fitWeekdayHeadings } from './ui/WeekdayHeadings';
import { fitCalendarWidth } from './ui/CalendarWidth';
import { startTodayRefresh } from './ui/TodayRefresh';
import { renderEventRows } from './ui/EventRows';
import { fitEventMonthHeadings } from './ui/EventMonthHeadings';
import { fitLunarLabels } from './ui/LunarLabels';
import { initializeModalHistory } from './ui/ModalHistory';

const updateReceiptKey = `khmer-calendar:update:${import.meta.env.BASE_URL}`;
function consumeUpdateReceipt(): number | undefined {
  try {
    const raw = sessionStorage.getItem(updateReceiptKey);
    sessionStorage.removeItem(updateReceiptKey);
    if (!raw) return;
    const { at, scrollTop } = JSON.parse(raw);
    if (Number.isFinite(at) && Date.now() - at >= 0 && Date.now() - at < 60_000
      && Number.isFinite(scrollTop) && scrollTop >= 0) return scrollTop;
  } catch { /* Session storage may be unavailable; updating still works. */ }
}

class KhmerCalendarApp {
  private settings: AppSettings;
  private currentYear: number;
  private currentMonth: number;
  private selectedDateStr: string;
  private activePage: number = 0; // 0 = Calendar, 1 = Events, 2 = Settings
  private eventsYear: number;
  private eventsFilter: number = 0; // 0 = All, 1 = Holidays, 2 = Observances, 3 = Holy Days, 4 = Custom
  private eventsSearchQuery: string = '';
  private cleanupSettings?: () => void;
  private settingsPage: SettingsPage | null = null;
  private settingsScrollTop = 0;
  private readonly settingsHistoryKey = {};
  private cleanupWeekdays?: () => void;
  private cleanupLunarLabels?: () => void;
  private cleanupCalendarWidth?: () => void;
  private cleanupEventMonthHeadings?: () => void;
  private tabHeaderObserver?: ResizeObserver;
  private todayRefresh?: ReturnType<typeof startTodayRefresh>;
  private updateScrollTop = consumeUpdateReceipt();
  private updater = new AppUpdater(
    import.meta.env.PROD && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
    `${import.meta.env.BASE_URL}sw.js`, () => {
      try {
        sessionStorage.setItem(updateReceiptKey, JSON.stringify({
          at: Date.now(), scrollTop: document.getElementById('screen-container')?.scrollTop ?? 0
        }));
      } catch { /* Do not block the update if session storage is unavailable. */ }
      window.location.reload();
    }, () => navigator.onLine, this.updateScrollTop !== undefined
  );

  private monthPicker: MonthPickerModal;
  private eventsYearPicker: MonthPickerModal;
  private dateDetailsModal: DateDetailsDialogModal;
  private eventDetailsModal: EventDetailsDialogModal;
  private customEventModal: CustomEventModal;

  constructor() {
    initializeModalHistory();
    document.documentElement.toggleAttribute('data-android', isAndroid());
    // Maintainer-certified row sizes use this to keep wide phone landscape at phone height.
    document.documentElement.toggleAttribute('data-phone', isPhone());
    if (!prefersNativeScrollbars()) bindAutoHideScrollbars();
    this.settings = Storage.getSettings();
    this.selectedDateStr = todayInZone(this.settings.todayTimeZone);
    const [year, month] = this.selectedDateStr.split('-').map(Number);
    this.currentYear = year;
    this.currentMonth = month;
    this.eventsYear = this.currentYear;

    this.monthPicker = new MonthPickerModal((year, month) => {
      this.currentYear = year;
      this.currentMonth = month;
      this.selectedDateStr = `${year}-${String(month).padStart(2, '0')}-01`;
      this.render();
    });

    this.eventsYearPicker = new MonthPickerModal(year => {
      this.eventsYear = year;
      this.render();
    }, 'year');

    this.customEventModal = new CustomEventModal(event => {
      const displayedDate = event.instant ? dateTimeInZone(new Date(event.instant), this.settings.todayTimeZone).date : event.date;
      this.eventsYear = Number(displayedDate.slice(0, 4));
      this.dateDetailsModal.close();
      this.eventDetailsModal.close();
      if (this.activePage === 1) {
        this.eventsFilter = 4;
        this.eventsSearchQuery = '';
      }
      this.render();
    });

    this.eventDetailsModal = new EventDetailsDialogModal(
      (event) => {
        const source = Storage.getCustomEvents().find(item => item.id === (event.seriesId || event.id));
        if (source) {
          this.dateDetailsModal.close();
          this.customEventModal.open(source.date, this.settings.language === 'km', source);
        }
      },
      (id) => {
        Storage.deleteCustomEventSync(id);
        this.dateDetailsModal.close();
        this.render();
      }
    );

    this.dateDetailsModal = new DateDetailsDialogModal(
      (event) => {
        this.eventDetailsModal.open(event, this.settings.language === 'km');
      },
      (dateStr) => {
        this.customEventModal.open(dateStr, this.settings.language === 'km');
      }
    );

    this.applySettings();
    if (this.updateScrollTop !== undefined) this.activePage = 2;
    this.render();
    if (this.updateScrollTop !== undefined) {
      document.getElementById('screen-container')!.scrollTop = this.updateScrollTop;
    }
    bindMonthSwipe(document.getElementById('app')!, direction => this.changeMonth(direction));
    bindEventsYearSwipe(document.getElementById('app')!, direction => this.changeEventsYear(direction));
    this.updater.start();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applySettings());
    this.todayRefresh = startTodayRefresh(() => {
      const now = new Date();
      return {
        date: todayInZone(this.settings.todayTimeZone, now),
        zoneKey: `${this.settings.todayTimeZone}:${Intl.DateTimeFormat().resolvedOptions().timeZone}:${now.getTimezoneOffset()}`
      };
    }, (current, previous) => {
      const scrollTop = document.getElementById('screen-container')?.scrollTop ?? 0;
      if (this.selectedDateStr === previous.date) {
        this.selectedDateStr = current.date;
        [this.currentYear, this.currentMonth] = current.date.split('-').map(Number);
      }
      this.render();
      document.getElementById('screen-container')!.scrollTop = scrollTop;
    }, () => Boolean(document.querySelector('.modal-overlay.open')));
  }

  private applySettings() {
    const root = document.documentElement;
    root.lang = this.settings.language;
    const appName = L.text('app.name', this.settings.language === 'km');
    document.title = appName;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', appName);
    applyInstallMetadata(this.settings.language);
    root.setAttribute('data-accent', this.settings.accent);
    root.style.setProperty('--font-scale', String(this.settings.fontScale));
    root.toggleAttribute('data-hide-copy-buttons', !this.settings.showCopyButtons);

    const theme = effectiveTheme(this.settings.theme, window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
    root.toggleAttribute('data-background-accent', this.settings.backgroundAccent);
    root.toggleAttribute('data-header-background', this.settings.headerBackground);
    root.toggleAttribute('data-colored-weekdays', this.settings.highlightWeekdayNames);
    const background = appearanceBackground(this.settings, theme === 'dark',
      getComputedStyle(root).getPropertyValue('--accent-' + this.settings.accent + '-light'));
    root.style.setProperty('--bg-color', background);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  }

  private render() {
    this.tabHeaderObserver?.disconnect();
    this.tabHeaderObserver = undefined;
    this.cleanupLunarLabels?.();
    this.cleanupLunarLabels = undefined;
    this.cleanupEventMonthHeadings?.();
    this.cleanupEventMonthHeadings = undefined;
    this.cleanupCalendarWidth?.();
    this.cleanupCalendarWidth = undefined;
    this.cleanupWeekdays?.();
    this.cleanupWeekdays = undefined;
    this.cleanupSettings?.();
    this.cleanupSettings = undefined;
    const appEl = document.getElementById('app');
    if (!appEl) return;

    const k = this.settings.language === 'km';

    // Shared app shell; responsive styles choose bottom tabs or a navigation rail.
    appEl.innerHTML = `
      <div class="scaffold">
        <div class="scaffold-body">
          <!-- Desktop/Tablet Left Navigation Rail -->
          <nav class="left-nav-rail">
            <button class="rail-item ${this.activePage === 0 ? 'active' : ''}" data-page="0">
              <div class="nav-tab-pill">${Icons.calendar}</div>
              <span class="rail-label">${L.text('ui.calendar.ee8bd9', k)}</span>
            </button>
            <button class="rail-item ${this.activePage === 1 ? 'active' : ''}" data-page="1">
              <div class="nav-tab-pill">${Icons.events}</div>
              <span class="rail-label">${L.text('ui.events.11d867', k)}</span>
            </button>
            <button class="rail-item ${this.activePage === 2 ? 'active' : ''}" data-page="2">
              <div class="nav-tab-pill">${Icons.settings}</div>
              <span class="rail-label">${L.text('ui.settings.0e0a4f', k)}</span>
            </button>
          </nav>

          <!-- Main Content Area -->
          <div class="screen-container" id="screen-container"></div>
        </div>

        <!-- Bottom Navigation Bar (Phone Portrait) -->
        <nav class="bottom-bar">
          <button class="nav-tab ${this.activePage === 0 ? 'active' : ''}" data-page="0">
            <div class="nav-tab-pill">${Icons.calendar}</div>
            <span class="nav-tab-label">${L.text('ui.calendar.ee8bd9', k)}</span>
          </button>
          <button class="nav-tab ${this.activePage === 1 ? 'active' : ''}" data-page="1">
            <div class="nav-tab-pill">${Icons.events}</div>
            <span class="nav-tab-label">${L.text('ui.events.11d867', k)}</span>
          </button>
          <button class="nav-tab ${this.activePage === 2 ? 'active' : ''}" data-page="2">
            <div class="nav-tab-pill">${Icons.settings}</div>
            <span class="nav-tab-label">${L.text('ui.settings.0e0a4f', k)}</span>
          </button>
        </nav>
      </div>
    `;

    appEl.querySelectorAll('[data-page]').forEach(el => {
      el.addEventListener('click', () => {
        const nextPage = parseInt((el as HTMLElement).dataset.page!, 10);
        if (nextPage === 1 && this.activePage !== 1) {
          this.eventsFilter = 0;
          this.eventsSearchQuery = '';
        }
        if (this.settingsPage) {
          if (nextPage === 2) return this.navigateSettings(null);
          initializeModalHistory()?.hide(this.settingsHistoryKey);
          this.settingsPage = null;
        }
        this.activePage = nextPage;
        this.render();
      });
    });

    const screenContainer = document.getElementById('screen-container')!;
    if (this.activePage === 0) {
      this.renderCalendarScreen(screenContainer, k);
    } else if (this.activePage === 1) {
      this.renderEventsScreen(screenContainer, k);
    } else {
      this.renderSettingsScreen(screenContainer);
    }
    const header = screenContainer.querySelector<HTMLElement>('.calendar-header, .events-header, .settings-header');
    if (header) {
      // Keep keyboard focus and scrollIntoView targets below the header as fonts and widths change;
      // the header artwork also sizes its banner from these.
      this.tabHeaderObserver = new ResizeObserver(() => {
        screenContainer.style.setProperty('--tab-header-height', `${header.offsetHeight}px`);
        screenContainer.style.setProperty('--tab-header-width', `${header.offsetWidth}px`);
      });
      this.tabHeaderObserver.observe(header, { box: 'border-box' });
    }
  }

  /* ==========================================================================
     PAGE 0: CALENDAR SCREEN
     ========================================================================== */
  private changeMonth(direction: MonthDirection) {
    const next = adjacentMonth(this.currentYear, this.currentMonth, direction);
    if (!next) return;
    this.currentYear = next.year;
    this.currentMonth = next.month;
    this.selectedDateStr = `${next.year}-${String(next.month).padStart(2, '0')}-01`;
    this.render();
  }

  private changeEventsYear(direction: MonthDirection) {
    const next = adjacentEventsYear(this.eventsYear, direction);
    if (next === null) return;
    this.eventsYear = next;
    this.render();
  }

  private renderCalendarScreen(container: HTMLElement, k: boolean) {
    const allMonthEvents = EventRepository.forMonth(this.currentYear, this.currentMonth);
    const monthEvents = allMonthEvents.filter(event =>
      (this.settings.showHolyDaysInEvents || event.kind !== 'HOLY_DAY') &&
      (this.settings.showObservances || event.kind !== 'OBSERVANCE'));
    const selectedParts = this.selectedDateStr.split('-').map(Number);
    const selectedDetails = KhmerDateDetails.fromGregorian(selectedParts[0], selectedParts[1], selectedParts[2]);
    const selectedDayEvents = monthEvents.filter(event => event.date === this.selectedDateStr);

    // April spans the Khmer New Year animal-year transition (13th-16th): the
    // month card shows the outgoing animal beside the incoming one, like the
    // Android month card; every other month uses the mid-month animal.
    let watermarkHtml: string;
    if (this.currentMonth === 4) {
      const { outgoing, incoming } = Zodiac.aprilAnimalTransition(this.currentYear);
      watermarkHtml = `
        <span class="card-watermark-zodiac tinted-watermark april-outgoing" style="--watermark-image: url('${Zodiac.getAnimalDrawable(outgoing, true)}')" aria-hidden="true"></span>
        <span class="card-watermark-zodiac tinted-watermark april-incoming" style="--watermark-image: url('${Zodiac.getAnimalDrawable(incoming, false)}')" aria-hidden="true"></span>`;
    } else {
      const midMonthAnimalYear = KhmerDateDetails.fromGregorian(this.currentYear, this.currentMonth, 15).animalYear;
      watermarkHtml = `
        <span class="card-watermark-zodiac tinted-watermark" style="--watermark-image: url('${Zodiac.getAnimalDrawable(midMonthAnimalYear, false)}')" aria-hidden="true"></span>`;
    }

    const weekdays = Array.from({ length: 7 }, (_, day) => (day + (this.settings.mondayFirst ? 1 : 0)) % 7);
    const todayStr = todayInZone(this.settings.todayTimeZone);
    const isTodaySelected = this.selectedDateStr === todayStr;
    const hasCustom = monthEvents.some(e => e.kind === 'CUSTOM');
    const tightLegend = hasCustom && this.settings.holyDayMarkers;

    // 1. Calendar Header
    const calendarHeaderHtml = `
      <div class="calendar-header">
        <button class="header-year-btn btn-jump-year">
          <span class="year-num">${CalendarWords.number(this.currentYear, k)}</span>
          <span class="be-num">${L.text('ui.be.623a78', k)} ${CalendarWords.number(selectedDetails.lunar.buddhistYear, k)}</span>
        </button>

        <div class="header-month-nav">
          <button class="arrow-btn btn-prev-month" ${this.currentYear === 1800 && this.currentMonth === 1 ? 'disabled' : ''} aria-label="${L.text('ui.previous_month.c03e1f', k)}">
            ${Icons.chevronLeft}
          </button>
          <button class="month-name-btn btn-jump-month" aria-label="${CalendarWords.month(this.currentMonth, k)}">
            ${k ? CalendarWords.month(this.currentMonth, k) : `
              <span class="header-month-full" aria-hidden="true">${CalendarWords.month(this.currentMonth, false)}</span>
              <span class="header-month-short" aria-hidden="true">${CalendarWords.month(this.currentMonth, false, true)}</span>
            `}
          </button>
          <button class="arrow-btn btn-next-month" ${this.currentYear === 2200 && this.currentMonth === 12 ? 'disabled' : ''} aria-label="${L.text('ui.next_month.d2d40f', k)}">
            ${Icons.chevronRight}
          </button>
        </div>

        <button class="btn-today-pill btn-go-today${isTodaySelected ? ' is-today-selected' : ''}">
          ${L.text('ui.today.d71ac6', k)}
        </button>
      </div>
    `;

    // 2. Calendar Month Card
    const calendarCardHtml = `
      <div class="calendar-month-card">
        <!-- Native Animal Zodiac Background Watermark -->
        ${watermarkHtml}

        <div class="weekdays-row" style="position: relative; z-index: 1;">
          ${weekdays.map(day => `<span data-weekday="${day}" class="${day === 0 && this.settings.highlightSunday ? 'sunday-header' : ''}">${CalendarWords.weekday(day, k, this.settings.showLongerWeekdayNames ? 'grid_long' : 'narrow')}</span>`).join('')}
        </div>
        <div class="month-grid-cells" style="position: relative; z-index: 1;"></div>
        <div class="card-divider" style="position: relative; z-index: 1;"></div>
        <div class="card-legend-row${tightLegend ? ' tight-legend' : ''}" style="position: relative; z-index: 1;">
          <div class="legend-item"><span class="mark-shape holiday"></span>${L.text('ui.holiday.253332', k)}</div>
          ${this.settings.holyDayMarkers ? `<div class="legend-item"><span class="mark-shape holy_day"></span>${L.text('ui.holy_day.28786d', k)}</div>` : ''}
          ${this.settings.showObservances ? `<div class="legend-item"><span class="mark-shape observance"></span>${L.text('ui.observance.5b9a87', k)}</div>` : ''}
          ${hasCustom ? `<div class="legend-item"><span class="mark-shape custom"></span>${L.text('ui.custom.917053', k)}</div>` : ''}
        </div>
      </div>
    `;

    /**
     * Maintainer-certified PWA summary (docs/maintainer-certified-calendar-ui.md).
     * Gregorian date, optional Western zodiac, then optional always-emoji Ganzhi;
     * Keep the two feature toggles independent under the master switch, and the
     * detail table's emoji mode separate.
     */
    const astrology = enabledAstrologyFeatures(this.settings);
    const ganzhiSummary = astrology.ganzhi
      ? ganzhiEmojiSummary(selectedDetails.year, selectedDetails.month, selectedDetails.day)
      : null;
    const dateSummaryHtml = `
      <button class="date-summary-card" title="${L.text('ui.date_details.e26d78', k)}">
        <div class="date-summary-left">
          <div class="date-summary-lunar">${k ? CalendarWords.fullKhmerDate(selectedDetails) : CalendarWords.fullEnglishDate(selectedDetails)}</div>
        </div>
        <div class="date-summary-right">
          <div class="date-summary-gregorian">
            ${CalendarWords.month(selectedDetails.month, false)} ${selectedDetails.day}, ${selectedDetails.year}
          </div>
          ${astrology.western ? `
            <div class="date-summary-zodiac">
              ${Zodiac.label(selectedDetails.zodiac, false)}
            </div>
          ` : ''}
          ${ganzhiSummary ? `<div class="date-summary-ganzhi">${ganzhiSummary}</div>` : ''}
        </div>
      </button>
    `;

      container.innerHTML = `
        <div class="calendar-two-columns">
          <div class="calendar-col-left">
            ${calendarHeaderHtml}
            ${calendarCardHtml}
            ${dateSummaryHtml}
            ${selectedDayEvents.length > 0 ? `<div class="selected-day-events">
              <div style="font-size: 13px; font-weight: 600; color: var(--on-surface-variant); margin: 10px 0 4px 6px;">
                ${L.text('ui.events_on_the_day.a174fc', k)}
              </div>
              <div class="events-list-container">${renderEventRows(selectedDayEvents, k, todayStr)}</div>
            </div>` : ''}
          </div>

          <div class="calendar-col-right">
            <div class="calendar-month-events-header" style="font-size: 13px; font-weight: 600; color: var(--on-surface-variant); margin: 6px 0 10px 4px;">
              ${L.text('ui.all_events_in_month.ab923a', k, { month: CalendarWords.month(this.currentMonth, k) })} (${CalendarWords.number(monthEvents.length, k)})
            </div>
            <div class="events-list-container">${renderEventRows(monthEvents, k, todayStr)}</div>
          </div>
        </div>
      `;

    if (this.settings.showLongerWeekdayNames) {
      this.cleanupWeekdays = fitWeekdayHeadings(container.querySelector<HTMLElement>('.weekdays-row')!);
    }

    // Populate calendar grid cells
    const firstEpoch = toEpochDay(this.currentYear, this.currentMonth, 1);
    const firstWeekday = new Date(firstEpoch * 86400000).getUTCDay();
    const startOffset = (firstWeekday + (this.settings.mondayFirst ? 6 : 0)) % 7;
    const daysInMonth = new Date(Date.UTC(this.currentYear, this.currentMonth, 0)).getUTCDate();
    const totalSlots = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const gridCellsContainer = container.querySelector('.month-grid-cells')!;
    for (let slot = 0; slot < totalSlots; slot++) {
      const dayNum = slot - startOffset + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        const emptyCell = document.createElement('div');
        emptyCell.className = 'cal-cell empty';
        gridCellsContainer.appendChild(emptyCell);
        continue;
      }

      const dateStr = `${this.currentYear}-${String(this.currentMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const lunar = KhmerCalendar.fromGregorian(this.currentYear, this.currentMonth, dayNum);
      const isActive = dateStr === this.selectedDateStr;
      const isToday = dateStr === todayStr;
      const dayOfWeek = (firstWeekday + dayNum - 1) % 7;
      const dayEvents = allMonthEvents.filter(e => e.date === dateStr &&
        (this.settings.holyDayMarkers || e.kind !== 'HOLY_DAY') &&
        (this.settings.showObservances || e.kind !== 'OBSERVANCE'));
      const isHoliday = dayEvents.some(e => e.kind === 'HOLIDAY') || (this.settings.highlightSunday && dayOfWeek === 0);

      const cell = document.createElement('button');
      cell.setAttribute('aria-label', `${CalendarWords.month(this.currentMonth, k)} ${CalendarWords.number(dayNum, k)}, ${CalendarWords.lunarFull(lunar.day, lunar.waxing, lunar.month, k)}`);
      cell.setAttribute('aria-pressed', String(isActive));
      cell.dataset.date = dateStr;
      if (isToday) cell.setAttribute('aria-current', 'date');
      cell.className = 'cal-cell' +
        (isActive ? ' active-day' : '') +
        (isToday ? ' today' : '') +
        (isHoliday ? ' is-holiday' : '');

      let marksHtml = '';
      if (dayEvents.length > 0) {
        const kinds = Array.from(new Set(dayEvents.map(e => e.kind))).slice(0, 4);
        marksHtml = '<div class="cell-event-marks">' +
          kinds.map(kind => `<span class="mark-shape ${kind.toLowerCase()}"></span>`).join('') +
          '</div>';
      }

      cell.innerHTML = `
        ${lunar.isHolyDay && this.settings.holyDayMarkers ? `<img src="${holyDayLotus(lunar)}" class="cell-lotus-img" alt="" />` : ''}
        <span class="cell-day-num">${CalendarWords.number(dayNum, k)}</span>
        ${this.settings.showLunar ? `<span class="cell-lunar-label" data-lunar-day="${lunar.day}" data-waxing="${lunar.waxing}" data-full-lunar="${escapeHtml(CalendarWords.lunarShort(lunar.day, lunar.waxing, k))}">${CalendarWords.lunarShort(lunar.day, lunar.waxing, k)}</span>` : ''}
        ${marksHtml}
      `;

      cell.addEventListener('click', () => {
        const repeated = this.selectedDateStr === dateStr;
        this.selectedDateStr = dateStr;
        this.render();
        if (repeated || !window.matchMedia('(min-width: 960px) and (min-height: 600px) and (orientation: landscape)').matches) {
          this.dateDetailsModal.open(dateStr, monthEvents.filter(e => e.date === dateStr), k);
        }
      });

      gridCellsContainer.appendChild(cell);
    }

    this.cleanupCalendarWidth = fitCalendarWidth(
      container.querySelector<HTMLElement>('.calendar-two-columns')!,
      container.querySelector<HTMLElement>('.calendar-month-card')!
    );
    this.cleanupLunarLabels = fitLunarLabels(gridCellsContainer as HTMLElement, k);

    // Attach Header navigation events
    container.querySelector('.btn-prev-month')?.addEventListener('click', () => this.changeMonth(-1));
    container.querySelector('.btn-next-month')?.addEventListener('click', () => this.changeMonth(1));

    container.querySelector('.btn-jump-month')?.addEventListener('click', () => {
      this.monthPicker.open(this.currentYear, this.currentMonth, k);
    });

    container.querySelector('.btn-jump-year')?.addEventListener('click', () => {
      this.monthPicker.open(this.currentYear, this.currentMonth, k);
    });

    container.querySelector('.btn-go-today')?.addEventListener('click', () => {
      this.selectedDateStr = todayInZone(this.settings.todayTimeZone);
      [this.currentYear, this.currentMonth] = this.selectedDateStr.split('-').map(Number);
      this.render();
    });

    // Clicking date summary card opens date details dialog
    container.querySelector('.date-summary-card')?.addEventListener('click', () => {
      this.dateDetailsModal.open(this.selectedDateStr, selectedDayEvents, k);
    });

    // Clicking any event row opens event details dialog
    container.querySelectorAll('.event-row-card').forEach(card => {
      card.addEventListener('click', () => {
        const evId = (card as HTMLElement).dataset.eventId;
        const allEvents = [...monthEvents, ...selectedDayEvents];
        const event = allEvents.find(e => e.id === evId && e.date === (card as HTMLElement).dataset.eventDate);
        if (event) {
          this.eventDetailsModal.open(event, k);
        }
      });
    });
    this.bindEventDates(container, k);
  }

  /* ==========================================================================
     PAGE 1: EVENTS SCREEN
     ========================================================================== */
  private renderEventsScreen(container: HTMLElement, k: boolean, existingEvents?: CalendarEvent[]) {
    // Search reuses this screen's snapshot; navigation or edits rebuild it.
    const rawEvents = existingEvents ?? EventRepository.forYearWithCustom(this.eventsYear);
    const query = this.eventsSearchQuery.trim().toLowerCase();
    const todayStr = todayInZone(this.settings.todayTimeZone);

    // Counts share the current year, visibility settings and search, but not the active filter.
    const matchingEvents = rawEvents.filter(e => {
      if (!this.settings.showHolyDaysInEvents && e.kind === 'HOLY_DAY') return false;
      if (!this.settings.showObservances && e.kind === 'OBSERVANCE') return false;
      if (query) {
        const searchStr = `${e.titleKm} ${e.titleEn} ${e.date} ${e.notes || ''}`.toLowerCase();
        if (!searchStr.includes(query)) return false;
      }
      return true;
    });
    const filterCounts = [matchingEvents.length,
      matchingEvents.filter(e => e.kind === 'HOLIDAY').length,
      matchingEvents.filter(e => e.kind === 'OBSERVANCE' || e.kind === 'HOLIDAY').length,
      matchingEvents.filter(e => e.kind === 'HOLY_DAY').length,
      matchingEvents.filter(e => e.kind === 'CUSTOM').length];
    const filterKeys = ['ui.all.c10205', 'ui.holidays.8a894c', 'ui.observances.e4454c', 'ui.holy_days.9569a6', 'ui.custom.917053'];
    const filterLabel = (filter: number) => `${L.text(filterKeys[filter], k)} (${CalendarWords.number(filterCounts[filter], k)})`;
    const filteredEvents = matchingEvents.filter(e => {
      if (this.eventsFilter === 1 && e.kind !== 'HOLIDAY') return false;
      if (this.eventsFilter === 2 && e.kind !== 'OBSERVANCE' && e.kind !== 'HOLIDAY') return false;
      if (this.eventsFilter === 3 && e.kind !== 'HOLY_DAY') return false;
      if (this.eventsFilter === 4 && e.kind !== 'CUSTOM') return false;
      return true;
    });

    // Group events by month
    const groupedByMonth = new Map<number, CalendarEvent[]>();
    for (let m = 1; m <= 12; m++) {
      groupedByMonth.set(m, []);
    }
    for (const e of filteredEvents) {
      const m = parseInt(e.date.slice(5, 7), 10);
      groupedByMonth.get(m)?.push(e);
    }

    let monthsListHtml = '';
    for (let m = 1; m <= 12; m++) {
      const evs = groupedByMonth.get(m) || [];
      if (evs.length === 0) continue;

      monthsListHtml += `
        <div class="events-month-group">
          <div class="events-month-title">
            <span class="events-month-name">${CalendarWords.month(m, k)}</span>
            <span class="events-month-count">${CalendarWords.number(evs.length, k)}</span>
          </div>
          <div class="events-list-container">
            ${renderEventRows(evs, k, todayStr)}
          </div>
        </div>
      `;
    }

    const resultsHtml = monthsListHtml || `<div class="empty-events">${k ? 'គ្មានព្រឹត្តិការណ៍ទេ' : 'No events found'}</div>`;
    const bindEventRows = () => {
      this.bindEventDates(container, k);
      container.querySelectorAll('.event-row-card').forEach(card => {
        card.addEventListener('click', () => {
          const { eventId, eventDate } = (card as HTMLElement).dataset;
          const event = rawEvents.find(event => event.id === eventId && event.date === eventDate);
          if (event) this.eventDetailsModal.open(event, k);
        });
      });
    };
    if (existingEvents) {
      this.cleanupEventMonthHeadings?.();
      container.querySelector('.events-results')!.innerHTML = resultsHtml;
      container.querySelectorAll<HTMLElement>('[data-filter]').forEach(chip => {
        chip.textContent = filterLabel(Number(chip.dataset.filter));
      });
      this.cleanupEventMonthHeadings = fitEventMonthHeadings(container);
      bindEventRows();
      return;
    }

    container.innerHTML = `
      <div class="events-screen-container">
        <!-- Events Header -->
        <div class="events-header">
          <span class="events-title">${L.text('ui.events.11d867', k)}</span>
          <div class="events-year-nav">
            <button class="arrow-btn btn-prev-events-year" ${this.eventsYear === 1800 ? 'disabled' : ''} aria-label="${k ? 'ឆ្នាំមុន' : 'Previous year'}">${Icons.chevronLeft}</button>
            <button class="btn-events-year" aria-haspopup="dialog" aria-label="${L.text('ui.choose_year.0853a0', k)}: ${CalendarWords.number(this.eventsYear, k)}">
              ${CalendarWords.number(this.eventsYear, k)}
            </button>
            <button class="arrow-btn btn-next-events-year" ${this.eventsYear === 2200 ? 'disabled' : ''} aria-label="${k ? 'ឆ្នាំបន្ទាប់' : 'Next year'}">${Icons.chevronRight}</button>
          </div>
          <button class="add-event-button btn-fab-add" aria-label="${L.text('ui.add_event.bf2f10', k)}">${Icons.add}</button>
        </div>

        <!-- Search Bar -->
        <div class="events-search-bar">
          <input type="search" id="events-search-input" aria-label="${L.text('ui.search_events.08c608', k)}" placeholder="${L.text('ui.search_events.08c608', k)}" value="${escapeHtml(this.eventsSearchQuery)}" />
        </div>

        <!-- Filter Chips -->
        <div class="events-filter-chips">
          <button class="filter-chip ${this.eventsFilter === 0 ? 'active' : ''}" data-filter="0">${filterLabel(0)}</button>
          <button class="filter-chip ${this.eventsFilter === 4 ? 'active' : ''}" data-filter="4">${filterLabel(4)}</button>
          <button class="filter-chip ${this.eventsFilter === 1 ? 'active' : ''}" data-filter="1">${filterLabel(1)}</button>
          ${this.settings.showObservances ? `<button class="filter-chip ${this.eventsFilter === 2 ? 'active' : ''}" data-filter="2">${filterLabel(2)}</button>` : ''}
          ${this.settings.showHolyDaysInEvents ? `<button class="filter-chip ${this.eventsFilter === 3 ? 'active' : ''}" data-filter="3">${filterLabel(3)}</button>` : ''}
        </div>

        <!-- Grouped List -->
        <div class="events-results" aria-live="polite">${resultsHtml}</div>

      </div>
    `;

    this.cleanupEventMonthHeadings = fitEventMonthHeadings(container);
    // Navigation
    container.querySelector('.btn-events-year')?.addEventListener('click', () => {
      this.eventsYearPicker.open(this.eventsYear, 1, k);
    });
    container.querySelector('.btn-prev-events-year')?.addEventListener('click', () => {
      this.changeEventsYear(-1);
    });

    container.querySelector('.btn-next-events-year')?.addEventListener('click', () => {
      this.changeEventsYear(1);
    });

    // Search input
    const searchInput = container.querySelector('#events-search-input') as HTMLInputElement;
    searchInput?.addEventListener('input', () => {
      this.eventsSearchQuery = searchInput.value;
      this.renderEventsScreen(container, k, rawEvents);
    });

    // Filter chips
    container.querySelectorAll('[data-filter]').forEach(chip => {
      chip.addEventListener('click', () => {
        this.eventsFilter = parseInt((chip as HTMLElement).dataset.filter!, 10);
        this.render();
      });
    });

    // FAB Click: Add event
    container.querySelector('.btn-fab-add')?.addEventListener('click', () => {
      this.customEventModal.open(this.selectedDateStr, k);
    });

    // Event Row Click: Open EventDetailsDialog
    bindEventRows();
  }

  private bindEventDates(container: HTMLElement, khmer: boolean) {
    container.querySelectorAll<HTMLElement>('[data-open-date]').forEach(button => {
      button.addEventListener('click', () => {
        const date = button.dataset.openDate!;
        this.selectedDateStr = date;
        const events = EventRepository.forDate(date).filter(event =>
          (this.settings.showHolyDaysInEvents || event.kind !== 'HOLY_DAY') &&
          (this.settings.showObservances || event.kind !== 'OBSERVANCE'));
        if (this.activePage === 0) {
          [this.currentYear, this.currentMonth] = date.split('-').map(Number);
          this.render();
        }
        this.dateDetailsModal.open(date, events, khmer);
      });
    });
  }

  /* ==========================================================================
     PAGE 2: SETTINGS SCREEN
     ========================================================================== */
  private navigateSettings(page: SettingsPage | null) {
    const previous = this.settingsPage;
    if (page === previous) return;
    // Share the Back stack with dialogs so a picker always closes before its page.
    const history = initializeModalHistory();
    if (page) {
      this.settingsScrollTop = document.getElementById('screen-container')!.scrollTop;
      history?.show(this.settingsHistoryKey, () => this.navigateSettings(null));
    } else {
      history?.hide(this.settingsHistoryKey);
    }
    this.settingsPage = page;
    this.render();
    const container = document.getElementById('screen-container')!;
    if (!page) container.scrollTop = this.settingsScrollTop;
    const target = page ? '.settings-back' : `[data-settings-page="${previous}"]`;
    container.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }

  private renderSettingsScreen(container: HTMLElement) {
    this.cleanupSettings = renderSettings(container, this.settings, settings => {
      const scrollTop = container.scrollTop;
      const focused = document.activeElement?.id;
      const previousToday = todayInZone(this.settings.todayTimeZone);
      if (settings.todayTimeZone !== this.settings.todayTimeZone && this.selectedDateStr === previousToday) {
        this.selectedDateStr = todayInZone(settings.todayTimeZone);
        [this.currentYear, this.currentMonth] = this.selectedDateStr.split('-').map(Number);
      }
      this.settings = settings;
      this.todayRefresh?.reset();
      if (!settings.showHolyDaysInEvents && this.eventsFilter === 3) this.eventsFilter = 0;
      if (!settings.showObservances && this.eventsFilter === 2) this.eventsFilter = 0;
      Storage.saveSettings(settings);
      this.applySettings();
      this.render();
      document.getElementById('screen-container')!.scrollTop = scrollTop;
      if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    }, this.updater, this.settingsPage, page => this.navigateSettings(page));
  }

}

document.addEventListener('DOMContentLoaded', () => {
  new KhmerCalendarApp();
});
