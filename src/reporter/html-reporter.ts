import type { SymbolHistory } from '../git/history-analyzer.js';

type HtmlReporterOptions = {
  readonly title?: string;
};

const escapeHtml = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const confidenceBadge = (confidence: number): string => {
  const pct = Math.round(confidence * 100);
  const color =
    confidence >= 0.7 ? '#e74c3c' : confidence >= 0.4 ? '#f39c12' : '#27ae60';
  return `<span style="background:${color};color:#fff;padding:2px 8px;border-radius:12px;font-size:0.85em">${pct}%</span>`;
};

const sparkline = (values: readonly number[]): string => {
  if (values.length === 0) return '';
  const max = Math.max(...values, 1);
  const bars = values
    .map(v => {
      const height = Math.round((v / max) * 20);
      return `<span style="display:inline-block;width:6px;height:${height}px;background:#3498db;vertical-align:bottom;margin:0 1px"></span>`;
    })
    .join('');
  return `<span title="Usage trend">${bars}</span>`;
};

const symbolRow = (history: SymbolHistory): string => {
  const blastRadius = history.callsiteHistory.filter(e => !e.callsite.isTestFile).length;
  const trendValues = history.usageTrends.map(t => t.callsiteCount);

  return `
  <tr>
    <td>${escapeHtml(history.symbolName)}</td>
    <td><code>${escapeHtml(history.filePath)}</code></td>
    <td>${blastRadius}</td>
    <td>${confidenceBadge(history.removalConfidence)}</td>
    <td>${history.isDecreasing ? '↓ Decreasing' : '→ Stable'}</td>
    <td>${sparkline(trendValues)}</td>
  </tr>`;
};

export const generateHtmlReport = (
  histories: Map<string, SymbolHistory>,
  options: HtmlReporterOptions = {},
): string => {
  const title = options.title ?? 'api-blame Report';
  const rows = Array.from(histories.values()).map(symbolRow).join('\n');
  const generatedAt = new Date().toISOString();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 2rem; background: #f8f9fa; }
    h1 { color: #2c3e50; }
    table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,.1); }
    th { background: #2c3e50; color: #fff; padding: 10px 14px; text-align: left; }
    td { padding: 10px 14px; border-bottom: 1px solid #ecf0f1; }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: #f0f4f8; }
    code { font-size: 0.85em; background: #ecf0f1; padding: 1px 4px; border-radius: 3px; }
    input[type=search] { padding: 8px 12px; width: 300px; border: 1px solid #ccc; border-radius: 6px; margin-bottom: 1rem; }
    .meta { color: #7f8c8d; font-size: 0.9em; margin-bottom: 1rem; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p class="meta">Generated at ${escapeHtml(generatedAt)} &bull; ${histories.size} exports analyzed</p>
  <input type="search" id="search" placeholder="Filter symbols…" oninput="filterTable(this.value)">
  <table id="table">
    <thead>
      <tr>
        <th onclick="sortTable(0)" style="cursor:pointer">Symbol ↕</th>
        <th onclick="sortTable(1)" style="cursor:pointer">File ↕</th>
        <th onclick="sortTable(2)" style="cursor:pointer">Blast Radius ↕</th>
        <th onclick="sortTable(3)" style="cursor:pointer">Removal Confidence ↕</th>
        <th>Trend</th>
        <th>Sparkline</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  <script>
    function filterTable(query) {
      const q = query.toLowerCase();
      document.querySelectorAll('#table tbody tr').forEach(row => {
        row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    }
    function sortTable(col) {
      const tbody = document.querySelector('#table tbody');
      const rows = Array.from(tbody.rows);
      rows.sort((a, b) => {
        const at = a.cells[col].textContent.trim();
        const bt = b.cells[col].textContent.trim();
        return isNaN(at) ? at.localeCompare(bt) : Number(at) - Number(bt);
      });
      rows.forEach(r => tbody.appendChild(r));
    }
  </script>
</body>
</html>`;
};
