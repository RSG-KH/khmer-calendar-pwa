import { AppSettings, FontScale } from '../data/Storage';
import { L } from '../data/i18n';
import { TodayTimeZone, localOffsetLabel } from '../domain/DateTime';
import { settingsPicker, setupSettingsPickers } from './SettingsPicker';
import { showCalendarSources } from './Sources';
import { appVersion as version } from '../../package.json';
import { AppUpdater, AppUpdateState } from './AppUpdater';
import { fontScaleOptions } from './Platform';
import { effectiveTheme } from './Appearance';
import { TimeAndLocationModal } from './BirthplacePicker';
import { escapeHtml } from './html';
import { cambodiaDivisions } from '../data/CambodiaDivisions';
import { Icons } from './Icons';
import { renderTransfer } from './PersonalEventTransfer';

const sections = {
  calendar: { label: 'ui.calendar.ee8bd9', icon: Icons.calendar },
  astrology: { label: 'ui.astrology_zodiac', icon: Icons.astrology },
  transfer: { label: 'personal_transfer.title', icon: Icons.transfer }
};
export type SettingsPage = keyof typeof sections;

export function renderSettings(container: HTMLElement, settings: AppSettings, onChange: (settings: AppSettings) => void,
  updater: AppUpdater, page: SettingsPage | null, onNavigate: (page: SettingsPage | null) => void) {
  const k = settings.language === 'km';
  const text = (key: string) => L.text(key, k);
  const update = (patch: Partial<AppSettings>) => onChange({ ...settings, ...patch });
  if (page) {
    container.innerHTML = `
      <div class="settings-container settings-page">
        <header class="settings-header">
          <button type="button" class="settings-back" aria-label="${text('ui.back')}">${Icons.chevronLeft}</button>
          <h1>${text(sections[page].label)}</h1>
        </header>
        <div class="settings-content"></div>
      </div>`;
    container.querySelector('.settings-back')!.addEventListener('click', () => onNavigate(null));
    const content = container.querySelector<HTMLElement>('.settings-content')!;
    if (page === 'transfer') return renderTransfer(content, settings);
    content.innerHTML = page === 'calendar' ? calendarSettings(settings) : astrologySettings(settings);
    bindToggles(content, update);
    return page === 'astrology' ? bindAstrology(content, settings, update) : undefined;
  }

  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  const currentTheme = effectiveTheme(settings.theme, systemTheme.matches);
  const fontScales: FontScale[] = fontScaleOptions();
  // Show a stored value verbatim even if it falls outside the known options.
  if (!fontScales.includes(settings.fontScale)) fontScales.push(settings.fontScale);
  const installUrl = 'https://rsg-kh.github.io/khmer-calendar-pwa/';
  const installLink = `<a class="about-install-link" href="${installUrl}" target="_blank" rel="noopener noreferrer">${text('app.name')}</a>`;
  const toggle = settingSwitch(settings);
  container.innerHTML = `
    <div class="settings-container">
      <h2 class="section-label">${text('ui.appearance.23e609')}</h2>
      <section class="settings-card">
        <div class="settings-row">
          <span class="settings-text-col"><span class="settings-title">${text('ui.language.b03320')}</span><span class="settings-subtitle">${text('ui.language_subtitle')}</span></span>
          <div class="choice-pill-group" role="group" aria-label="${text('ui.language.b03320')}">
            <button class="choice-pill ${k ? 'active' : ''}" data-lang="km" aria-pressed="${k}">${text('language.khmer')}</button>
            <button class="choice-pill ${!k ? 'active' : ''}" data-lang="en" aria-pressed="${!k}">${text('language.english')}</button>
          </div>
        </div>
        <div class="settings-row">
          <span class="settings-text-col"><label class="settings-title" id="font-scale-label" for="font-scale">${k ? 'ទំហំអក្សរ' : 'Font size'}</label><span class="settings-subtitle">${text('ui.font_size_subtitle')}</span></span>
          ${settingsPicker('font-scale', String(settings.fontScale), fontScales.map(scale => [String(scale), `${Math.round(scale * 100)}%`]))}
        </div>
        <div class="settings-row">
          <span class="settings-text-col"><span class="settings-title">${text('ui.theme.99ca72')}</span><span class="settings-subtitle">${text('ui.theme_subtitle')}</span></span>
          <div class="choice-pill-group" role="group" aria-label="${text('ui.theme.99ca72')}">
            ${[['light', 'ui.light.aa790e'], ['dark', 'ui.dark.4ae267']].map(([theme, label]) => `<button class="choice-pill ${theme === currentTheme ? 'active' : ''}" data-theme-choice="${theme}" aria-pressed="${theme === currentTheme}">${text(label)}</button>`).join('')}
          </div>
        </div>
        <div class="settings-row">
          <span class="settings-text-col"><span class="settings-title">${text('ui.accent_color.97e2af')}</span><span class="settings-subtitle">${text('ui.accent_color_subtitle')}</span></span>
          <div class="accent-circles-row" role="group" aria-label="${text('ui.accent_color.97e2af')}">
            ${[['blue', 'ui.blue.cf6f1f'], ['lavender', 'ui.lavender.b7c95a'], ['rose', 'ui.rose.ea1e14'], ['amber', 'ui.amber.195385'], ['lime', 'ui.lime.46ea65']].map(([accent, key]) => `<button class="accent-btn ${settings.accent === accent ? 'active' : ''}" data-accent="${accent}" style="--swatch: var(--accent-${accent}-light)" aria-label="${text(key)}" aria-pressed="${settings.accent === accent}"></button>`).join('')}
          </div>
        </div>
        ${toggle('backgroundAccent', 'ui.background_accent', 'ui.background_accent_subtitle')}
        ${toggle('headerBackground', 'ui.header_background', 'ui.header_background_subtitle')}
      </section>
      <h2 class="section-label">${k ? 'តំបន់ម៉ោង' : 'Time zone'}</h2>
      <section class="settings-card">
        <div class="settings-row">
          <span class="settings-text-col"><label class="settings-title" id="today-zone-label" for="today-zone">${text('ui.today_follows.b52168')}</label><span class="settings-subtitle">${k ? 'កាលបរិច្ឆេទ និងពេលវេលាព្រឹត្តិការណ៍' : 'Dates and event times'}</span></span>
          ${settingsPicker('today-zone', settings.todayTimeZone, [['local', `${text('ui.local_time.541b44')} (${localOffsetLabel()})`], ['cambodia', text('ui.cambodia_time_utc_7.6b9f2d')]])}
        </div>
      </section>
      <h2 class="section-label">${text('ui.other_settings')}</h2>
      <section class="settings-card settings-menu">
        ${Object.entries(sections).map(([id, section]) => `
          <button type="button" class="settings-row" data-settings-page="${id}">
            <span class="settings-menu-icon" aria-hidden="true">${section.icon}</span>
            <span class="settings-title">${text(section.label)}</span>
            <span class="settings-chevron" aria-hidden="true">${Icons.chevronRight}</span>
          </button>`).join('')}
      </section>
      <h2 class="section-label">${text('ui.for_everyone.b68901')}</h2>
      <section class="settings-card about-card">
        <h3 class="settings-title">${text('ui.free_ad_free_yours.885c91')}</h3>
        <p class="settings-subtitle">${k ? 'មិនត្រូវការគណនី មិនប្រមូលទិន្នន័យ មានតែប្រតិទិន និងថ្ងៃសំខាន់ៗរបស់អ្នក។ អាចប្រើបានដោយមិនបាច់មានអ៊ីនធឺណិត បន្ទាប់ពីផ្ទុកទិន្នន័យពេញលេញលើកដំបូង។' : 'No account, no data collection, just your calendar and the dates that matter. Works offline after the first full online load.'}</p>
        <p class="settings-subtitle">${k ? `ដើម្បីដំឡើង សូមបើក ${installLink} ក្នុង Safari រួចជ្រើសរើស “Add to Home Screen” (iOS/iPadOS) ឬ “Add to Dock” (macOS 14+) ហើយជាចុងក្រោយ បើកកម្មវិធី ${text('app.name')} ពី Home Screen ឬ Dock។` : `To install, open ${installLink} in Safari and choose “Add to Home Screen” (iOS/iPadOS) or “Add to Dock” (macOS 14+), and finally, open ${text('app.name')} from the Home Screen or Dock.`}</p>
        <button class="about-sources">${text('ui.calendar_sources_licenses.c2bdb3')}</button>
        <div class="about-credits settings-subtitle">
          <p>RSG-KH · ${text('app.name')} (PWA)<br>${L.text('about.version', k, { version })}</p>
          <div class="about-repo-links">
            <a href="https://github.com/RSG-KH/khmer-calendar-pwa" target="_blank" rel="noopener noreferrer">PWA · RSG-KH/khmer-calendar-pwa</a>
            <a href="https://github.com/RSG-KH/khmer-calendar" target="_blank" rel="noopener noreferrer">Android · RSG-KH/khmer-calendar</a>
          </div>
        </div>
        <div class="app-update-controls">
          <button type="button" class="about-update" aria-live="polite"></button>
          <p class="app-update-status settings-subtitle" role="status"></p>
        </div>
      </section>
    </div>`;

  bindToggles(container, update);
  container.querySelectorAll<HTMLButtonElement>('[data-settings-page]').forEach(button => {
    button.addEventListener('click', () => onNavigate(button.dataset.settingsPage as SettingsPage));
  });
  const updateButton = container.querySelector<HTMLButtonElement>('.about-update')!;
  const updateStatus = container.querySelector<HTMLElement>('.app-update-status')!;
  const messages: Record<AppUpdateState, string> = {
    idle: '',
    checking: k ? 'កំពុងពិនិត្យរកកំណែថ្មី…' : 'Checking for updates…',
    downloading: k ? 'កំពុងទាញយកកំណែថ្មី…' : 'Downloading the latest version…',
    current: '',
    updated: '',
    offline: k ? 'សូមភ្ជាប់អ៊ីនធឺណិតដើម្បីពិនិត្យរកកំណែថ្មី។' : 'Connect to the internet to check for updates.',
    error: k ? 'មិនអាចធ្វើបច្ចុប្បន្នភាពបានទេ។ សូមព្យាយាមម្ដងទៀត។' : 'Could not update the app. Please try again.',
    updating: k ? 'កំពុងធ្វើបច្ចុប្បន្នភាព និងបើកកម្មវិធីឡើងវិញ…' : 'Updating and reloading…',
    unavailable: k ? 'មិនអាចពិនិត្យរកកំណែថ្មីក្នុងការមើលសាកល្បង ឬកម្មវិធីរុករកនេះបានទេ។' : 'Update checks are unavailable in this preview or browser.'
  };
  const unsubscribeUpdate = updater.subscribe(state => {
    updateButton.textContent = state === 'updated' ? (k ? 'បានដំឡើងកំណែថ្មីហើយ' : 'Updated')
      : state === 'current' ? (k ? 'គ្មានកំណែថ្មីទេ' : 'No update available')
      : k ? 'ពិនិត្យរកកំណែថ្មី' : 'Check for update';
    updateButton.disabled = ['checking', 'downloading', 'updating', 'updated', 'current', 'unavailable'].includes(state);
    updateButton.setAttribute('aria-busy', String(['checking', 'downloading', 'updating'].includes(state)));
    updateStatus.textContent = messages[state];
    updateStatus.hidden = !messages[state];
  });
  updateButton.addEventListener('click', () => { void updater.check(); });
  container.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach(button => button.addEventListener('click', () => update({ language: button.dataset.lang as AppSettings['language'] })));
  container.querySelectorAll<HTMLButtonElement>('[data-accent]').forEach(button => button.addEventListener('click', () => update({ accent: button.dataset.accent as AppSettings['accent'] })));
  container.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(button => button.addEventListener('click', () => update({ theme: button.dataset.themeChoice as AppSettings['theme'] })));
  const updateThemeChoices = () => {
    const selected = effectiveTheme(settings.theme, systemTheme.matches);
    container.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(button => {
      const active = button.dataset.themeChoice === selected;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  };
  systemTheme.addEventListener('change', updateThemeChoices);
  let closeSources: (() => void) | undefined;
  container.querySelector('.about-sources')!.addEventListener('click', () => {
    closeSources?.();
    closeSources = showCalendarSources(k);
  });
  const cleanupPickers = setupSettingsPickers(container, (id, value) => {
    if (id === 'font-scale') update({ fontScale: Number(value) as FontScale });
    if (id === 'today-zone') update({ todayTimeZone: value as TodayTimeZone });
  });
  return () => {
    unsubscribeUpdate(); cleanupPickers(); closeSources?.();
    systemTheme.removeEventListener('change', updateThemeChoices);
  };
}

type SwitchSetting = { [K in keyof AppSettings]: AppSettings[K] extends boolean ? K : never }[keyof AppSettings];

function settingSwitch(settings: AppSettings) {
  const text = (key: string) => L.text(key, settings.language === 'km');
  return (key: SwitchSetting, title: string, subtitle: string, description?: string) => `
    <label class="settings-row" for="setting-${key}">
      <span class="settings-text-col"><span class="settings-title">${text(title)}</span><span class="settings-subtitle">${text(subtitle)}</span></span>
      <input class="settings-switch" type="checkbox" role="switch" id="setting-${key}" data-setting="${key}"${description ? ` aria-label="${text(description)}"` : ''} ${settings[key] ? 'checked' : ''} />
    </label>`;
}

function bindToggles(container: HTMLElement, update: (patch: Partial<AppSettings>) => void) {
  container.querySelectorAll<HTMLInputElement>('[data-setting]').forEach(input => input.addEventListener('change', () => update({ [input.dataset.setting!]: input.checked })));
}

function calendarSettings(settings: AppSettings) {
  const toggle = settingSwitch(settings);
  const text = (key: string) => L.text(key, settings.language === 'km');
  return `
    <h2 class="section-label">${text('ui.calendar_general')}</h2>
    <section class="settings-card">
      ${toggle('showCopyButtons', 'ui.show_copy_buttons', 'ui.show_copy_buttons_subtitle')}
      ${toggle('showObservances', 'ui.show_observances', 'ui.show_observances_subtitle')}
      ${toggle('showLunar', 'ui.lunar_dates_in_calendar.4dffed', 'ui.koeut_and_roach_under_each_date.f23bd7')}
    </section>
    <h2 class="section-label">${text('ui.calendar_weekdays')}</h2>
    <section class="settings-card">
      ${toggle('showLongerWeekdayNames', 'ui.show_longer_weekday_names', 'ui.show_longer_weekday_names_subtitle')}
      ${toggle('highlightWeekdayNames', 'ui.highlight_weekday_names', 'ui.highlight_weekday_names_subtitle')}
      ${toggle('highlightSunday', 'ui.highlight_sunday_column.549462', 'ui.show_sundays_in_red_like_holidays.245681')}
      ${toggle('mondayFirst', 'ui.start_week_on_monday.5578c3', 'ui.sunday_when_turned_off.e40816')}
    </section>
    <h2 class="section-label">${text('ui.buddhist_observances')}</h2>
    <section class="settings-card">
      ${toggle('holyDayMarkers', 'ui.buddhist_holy_days_in_calendar.d1e9b6', 'ui.show_lotus_markers_and_holy_days.c9d0bc', 'ui.buddhist_calendar_toggle_description')}
      ${toggle('showHolyDaysInEvents', 'ui.buddhist_holy_days_in_events.53e502', 'ui.show_in_the_events_list_and_filters.425758', 'ui.buddhist_events_toggle_description')}
    </section>`;
}

function astrologySettings(settings: AppSettings) {
  const toggle = settingSwitch(settings);
  const text = (key: string) => L.text(key, settings.language === 'km');
  return `
    <h2 class="section-label">${text('ui.western_zodiac_title')}</h2>
    <section class="settings-card">
      ${toggle('showWesternZodiac', 'ui.enable', 'ui.show_western_zodiac_subtitle', 'ui.western_zodiac_title')}
      ${settings.showWesternZodiac ? `
        ${toggle('useEmojiForWesternZodiac', 'ui.western_emoji_toggle', 'ui.western_emoji_subtitle', 'ui.western_emoji_toggle_description')}
        <div class="settings-row">
          <span class="settings-text-col"><span class="settings-title" id="rising-place-label">${text('ui.location_for_rising_sign')}</span><span class="settings-subtitle">${text('ui.location_for_rising_sign_subtitle')}</span></span>
          <button type="button" class="settings-dialog-button" id="rising-place" aria-labelledby="rising-place-label rising-place-value"><span id="rising-place-value">${escapeHtml(settings.risingPlace.label)}</span></button>
        </div>` : ''}
    </section>
    <h2 class="section-label">${text('ui.chinese_ganzhi_title')}</h2>
    <section class="settings-card">
      ${toggle('showGanzhi', 'ui.enable', 'ui.show_chinese_ganzhi_subtitle', 'ui.chinese_ganzhi_title')}
      ${settings.showGanzhi ? toggle('useEmojiForGanzhiAnimals', 'ui.ganzhi_emoji_toggle', 'ui.ganzhi_emoji_subtitle', 'ui.ganzhi_emoji_toggle_description') : ''}
    </section>
    ${settings.showWesternZodiac || settings.showGanzhi ? `
      <h2 class="section-label">${text('ui.shared_settings')}</h2>
      <section class="settings-card">
        <div class="settings-row">
          <span class="settings-text-col"><span class="settings-title" id="past-future-time-label">${text('ui.set_time_for_past_future')}</span><span class="settings-subtitle">${text('ui.set_time_for_past_future_subtitle')}</span></span>
          <button type="button" class="settings-dialog-button" id="past-future-time" aria-labelledby="past-future-time-label past-future-time-value"><span id="past-future-time-value">${escapeHtml(settings.pastFutureTime)}</span></button>
        </div>
      </section>` : ''}`;
}

function bindAstrology(container: HTMLElement, settings: AppSettings, update: (patch: Partial<AppSettings>) => void) {
  const k = settings.language === 'km';
  // Saved names may be in a different language; resolve the display name by ID.
  let risingPlaceValue = container.querySelector<HTMLElement>('#rising-place-value');
  const place = settings.risingPlace;
  if (risingPlaceValue && place.source === 'CambodiaDivisions' && place.countryCode === 'KH') {
    void cambodiaDivisions().then(document => {
      const division = document.divisions.find(item => item.id === place.divisionId);
      if (risingPlaceValue && division) {
        risingPlaceValue.textContent = (k ? division.nameKm : division.nameEn) || division.nameEn || place.label;
      }
    }).catch(() => { /* Keep the saved name when the catalog is unavailable. */ });
  }

  let astrologyDialog: TimeAndLocationModal | undefined;
  container.querySelector('#past-future-time')?.addEventListener('click', () => {
    const onSelect = (time: string | null) => { if (time) update({ pastFutureTime: time }); };
    astrologyDialog ??= new TimeAndLocationModal(onSelect);
    astrologyDialog.setOnSelect(onSelect);
    void astrologyDialog.open(settings.pastFutureTime, settings.risingPlace, k, settings.todayTimeZone, 'time');
  });
  container.querySelector('#rising-place')?.addEventListener('click', () => {
    const onSelect = (_time: string | null, place: AppSettings['risingPlace'] | null) => {
      if (place) update({ risingPlace: place });
    };
    astrologyDialog ??= new TimeAndLocationModal(onSelect);
    astrologyDialog.setOnSelect(onSelect);
    void astrologyDialog.open(null, settings.risingPlace, k, settings.todayTimeZone, 'location');
  });
  return () => {
    risingPlaceValue = null;
    astrologyDialog?.dispose();
  };
}
