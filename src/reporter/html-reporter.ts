import type { SymbolHistory } from '../git/history-analyzer.js';

const escapeHtml = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const confidenceBadge = (confidence: number): string => {
  const color = confidence > 0.8 ? 'red' : confidence >= 0.4 ? 'yellow' : 'green';
  const label = confidence.toFixed(2);
  return `<span class="badge badge-${color}">${label}</span>`;
};

const sparklineSvg = (counts: readonly number[]): string => {
  if (counts.length === 0) return '';

  const width = 80;
  const height = 24;
  const max = Math.max(...counts, 1);
  const step = counts.length > 1 ? width / (counts.length - 1) : 0;

  const points = counts
    .map((c, i) => {
      const x = i * step;
      const y = height - (c / max) * (height - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">
    <polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.5"/>
  </svg>`;
};

const callsiteRows = (history: SymbolHistory): string =>
  history.callsiteHistory
    .map(
      entry => `<tr class="callsite-row">
        <td>${escapeHtml(entry.callsite.usedInFile)}</td>
        <td>${entry.callsite.lineNumber}</td>
        <td>${escapeHtml(entry.introducedBy.author)}</td>
        <td>${escapeHtml(entry.introducedBy.email)}</td>
        <td><code>${escapeHtml(entry.introducedBy.shortHash)}</code></td>
        <td>${escapeHtml(entry.introducedBy.date.toISOString().slice(0, 10))}</td>
      </tr>`,
    )
    .join('\n');

const symbolRow = (key: string, history: SymbolHistory): string => {
  const { symbol, removalConfidence, isDecreasing, isSingleConsumer, callsiteHistory, usageTrends } = history;
  const blastRadius = callsiteHistory.length;
  const trendCounts = usageTrends.map(t => t.callsiteCount);
  const hasCallsites = callsiteHistory.length > 0;

  return `<tr class="symbol-row" data-name="${escapeHtml(symbol.name)}" data-kind="${escapeHtml(symbol.kind)}" data-confidence="${removalConfidence}" data-blast="${blastRadius}">
    <td class="expand-cell">
      ${hasCallsites ? `<button class="expand-btn" aria-expanded="false" aria-controls="detail-${escapeHtml(key)}">▶</button>` : ''}
    </td>
    <td class="symbol-name">${escapeHtml(symbol.name)}</td>
    <td><span class="kind-badge">${escapeHtml(symbol.kind)}</span></td>
    <td>${escapeHtml(symbol.filePath)}</td>
    <td class="num">${blastRadius}</td>
    <td>${confidenceBadge(removalConfidence)}</td>
    <td>${isDecreasing ? '↓' : '→'}</td>
    <td>${isSingleConsumer ? '✓' : ''}</td>
    <td>${sparklineSvg(trendCounts)}</td>
  </tr>
  <tr class="detail-row hidden" id="detail-${escapeHtml(key)}">
    <td colspan="9">
      <div class="detail-inner">
        <table class="callsite-table">
          <thead><tr>
            <th>File</th><th>Line</th><th>Author</th><th>Email</th><th>Commit</th><th>Date</th>
          </tr></thead>
          <tbody>${callsiteRows(history)}</tbody>
        </table>
      </div>
    </td>
  </tr>`;
};

const css = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, sans-serif; font-size: 14px; color: #1a1a1a; background: #f5f5f5; padding: 24px; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .meta { color: #666; margin-bottom: 16px; font-size: 12px; }
  .controls { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
  .search { padding: 6px 10px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; width: 260px; }
  select { padding: 6px 10px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; }
  button.export-btn { padding: 6px 14px; background: #2563eb; color: #fff; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; }
  button.export-btn:hover { background: #1d4ed8; }
  .count { color: #666; font-size: 13px; }
  .table-wrap { overflow-x: auto; background: #fff; border-radius: 6px; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
  table { width: 100%; border-collapse: collapse; }
  th { padding: 8px 12px; text-align: left; border-bottom: 2px solid #e5e7eb; font-size: 12px; color: #374151; cursor: pointer; user-select: none; white-space: nowrap; }
  th:hover { background: #f9fafb; }
  th .sort-arrow { opacity: .4; margin-left: 4px; }
  th.sorted .sort-arrow { opacity: 1; }
  td { padding: 8px 12px; border-bottom: 1px solid #f0f0f0; vertical-align: middle; }
  .symbol-row:hover td { background: #fafafa; }
  .expand-btn { background: none; border: none; cursor: pointer; font-size: 11px; color: #888; padding: 2px 4px; border-radius: 3px; transition: transform .15s; }
  .expand-btn[aria-expanded="true"] { transform: rotate(90deg); }
  .hidden { display: none; }
  .detail-inner { padding: 12px; }
  .callsite-table { width: 100%; font-size: 12px; }
  .callsite-table th, .callsite-table td { padding: 4px 8px; }
  .callsite-table th { font-weight: 600; color: #555; }
  code { font-family: monospace; font-size: 11px; background: #f3f4f6; padding: 1px 4px; border-radius: 3px; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 10px; font-size: 11px; font-weight: 600; }
  .badge-red { background: #fee2e2; color: #991b1b; }
  .badge-yellow { background: #fef9c3; color: #854d0e; }
  .badge-green { background: #dcfce7; color: #166534; }
  .kind-badge { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 11px; background: #e0e7ff; color: #3730a3; }
  .num { text-align: right; }
  .sparkline { color: #6366f1; display: block; }
  .no-results { text-align: center; padding: 32px; color: #888; }
`;

const js = `
  (function() {
    const table = document.getElementById('symbols-table');
    const tbody = document.getElementById('symbols-tbody');
    const searchInput = document.getElementById('search');
    const kindFilter = document.getElementById('kind-filter');
    const countEl = document.getElementById('visible-count');
    const exportBtn = document.getElementById('export-csv');

    let sortCol = 'confidence';
    let sortDir = -1; // -1 = desc, 1 = asc

    const getRows = () => Array.from(tbody.querySelectorAll('tr.symbol-row'));

    const updateCount = () => {
      const visible = getRows().filter(r => !r.classList.contains('hidden')).length;
      countEl.textContent = visible + ' symbol' + (visible !== 1 ? 's' : '');
    };

    const filterRows = () => {
      const query = searchInput.value.toLowerCase();
      const kind = kindFilter.value;
      getRows().forEach(row => {
        const name = (row.dataset.name || '').toLowerCase();
        const rowKind = row.dataset.kind || '';
        const detailRow = document.getElementById('detail-' + row.dataset.name);
        const nameMatch = name.includes(query);
        const kindMatch = kind === '' || rowKind === kind;
        const visible = nameMatch && kindMatch;
        row.classList.toggle('hidden', !visible);
        if (detailRow) detailRow.classList.add('hidden');
        const btn = row.querySelector('.expand-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      });
      updateCount();
    };

    const sortRows = (col) => {
      if (sortCol === col) {
        sortDir *= -1;
      } else {
        sortCol = col;
        sortDir = col === 'name' ? 1 : -1;
      }

      document.querySelectorAll('th[data-sort]').forEach(th => {
        th.classList.toggle('sorted', th.dataset.sort === col);
        const arrow = th.querySelector('.sort-arrow');
        if (th.dataset.sort === col) {
          arrow.textContent = sortDir === 1 ? ' ▲' : ' ▼';
        } else {
          arrow.textContent = ' ↕';
        }
      });

      const rows = getRows();
      rows.sort((a, b) => {
        let av, bv;
        if (col === 'name') {
          av = a.dataset.name || '';
          bv = b.dataset.name || '';
          return av.localeCompare(bv) * sortDir;
        } else if (col === 'blast') {
          av = parseFloat(a.dataset.blast || '0');
          bv = parseFloat(b.dataset.blast || '0');
        } else {
          av = parseFloat(a.dataset.confidence || '0');
          bv = parseFloat(b.dataset.confidence || '0');
        }
        return (av - bv) * sortDir;
      });

      rows.forEach(row => {
        const key = row.dataset.name;
        const detail = document.getElementById('detail-' + key);
        tbody.appendChild(row);
        if (detail) tbody.appendChild(detail);
      });
    };

    searchInput.addEventListener('input', filterRows);
    kindFilter.addEventListener('change', filterRows);

    document.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => sortRows(th.dataset.sort));
    });

    tbody.addEventListener('click', e => {
      const btn = e.target.closest('.expand-btn');
      if (!btn) return;
      const row = btn.closest('tr.symbol-row');
      const key = row.dataset.name;
      const detail = document.getElementById('detail-' + key);
      if (!detail) return;
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!expanded));
      detail.classList.toggle('hidden', expanded);
    });

    exportBtn.addEventListener('click', () => {
      const visibleRows = getRows().filter(r => !r.classList.contains('hidden'));
      const header = ['name','kind','file','blastRadius','removalConfidence','isDecreasing','isSingleConsumer'];
      const csvRows = [header.join(',')];
      visibleRows.forEach(row => {
        const cells = Array.from(row.querySelectorAll('td')).slice(1, 8);
        const values = cells.map(td => JSON.stringify(td.textContent.trim()));
        csvRows.push(values.join(','));
      });
      const blob = new Blob([csvRows.join('\\n')], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'api-blame-report.csv';
      a.click();
      URL.revokeObjectURL(url);
    });

    updateCount();
  })();
`;

export const generateHtmlReport = (histories: ReadonlyMap<string, SymbolHistory>): string => {
  const sorted = Array.from(histories.entries()).sort(
    ([, a], [, b]) => b.removalConfidence - a.removalConfidence,
  );

  const kinds = [...new Set(sorted.map(([, h]) => h.symbol.kind))].sort();
  const kindOptions = kinds
    .map(k => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`)
    .join('');

  const rows = sorted.map(([key, history]) => symbolRow(key, history)).join('\n');
  const total = histories.size;
  const generatedAt = new Date().toISOString();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>api-blame report</title>
  <style>${css}</style>
</head>
<body>
  <h1>api-blame Report</h1>
  <p class="meta">Generated: ${escapeHtml(generatedAt)} &mdash; ${total} total export${total !== 1 ? 's' : ''}</p>
  <div class="controls">
    <input id="search" class="search" type="search" placeholder="Filter by symbol name…" aria-label="Filter symbols">
    <select id="kind-filter" aria-label="Filter by kind">
      <option value="">All kinds</option>
      ${kindOptions}
    </select>
    <span id="visible-count" class="count"></span>
    <button id="export-csv" class="export-btn">Export CSV</button>
  </div>
  <div class="table-wrap">
    <table id="symbols-table" aria-label="Symbol report">
      <thead>
        <tr>
          <th></th>
          <th data-sort="name">Name<span class="sort-arrow"> ↕</span></th>
          <th>Kind</th>
          <th>File</th>
          <th data-sort="blast" class="num">Blast Radius<span class="sort-arrow"> ↕</span></th>
          <th data-sort="confidence" class="sorted">Confidence<span class="sort-arrow"> ▼</span></th>
          <th>Trend</th>
          <th>Single Consumer</th>
          <th>Sparkline</th>
        </tr>
      </thead>
      <tbody id="symbols-tbody">
        ${rows}
      </tbody>
    </table>
  </div>
  <script>${js}</script>
</body>
</html>`;
};
