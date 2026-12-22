// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import type { CalendarEvent } from '../data/EventRepository';
import { CalendarWords, L } from '../data/i18n';
import {
  ArchiveCompressionError, commitImport, DuplicateEventIdError, exportEvents, MAX_EVENTS_PER_YEAR, previewImport, shareEventFile,
  TransferLimitError, TransferStorageError, type ImportPreview
} from '../data/PersonalEventTransfer';
import type { AppSettings, CustomEvent } from '../data/Storage';
import { dateTimeInZone, namedTimeZone } from '../domain/DateTime';
import { repeatDateLabel } from './EventRepeatField';
import { escapeHtml } from './html';
import { hideModal, setupModal, showModal } from './Modal';
import { isIOS } from './Platform';

const icon = (path: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const importIcon = icon('M12 3v11m-5-5 5 5 5-5M4 15v5h16v-5');
const exportIcon = icon('M12 14V3m-5 5 5-5 5 5M4 15v5h16v-5');
const shareIcon = icon('M12 15V3m-4 4 4-4 4 4M7 10H4v11h16V10h-3');

function download(file: File) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = file.name;
  link.hidden = true;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    // Revoking during the click can invalidate a download the browser has just queued.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

interface Action { id: string; label: string; run: () => void }

// Replace a preview with its result in the same modal and browser history entry.
function transferDialog(k: boolean, parent?: HTMLElement) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const close = () => {
    if (!overlay.isConnected) return;
    if (parent) parent.inert = false;
    hideModal(overlay);
    overlay.remove();
    overlay.replaceChildren();
  };
  setupModal(overlay, close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

  function show(title: string, body: string, action?: Action, choices: Action[] = []) {
    const button = ({ id, label }: Action, primary: boolean) =>
      `<button type="button" class="btn-today-pill ${primary ? 'transfer-primary' : 'transfer-outline'}" id="${id}">${label}</button>`;
    const dismiss = L.text(action || choices.length ? 'ui.cancel.5bf834' : 'ui.close.7df7dc', k);
    overlay.innerHTML = `<div class="modal-dialog-surface transfer-dialog">
      <h2>${escapeHtml(title)}</h2>
      <div class="transfer-body">${body}${choices.map((choice, i) => button(choice, !i)).join('')}</div>
      <div class="transfer-actions">
        <button type="button" class="btn-today-pill transfer-close">${dismiss}</button>
        ${action ? button(action, true) : ''}
      </div>
    </div>`;
    overlay.querySelector('.transfer-close')!.addEventListener('click', close);
    for (const item of action ? [action] : choices) overlay.querySelector(`#${item.id}`)!.addEventListener('click', item.run);
    if (!overlay.isConnected) document.body.append(overlay);
    showModal(overlay, title);
    if (parent) parent.inert = true;
  }
  return { overlay, show, close };
}

function previewRow(event: CustomEvent, settings: AppSettings): string {
  const k = settings.language === 'km';
  const repeat = event.repeat;
  const zone = namedTimeZone(repeat?.timeZone ?? settings.todayTimeZone);
  const start = event.instant ? dateTimeInZone(new Date(event.instant), zone) : event;
  const date = repeatDateLabel(start.date, k);
  const when = start.time ? `${date} · ${start.time} · ${zone.replaceAll('_', ' ')}` : `${date} · ${L.text('event.all_day', k)}`;
  // Only a shifted first occurrence needs separate labels for the two clocks.
  const times = repeat && event.time && (start.date !== event.date || start.time !== event.time)
    ? [L.text('personal_transfer.first_occurrence', k, { start: when }), L.text('personal_transfer.usual_time', k, { time: event.time })]
    : [when];
  let schedule = '';
  if (repeat) {
    const interval = CalendarWords.number(repeat.interval ?? 1, k);
    const frequency = repeat.frequency !== 'days' ? L.text(`repeat.${repeat.frequency}`, k)
      : repeat.interval === 1 ? (k ? 'រាល់ថ្ងៃ' : 'Daily')
      : k ? `រៀងរាល់ ${interval} ថ្ងៃ` : `Every ${interval} days`;
    schedule = `<p>${frequency} · ${L.text('repeat.end', k)} ${repeatDateLabel(repeat.until, k)}</p>`;
  }
  return `<li><strong>${escapeHtml(event.title)}</strong>${times.map(line => `<p>${escapeHtml(line)}</p>`).join('')}${schedule}</li>`;
}

export function renderTransfer(container: HTMLElement, settings: AppSettings): () => void {
  const k = settings.language === 'km';
  const number = (count: number) => CalendarWords.number(count, k);
  const dialog = transferDialog(k);
  const importError = k ? 'ការនាំចូលបរាជ័យ' : 'Import failed';
  const exportLabel = k ? 'នាំចេញព្រឹត្តិការណ៍' : 'Export events';
  const duplicateLabel = (n: number) => `${k ? 'បានរំលងព្រឹត្តិការណ៍ស្ទួន' : 'Duplicates skipped'} · ${number(n)}`;
  const storageError = k ? 'មិនអាចចូលប្រើទិន្នន័យព្រឹត្តិការណ៍ផ្ទាល់ខ្លួនបានទេ។' : 'Couldn’t access your saved personal events.';
  container.innerHTML = `
    <h2 class="section-label">${k ? 'នាំចូល' : 'IMPORT'}</h2>
    <section class="settings-card transfer-card">
      <p class="settings-subtitle">${k ? 'បន្ថែមព្រឹត្តិការណ៍ផ្ទាល់ខ្លួនពីឯកសារ .ics ឬ .zip។' : 'Add personal events from an .ics or .zip file.'}</p>
      <input type="file" id="personal-import-file" accept=".ics,.zip,text/calendar,application/zip,application/ics,application/x-zip-compressed" hidden>
      <button type="button" class="btn-today-pill transfer-primary" id="personal-import">
        ${importIcon} ${k ? 'នាំចូលព្រឹត្តិការណ៍' : 'Import events'}
      </button>
    </section>
    <h2 class="section-label">${k ? 'នាំចេញ' : 'EXPORT'}</h2>
    <section class="settings-card transfer-card">
      <p class="settings-subtitle">${k ? 'រក្សាទុកព្រឹត្តិការណ៍ផ្ទាល់ខ្លួន និងកំណត់ចំណាំជា .ics ឬ .zip។ ព្រឹត្តិការណ៍ពេញមួយថ្ងៃប្រើម៉ោង 09:00 ក្នុងឯកសារ។'
        : 'Save personal events and notes as .ics or .zip. All-day events use 09:00 in the file.'}</p>
      <button type="button" class="btn-today-pill transfer-primary" id="personal-export">${exportIcon} ${exportLabel}</button>
    </section>`;

  function confirm(preview: ImportPreview) {
    let count: number;
    try {
      count = commitImport(preview, settings);
    } catch (error) {
      dialog.show(importError, error instanceof TransferLimitError
        ? (k ? 'សូមប្រើឯកសារដែលមានព្រឹត្តិការណ៍តិចជាងនេះ ឬស៊េរីខ្លីជាងនេះ។' : 'Try a file with fewer events or shorter series.')
        : (k ? 'មិនបានបន្ថែមព្រឹត្តិការណ៍ទេ។ សូមពិនិត្យទំហំផ្ទុករបស់អ្នក រួចព្យាយាមម្ដងទៀត។'
          : 'No events were added. Check your available storage and try again.'));
      return;
    }
    const result = k ? `បាននាំចូលព្រឹត្តិការណ៍ចំនួន ${number(count)}`
      : `${count} ${count === 1 ? 'event' : 'events'} imported`;
    const skipped = preview.duplicates + preview.events.length - count;
    dialog.show(result, skipped ? duplicateLabel(skipped) : '');
  }

  function showPreview(preview: ImportPreview) {
    const { events, duplicates, skipped, warnings } = preview;
    const title = events.length ? (k ? 'ពិនិត្យមុននាំចូល' : 'Import preview') : (k ? 'គ្មានព្រឹត្តិការណ៍ថ្មី' : 'No new events');
    dialog.show(title, `
      <div>
        <strong>${k ? 'អាចនាំចូលបាន' : 'Ready to import'} · ${number(events.length)}</strong>
        <p>${duplicateLabel(duplicates)}</p>
        <p>${k ? 'មិនគាំទ្រ' : 'Unsupported'} · ${number(skipped)}</p>
      </div>
      ${preview.hasZoneConflict ? `<p>${L.text('personal_transfer.zone_conflict', k)}</p>` : ''}
      ${skipped || warnings ? `<p>${k ? 'កម្មវិធីរំលងលំនាំធ្វើឡើងវិញដែលមិនគាំទ្រ ហើយមិននាំចូលម៉ោងបញ្ចប់ ទីតាំង ឬការរំលឹកទេ។'
        : 'Unsupported repeats are skipped. End times, locations and reminders aren’t imported.'}</p>` : ''}
      ${warnings ? `<p>${k ? 'ព្រឹត្តិការណ៍ក្នុងឯកសារដែលបាត់ព័ត៌មានខ្លះ' : 'Events in this file with omitted details'} · ${number(warnings)}</p>` : ''}
      ${events.length ? `<ul class="transfer-list"></ul><button type="button" class="btn-today-pill transfer-more">${k ? 'បង្ហាញបន្ថែម' : 'Show more'}</button>` : ''}
    `, events.length ? { id: 'personal-import-confirm', label: k ? 'នាំចូល' : 'Import', run: () => confirm(preview) } : undefined);
    if (!events.length) return;
    const list = dialog.overlay.querySelector('.transfer-list')!;
    const more = dialog.overlay.querySelector<HTMLButtonElement>('.transfer-more')!;
    // Let keyboard users scroll the preview before reaching the action row.
    const body = dialog.overlay.querySelector<HTMLElement>('.transfer-body')!;
    body.tabIndex = 0;
    let shown = 0;
    const append = () => {
      const rows = events.slice(shown, shown + 40);
      list.insertAdjacentHTML('beforeend', rows.map(event => previewRow(event, settings)).join(''));
      shown += rows.length;
      if (shown === events.length && document.activeElement === more) body.focus({ preventScroll: true });
      more.hidden = shown === events.length;
    };
    append();
    more.addEventListener('click', append);
  }

  const input = container.querySelector<HTMLInputElement>('#personal-import-file')!;
  const pick = container.querySelector<HTMLButtonElement>('#personal-import')!;
  const save = container.querySelector<HTMLButtonElement>('#personal-export')!;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  pick.addEventListener('click', () => { if (!save.disabled) input.click(); }, { signal });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || save.disabled) return;
    // Preserve keyboard focus on Import so closing the preview restores it.
    save.disabled = true;
    pick.setAttribute('aria-disabled', 'true');
    pick.setAttribute('aria-busy', 'true');
    try {
      const preview = await previewImport(file, settings);
      if (!signal.aborted) showPreview(preview);
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof ArchiveCompressionError ? (k ? 'សូមពន្លាឯកសារ .zip រួចនាំចូលឯកសារ .ics ម្ដងមួយៗ។' : 'Extract the ZIP and open the .ics files individually.')
        : error instanceof TransferLimitError ? (k ? 'សូមជ្រើសរើសឯកសារតូចជាងនេះ ឬព្រឹត្តិការណ៍តិចជាងនេះ។' : 'Choose a smaller file or fewer events.')
        : error instanceof TransferStorageError ? storageError
        : (k ? 'សូមជ្រើសរើសឯកសារ .ics ត្រឹមត្រូវ ឬឯកសារ .zip ដែលមានឯកសារ .ics។' : 'Choose a valid .ics file or a ZIP of .ics files.');
      dialog.show(importError, message);
    } finally {
      save.disabled = false;
      pick.removeAttribute('aria-disabled');
      pick.removeAttribute('aria-busy');
    }
  }, { signal });
  save.addEventListener('click', () => {
    try {
      const result = exportEvents(settings);
      if (!result) {
        dialog.show(exportLabel, k ? 'គ្មានព្រឹត្តិការណ៍ផ្ទាល់ខ្លួនសម្រាប់នាំចេញទេ។' : 'No personal events to export.');
        return;
      }
      download(result.file);
      const limit = number(MAX_EVENTS_PER_YEAR);
      const warning = k
        ? `មានព្រឹត្តិការណ៍លើសពី ${limit} ក្នុងមួយឆ្នាំ។ កម្មវិធីមិនអាចនាំចូលឯកសារនេះវិញបានទេ។ សូមកុំលុបទិន្នន័យដើម។`
        : `One year exceeds the import limit of ${limit} occurrences. This app can’t restore the file as is. Keep your original data.`;
      // Anchor downloads have no completion callback. A preview may still
      // require an explicit Save to Files in the system share sheet.
      const help = isIOS() ? (k
        ? 'សូមពិនិត្យក្នុងកម្មវិធី Files។ ប្រសិនបើឯកសារបើកបង្ហាញ សូមចុច ចែករំលែក → Save to Files។'
        : 'Check Files for your download. If a preview opens, choose Share → Save to Files.') : '';
      dialog.show(k ? 'បានស្នើសុំទាញយក' : 'Download requested',
        escapeHtml(result.file.name) + (help ? `<p>${help}</p>` : '') + (result.exceedsYearLimit ? `<p>${warning}</p>` : ''));
    } catch (error) {
      const message = error instanceof DuplicateEventIdError
        ? (k ? 'ព្រឹត្តិការណ៍ខ្លះមានលេខសម្គាល់ដូចគ្នា។ មិនបានបង្កើតឯកសារទេ។ ព្រឹត្តិការណ៍របស់អ្នកនៅដដែល។'
          : 'Some events share the same ID. No file was created. Your events are unchanged.')
        : error instanceof TransferStorageError ? storageError
        : error instanceof TransferLimitError ? (k ? 'ទិន្នន័យធំពេកសម្រាប់នាំចេញ។' : 'The calendar is too large to export.')
        : (k ? 'មិនអាចរក្សាទុកឯកសារបានទេ។ សូមព្យាយាមម្ដងទៀត។' : 'Couldn’t save the file. Please try again.');
      dialog.show(k ? 'ការនាំចេញបរាជ័យ' : 'Export failed', message);
    }
  }, { signal });
  return () => { lifecycle.abort(); dialog.close(); };
}

