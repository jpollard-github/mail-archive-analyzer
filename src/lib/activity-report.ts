import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ActivitySummary } from '../model/activity-summary.js';

type ArchiveFamily = {
  family: string;
  entryCount: number;
  directoryCount: number;
  fileCount: number;
  compressedBytes: number;
  uncompressedBytes: number;
};

type ArchiveFamilySummary = {
  archiveSizeBytes: number;
  totalEntries: number;
  summedCompressedMemberBytes: number;
  summedUncompressedMemberBytes: number;
  archiveStructuralOverheadBytes: number;
  families: ArchiveFamily[];
};

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatBytes(value: number): string {
  if (value < 1_000) return `${formatNumber(value)} B`;
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1)} kB`;
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${(value / 1_000_000_000).toFixed(2)} GB`;
}

function heatClass(count: number, maximum: number): string {
  if (count === 0) return 'heat-0';
  const ratio = count / maximum;
  if (ratio <= 0.25) return 'heat-1';
  if (ratio <= 0.5) return 'heat-2';
  if (ratio <= 0.75) return 'heat-3';
  return 'heat-4';
}

export function generateActivityReport(activity: ActivitySummary, archive: ArchiveFamilySummary): string {
  const maxYear = Math.max(...activity.annualActivity.map((year) => year.messageCount));
  const maxMonth = Math.max(...activity.monthlyActivity.map((month) => month.messageCount));
  const monthMap = new Map(activity.monthlyActivity.map((month) => [month.yearMonth, month]));
  const years = activity.annualActivity.map((year) => year.year);
  const annualRows = activity.annualActivity.map((year) => `
    <div class="annual-row" aria-label="${String(year.year)}: ${formatNumber(year.messageCount)} messages across ${formatNumber(year.activeFolderCount)} active folders">
      <span class="annual-year">${String(year.year)}</span>
      <span class="annual-track"><span class="annual-bar" style="width:${String((year.messageCount / maxYear) * 100)}%"></span></span>
      <span class="annual-count">${formatNumber(year.messageCount)}</span>
      <span class="annual-folders">${formatNumber(year.activeFolderCount)} folders</span>
    </div>`).join('');

  const heatmapRows = years.map((year) => {
    const cells = Array.from({ length: 12 }, (_, monthOffset) => {
      const month = monthOffset + 1;
      const key = `${String(year)}-${String(month).padStart(2, '0')}`;
      const value = monthMap.get(key);
      if (value === undefined) return '<td class="out-of-range" aria-label="Outside observed range">—</td>';
      return `<td class="${heatClass(value.messageCount, maxMonth)}" aria-label="${key}: ${formatNumber(value.messageCount)} messages">${formatNumber(value.messageCount)}</td>`;
    }).join('');
    return `<tr><th scope="row">${String(year)}</th>${cells}</tr>`;
  }).join('\n');

  const topMonths = activity.busiestPeriods.topYearMonths.map(
    (month, index) => `<li><span>${String(index + 1).padStart(2, '0')}</span><strong>${month.yearMonth}</strong><em>${formatNumber(month.messageCount)}</em></li>`,
  ).join('');
  const topYears = activity.busiestPeriods.topYears.map(
    (year, index) => `<li><span>${String(index + 1).padStart(2, '0')}</span><strong>${String(year.year)}</strong><em>${formatNumber(year.messageCount)}</em></li>`,
  ).join('');

  const lifecycleRows = [...activity.folderLifecycles]
    .sort((left, right) => right.totalMessages - left.totalMessages || (left.folderPath < right.folderPath ? -1 : 1))
    .map((folder, index) => {
      const alias = `Folder ${String(index + 1).padStart(3, '0')}`;
      return `<tr data-folder-name="${escapeHtml(folder.folderPath.toLocaleLowerCase('en-US'))}" data-total="${String(folder.totalMessages)}" data-first="${folder.firstObservedYearMonth ?? ''}" data-last="${folder.lastObservedYearMonth ?? ''}" data-gap="${String(folder.longestInactivityGapMonths)}" data-revivals="${String(folder.revivalCount)}">
        <th scope="row"><span class="folder-mask">${alias}</span><span class="folder-real">${escapeHtml(folder.folderPath)}</span></th>
        <td>${formatNumber(folder.totalMessages)}</td>
        <td>${folder.firstObservedYearMonth ?? '—'}</td>
        <td>${folder.lastObservedYearMonth ?? '—'}</td>
        <td>${formatNumber(folder.activeMonthCount)}</td>
        <td>${formatNumber(folder.longestInactivityGapMonths)}</td>
        <td>${formatNumber(folder.revivalCount)}</td>
      </tr>`;
    }).join('\n');

  const compositionRows = archive.families.map((family) => `<tr>
    <th scope="row">${escapeHtml(family.family)}</th>
    <td>${formatNumber(family.entryCount)}</td>
    <td>${formatNumber(family.fileCount)}</td>
    <td>${formatNumber(family.directoryCount)}</td>
    <td>${formatBytes(family.compressedBytes)}</td>
    <td>${formatBytes(family.uncompressedBytes)}</td>
  </tr>`).join('\n');

  const pulseText = activity.activityPulses.method === 'omitted'
    ? 'Pulse classification was omitted because the available monthly series was insufficient.'
    : `${formatNumber(activity.activityPulses.flaggedMonths.length)} months exceeded median + 3 × MAD (${formatNumber(activity.activityPulses.medianMonthlyCount ?? 0)} + 3 × ${formatNumber(activity.activityPulses.medianAbsoluteDeviation ?? 0)} = ${formatNumber(activity.activityPulses.threshold ?? 0)} messages).`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'">
  <title>Private Mail Activity</title>
  <style>
    :root{color-scheme:dark;--ink:#e8e2d2;--muted:#aaa38f;--paper:#141512;--panel:#1b1d18;--line:#3a3d32;--accent:#d6a84b;--accent-soft:#5c4923;--cool:#86a89a;--zero:#252720;--focus:#f2cf79;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;background:var(--paper);color:var(--ink)}
    *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);line-height:1.5}main{max-width:1180px;margin:0 auto;padding:48px 24px 80px}header{border-bottom:1px solid var(--line);padding-bottom:28px;margin-bottom:42px}p{max-width:78ch;color:var(--muted)}h1,h2,h3{font-weight:500;letter-spacing:-.025em}h1{font-size:clamp(2rem,6vw,4.6rem);line-height:1;margin:.2em 0}h2{font-size:1.45rem;margin:0 0 18px}h3{font-size:1rem;color:var(--muted);text-transform:uppercase;letter-spacing:.08em}.eyebrow{color:var(--accent);text-transform:uppercase;letter-spacing:.13em;font-size:.78rem}.privacy-note{border-left:3px solid var(--accent);padding:8px 0 8px 16px}.grid{display:grid;gap:16px}.stats{grid-template-columns:repeat(4,minmax(0,1fr));margin:28px 0}.stat{background:var(--panel);border:1px solid var(--line);padding:18px}.stat strong{display:block;font-size:1.6rem;font-weight:500}.stat span{color:var(--muted);font-size:.8rem}.section{margin-top:52px}.annual-chart{display:grid;gap:7px}.annual-row{display:grid;grid-template-columns:4.5rem minmax(120px,1fr) 5rem 7rem;align-items:center;gap:12px;font-size:.82rem}.annual-track{height:14px;background:var(--zero);display:block}.annual-bar{height:100%;display:block;background:var(--accent)}.annual-count{text-align:right}.annual-folders{color:var(--muted)}.table-wrap{overflow-x:auto;border:1px solid var(--line)}table{border-collapse:collapse;width:100%;font-size:.8rem}th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}thead th{color:var(--muted);background:var(--panel);position:sticky;top:0}tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}.heatmap td{min-width:48px;text-align:center}.heat-0{background:var(--zero);color:var(--muted)}.heat-1{background:#342d1d}.heat-2{background:#5a4520}.heat-3{background:#8b682b}.heat-4{background:#c19239;color:#111}.out-of-range{background:transparent;color:#5f6254}.split{grid-template-columns:repeat(2,minmax(0,1fr))}.ranked{list-style:none;padding:0;margin:0;border-top:1px solid var(--line)}.ranked li{display:grid;grid-template-columns:2rem 1fr auto;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)}.ranked span{color:var(--muted)}.ranked em{font-style:normal;color:var(--accent)}.controls{display:flex;flex-wrap:wrap;gap:16px;align-items:end;margin-bottom:16px}.control{display:grid;gap:6px}.control label{font-size:.78rem;color:var(--muted)}input[type=search],select{background:var(--panel);color:var(--ink);border:1px solid var(--line);padding:10px 12px;font:inherit}input[type=checkbox]{accent-color:var(--accent)}button,input,select{border-radius:0}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--focus);outline-offset:2px}.switch{display:flex;gap:8px;align-items:center;padding:10px 0}.folder-real{display:none}#report[data-reveal="true"] .folder-mask{display:none}#report[data-reveal="true"] .folder-real{display:inline}.composition-note{font-size:.82rem}.methods{columns:2;column-gap:44px}.methods li{break-inside:avoid;margin-bottom:10px;color:var(--muted)}.status{color:var(--muted);font-size:.8rem;margin-left:auto}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    @media(max-width:760px){main{padding:28px 14px 60px}.stats,.split{grid-template-columns:1fr 1fr}.annual-row{grid-template-columns:3.5rem minmax(80px,1fr) 4rem}.annual-folders{display:none}.methods{columns:1}}
    @media(max-width:440px){.stats,.split{grid-template-columns:1fr}.status{width:100%;margin-left:0}}
    @media(prefers-reduced-motion:no-preference){tbody tr{transition:background-color .12s ease}tbody tr:hover{background:#20231d}}
  </style>
</head>
<body>
<main id="report" data-reveal="false">
  <header>
    <div class="eyebrow">Local archive instrument · time + folders only</div>
    <h1>Mail activity,<br>recorded over time.</h1>
    <p class="privacy-note">This private report contains aggregate timing and folder observations only. Folder names are masked by default. No message content or participant data was analyzed.</p>
    <div class="grid stats" aria-label="Archive overview">
      <div class="stat"><strong>${formatNumber(activity.overview.totalRecords)}</strong><span>message records</span></div>
      <div class="stat"><strong>${formatNumber(activity.overview.totalFolders)}</strong><span>explicit folders</span></div>
      <div class="stat"><strong>${activity.overview.earliestYearMonth?.slice(0, 4) ?? '—'}–${activity.overview.latestYearMonth?.slice(0, 4) ?? '—'}</strong><span>observed year range</span></div>
      <div class="stat"><strong>${formatNumber(activity.overview.recordsWithAcceptedDateParts)}</strong><span>usable recorded dates</span></div>
    </div>
    <p>${formatNumber(activity.overview.metadataStatuses.complete)} complete metadata rows, ${formatNumber(activity.overview.metadataStatuses.partial)} partial, ${formatNumber(activity.overview.metadataStatuses.failed)} failed; ${formatNumber(activity.overview.recordsWithoutUsableDates)} records have no usable date.</p>
  </header>

  <section class="section" id="annual-timeline" aria-labelledby="annual-heading">
    <h2 id="annual-heading">Annual timeline</h2>
    <p>Recorded message volume and active-folder count by year. Bars share one scale.</p>
    <div class="annual-chart">${annualRows}</div>
  </section>

  <section class="section" id="monthly-heatmap" aria-labelledby="heatmap-heading">
    <h2 id="heatmap-heading">Year-by-month heatmap</h2>
    <p>Values are message counts. Zeroes are explicit gaps inside the observed range; dashes fall outside it.</p>
    <div class="table-wrap"><table class="heatmap">
      <thead><tr><th scope="col">Year</th><th scope="col">Jan</th><th scope="col">Feb</th><th scope="col">Mar</th><th scope="col">Apr</th><th scope="col">May</th><th scope="col">Jun</th><th scope="col">Jul</th><th scope="col">Aug</th><th scope="col">Sep</th><th scope="col">Oct</th><th scope="col">Nov</th><th scope="col">Dec</th></tr></thead>
      <tbody>${heatmapRows}</tbody>
    </table></div>
  </section>

  <section class="section" id="busiest-periods" aria-labelledby="busiest-heading">
    <h2 id="busiest-heading">Busiest periods</h2>
    <div class="grid split"><div><h3>Top months</h3><ol class="ranked">${topMonths}</ol></div><div><h3>Top years</h3><ol class="ranked">${topYears}</ol></div></div>
    <p>${pulseText} This is a descriptive threshold, not an interpretation.</p>
  </section>

  <section class="section" id="folder-lifecycles" aria-labelledby="folders-heading">
    <h2 id="folders-heading">Folder lifecycles</h2>
    <p>First and last observations refer only to this archive. A revival means activity after at least 12 consecutive inactive months.</p>
    <div class="controls">
      <div class="control"><label for="folder-search">Search folders</label><input id="folder-search" type="search" autocomplete="off" placeholder="Search local folder names"></div>
      <div class="control"><label for="folder-sort">Sort rows</label><select id="folder-sort"><option value="total">Message count</option><option value="name">Folder name</option><option value="first">First observation</option><option value="last">Last observation</option><option value="gap">Longest gap</option><option value="revivals">Revivals</option></select></div>
      <label class="switch" for="reveal-folders"><input id="reveal-folders" type="checkbox"> Reveal folder names</label>
      <span class="status" id="folder-status" aria-live="polite"></span>
    </div>
    <div class="table-wrap"><table id="folder-table">
      <thead><tr><th scope="col">Folder</th><th scope="col">Messages</th><th scope="col">First</th><th scope="col">Last</th><th scope="col">Active months</th><th scope="col">Longest gap</th><th scope="col">Revivals</th></tr></thead>
      <tbody>${lifecycleRows}</tbody>
    </table></div>
  </section>

  <section class="section" id="archive-composition" aria-labelledby="composition-heading">
    <h2 id="composition-heading">Archive composition</h2>
    <div class="table-wrap"><table>
      <thead><tr><th scope="col">Family</th><th scope="col">Entries</th><th scope="col">Files</th><th scope="col">Directories</th><th scope="col">Compressed member bytes</th><th scope="col">Uncompressed member bytes</th></tr></thead>
      <tbody>${compositionRows}</tbody>
    </table></div>
    <p class="composition-note">The OLM file is ${formatBytes(archive.archiveSizeBytes)}. Summed member payload bytes are ${formatBytes(archive.summedCompressedMemberBytes)}; the ${formatBytes(archive.archiveStructuralOverheadBytes)} difference is ZIP structure such as headers and directory records. Message counts alone do not explain archive size.</p>
  </section>

  <section class="section" id="methods-limitations" aria-labelledby="methods-heading">
    <h2 id="methods-heading">Methods and limitations</h2>
    <ul class="methods">
      <li>Recorded calendar components are used exactly as stored; every observed timestamp remains timezone-unknown.</li>
      <li>The archive begins in 2007 and may not represent earlier mail activity or every account.</li>
      <li>First and last observations are not folder creation, deletion, relationship, or life-event dates.</li>
      <li>Activity pulses are months above median monthly count plus three median absolute deviations.</li>
      <li>No message content, people, addresses, file contents, calendar details, or semantic themes were analyzed.</li>
      <li>No psychological conclusions are made or implied.</li>
    </ul>
  </section>
</main>
<script>
  (() => {
    const root = document.getElementById('report');
    const reveal = document.getElementById('reveal-folders');
    const search = document.getElementById('folder-search');
    const sort = document.getElementById('folder-sort');
    const table = document.getElementById('folder-table');
    const body = table.querySelector('tbody');
    const status = document.getElementById('folder-status');
    const rows = Array.from(body.querySelectorAll('tr'));
    const number = (row, key) => Number(row.dataset[key] || 0);
    const apply = () => {
      const query = search.value.trim().toLocaleLowerCase('en-US');
      const key = sort.value;
      rows.sort((a, b) => {
        if (key === 'name') return a.dataset.folderName.localeCompare(b.dataset.folderName);
        if (key === 'first' || key === 'last') return (a.dataset[key] || '').localeCompare(b.dataset[key] || '') || a.dataset.folderName.localeCompare(b.dataset.folderName);
        return number(b, key) - number(a, key) || a.dataset.folderName.localeCompare(b.dataset.folderName);
      });
      let visible = 0;
      for (const row of rows) {
        const matches = query === '' || row.dataset.folderName.includes(query);
        row.hidden = !matches;
        if (matches) visible += 1;
        body.appendChild(row);
      }
      status.textContent = visible + ' of ' + rows.length + ' folders';
    };
    reveal.addEventListener('change', () => { root.dataset.reveal = reveal.checked ? 'true' : 'false'; });
    search.addEventListener('input', apply);
    sort.addEventListener('change', apply);
    apply();
  })();
</script>
</body>
</html>\n`;
}

export async function createActivityReport(
  activityPath: string,
  archivePath: string,
  outputPath = resolve('working/mail-activity-report.html'),
): Promise<{ outputPath: string; sizeBytes: number; folderMaskingDefault: boolean; externalResources: number }> {
  const activity = JSON.parse(await readFile(activityPath, 'utf8')) as ActivitySummary;
  const archive = JSON.parse(await readFile(archivePath, 'utf8')) as ArchiveFamilySummary;
  const html = generateActivityReport(activity, archive);
  const outputDirectory = resolve(outputPath, '..');
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${outputPath}.${String(process.pid)}.tmp`;
  await writeFile(temporaryPath, html, { mode: 0o600 });
  await rename(temporaryPath, outputPath);
  return { outputPath, sizeBytes: Buffer.byteLength(html), folderMaskingDefault: true, externalResources: 0 };
}

