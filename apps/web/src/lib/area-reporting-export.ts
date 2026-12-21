/**
 * SHEHSWAR ONE360 — Universal Area Reporting PDF, Print & Excel Export Engine
 *
 * Powers PDF Export, Print Preview, Direct Printing, and Excel (.xls) Export
 * for ALL 38 geographical reports, including:
 * - Company name & logo header
 * - Geographical scope, date range, applied filters, generation date & page numbers
 * - Automatic Landscape orientation for wide detailed reports
 * - Separate page per dealer for "Party Ledger Simple — Separate"
 * - Exact parity with on-screen financial figures
 */
import { stripEntityCode } from './display-cleanup';

export interface AreaReportExportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  format?: 'text' | 'currency' | 'number' | 'percent' | 'date' | 'badge';
}

export interface AreaReportExportRow {
  id: string;
  cells: Record<string, any>;
  childColumns?: AreaReportExportColumn[];
  children?: AreaReportExportRow[];
}

export interface AreaReportExportPayload {
  reportKey: string;
  title: string;
  subtitle?: string;
  landscape?: boolean;
  separatePagesPdf?: boolean;
  companyName: string;
  companyLogo?: string;
  scopeSummary: string;
  periodLabel: string;
  appliedFilters: Array<{ label: string; value: string }>;
  generatedAt: string;
  notes?: string[];
  kpis?: Array<{ label: string; formattedValue: string }>;
  columns: AreaReportExportColumn[];
  rows: AreaReportExportRow[];
  totals: Record<string, any>;
  separateSections?: Array<{
    sectionId: string;
    sectionTitle: string;
    sectionSubtitle: string;
    openingBalance: number;
    closingBalance: number;
    columns: AreaReportExportColumn[];
    rows: AreaReportExportRow[];
    totals: Record<string, any>;
  }>;
}

