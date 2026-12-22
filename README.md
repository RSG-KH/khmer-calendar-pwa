<div align="center">

<img src="public/icons/app-logo.png" alt="Khmer Calendar app icon" width="160" />

# Khmer Calendar (PWA)

[![Deploy to GitHub Pages](https://github.com/RSG-KH/khmer-calendar-pwa/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/RSG-KH/khmer-calendar-pwa/actions/workflows/deploy-pages.yml)
[![License: Apache-2.0](https://img.shields.io/github/license/RSG-KH/khmer-calendar-pwa?color=blue)](LICENSE)
[![PWA · offline-first](https://img.shields.io/badge/PWA-offline--first-5a0fc8)](https://rsg-kh.github.io/khmer-calendar-pwa/)
[![Engine 0.6.0](https://img.shields.io/badge/engine-khmer--calendar--engine%200.6.0-2b8a3e)](https://github.com/RSG-KH/khmer-calendar-engine)
[![Catalog 0.6.3](https://img.shields.io/badge/catalog-khmer--calendar--manager%200.6.3-0366d6)](https://github.com/RSG-KH/khmer-calendar-manager)

Khmer lunar dates, Buddhist holy days, Cambodian holidays and your personal events, in Khmer and English. Made for phones, tablets and desktops, with an interface inspired by iOS.

**Free · Ad-free · Zero tracking**

<a href="https://rsg-kh.github.io/khmer-calendar-pwa/">
  <img src=".github/assets/open-calendar.svg" alt="Open Khmer Calendar" width="292" height="56" />
</a>

<br>

Installation: [iPhone / iPad](#install-on-iphone-or-ipad) · [Mac](#install-on-mac) · [Android](#install-on-android) · [Windows](#install-on-windows) · [Linux](#install-on-linux)

</div>

---

## Install on iPhone or iPad

1. Open [Khmer Calendar](https://rsg-kh.github.io/khmer-calendar-pwa/) in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Enable **Open as Web App** if shown, then tap **Add**.
4. Open **Khmer Calendar** from your Home Screen.

## Install on Mac

Requires **macOS 14 or later**.

1. Open [Khmer Calendar](https://rsg-kh.github.io/khmer-calendar-pwa/) in **Safari**.
2. Choose **File → Add to Dock**, then click **Add**.
3. Open **Khmer Calendar** from your Dock.

Need help? See Apple's guides for [iPhone](https://support.apple.com/en-mide/guide/iphone/iphea86e5236/ios), [iPad](https://support.apple.com/en-euro/guide/ipad/ipad8f1f7a29/ipados) and [Mac](https://support.apple.com/en-us/104996).

## Install on Android

For Android phones and tablets:

1. Open [Khmer Calendar](https://rsg-kh.github.io/khmer-calendar-pwa/) in **Chrome**.
2. Tap **⋮ → Install and create shortcut → Install**, then confirm the installation.
3. Open **Khmer Calendar** from your Home Screen or app drawer.

See [Chrome's Android installation guide](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DAndroid) for help with the browser's install menu.

## Install on Windows

1. Open [Khmer Calendar](https://rsg-kh.github.io/khmer-calendar-pwa/) in **Microsoft Edge** or **Chrome**.
2. If the **Install app** icon appears in the address bar, click it and confirm **Install**. Otherwise, use the menu steps below.
3. Open **Khmer Calendar** from the Start menu or its app shortcut. You can pin it to your taskbar.

**If the install icon doesn't appear**, install through your browser's menu:

- [Microsoft Edge](https://support.microsoft.com/en-us/edge/install-manage-or-uninstall-apps-in-microsoft-edge): **⋯ → More tools → Apps → Install this site as an app**.
- [Chrome](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DDesktop): **⋮ → Cast, save, and share → Install page as app**.

## Install on Linux

1. Open [Khmer Calendar](https://rsg-kh.github.io/khmer-calendar-pwa/) in **Chrome**.
2. Choose **⋮ → Cast, save, and share → Install page as app**, then confirm **Install**. You can also use the install icon in the address bar when shown.
3. Open **Khmer Calendar** from your applications menu or Chrome's app list at `chrome://apps`.

See [Chrome's desktop installation guide](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DDesktop) for help managing the app and its shortcuts.

## Good to know

- Works offline after the first full online load in your browser or installed app.
- Browse years **1800–2200** with recurring observances and Buddhist holy days calculated on-device. Catalog **0.6.3** covers official public holidays for **2016–2027** and records 27 historical milestones spanning **1886–2026**.
- Commemorations show their anniversary count in both languages — ខួបលើកទី៤៧ in Khmer and **· 47th** with English ordinal suffixes.
- Tap an event, then **Learn more** to read its cultural summary offline. The app includes Khmer and English summaries for all 142 catalog events. **Ask AI** / **សួរ AI** opens a Google AI-mode search in the selected language.
- On April 13–16 and August 17–21, 2020, event details explain why Cambodia postponed Khmer New Year leave. The explanation appears in your selected language where the decree citation usually appears. On the April observances, **Learn more** and **Ask AI** cover the selected festival day. On the August holidays, **Learn more** explains offline why the days off moved and how people could still celebrate at home. **Ask AI** includes the selected date and asks about the postponed leave and its compensation.
- Your events and settings stay on this device. Clearing site data removes them. Before clearing data, export your personal events using **Settings → Import & Export** and verify that the file can be restored. Settings are saved separately on the device.
- New personal events start at **09:00** by default. Choose **All day** to save an event without a time. Single-day all-day imports keep their date without adding a time.
- For timed events, use the time zone menu in the editor to choose **Local** or **Cambodia**. New events use **Settings → Time zone → Today follows** by default. Switching zones keeps the date and clock time you entered. The calendar still displays events in the zone set in Settings.
- Editing opens the saved zone, even after travel. Older one-time events without a recorded zone open in the current display zone and keep their original instant unless you change the date, time or zone.
- Export personal events and notes to an iCalendar file (`.ics`). Large calendars use a ZIP containing several files. Import shows a preview, flags unsupported entries and skips duplicates. It never replaces existing events.
- If saved events are unreadable or would share an ID in the backup, export stops and leaves your data unchanged. Keep your site data until you have a verified backup.
- The PWA and Khmer Calendar for Android **0.17.1 or later** restore all-day events on their original dates. For readers that require a time, the PWA exports a **09:00** start for one-off events and **09:00 UTC** for repeats. Android 0.17.0 and other calendars may show a timed appointment, move a repeat to the previous day in some time zones, or send a reminder.
- When restoring a Khmer Calendar backup, one-time appointments keep the original instant. Repeats keep their local time and include the scheduled end date. If time-zone rules differ, check the import preview. When a clock change shifts the first occurrence, the preview shows both the first appointment and the usual time.
- On iPhone and iPad, check Files after requesting a download. If a preview opens, choose **Share → Save to Files**.
- Open a personal event to share it, including its notes. For repeats, choose one occurrence or the whole series. If the browser cannot share files directly, download the file and share it yourself.
- Personal events can repeat every X days, weekly, monthly or yearly, with a required end date and a preview. Choose how to handle missing month-end or leap-day dates; editing or deleting applies to the whole series.
- Personal event times display both your device's local time zone and Cambodia time (UTC+7) in event details when local time differs from Cambodia time, including date shifts across midnight. Lists show time before the title and the active time zone below it. Holidays display as “Observance · Holiday” / “ពិធី និងទិវា · ថ្ងៃឈប់សម្រាក”.
- Event lists use a continuous timeline with a centered date column: tap the date for date details or an event for event details. Today has an accent dot, including between surrounding dates when the current filter has no event today. Holiday dates retain holiday coloring; other date numbers use normal text color.
- Event and repeat-end date pickers follow the app language, with distinct Khmer weekdays and Latin numeric entry. Date taps stay drafts until **OK**. Saving an event from Calendar keeps you on Calendar.
- Events filters show totals for the selected year and search, respecting visibility settings. The Observances filter includes holidays. Short month names center over the date column; longer names keep their left alignment.
- To update, tap **Check for update** in Settings. Available updates download and reload automatically; saved events and settings are kept.
- Swipe left or right on the calendar to change months, or on Events to change years.
- Tap the month to choose a month and year, then **Go**. **This year** changes the draft year and keeps your chosen month.
- In the calendar header, **Today** returns to today's date and month, scrolls back to the top, and reflects selection status dynamically (neutral text when today is selected, and accent highlight when viewing other dates). In the grid, Today retains a translucent accent tint and normal text/marker colors; the selected date has an outline.
- The calendar month card includes an adaptive legend for holidays, Buddhist holy days, observances, and personal events.
- Buddhist holy-day event rows show a bud or blossom lotus for the lunar phase, preserving the petal colors. Personal event rows show a teal star. These backgrounds adapt to the light or dark theme, and event lists use the same rounded corners as the month card.
- Calendar width stays steady when switching between four-, five- and six-row months. On tablets and desktops in landscape, monthly events fill the remaining space up to twice the calendar width, with gaps at the sides.
- Settings includes background tint, Light/Dark choices, 80%–150% app font size, longer weekday names (on by default, preserving saved choices), weekday colors, a global observances switch, and Western zodiac and Four Pillars controls. Khmer lunar grid labels shorten uniformly when space is tight.
- Date details show the Western Big 3 (Sun, Moon and Rising sign) and Four Pillars year, month, day and hour signs with clash animals. When either table is on, the popup starts with the current time from **Today follows** when its date is Today in that zone; the Rising place never auto-shifts the visible clock. Supported past and future dates start at the saved 24-hour default time (initially 12:00), which can be changed for the open date through the header button. You can edit that time. Big 3 uses the date shown in the popup title and its displayed time, resolved in the chosen place's time zone with that place's coordinates. Each table can be turned off independently; Four Pillars solar year and month signs cover 1900–2100, while day and hour signs cover 1800–2200.
- Tap anywhere on either table, including its headings, to open **Zodiac · Big 3** or **Four Pillars (四柱)**. Keyboard users can focus the table and press Enter or Space. The popup keeps the same values and emoji preference, with a Sun-sign or Year-animal background. Big 3 adds three compact sign, element and planet rows from the bundled zodiac catalog. **Ask AI** formats the query with the selected date and time, followed by the displayed signs and pillars without exposing place names or coordinates (Big 3 keeps a static unspecified location note). **Close** returns to the unchanged date details; horizontal table scrolling remains available on narrow screens.
- In date details, choose a place for Rising sign from an offline administrative catalog. Cambodia uses province/capital → district/municipality/khan → commune/sangkat with Khmer and English names; all 1,663 communes/sangkats now have reference coordinates, including 432 newly filled points. Other countries use GeoNames ADM1 → ADM2 → ADM3 points, with selection possible at any available level. The last two levels share one search field: results show `ADM 2 · ADM 3`, and its suggestions open without typing. The catalog includes 201,002 GeoNames administrative divisions in 227 countries plus 1,898 Cambodian divisions, and is about 4.7 MB compressed. Saved place chips and older GeoNames city selections remain usable. For a more precise birthplace, use **Custom location** to enter latitude, longitude and an IANA time zone. The selected time zone alone never supplies a birth location.
- Buddhist Holy Day and Shaving Day markers appear directly below the full lunar date, above the divider and astrology tables in date details. Buddhist holy-day event popups retain the title and explanation without repeating the category heading in the body.
- **Settings → Astrology & Zodiac** has separate **Western Zodiac** and **Four Pillars (四柱)** switches. Each starts on for new users. An upgrade keeps the features you had visible. **Set time for past and future** opens a time-only picker, and **Set location for rising sign** opens a location-only picker; its initial place is Sangkat Voat Phnum in Khan Doun Penh, Phnom Penh Capital, Cambodia. With Big 3 enabled, the date-details header button shows the selected country's flag and opens **Time and location**; a custom place without a known country shows a location marker. With Big 3 off and Four Pillars on, the button keeps the clock emoji and opens a compact **Select time** popup. Date-details changes do not change the Settings defaults. In the combined popup, use **Custom location** to enter coordinates and search for a time zone, or tap a saved custom-location chip to fill its fields. Tap a chip's × to delete it immediately. **Pick location** returns to the searchable catalog. **Cancel** discards draft time and location changes; **Save** applies them together.
- The Settings Rising-sign location name follows the current app language for Cambodian catalog places, including older saved selections and the initial location. Custom location names stay as entered.
- Deleting a saved-location chip removes that shortcut without clearing the current location inputs or edits, in both the Settings and date-details pickers.
- Scheduled reminders are not available in PWA mode.

You can also use the calendar directly in your browser without installing it.

## About the project

This is the web version of [Khmer Calendar for Android](https://github.com/RSG-KH/khmer-calendar). Both apps use [Khmer Calendar Engine](https://github.com/RSG-KH/khmer-calendar-engine) for calendar calculations. Calendar algorithms, source references and validation are documented in the [engine project](https://github.com/RSG-KH/khmer-calendar-engine#verification-and-accuracy).

For setup, testing and hosting, see [DEVELOPMENT.md](DEVELOPMENT.md). Dependency and event catalog updates are covered in the [engine integration guide](docs/shared-engine.md). The calendar grid, summary, Western Big 3 and Four Pillars tables, and touch-feedback choices have a [maintainer-certified PWA UI contract](docs/maintainer-certified-calendar-ui.md) for maintenance reviews and future Android syncs.

## License

[Apache-2.0](LICENSE), with [calendar attribution](public/NOTICE.txt), the engine's [license](public/engine-LICENSE.txt) and [upstream notices](public/engine-NOTICE.txt), and the font's [SIL Open Font License](public/fonts/OFL.txt). Also available offline in **Settings → Calendar sources & licenses**.