function canShare(file: File): boolean {
  try { return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true; }
  catch { return false; }
}

export function bindEventSharing(parent: HTMLElement, event: CalendarEvent, settings: AppSettings, k: boolean): () => void {
  const button = parent.querySelector<HTMLButtonElement>('.btn-ev-share')!;
  const label = k ? 'ចែករំលែកព្រឹត្តិការណ៍' : 'Share event';
  const dialog = transferDialog(k, parent);
  const title = `<strong>${escapeHtml(k ? event.titleKm : event.titleEn)}</strong>`;
  const notes = event.notes?.trim() ? `<p>${k ? 'ឯកសារ .ics រួមបញ្ចូលកំណត់ចំណាំរបស់អ្នក។ សូមចែករំលែកតែជាមួយអ្នកដែលអ្នកទុកចិត្ត។'
    : 'The .ics file includes your notes. Share it only with people you trust.'}</p>` : '';
  const fallback = k ? 'ទាញយកឯកសារ .ics ដើម្បីចែករំលែក។' : 'Download the .ics file to share it from your device.';
  const downloadLabel = k ? 'ទាញយក .ics' : 'Download .ics';
  let disposed = false;
  let sharing = false;

  function failed(error: unknown) {
    const message = error instanceof TransferStorageError
      ? (k ? 'ព្រឹត្តិការណ៍នេះបានផ្លាស់ប្ដូរ ឬមិនអាចអានបានទេ។ សូមបើកវាម្ដងទៀត។' : 'This event changed or couldn’t be read. Reopen it and try again.')
      : (k ? 'មិនអាចចែករំលែកព្រឹត្តិការណ៍នេះបានទេ។ សូមព្យាយាមម្ដងទៀត។' : 'Couldn’t share this event. Please try again.');
    dialog.show(label, message);
  }

  function save(file: File) {
    try { download(file); dialog.close(); }
    catch (error) { failed(error); }
  }

  function offerDownload(file: File) {
    dialog.show(label, `${title}${notes}<p>${fallback}</p>`, { id: 'download-event', label: downloadLabel, run: () => save(file) });
  }

  async function send(file: File) {
    if (sharing || disposed) return;
    sharing = true;
    dialog.close();
    try {
      // Invoke Web Share in the original click, before user activation expires.
      await navigator.share({ files: [file] });
    } catch (error) {
      if (!disposed && !(error instanceof DOMException && error.name === 'AbortError')) offerDownload(file);
    } finally { sharing = false; }
  }

  button.innerHTML = `${shareIcon} ${label}`;
  button.addEventListener('click', () => {
    if (disposed || sharing) return;
    let file: File;
    try { file = shareEventFile(event, false, settings); }
    catch (error) { failed(error); return; }
    const native = canShare(file);
    if (event.seriesId) {
      const occurrence = native ? (k ? 'ចែករំលែកតែលើកនេះ' : 'Share this occurrence') : (k ? 'ទាញយកតែលើកនេះ' : 'Download this occurrence');
      const series = native ? (k ? 'ចែករំលែកស៊េរី' : 'Share series') : (k ? 'ទាញយកស៊េរី' : 'Download series');
      dialog.show(label, title + notes + (native ? '' : `<p>${fallback}</p>`), undefined, [
        { id: 'share-occurrence', label: occurrence, run: () => native ? send(file) : save(file) },
        { id: 'share-series', label: series, run: () => {
          try {
            const all = shareEventFile(event, true, settings);
            if (!native) save(all);
            else if (canShare(all)) void send(all);
            else offerDownload(all);
          } catch (error) { failed(error); }
        } }
      ]);
    } else if (!native) offerDownload(file);
    else if (notes) dialog.show(label, title + notes, { id: 'share-event', label, run: () => send(file) });
    else void send(file);
  });
  return () => { disposed = true; dialog.close(); };
}