const esc = (v: any): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function formatAreaReportCell(value: any, format?: AreaReportExportColumn['format']): string {
  if (value === null || value === undefined || value === '') return '—';
  if (format === 'currency') {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (format === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value);
    return n.toLocaleString('en-PK');
  }
  if (format === 'percent') {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0.0%';
    return `${n.toFixed(1)}%`;
  }
  if (format === 'date') {
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  return stripEntityCode(String(value)) || String(value);
}

export function generateAreaReportHtml(
  payload: AreaReportExportPayload,
  autoPrint = false,
  visibleColumnKeys?: string[],
): string {
  const cols = visibleColumnKeys?.length
    ? payload.columns.filter((c) => visibleColumnKeys.includes(c.key))
    : payload.columns;

  const isLandscape = Boolean(payload.landscape || cols.length >= 8);
  const genStr = new Date(payload.generatedAt || Date.now()).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const filterChips = (payload.appliedFilters || [])
    .map((f) => `<span class="filter-chip"><strong>${esc(f.label)}:</strong> ${esc(f.value)}</span>`)
    .join('');

  const kpiHtml =
    payload.kpis && payload.kpis.length > 0
      ? `<div class="kpi-grid">${payload.kpis
          .slice(0, 6)
          .map(
            (k) => `<div class="kpi-card"><div class="kpi-label">${esc(k.label)}</div><div class="kpi-val">${esc(k.formattedValue)}</div></div>`,
          )
          .join('')}</div>`
      : '';

  const renderHeaderBlock = (titleOverride?: string, subtitleOverride?: string) => `
    <div class="doc-header">
      <div class="brand-left">
        ${payload.companyLogo ? `<img src="${esc(payload.companyLogo)}" alt="Logo" class="brand-logo" />` : ''}
        <div>
          <div class="company-name">${esc(payload.companyName)}</div>
          <div class="report-title">${esc(titleOverride || payload.title)}</div>
          ${subtitleOverride || payload.subtitle ? `<div class="report-sub">${esc(subtitleOverride || payload.subtitle)}</div>` : ''}
        </div>
      </div>
      <div class="meta-right">
        <div><strong>Scope:</strong> ${esc(payload.scopeSummary)}</div>
        <div><strong>Period:</strong> ${esc(payload.periodLabel)}</div>
        <div><strong>Generated:</strong> ${esc(genStr)}</div>
      </div>
    </div>
    ${filterChips ? `<div class="filter-bar">${filterChips}</div>` : ''}
  `;

  const renderTable = (
    tableCols: AreaReportExportColumn[],
    tableRows: AreaReportExportRow[],
    totals: Record<string, any>,
    openingRow?: { label: string; balance: number },
  ) => `
    <table class="data-table">
      <thead>
        <tr>
          ${tableCols.map((c) => `<th style="text-align:${c.align || 'left'}">${esc(c.label)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${
          openingRow
            ? `<tr class="opening-row">
                <td colspan="${Math.max(1, tableCols.length - 1)}" style="font-weight:700">${esc(openingRow.label)}</td>
                <td style="text-align:right;font-family:monospace;font-weight:700">${formatAreaReportCell(openingRow.balance, 'currency')}</td>
              </tr>`
            : ''
        }
        ${
          tableRows.length === 0
            ? `<tr><td colspan="${tableCols.length}" style="text-align:center;padding:18px;color:#64748b">No records found for selected filters.</td></tr>`
            : tableRows
                .map((row, idx) => {
                  const hasChildren = Boolean(row.children && row.children.length > 0 && row.childColumns && row.childColumns.length > 0);
                  const mainTr = `<tr class="${idx % 2 === 1 ? 'alt' : ''} ${hasChildren ? 'group-parent-row' : ''}">
                    ${tableCols
                      .map((c) => {
                        const raw = row.cells?.[c.key];
                        const formatted = formatAreaReportCell(raw, c.format);
                        const isNum = c.format === 'currency' || c.format === 'number' || c.format === 'percent';
                        return `<td style="text-align:${c.align || 'left'};${isNum ? 'font-family:monospace;white-space:nowrap;' : ''}${hasChildren ? 'font-weight:700;' : ''}">${esc(formatted)}</td>`;
                      })
                      .join('')}
                  </tr>`;
                  if (!hasChildren) return mainTr;

                  const cCols = row.childColumns!;
                  const childTable = `
                    <tr class="child-container-row">
                      <td colspan="${tableCols.length}" style="padding:4px 8px 8px 18px;background:#fafcff;">
                        <table class="child-table">
                          <thead>
                            <tr>
                              ${cCols.map((cc) => `<th style="text-align:${cc.align || 'left'}">${esc(cc.label)}</th>`).join('')}
                            </tr>
                          </thead>
                          <tbody>
                            ${row.children!
                              .map(
                                (ch, cIdx) => `<tr class="${cIdx % 2 === 1 ? 'child-alt' : ''}">
                                  ${cCols
                                    .map((cc) => {
                                      const cRaw = ch.cells?.[cc.key];
                                      const cFmt = formatAreaReportCell(cRaw, cc.format);
                                      const cNum = cc.format === 'currency' || cc.format === 'number' || cc.format === 'percent';
                                      return `<td style="text-align:${cc.align || 'left'};${cNum ? 'font-family:monospace;white-space:nowrap;' : ''}">${esc(cFmt)}</td>`;
                                    })
                                    .join('')}
                                </tr>`,
                              )
                              .join('')}
                          </tbody>
                        </table>
                      </td>
                    </tr>`;
                  return mainTr + childTable;
                })
                .join('')
        }
      </tbody>
      ${
        totals && Object.keys(totals).length > 0
          ? `<tfoot>
              <tr>
                ${tableCols
                  .map((c) => {
                    const val = totals[c.key];
                    const formatted = val !== undefined && val !== null ? formatAreaReportCell(val, c.format) : '';
                    const isNum = c.format === 'currency' || c.format === 'number' || c.format === 'percent';
                    return `<td style="text-align:${c.align || 'left'};${isNum ? 'font-family:monospace;white-space:nowrap;' : ''}">${esc(formatted)}</td>`;
                  })
                  .join('')}
              </tr>
            </tfoot>`
          : ''
      }
    </table>
  `;

  let bodyHtml = '';
  if (payload.separatePagesPdf && payload.separateSections && payload.separateSections.length > 0) {
    bodyHtml = payload.separateSections
      .map(
        (sec, i) => `
        <div class="${i < payload.separateSections!.length - 1 ? 'page-break' : ''}">
          ${renderHeaderBlock(`Party Ledger — ${sec.sectionTitle}`, sec.sectionSubtitle)}
          <div class="kpi-grid">
            <div class="kpi-card"><div class="kpi-label">Opening Balance</div><div class="kpi-val">PKR ${formatAreaReportCell(sec.openingBalance, 'currency')}</div></div>
            <div class="kpi-card"><div class="kpi-label">Closing Balance</div><div class="kpi-val">PKR ${formatAreaReportCell(sec.closingBalance, 'currency')}</div></div>
            <div class="kpi-card"><div class="kpi-label">Transactions</div><div class="kpi-val">${sec.rows.length}</div></div>
          </div>
          ${renderTable(sec.columns, sec.rows, sec.totals, { label: 'Opening Balance Brought Forward', balance: sec.openingBalance })}
        </div>
      `,
      )
      .join('');
  } else {
    bodyHtml = `
      ${renderHeaderBlock()}
      ${kpiHtml}
      ${renderTable(cols, payload.rows, payload.totals)}
      ${
        payload.notes && payload.notes.length > 0
          ? `<div class="notes-box">${payload.notes.map((n) => `<div>• ${esc(n)}</div>`).join('')}</div>`
          : ''
      }
    `;
  }

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(payload.title)} — ${esc(payload.companyName)}</title>
  <style>
    @page {
      size: A4 ${isLandscape ? 'landscape' : 'portrait'};
      margin: 12mm 10mm 14mm 10mm;
      @bottom-right {
        content: "Page " counter(page) " of " counter(pages);
        font-size: 8pt;
        color: #64748b;
      }
    }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; font-size: 8.5pt; }
    .doc-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e293b; padding-bottom: 8px; margin-bottom: 8px; gap: 12px; }
    .brand-left { display: flex; align-items: center; gap: 10px; }
    .brand-logo { height: 42px; width: auto; max-width: 110px; object-fit: contain; }
    .company-name { font-size: 13pt; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.02em; }
    .report-title { font-size: 11pt; font-weight: 700; color: #1d4ed8; margin-top: 2px; }
    .report-sub { font-size: 7.8pt; color: #475569; margin-top: 1px; }
    .meta-right { text-align: right; font-size: 7.8pt; color: #334155; line-height: 1.45; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .filter-chip { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px 7px; font-size: 7.4pt; color: #334155; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; margin-bottom: 10px; }
    .kpi-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; background: #f8fafc; }
    .kpi-label { font-size: 6.8pt; text-transform: uppercase; font-weight: 700; color: #64748b; }
    .kpi-val { font-size: 9.5pt; font-weight: 800; color: #0f172a; font-family: monospace; margin-top: 2px; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 7.8pt; }
    .data-table thead { display: table-header-group; }
    .data-table tfoot { display: table-footer-group; }
    .data-table tr { page-break-inside: avoid; break-inside: avoid; }
    .data-table th { background: #1e293b; color: #f8fafc; padding: 5px 6px; font-weight: 700; border: 1px solid #1e293b; }
    .data-table td { padding: 4.5px 6px; border: 1px solid #e2e8f0; vertical-align: top; }
    .data-table tr.alt { background: #f8fafc; }
    .data-table tr.group-parent-row { background: #eff6ff; border-top: 1.5px solid #94a3b8; }
    .data-table tr.opening-row { background: #eff6ff; }
    .data-table tr.child-container-row { page-break-inside: auto; break-inside: auto; }
    .child-table { width: 100%; border-collapse: collapse; font-size: 7.2pt; margin: 2px 0; }
    .child-table thead { display: table-header-group; }
    .child-table th { background: #e2e8f0; color: #1e293b; padding: 3.5px 5px; font-weight: 700; border: 1px solid #cbd5e1; }
    .child-table td { padding: 3.5px 5px; border: 1px solid #e2e8f0; vertical-align: top; }
    .child-table tr.child-alt { background: #f8fafc; }
    .data-table tfoot td { background: #f1f5f9; font-weight: 800; border-top: 2px solid #475569; color: #0f172a; }
    .notes-box { margin-top: 10px; padding: 6px 10px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 5px; font-size: 7.3pt; color: #475569; line-height: 1.5; }
    .page-break { page-break-after: always; }
    .footer-line { margin-top: 10px; display: flex; justify-content: space-between; font-size: 7pt; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 5px; }
    .screen-toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 8px 14px; display: flex; justify-content: space-between; align-items: center; margin: -12px -12px 12px -12px; z-index: 50; }
    .screen-toolbar button { background: #059669; color: #fff; border: none; border-radius: 5px; padding: 5px 12px; font-weight: 700; font-size: 11px; cursor: pointer; margin-left: 6px; }
    .screen-toolbar .btn-close { background: #475569; }
    @media print { .screen-toolbar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  ${autoPrint ? `<div class="screen-toolbar"><div><strong>${esc(payload.title)}</strong> — ${esc(payload.companyName)} (${payload.rows.length} group/record row(s))</div><div><button onclick="window.print()">Download / Print PDF</button><button class="btn-close" onclick="window.close()">Close</button></div></div>` : ''}
  ${bodyHtml}
  <div class="footer-line">
    <span>SHEHSWAR ONE360 ERP — Authoritative Geographical Financial Report</span>
    <span>Generated on ${esc(genStr)}</span>
  </div>
  ${autoPrint ? `<script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>` : ''}
</body>
</html>`;
}

export function exportAreaReportToPdf(
  payload: AreaReportExportPayload,
  visibleColumnKeys?: string[],
): void {
  const html = generateAreaReportHtml(payload, true, visibleColumnKeys);
  const w = window.open('', '_blank', 'width=1200,height=850');
  if (!w) {
    alert('Popup blocked! Please allow popups to print or download PDF.');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

export function directPrintAreaReport(
  payload: AreaReportExportPayload,
  visibleColumnKeys?: string[],
): void {
  const html = generateAreaReportHtml(payload, false, visibleColumnKeys);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => document.body.removeChild(iframe), 1500);
    }, 300);
  }
}

