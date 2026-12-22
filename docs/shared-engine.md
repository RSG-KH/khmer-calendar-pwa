# Shared engine integration

The PWA bundles `khmer-calendar-engine` **0.6.0** from its [versioned release](https://github.com/RSG-KH/khmer-calendar-engine/releases/tag/v0.6.0). npm's lockfile records the exact release URL and integrity. Builds need Node/npm only; neither a sibling Android checkout nor Kotlin/Java is required. There are no runtime CDN requests.

## Calculation ownership

The engine's [API contract](https://github.com/RSG-KH/khmer-calendar-engine/blob/v0.6.0/docs/api.md) defines calculation behavior. Its [reference evidence](https://github.com/RSG-KH/khmer-calendar-engine/blob/v0.6.0/docs/references.md) documents calculation sources and validation. This guide covers how the PWA consumes that engine.

One `calendarEngine` instance supplies lunar dates, Buddhist Era, animal year, Sak, New Year and recurrence dates for Gregorian years 1800–2200. Engine 0.6.0 also supplies Ganzhi day and hour pillars throughout that range, solar year and month pillars for 1900–2100, and `calculateHoroscope` for the Western Big 3. The PWA retains civil-date validation, local/Cambodia time zones, Western zodiac labels, translations, event titles, anniversaries and personal event storage. The Ganzhi and Western calculations run independently when the master astrology switch and their respective display settings are enabled.

`WesternZodiac.ts` resolves the selected civil date and time in the chosen place's IANA zone and passes its coordinates to `calculateHoroscope`. The offline Big 3 picker now uses administrative points: Cambodia province/capital → district/municipality/khan → commune/sangkat from `cambodia_app_database_with_coordinates` release `2026-09-27.2`, supplemented by `missing_coordinates_filled_bundle`, and GeoNames ADM1 → ADM2 → ADM3 for other countries. The compact catalog has 1,898 Cambodian divisions (all with coordinates, including 445 supplemental points) and 201,002 GeoNames divisions in 227 other countries. Country shards plus Cambodia occupy about 4.7 MB compressed, compared with 17.8 MB for the previous populated-place catalog. Saved choices retain their source ID, coordinates, time zone and dataset hash, so existing GeoNames city selections continue to work after the catalog change. `public/birthplaces/provenance.json` records the source fingerprints and coverage; `public/birthplaces/ATTRIBUTION.txt` records the source attribution and rights notes.

The picker has a Country field, an ADM1 field, and one combined `ADM 2 · ADM 3` field. Its suggestions show each ADM3 beside its ADM2 parent and appear on focus even before typing; users can search by either name. The combined field also lists selectable ADM2 points outside Cambodia. In Cambodia, the lowest selectable level is commune/sangkat. All 1,663 communes/sangkats have a coordinate pair after the 432 missing level-three points were filled; 13 missing level-two points were filled as well. Six supplemental points have low confidence and are labeled as approximate in suggestions. Outside Cambodia, GeoNames ADM1, ADM2 and ADM3 records with valid source points can be selected at whichever level is available. In this source snapshot, 1,836 administrative records lack a time zone and cannot be selected for Big 3; the picker identifies them and prompts for a custom location. All 252 country/territory labels remain listed; 24 have no ADM1–ADM3 records in the source and prompt for a custom location. Manual latitude, longitude and IANA time zone entry remains available for precise birth locations and uncovered areas. These administrative points are approximate references, not verified birth addresses; many supplemental points are centroids of 2018 boundaries, which may not reflect later changes.

To refresh Cambodia, run `node scripts/import-cambodia-divisions.mjs <path-to-runtime/divisions.min.json> <path-to-missing_coordinates_filled.json>` with the reviewed source and fill bundles. The importer requires an exact ID and identity-field match for every missing point, then updates the Cambodia asset and provenance fingerprints. To refresh other countries, run `py -3 scripts/build-geonames-divisions.py <path-to-allCountries.zip>` with a saved official GeoNames gazetteer ZIP. That builder filters only feature codes `ADM1`, `ADM2` and `ADM3`, writes one compressed shard per country, and records the source SHA-256. Keep `scripts/geonames-country-names.json` as the stable country-name seed. Review the generated coverage and parent-link tests before distributing an updated catalog.

Without a chosen place or manual coordinates, Rising is unavailable. The PWA does not derive a birth location from the selected time zone or the device's zone name. Sun and Moon remain available because their positions do not depend on birthplace. The engine's combined horoscope API requires coordinate arguments for those positions, but its Ascendant result is discarded unless an explicit birthplace is present. A nonexistent local time during a daylight-saving transition has no Rising sign; Sun and Moon fall back to noon. A place in the catalog is a reference point, not an exact birth address; the browser's IANA rules supply historical offsets and may vary by device version.

Engine and Android updates do not replace the [maintainer-certified PWA calendar UI contract](maintainer-certified-calendar-ui.md), which records approved month-grid, summary-card, Western Big 3 and Ganzhi-table presentation choices.

The clickable tables open `AstrologyDetails.ts` popups using the parent's existing calculated columns and rendered table, so opening a popup performs no additional horoscope or pillar calculation. Big 3 sign, element and planet details come from the PWA's `Zodiac.ts` catalog. The popup watermarks use the calculated Sun sign or solar Year animal; an unavailable value produces no watermark. `AskAi.ts` opens a user-initiated Google AI-mode search; the astrology query includes the date and time with available signs/pillars and clash animals, with a static `(unspecified location)` note for Big 3 without exposing place names or coordinates.

Built-in events come from the Schema v4 catalog `src/data/khmer-calendar-data-0.6.1.json`. The repository evaluates its rules on-device. Calendar cells and date details call the engine for lunar dates throughout **1800–2200**. Personal repeats use the app's `EventRepeat.ts` and their saved end date. On the Moha Sangkran arrival date, the title and header show the traditional arrival time from `newYearArrivals` or the engine's labeled estimate. The catalog contains 19 evidenced arrival times.

`RecurringEvents.ts` supplies the event ID and rule defaults when it reads the catalog. `CatalogEvaluator` in `EventRepository.ts` compiles the rules once. For each Gregorian year, it checks the surrounding two years on either side and any other anchor year whose override moves an occurrence into the requested year.

## Event precedence and provenance

`EventRepository.getYearEvents` combines recorded dates, recurrences, holiday designations and Buddhist holy days. Personal events are added when the displayed range is assembled.

| Data | Coverage | Behavior |
| --- | --- | --- |
| Recorded catalog dates (`dates[]`) | 1886–2026 | 27 historical milestones with basis `recorded`. |
| Engine-evaluated recurrences (115 rules) | 1800–2200, within each rule's year range | Historical recurrences start on or after `originalDate`. When dates for one event overlap, a source-backed correction takes precedence over a recorded date, and a recorded date takes precedence over a calculation. |
| Official holiday calendars (`holidayCalendars`) | 2016–2027 | An active designation updates the matching occurrence or adds a holiday on its own date. The catalog contains 286 active designations on 281 distinct dates. Four cancelled designations preserve the April 2020 leave history. The four cultural observances still appear in April, and five compensatory holidays appear on August 17–21. |
| Buddhist holy days | 1800–2200 | Lunar dates determine the holy days. Each has an ID of the form `sil:YYYY-MM-DD` and basis `khmer_lunar`. |
| Personal events | User-selected dates | Each keeps its saved ID, instant and `custom` basis. |

Anniversary counts resolve from catalog `{anniversary}` placeholders (English ordinals, Khmer numerals). Events keep their `anniversaryBase` origin year for event details. Learn more reads one cultural summary per event from the bundled format v2 knowledge companion. Linked holidays look up the cultural event by `eventId`. The optional `holidayEntries` array supplies a shared bilingual Learn More article for the five August 2020 compensatory holidays.

During year evaluation, the PWA resolves a holiday row's `noteId` against the catalog's `holidayNotes` dictionary. A public note contains `km`, `en` and an optional bilingual `question`. String notes are editorial. Four April 2020 cancellations and five independent August holidays reference the same public note, `khmer_new_year_leave_2020`. Each cancellation matches the observance by its actual date and `eventId`. April 14 and 15 both correspond to `khmer_new_year_2`. Each August holiday uses its own row ID and date.

All nine event-detail popups show the note's Khmer or English paragraph once in the source row. It explains the postponement under Sub-Decree No. 50 and the compensation under Sub-Decree No. 101. The April occurrences retain their observance labels, cultural summaries and usual Ask AI queries. April 13 also retains its 8:48 PM official arrival time. For each August holiday, Ask AI uses the full date shown in event details followed by the note's `question.km` or `question.en`. An independent holiday without an authored question uses its localized title for the search.

A holiday inherits its annual calendar's sources unless it supplies its own. The four April cancellations retain references to the original 2020 holiday calendar (No. 112) and the compensation decree (No. 101). The five August holidays cite No. 101. Without a public note, active holidays show their localized government citation, and matched cancellations show a cancellation message with the available citation. The 2018 National Day of Remembrance cites No. 19 and 2024 Peace Day cites No. 01. The catalog includes 72 sources, including 29 government records.

PWA **0.16.0.0** bundles the catalog and knowledge companion from Khmer Calendar Manager **0.6.1**, workspace revision **40** (`497c7de`), for offline use. Across 1800–2200, all 30,605 catalog occurrences matched Manager's preview on date, event identity, Khmer and English titles, holiday status, date basis and source IDs. These comprise 30,319 observances and 286 holidays. The shared note matched on exactly nine dates. The PWA also generated 19,839 Buddhist holy days from the engine, for a total of 50,444 displayed occurrences.

PWA 0.17.1 keeps the catalog from `497c7de` and uses the corrected Manager 0.6.1 knowledge file from `ee43436`, including the Khmer spelling of `បាញ់ចានឿក` in the Winter Solstice Festival summary.

| Bundled file | Records | UTF-8 bytes | SHA-256 |
| --- | ---: | ---: | --- |
| `src/data/khmer-calendar-data-0.6.1.json` | 142 events, 2 shared holiday notes | 135,353 | `60fb4e956dc5d574daae4271205b355de523607e12a27b22224c726efee550ee` |
| `src/data/event-knowledge.json` | 142 event entries + 1 holiday article | 117,041 | `e18a22b51312835790e3a6f628f1b6bfc2afd85bd8bb767f9749cdc664d1bbe3` |

## Updating the event catalog

There is no generator script. To adopt a new dataset release:

1. Replace `src/data/khmer-calendar-data-<version>.json` with the new release (keep the versioned file name) and update the import in `RecurringEvents.ts`.
2. Copy Manager's `data/knowledge.json` to `src/data/event-knowledge.json` alongside the catalog. Verify both files against the Manager release checksums and confirm that the companion covers every catalog event.
3. Extend the pinned expectations in `tests/engine-integration.test.mjs` (recorded dates, rule evaluation, overrides, official holiday matching) and the Sources-dialog assertions in `tests/sources.test.mjs`.
4. Run `npm test` for root and GitHub Pages paths. Review calendar corrections against explicit date anchors before changing any expectation.

## Upgrading the dependency

1. Download the intended release archive and `SHA256SUMS` from the engine's release page. Verify the archive before installing. The 0.6.0 archive SHA-256 is `137cc96f96c7511dacbda089da0f53921d689167870712c438095139ab8e7fe8`.
2. Install the exact versioned GitHub release URL with `npm install --save-exact <url>`. Review both package files and the release's API changes.
3. Copy that release's `LICENSE` and `NOTICE` into `public/engine-LICENSE.txt` and `public/engine-NOTICE.txt` **and into `src/legal/`** without removing upstream credits; a test keeps the bundled and served copies byte-identical. Update the app notice/version references where needed.
4. Re-run the full test suite: recurrences are evaluated live, so engine changes surface directly as date differences against the catalog expectations. Review any diff against explicit date anchors.
5. Verify production update, offline reopening and saved events. A dependency update alone does not authorize publishing or a PWA version bump.

The app, engine (including MIT upstream notices) and font license texts are bundled and readable offline in the Sources disclosure. Calculation evidence is maintained in the engine's [references](https://github.com/RSG-KH/khmer-calendar-engine/blob/v0.6.0/docs/references.md); its legacy implementation comparison is a historical migration report. The PWA tests its adapters and data use. Scheduled reminders remain unavailable in this PWA.