export function exportAreaReportToExcel(
  payload: AreaReportExportPayload,
  visibleColumnKeys?: string[],
): void {
  const cols = visibleColumnKeys?.length
    ? payload.columns.filter((c) => visibleColumnKeys.includes(c.key))
    : payload.columns;

  const headerRows = `
    <tr><th colspan="${cols.length}" style="font-size:14pt;text-align:left;background:#1e293b;color:#fff;padding:8px">${esc(payload.companyName)} — ${esc(payload.title)}</th></tr>
    <tr><td colspan="${cols.length}" style="font-size:10pt;background:#f8fafc">Scope: ${esc(payload.scopeSummary)} | Period: ${esc(payload.periodLabel)}</td></tr>
    <tr>${cols.map((c) => `<th style="background:#334155;color:#fff;font-weight:bold;border:1px solid #cbd5e1;padding:5px">${esc(c.label)}</th>`).join('')}</tr>
  `;

  const dataRows = payload.rows
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => {
            const raw = r.cells?.[c.key];
            const isNum = c.format === 'currency' || c.format === 'number';
            const val = isNum && Number.isFinite(Number(raw)) ? Number(raw) : formatAreaReportCell(raw, c.format);
            return `<td style="border:1px solid #e2e8f0;padding:4px;text-align:${c.align || 'left'}">${esc(val)}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');

  const totalsRow =
    payload.totals && Object.keys(payload.totals).length > 0
      ? `<tr>${cols
          .map((c) => {
            const raw = payload.totals[c.key];
            const isNum = c.format === 'currency' || c.format === 'number';
            const val =
              raw === undefined || raw === null
                ? ''
                : isNum && Number.isFinite(Number(raw))
                  ? Number(raw)
                  : formatAreaReportCell(raw, c.format);
            return `<td style="background:#f1f5f9;font-weight:bold;border:1px solid #94a3b8;padding:5px;text-align:${c.align || 'left'}">${esc(val)}</td>`;
          })
          .join('')}</tr>`
      : '';

  const excelHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
    <head><meta charset="utf-8" /></head>
    <body><table>${headerRows}${dataRows}${totalsRow}</table></body>
  </html>`;

  const blob = new Blob([excelHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = payload.title.replace(/[^a-zA-Z0-9_-]+/g, '_');
  a.href = url;
  a.download = `${safeName}_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
