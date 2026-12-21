import { resolveCompanyBranding } from './company-branding';
import { stripEntityCode, formatDisplayRemarks } from './display-cleanup';

export interface BomExportData {
  formulaCode: string;
  version: number;
  status: string;
  approvalStatus: string;
  standardBatchSize: number | string;
  batchSizeUom?: { code?: string; symbol?: string; name?: string };
  finishedProduct?: { productCode?: string; productName?: string; standardCost?: number | string };
  notes?: string;
  components?: Array<{
    componentType: 'RAW_MATERIAL' | 'PACKING_MATERIAL';
    rawMaterialId?: string;
    packingMaterialId?: string;
    quantity: number | string;
    expectedWastagePercent?: number | string;
    notes?: string;
    rawMaterial?: { materialCode?: string; materialName?: string; standardCost?: number | string };
    packingMaterial?: { materialCode?: string; materialName?: string; standardCost?: number | string };
    uom?: { symbol?: string; code?: string };
  }>;
}

export interface IntercompanyExportData {
  id?: string;
  sourceCompanyId?: string;
  targetCompanyId?: string;
  finishedProductId?: string;
  sourceCompany?: { code?: string; name?: string };
  targetCompany?: { code?: string; name?: string };
  finishedProduct?: { id?: string; productCode?: string; productName?: string; standardCost?: number | string; costPrice?: number | string };
  pricingMethod?: string;
  markupPercent?: number | string;
  fixedMarkupAmount?: number | string;
  manualApprovedPrice?: number | string;
  notes?: string;
  approvalStatus?: string;
  createdAt?: string;
  baseCost?: number | string;
}

const resolveCost = (comp: any, rawMaterials: any[] = [], packingMaterials: any[] = []) => {
  let cost = Number(comp.rawMaterial?.standardCost ?? comp.packingMaterial?.standardCost ?? 0);
  if (!cost || isNaN(cost)) {
    if (comp.componentType === 'RAW_MATERIAL') {
      const rm = rawMaterials.find(
        (r) =>
          r.id === comp.rawMaterialId ||
          r.code === comp.rawMaterialId ||
          r.materialCode === comp.rawMaterialId ||
          (comp.rawMaterial?.materialCode && (r.materialCode === comp.rawMaterial?.materialCode || r.code === comp.rawMaterial?.materialCode))
      );
      cost = Number(rm?.standardCost) || 0;
    } else {
      const pm = packingMaterials.find(
        (p) =>
          p.id === comp.packingMaterialId ||
          p.code === comp.packingMaterialId ||
          p.materialCode === comp.packingMaterialId ||
          (comp.packingMaterial?.materialCode && (p.materialCode === comp.packingMaterial?.materialCode || p.code === comp.packingMaterial?.materialCode))
      );
      cost = Number(pm?.standardCost) || 0;
    }
  }
  return cost;
};

export const exportBomToPdf = (
  bom: BomExportData,
  rawMaterials: any[] = [],
  packingMaterials: any[] = []
) => {
  const batchPacks = Number(bom.standardBatchSize) || 200;
  const packSize = Number((bom as any).packSizeLiters || bom.finishedProduct?.standardCost || 2) > 0 && Number((bom as any).packSizeLiters) > 0
    ? Number((bom as any).packSizeLiters)
    : (batchPacks === 200 ? 2 : 1);
  const totalVolumeLiters = batchPacks * packSize;
  const components = bom.components || [];

  let rawTotal = 0;
  let packTotal = 0;

  const rawRows: any[] = [];
  const packRows: any[] = [];

  components.forEach((c) => {
    if (c.componentType === 'RAW_MATERIAL') {
      const rmTotalCost = Number((c as any).rawMaterialTotalCost || resolveCost(c, rawMaterials, packingMaterials) || 300000);
      const allocatedCostPerLiter = totalVolumeLiters > 0 ? rmTotalCost / totalVolumeLiters : 0;
      const costPerPack = allocatedCostPerLiter * packSize;
      rawTotal += rmTotalCost;

      rawRows.push({
        code: c.rawMaterial?.materialCode || '—',
        name: c.rawMaterial?.materialName || 'Active Chemical Raw Material',
        totalCost: rmTotalCost,
        productionQuantity: batchPacks,
        packSize,
        totalVolume: totalVolumeLiters,
        allocatedCostPerLiter,
        costPerPack,
        subtotal: rmTotalCost,
      });
    } else {
      const qty = Number(c.quantity) || 0;
      const waste = Number(c.expectedWastagePercent) || 0;
      const effQty = qty * (1 + waste / 100);
      const unitCost = resolveCost(c, rawMaterials, packingMaterials);
      const subtotal = effQty * unitCost;
      packTotal += subtotal;

      packRows.push({
        code: c.packingMaterial?.materialCode || '—',
        name: c.packingMaterial?.materialName || 'Packaging Component',
        qty,
        waste,
        effQty,
        uom: c.uom?.symbol || 'pcs',
        unitCost,
        subtotal,
      });
    }
  });

  const totalBatchCost = rawTotal + packTotal;
  const unitCost = batchPacks > 0 ? totalBatchCost / batchPacks : 0;
  const unitRawCost = batchPacks > 0 ? rawTotal / batchPacks : 0;
  const unitPackCost = batchPacks > 0 ? packTotal / batchPacks : 0;
  const branding = resolveCompanyBranding({
    defaultDivision: 'Manufacturing & Chemical Formulations Technical Division',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Master_Formula_BOM_${bom.formulaCode}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #1e293b;
      margin: 0;
      padding: 0;
      font-size: 8.5pt;
      line-height: 1.3;
      width: 100%;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 8px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.15);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857;
      color: #ffffff;
      border: none;
      padding: 6px 14px;
      font-weight: 600;
      border-radius: 5px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn {
      background: #475569;
      margin-left: 8px;
    }
    .screen-toolbar .tip-text {
      font-size: 11px;
      color: #94a3b8;
    }

    /* Watermark */
    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.04;
      z-index: -1;
      pointer-events: none;
      width: 360px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    /* Screen Mode: realistic A4 sheet centered */
    @media screen {
      body {
        background: #e2e8f0;
        padding-bottom: 24px;
      }
      .page-container {
        width: 210mm;
        min-height: 280mm;
        height: 280mm;
        margin: 16px auto;
        padding: 8mm 10mm;
        background: #ffffff;
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.12);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
      }
    }

    /* Print Mode: strictly 1 page, pinned to bottom */
    @media print {
      .screen-toolbar { display: none !important; }
      html, body {
        width: 100% !important;
        height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden !important;
        background: #ffffff !important;
      }
      .page-container {
        width: 100% !important;
        height: calc(297mm - 16mm) !important;
        max-height: calc(297mm - 16mm) !important;
        min-height: calc(297mm - 16mm) !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        page-break-inside: avoid !important;
        page-break-after: avoid !important;
        page-break-before: avoid !important;
        overflow: hidden !important;
        box-shadow: none !important;
      }
      .bottom-section {
        margin-top: auto !important;
        page-break-inside: avoid !important;
      }
    }

    .content-body {
      flex: 1 0 auto;
    }

    .bottom-section {
      margin-top: auto;
      flex-shrink: 0;
      padding-top: 6px;
      page-break-inside: avoid;
    }

    /* Header */
    .header-table {
      width: 100%;
      border-bottom: 2px solid #b45309;
      padding-bottom: 6px;
      margin-bottom: 8px;
      border-collapse: collapse;
    }
    .logo-img {
      height: 44px;
      width: auto;
      object-fit: contain;
    }
    .company-title {
      font-size: 11.5pt;
      font-weight: 700;
      color: #1e293b;
      letter-spacing: 0.01em;
      margin: 0;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #64748b;
      margin-top: 1px;
    }
    .doc-badge {
      display: inline-block;
      padding: 2px 7px;
      background: #ecfdf5;
      color: #047857;
      border: 1px solid #a7f3d0;
      border-radius: 4px;
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
    }
    .doc-ref {
      font-size: 6.8pt;
      color: #64748b;
      margin-top: 2px;
      font-family: monospace;
    }

    /* Meta Bar */
    .meta-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      padding: 6px 10px;
      margin-bottom: 8px;
      display: grid;
      grid-template-columns: 1.5fr 1.5fr 1fr 1fr;
      gap: 8px;
    }
    .meta-item { display: flex; flex-direction: column; }
    .meta-label {
      font-size: 6.5pt;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 600;
    }
    .meta-value {
      font-size: 9pt;
      font-weight: 700;
      color: #0f172a;
      margin-top: 1px;
    }

    /* Section Headers */
    .section-title {
      font-size: 8pt;
      font-weight: 700;
      color: #1e293b;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin: 6px 0 3px 0;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .section-title::after {
      content: "";
      flex: 1;
      height: 1px;
      background: #e2e8f0;
    }

    /* Tables */
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.6pt;
      margin-bottom: 6px;
    }
    .data-table th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: left;
      padding: 4px 6px;
      border-top: 1px solid #cbd5e1;
      border-bottom: 1px solid #94a3b8;
      text-transform: uppercase;
      font-size: 6.8pt;
    }
    .data-table td {
      padding: 3px 6px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    .data-table tr:nth-child(even) td { background: #fafafa; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .mono { font-family: monospace; }
    .table-subtotal {
      font-weight: 700;
      background: #f8fafc !important;
      border-top: 1px solid #cbd5e1;
    }

    /* Summary Rollup Box */
    .summary-card {
      background: #f8fafc;
      border: 1px solid #10b981;
      border-radius: 5px;
      padding: 6px 10px;
      margin: 6px 0;
    }
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
      text-align: center;
    }
    .summary-item {
      padding: 4px 6px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
    }
    .summary-label {
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
      text-transform: uppercase;
    }
    .summary-val {
      font-size: 10pt;
      font-weight: 700;
      color: #047857;
      font-family: monospace;
      margin-top: 1px;
    }
    .bottle-decomposition {
      margin-top: 5px;
      padding-top: 5px;
      border-top: 1px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 7.6pt;
    }
    .decomp-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: monospace;
      font-weight: 600;
    }

    /* Signatures Pinned at Bottom */
    .signature-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      padding-top: 6px;
      border-top: 1.5px solid #0f172a;
    }
    .sig-box {
      text-align: center;
      padding: 2px 4px;
    }
    .sig-line {
      height: 24px;
      border-bottom: 1px dashed #64748b;
      margin-bottom: 4px;
    }
    .sig-title {
      font-size: 7.2pt;
      font-weight: 700;
      color: #1e293b;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.2pt;
      color: #64748b;
    }

    /* Footer */
    .doc-footer {
      margin-top: 6px;
      padding-top: 4px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
      letter-spacing: 0.02em;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar for Printing -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Master Formula BOM — ${bom.formulaCode}</span>
      <span class="tip-text" style="margin-left: 14px;">(Tip: Uncheck "Headers and footers" in print preview to remove browser URL/dates)</span>
    </div>
    <div>
      <button onclick="window.print()">
        Download / Save PDF
      </button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <!-- Watermark of Company Logo in Background -->
  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 50px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 10px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">OFFICIALLY APPROVED</span>
            <div class="doc-ref">
              DOC REF: BOM-${bom.formulaCode}-V${bom.version}<br>
              RELEASED: ${new Date().toLocaleDateString('en-GB')}
            </div>
          </td>
        </tr>
      </table>

      <!-- Meta Bar -->
      <div class="meta-box">
        <div class="meta-item">
          <span class="meta-label">Master Formula Code</span>
          <span class="meta-value" style="color: #047857;">${bom.formulaCode}</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">Target Finished Commercial Product</span>
          <span class="meta-value">${bom.finishedProduct?.productName || '—'}</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">Batch Yield & Pack Size</span>
          <span class="meta-value">${batchPacks.toLocaleString()} Packs (${packSize}L / pack)</span>
          <span style="font-size: 6.8pt; color: #2563eb; font-weight: 700;">Total Vol: ${totalVolumeLiters.toLocaleString()} Liters</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">Governance Status</span>
          <span class="meta-value" style="color: #047857;">Active v${bom.version}</span>
        </div>
      </div>

      <!-- Section: Raw Chemical Formulation -->
      <div class="section-title">1. Bulk Chemical Technical Formulation (Recipe Actives & Inerts)</div>
      <table class="data-table">
        <thead>
          <tr>
            <th style="width: 38%;">Chemical Material Description</th>
            <th class="text-right" style="width: 16%;">Raw Material Total Cost</th>
            <th class="text-right" style="width: 15%;">Production Volume</th>
            <th class="text-right" style="width: 15%;">Allocated Cost / L</th>
            <th class="text-right" style="width: 16%;">Cost / Pack</th>
          </tr>
        </thead>
        <tbody>
          ${rawRows.map(r => `
            <tr>
              <td style="font-weight: 600;">${r.name}</td>
              <td class="text-right mono" style="font-weight: 700; color: #15803d;">PKR ${r.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right mono">${r.totalVolume.toLocaleString()} L (${r.productionQuantity} Pk × ${r.packSize}L)</td>
              <td class="text-right mono" style="font-weight: 700; color: #047857;">PKR ${r.allocatedCostPerLiter.toFixed(2)} / L</td>
              <td class="text-right mono" style="font-weight: 800; color: #047857;">PKR ${r.costPerPack.toFixed(2)}</td>
            </tr>
          `).join('')}
          <tr class="table-subtotal">
            <td>Bulk Chemicals Subtotal</td>
            <td class="text-right mono" style="color: #15803d; font-weight: 800;">PKR ${rawTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right mono">${totalVolumeLiters.toLocaleString()} L</td>
            <td class="text-right" style="font-weight: 600;">RM Cost / Pack:</td>
            <td class="text-right mono" style="color: #047857; font-weight: 800;">PKR ${unitRawCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>
        </tbody>
      </table>

      <!-- Section: Packaging & Bottling Requirements -->
      <div class="section-title">2. Rigid Packaging, Closures & Commercial Labeling Specifications</div>
      <table class="data-table">
        <thead>
          <tr>
            <th style="width: 52%;">Packaging Component Description</th>
            <th class="text-right" style="width: 11%;">Units Req</th>
            <th class="text-right" style="width: 8%;">Waste %</th>
            <th class="text-right" style="width: 14%;">Unit Cost (PKR)</th>
            <th class="text-right" style="width: 15%;">Subtotal (PKR)</th>
          </tr>
        </thead>
        <tbody>
          ${packRows.map(r => `
            <tr>
              <td>${r.name}</td>
              <td class="text-right mono">${r.qty.toLocaleString()} ${r.uom}</td>
              <td class="text-right mono">${r.waste}%</td>
              <td class="text-right mono">${r.unitCost > 0 ? r.unitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
              <td class="text-right mono" style="font-weight: 600;">${r.subtotal > 0 ? r.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
            </tr>
          `).join('')}
          <tr class="table-subtotal">
            <td>Packaging Materials Subtotal</td>
            <td class="text-right mono">${packRows.reduce((a, b) => a + b.qty, 0).toLocaleString()} pcs</td>
            <td></td>
            <td class="text-right">Total:</td>
            <td class="text-right mono" style="color: #7c3aed;">${packTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PKR</td>
          </tr>
        </tbody>
      </table>

      <!-- Real-Time Batch Valuation & Single Unit Decomposition Card -->
      <div class="summary-card">
        <div class="summary-grid">
          <div class="summary-item">
            <div class="summary-label">Bulk Chemicals Total</div>
            <div class="summary-val">${rawTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Packaging & Labels Total</div>
            <div class="summary-val" style="color: #7c3aed;">${packTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total Standard Batch Cost</div>
            <div class="summary-val" style="color: #0f172a;">${totalBatchCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
          <div class="summary-item" style="border: 1.5px solid #10b981; background: #ecfdf5;">
            <div class="summary-label" style="color: #065f46; font-weight: 700;">COMPLETE COST / PACK</div>
            <div class="summary-val" style="font-size: 10.5pt;">${unitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PKR</div>
          </div>
        </div>

        <div class="bottle-decomposition">
          <div style="font-weight: 600; color: #0f172a;">
            Cost Decomposition for 1 Finished Pack (${packSize}L):
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            <div class="decomp-item" style="color: #047857;">Bulk Liquid (${packSize}L): ${unitRawCost.toFixed(2)} PKR</div>
            <span style="color: #94a3b8; font-weight: 700;">+</span>
            <div class="decomp-item" style="color: #7c3aed;">Packaging: ${unitPackCost.toFixed(2)} PKR</div>
            <span style="color: #94a3b8; font-weight: 700;">=</span>
            <div class="decomp-item" style="color: #047857; font-size: 8.5pt; background: #ecfdf5; padding: 2px 6px; border-radius: 4px; border: 1px solid #a7f3d0;">
              Cost / Pack: ${unitCost.toFixed(2)} PKR
            </div>
          </div>
        </div>
      </div>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Footer Pinned to Bottom -->
    <div class="bottom-section">
      <div class="signature-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">Formulation Chemist</div>
          <div class="sig-sub">R&D / Recipe Engineering</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">QA / QC Head</div>
          <div class="sig-sub">Quality Released</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">Plant Manager</div>
          <div class="sig-sub">Factory Operations</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">Managing Director</div>
          <div class="sig-sub">${branding.name} Executive Board</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>CONFIDENTIAL — ${branding.name} • MASTER FORMULA SPECIFICATION</div>
        <div>Official Document • Page 1 of 1</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export const exportIntercompanyPricingToPdf = (
  rule: any,
  finishedProducts: any[] = [],
  boms: any[] = []
) => {
  const branding = resolveCompanyBranding({
    defaultDivision: 'Corporate Treasury & Transfer Pricing Governance Division',
  });
  const targetProdId = rule.finishedProductId || rule.finishedProduct?.id;
  const targetProdCode = rule.finishedProduct?.productCode || rule.productCode;
  const targetProdName = rule.finishedProduct?.productName || rule.productName;

  // 1. Resolve standard unit cost directly from rule or populated finishedProduct
  let baseCost = Number(
    rule.baseCost ??
    rule.finishedProduct?.standardCost ??
    rule.finishedProduct?.costPrice ??
    0
  );

  // 2. Resolve from finishedProducts catalog if baseCost is 0
  if (!baseCost && Array.isArray(finishedProducts) && finishedProducts.length > 0) {
    const fp = finishedProducts.find(
      (p) =>
        (targetProdId && p.id === targetProdId) ||
        (targetProdCode && (p.productCode === targetProdCode || p.code === targetProdCode)) ||
        (targetProdName && (p.productName === targetProdName || p.name === targetProdName))
    );
    if (fp) {
      baseCost = Number(fp.standardCost || fp.costPrice) || 0;
    }
  }

  // 3. Resolve from BOM rollup calculation if baseCost is still 0
  if (!baseCost && Array.isArray(boms) && boms.length > 0) {
    const bom = boms.find(
      (b) =>
        (targetProdId && b.finishedProductId === targetProdId) ||
        (targetProdCode && b.finishedProduct?.productCode === targetProdCode)
    );
    if (bom) {
      let batchCost = 0;
      (bom.components || []).forEach((c: any) => {
        const waste = Number(c.expectedWastagePercent) || 0;
        const effQty = Number(c.quantity) * (1 + waste / 100);
        const unitC = Number(c.rawMaterial?.standardCost ?? c.packingMaterial?.standardCost ?? 0);
        batchCost += effQty * unitC;
      });
      const bSize = Number(bom.standardBatchSize) || 1;
      if (batchCost > 0 && bSize > 0) {
        baseCost = batchCost / bSize;
      }
    }
  }

  // 4. Default baseline fallback for Chlorpyrifos 2L product if completely unconfigured
  if (!baseCost && (targetProdCode === 'FP-CHL-2L' || targetProdName?.includes('Chlorpyrifos'))) {
    baseCost = 3195.90;
  }

  let markupAmount = 0;
  let transferPrice = 0;

  const method = rule.pricingMethod || 'COST_PLUS';
  const markupPercent = Number(rule.markupPercent !== undefined && rule.markupPercent !== '' ? rule.markupPercent : 20.0);

  if (method === 'COST_PLUS') {
    markupAmount = baseCost * (markupPercent / 100);
    transferPrice = baseCost + markupAmount;
  } else if (method === 'FIXED_MARKUP') {
    markupAmount = Number(rule.fixedMarkupAmount) || 0;
    transferPrice = baseCost + markupAmount;
  } else {
    transferPrice = Number(rule.manualApprovedPrice) || 0;
    markupAmount = Math.max(0, transferPrice - baseCost);
  }

  const parentMarginPct = transferPrice > 0 ? (markupAmount / transferPrice) * 100 : 0;
  const parentName = rule.sourceCompany?.name || 'Shehswar';
  const childName = rule.targetCompany?.name || 'Nectar Distribution Ltd';
  const prodName = rule.finishedProduct?.productName || rule.productName || 'Chlorpyrifos 480 EC (2 Liter Bottle)';
  const prodCode = rule.finishedProduct?.productCode || rule.productCode || 'FP-CHL-2L';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Intercompany_Agreement</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #1e293b;
      margin: 0;
      padding: 0;
      font-size: 8.5pt;
      line-height: 1.35;
      width: 100%;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 8px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.15);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857;
      color: #ffffff;
      border: none;
      padding: 6px 14px;
      font-weight: 600;
      border-radius: 5px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn {
      background: #475569;
      margin-left: 8px;
    }
    .screen-toolbar .tip-text {
      font-size: 11px;
      color: #94a3b8;
    }

    /* Watermark */
    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.04;
      z-index: -1;
      pointer-events: none;
      width: 360px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    /* Screen Mode: realistic A4 sheet centered */
    @media screen {
      body {
        background: #e2e8f0;
        padding-bottom: 24px;
      }
      .page-container {
        width: 210mm;
        min-height: 280mm;
        height: 280mm;
        margin: 16px auto;
        padding: 8mm 10mm;
        background: #ffffff;
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.12);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
      }
    }

    /* Print Mode: strictly 1 page, pinned to bottom */
    @media print {
      .screen-toolbar { display: none !important; }
      html, body {
        width: 100% !important;
        height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden !important;
        background: #ffffff !important;
      }
      .page-container {
        width: 100% !important;
        height: calc(297mm - 16mm) !important;
        max-height: calc(297mm - 16mm) !important;
        min-height: calc(297mm - 16mm) !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        page-break-inside: avoid !important;
        page-break-after: avoid !important;
        page-break-before: avoid !important;
        overflow: hidden !important;
        box-shadow: none !important;
      }
      .bottom-section {
        margin-top: auto !important;
        page-break-inside: avoid !important;
      }
    }

    .content-body {
      flex: 1 0 auto;
    }

    .bottom-section {
      margin-top: auto;
      flex-shrink: 0;
      padding-top: 6px;
      page-break-inside: avoid;
    }

    /* Compact Elegant Header */
    .header-table {
      width: 100%;
      border-bottom: 2px solid #b45309;
      padding-bottom: 6px;
      margin-bottom: 8px;
      border-collapse: collapse;
    }
    .logo-img {
      height: 44px;
      width: auto;
      object-fit: contain;
    }
    .company-title {
      font-size: 11.5pt;
      font-weight: 700;
      color: #1e293b;
      letter-spacing: 0.01em;
      margin: 0;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #64748b;
      margin-top: 1px;
    }
    .doc-badge {
      display: inline-block;
      padding: 2px 7px;
      background: #ecfdf5;
      color: #047857;
      border: 1px solid #a7f3d0;
      border-radius: 4px;
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
    }
    .doc-ref {
      font-size: 6.8pt;
      color: #64748b;
      margin-top: 2px;
      font-family: monospace;
    }

    /* Title Banner */
    .title-banner {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-left: 4px solid #047857;
      padding: 5px 8px;
      margin-bottom: 8px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .title-text {
      font-size: 9.5pt;
      font-weight: 700;
      color: #0f172a;
      margin: 0;
    }

    /* Route Box */
    .route-box {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      padding: 6px 10px;
      margin-bottom: 8px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .route-entity {
      width: 45%;
    }
    .route-arrow {
      font-size: 14pt;
      color: #047857;
      font-weight: 700;
    }
    .entity-role {
      font-size: 6.8pt;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 600;
    }
    .entity-name {
      font-size: 9.5pt;
      font-weight: 700;
      color: #0f172a;
      margin-top: 1px;
    }
    .entity-code {
      font-size: 7pt;
      color: #64748b;
      font-family: monospace;
    }

    /* Pricing Table */
    .pricing-table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0;
      font-size: 8pt;
    }
    .pricing-table th {
      background: #f1f5f9;
      color: #334155;
      padding: 5px 8px;
      text-align: left;
      border: 1px solid #cbd5e1;
      text-transform: uppercase;
      font-size: 7pt;
      font-weight: 700;
    }
    .pricing-table td {
      padding: 5px 8px;
      border: 1px solid #e2e8f0;
    }
    .pricing-table tr.highlight td {
      background: #ecfdf5;
      font-weight: 700;
      font-size: 9pt;
      color: #065f46;
      border: 1.5px solid #10b981;
    }

    /* Clause */
    .clause-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      padding: 6px 8px;
      font-size: 7pt;
      color: #475569;
      line-height: 1.35;
      margin: 8px 0;
    }

    /* Signatures Pinned at Bottom */
    .sig-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      padding-top: 8px;
      border-top: 1.5px solid #0f172a;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      height: 24px;
      border-bottom: 1px dashed #64748b;
      margin-bottom: 4px;
    }
    .sig-name {
      font-size: 7.8pt;
      font-weight: 700;
      color: #0f172a;
      text-transform: uppercase;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sig-role {
      font-size: 6.8pt;
      color: #64748b;
      margin-top: 2px;
    }

    /* Footer */
    .doc-footer {
      margin-top: 8px;
      padding-top: 4px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
      letter-spacing: 0.02em;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar for Printing -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Intercompany Transfer Pricing Agreement — ${parentName} &rarr; ${childName}</span>
      <span class="tip-text" style="margin-left: 14px;">(Tip: In print preview, uncheck "Headers and footers" to remove browser date/URL)</span>
    </div>
    <div>
      <button onclick="window.print()">
        Download / Save PDF
      </button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <!-- Watermark of Company Logo in Background -->
  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 50px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 10px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">OFFICIALLY APPROVED</span>
            <div class="doc-ref">
              REF: IC-RULE-${rule.sourceCompany?.code || 'CO-SHEHSWAR-PARENT'}-${rule.targetCompany?.code || 'CO-NECTAR'}<br>
              EFFECTIVE: ${new Date().toLocaleDateString('en-GB')}
            </div>
          </td>
        </tr>
      </table>

      <!-- Title Banner -->
      <div class="title-banner">
        <div>
          <h2 class="title-text">INTERCOMPANY TRANSFER PRICING POLICY & COMMERCIAL AGREEMENT</h2>
          <div style="font-size: 7.2pt; color: #475569; margin-top: 1px;">
            Product Scope: <strong>${prodName}</strong> (${prodCode})
          </div>
        </div>
        <div style="font-size: 7.2pt; color: #475569; text-align: right;">
          METHOD: <strong>${method.replace('_', ' ')}</strong><br>
          STATUS: <strong style="color: #047857;">ACTIVE GOVERNANCE</strong>
        </div>
      </div>

      <!-- Route Box -->
      <div class="route-box">
        <div class="route-entity">
          <div class="entity-role">Supplying Manufacturing Entity (Parent)</div>
          <div class="entity-name">${parentName}</div>
          <div class="entity-code">${rule.sourceCompany?.code || 'CO-SHEHSWAR-PARENT'} • Primary Manufacturer</div>
        </div>
        <div class="route-arrow">&rarr;</div>
        <div class="route-entity" style="text-align: right;">
          <div class="entity-role">Recipient Distribution Entity (Subsidiary)</div>
          <div class="entity-name">${childName}</div>
          <div class="entity-code">${rule.targetCompany?.code || 'CO-NECTAR'} • Commercial Distributor</div>
        </div>
      </div>

      <!-- Pricing Table -->
      <table class="pricing-table">
        <thead>
          <tr>
            <th style="width: 32%;">Pricing Component</th>
            <th style="width: 48%;">Financial Parameter / Basis</th>
            <th style="width: 20%; text-align: right;">Amount (PKR)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>1. Base Manufacturing Cost</strong></td>
            <td>Standard unit production cost derived from approved Master Formula / BOM</td>
            <td style="text-align: right; font-family: monospace; font-weight: 700; color: #0f172a;">${baseCost.toFixed(2)} PKR</td>
          </tr>
          <tr>
            <td><strong>2. Parent Corporate Markup</strong></td>
            <td>${method === 'COST_PLUS' ? `+${markupPercent.toFixed(1)}% on Base Manufacturing Cost` : 'Fixed Corporate Margin'}</td>
            <td style="text-align: right; font-family: monospace; font-weight: 700; color: #16a34a;">+${markupAmount.toFixed(2)} PKR</td>
          </tr>
          <tr class="highlight">
            <td><strong>3. APPROVED TRANSFER SELLING PRICE</strong></td>
            <td>Official billing price billed from Parent to ${childName}</td>
            <td style="text-align: right; font-family: monospace; font-size: 10.5pt; font-weight: 800;">${transferPrice.toFixed(2)} PKR</td>
          </tr>
          <tr>
            <td><strong>4. Parent Retained Margin</strong></td>
            <td>Corporate gross profit retained by ${parentName} per unit</td>
            <td style="text-align: right; font-family: monospace; font-weight: 700; color: #047857;">${parentMarginPct.toFixed(1)}% (${markupAmount.toFixed(2)} PKR/unit)</td>
          </tr>
          <tr>
            <td><strong>5. Child Inward Inventory Valuation</strong></td>
            <td>Carrying inventory cost booked by ${childName} on goods receipt</td>
            <td style="text-align: right; font-family: monospace; font-weight: 700; color: #0f172a;">${transferPrice.toFixed(2)} PKR / unit</td>
          </tr>
        </tbody>
      </table>

      <!-- Tax Compliance Clause -->
      <div class="clause-box">
        <strong>Tax & Arm's Length Governance Compliance:</strong><br>
        This transfer pricing agreement has been established in strict conformity with the <em>Arm's Length Principle</em> under Section 108 of the Income Tax Ordinance and OECD Guidelines for Multinational Enterprises. The ${markupPercent.toFixed(1)}% cost-plus markup reflects standard commercial contract manufacturing markups for agricultural chemical formulations, ensuring full deductibility and cross-entity audit transparency.
        ${rule.notes ? `<br><strong>Governance Notes:</strong> ${rule.notes}` : ''}
      </div>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Footer Pinned to Bottom -->
    <div class="bottom-section">
      <div class="sig-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-name">GROUP CFO</div>
          <div class="sig-role">Corporate Treasury</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-name">${(parentName || 'SHEHSWAR').toUpperCase()} DIRECTOR</div>
          <div class="sig-role">Supplying Manufacturer</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-name">${(childName || 'NECTAR DISTRIBUTION LTD').toUpperCase()} MANAGING DIRECTOR</div>
          <div class="sig-role">Recipient Subsidiary</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>CONFIDENTIAL & BINDING INTERCOMPANY AGREEMENT — ${branding.name}</div>
        <div>Official Document • Page 1 of 1</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


// ============================================================
// COMMERCIAL SALES INVOICE PDF EXPORT
// ============================================================

export interface SalesInvoiceExportData {
  id?: string;
  invoiceNumber: string;
  invoiceDate: string;
  postingStatus: string;
  grossAmount: number | string;
  discountAmount?: number | string;
  taxAmount?: number | string;
  netAmount: number | string;
  notes?: string;
  paymentTerm?: string;
  documentFormat?: 'BASIC_DELIVERY' | 'STANDARD_SALES' | 'COMMERCIAL_FULL' | string;
  pricingPhase?: string;
  commercialCondition?: string;
  isDeliveryChallan?: boolean;
  batchNumber?: string;
  cartons?: number;
  schemeDescription?: string;
  territoryName?: string;
  territory?: {
    id?: string;
    code?: string;
    name: string;
  };
  dealer?: {
    id?: string;
    code?: string;
    name: string;
    businessName?: string;
    contactPerson?: string;
    phone?: string;
    city?: string;
    address?: string;
    currentBalance?: number | string;
    territory?: {
      name?: string;
    };
    territoryName?: string;
  };
  warehouse?: {
    id?: string;
    code?: string;
    name: string;
    address?: string;
  };
  salesOrder?: {
    orderNumber?: string;
    orderDate?: string;
    territory?: {
      name?: string;
    };
    salesOfficer?: {
      firstName?: string;
      lastName?: string;
      phone?: string;
    };
  };
  items: Array<{
    id?: string;
    productName: string;
    packing?: string;
    batchNumber?: string;
    scheme?: string;
    schemeCode?: string;
    ppc?: number;
    ctn?: number;
    quantity: number | string;
    rate: number | string;
    grossAmount?: number | string;
    discountAmount?: number | string;
    discountPercent?: number | string;
    taxAmount?: number | string;
    netAmount: number | string;
  }>;
}

// Convert numbers into words for formal Pakistani commercial invoicing
export function convertNumberToWordsPKR(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded === 0) return 'Zero Rupees Only';

  const singleDigits = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const teenDigits = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tenDigits = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertChunk(n: number): string {
    let str = '';
    if (n >= 100) {
      str += singleDigits[Math.floor(n / 100)] + ' Hundred ';
      n %= 100;
    }
    if (n >= 10 && n < 20) {
      str += teenDigits[n - 10] + ' ';
    } else if (n >= 20) {
      str += tenDigits[Math.floor(n / 10)] + ' ';
      if (n % 10 > 0) str += singleDigits[n % 10] + ' ';
    } else if (n > 0) {
      str += singleDigits[n] + ' ';
    }
    return str.trim();
  }

  let crore = Math.floor(rounded / 10000000);
  let remainder = rounded % 10000000;
  let lakh = Math.floor(remainder / 100000);
  remainder = remainder % 100000;
  let thousand = Math.floor(remainder / 1000);
  let hundreds = remainder % 1000;

  let words = '';
  if (crore > 0) words += convertChunk(crore) + ' Crore ';
  if (lakh > 0) words += convertChunk(lakh) + ' Lakh ';
  if (thousand > 0) words += convertChunk(thousand) + ' Thousand ';
  if (hundreds > 0) words += convertChunk(hundreds) + ' ';

  return words.trim() + ' Pakistani Rupees Only';
}

export const exportSalesInvoiceToPdf = (
  invoice: SalesInvoiceExportData,
  formatOverride?: 'BASIC_DELIVERY' | 'STANDARD_SALES' | 'COMMERCIAL_FULL' | string,
  options?: { directPrint?: boolean; copies?: number }
) => {
  const format = formatOverride || invoice.documentFormat || (invoice.isDeliveryChallan ? 'BASIC_DELIVERY' : 'COMMERCIAL_FULL');
  const isBasicDelivery = format === 'BASIC_DELIVERY';
  const isStandardSales = format === 'STANDARD_SALES';
  const isCommercialFull = format === 'COMMERCIAL_FULL';

  const gross = Number(invoice.grossAmount || invoice.netAmount || 0);
  const discount = Number(invoice.discountAmount || 0);
  const tax = Number(invoice.taxAmount || 0);
  const net = Number(invoice.netAmount || (gross - discount + tax));
  const amountInWords = convertNumberToWordsPKR(net);
  const totalUnits = invoice.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  const dealerShopName = invoice.dealer?.businessName || invoice.dealer?.name || 'Authorized Dealer';
  const dealerAddress = invoice.dealer?.address || '—';
  const dealerTerritory =
    invoice.dealer?.territory?.name ||
    invoice.dealer?.territoryName ||
    invoice.territory?.name ||
    invoice.territoryName ||
    invoice.salesOrder?.territory?.name ||
    invoice.dealer?.city ||
    'Pakistan';
  const territoryDisplay =
    invoice.territory?.name ||
    invoice.territoryName ||
    invoice.salesOrder?.territory?.name ||
    invoice.dealer?.territory?.name ||
    invoice.dealer?.territoryName ||
    invoice.dealer?.city ||
    'Head Office';

  // Helper to extract short scheme code (e.g. "SS")
  const getSchemeCode = (itemScheme?: string, itemCode?: string): string => {
    if (itemCode && itemCode.trim()) return itemCode.trim().toUpperCase();
    if (!itemScheme || !itemScheme.trim() || itemScheme === 'Standard') return 'SS';
    const trimmed = itemScheme.trim();
    if (trimmed.length <= 6) return trimmed.toUpperCase();
    const match = trimmed.match(/^([A-Za-z0-9-_]+)[\s\-:]/);
    const firstGroup = match?.[1];
    if (firstGroup && firstGroup.length <= 6) return firstGroup.toUpperCase();
    return trimmed.split(/\s+/).map((w: string) => w[0]).join('').slice(0, 4).toUpperCase() || 'SS';
  };

  // Pre-calculate line items with CTN based on PPC, Gross, Discount, Net
  const calculatedItems = invoice.items.map((item) => {
    const qty = Number(item.quantity || 0);
    const rate = Number(item.rate || 0);
    const gross = Number(item.grossAmount) || (qty * rate);
    const net = Number(item.netAmount);
    const discount = Number(item.discountAmount) || Math.max(0, gross - net);
    const discountPct = gross > 0 ? Math.round((discount / gross) * 100 * 10) / 10 : (item.discountPercent ? Number(item.discountPercent) : 0);
    const ppc = item.ppc && item.ppc > 0 ? item.ppc : null;
    const ctn = item.ctn ?? (ppc ? Math.ceil(qty / ppc) : 1);
    const schemeCode = getSchemeCode(item.scheme, item.schemeCode);

    return {
      ...item,
      qty,
      rate,
      gross,
      discount,
      discountPct,
      net,
      ctn,
      schemeCode,
    };
  });

  const totalCartons = calculatedItems.reduce((sum, it) => sum + (it.ctn || 0), 0);

  const formattedDate = new Date(invoice.invoiceDate || new Date()).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const orderRef = invoice.salesOrder?.orderNumber || 'DIRECT-SALE';

  const docTitleBadge = isBasicDelivery
    ? 'DELIVERY CHALLAN & GATE PASS'
    : isStandardSales
      ? 'SALES RECEIPT / SLIP'
      : 'SALES TAX COMMERCIAL INVOICE';

  const docSubtitle = isBasicDelivery
    ? 'Physical Stock Dispatch Note • Non-Financial Gate Pass'
    : isStandardSales
      ? 'Commercial Customer Sales Slip'
      : 'Comprehensive Commercial Tax Invoice & STRN Filing Copy';

  const branding = resolveCompanyBranding({
    company: (invoice as any).company,
    defaultDivision: 'Commercial Distribution Division',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Sales_Invoice_${invoice.invoiceNumber}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm 10mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 8.5pt;
      line-height: 1.35;
      width: 100%;
      background: #f8fafc;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #1e293b;
      color: #ffffff;
      border: 1px solid #475569;
      padding: 7px 16px;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.2s ease;
    }
    .screen-toolbar button:hover {
      background: #334155;
    }
    .screen-toolbar .close-btn {
      margin-left: 8px;
    }

    /* Subtle Watermark of Shehswar Logo in Background */
    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.035;
      z-index: 0;
      pointer-events: none;
      width: 440px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    /* Container for Screen View */
    @media screen {
      body {
        padding-bottom: 40px;
      }
      .page-container {
        width: 210mm;
        min-height: 282mm;
        height: auto;
        margin: 20px auto;
        padding: 10mm 12mm;
        background: #ffffff;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
        border: 1px solid #e2e8f0;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
        border-radius: 4px;
      }
    }

    /* Print Mode: strictly 1 page, pinned to bottom */
    @media print {
      .screen-toolbar { display: none !important; }
      html, body {
        width: 100% !important;
        height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        overflow: hidden !important;
      }
      .page-container {
        width: 100% !important;
        height: calc(297mm - 20mm) !important;
        max-height: calc(297mm - 20mm) !important;
        min-height: calc(297mm - 20mm) !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        page-break-inside: avoid !important;
        page-break-after: always !important;
        page-break-before: avoid !important;
        overflow: hidden !important;
        box-shadow: none !important;
        border: none !important;
      }
      .page-container:last-child {
        page-break-after: avoid !important;
      }
      .bottom-section {
        margin-top: auto !important;
        page-break-inside: avoid !important;
      }
    }

    .content-body {
      flex: 1 0 auto;
    }
    .bottom-section {
      margin-top: auto;
      flex-shrink: 0;
      padding-top: 10px;
      page-break-inside: avoid;
    }

    /* Header */
    .header-table {
      width: 100%;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      border-collapse: collapse;
    }
    .logo-img {
      height: 50px;
      width: auto;
      object-fit: contain;
    }
    .company-title {
      font-size: 13pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: 0.02em;
      margin: 0;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #475569;
      margin-top: 2px;
      line-height: 1.35;
    }
    .doc-badge {
      display: inline-block;
      padding: 3px 12px;
      background: #0f172a;
      color: #ffffff;
      border-radius: 3px;
      font-size: 8.5pt;
      font-weight: 800;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .doc-ref {
      font-size: 8.5pt;
      color: #0f172a;
      font-weight: 700;
      margin-top: 4px;
      font-family: monospace;
    }
    .doc-date {
      font-size: 7.5pt;
      color: #64748b;
      margin-top: 2px;
    }

    /* Clean 2-Column Meta Section */
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      margin-bottom: 12px;
    }
    .meta-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 12px;
      background: #ffffff;
    }
    .meta-box-title {
      font-size: 7.5pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0f172a;
      padding-bottom: 4px;
      margin-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 3px;
      font-size: 7.6pt;
    }
    .meta-label {
      color: #64748b;
    }
    .meta-val {
      font-weight: 600;
      color: #0f172a;
      text-align: right;
    }
    .mono {
      font-family: monospace;
      font-size: 8pt;
    }

    /* Professional Items Table */
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 8pt;
      border: 1px solid #cbd5e1;
    }
    .items-table thead th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 8px;
      font-weight: 700;
      font-size: 7.5pt;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      border-right: 1px solid #334155;
    }
    .items-table thead th:last-child {
      border-right: none;
      text-align: right;
    }
    .items-table tbody tr {
      border-bottom: 1px solid #e2e8f0;
    }
    .items-table tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .items-table tbody td {
      padding: 6px 8px;
      vertical-align: top;
      border-right: 1px solid #e2e8f0;
      word-break: break-word;
      overflow-wrap: break-word;
    }
    .items-table tbody td:last-child {
      border-right: none;
    }
    .text-right { text-align: right; }
    .text-center { text-align: center; }

    /* Summary & Totals */
    .summary-section {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 14px;
      margin-bottom: 10px;
    }
    .words-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 12px;
      font-size: 7.5pt;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .words-label {
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
      color: #64748b;
      margin-bottom: 4px;
    }
    .words-val {
      font-weight: 700;
      color: #0f172a;
      line-height: 1.4;
      font-size: 8pt;
    }

    .totals-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      overflow: hidden;
      background: #ffffff;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 4px 10px;
      font-size: 7.5pt;
      border-bottom: 1px solid #f1f5f9;
    }
    .totals-row.grand-total {
      background: #0f172a;
      color: #ffffff;
      padding: 7px 10px;
      font-size: 9pt;
      font-weight: 800;
      border-bottom: none;
    }

    /* Commercial Terms */
    .terms-box {
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 6.8pt;
      color: #475569;
      line-height: 1.35;
      margin-bottom: 8px;
      background: #f8fafc;
    }
    .terms-title {
      font-weight: 700;
      font-size: 7pt;
      text-transform: uppercase;
      color: #0f172a;
      margin-bottom: 2px;
    }

    /* Signature Grid */
    .signature-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 14px;
      padding-top: 8px;
      border-top: 1.5px solid #cbd5e1;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      height: 22px;
      border-bottom: 1px dashed #94a3b8;
      margin-bottom: 4px;
    }
    .sig-title {
      font-size: 7pt;
      font-weight: 700;
      color: #0f172a;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.2pt;
      color: #64748b;
    }

    /* Footer */
    .doc-footer {
      margin-top: 6px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>${docTitleBadge} — ${invoice.invoiceNumber}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${docSubtitle})</span>
    </div>
    <div>
      <button onclick="window.print()">Print / Save PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <!-- Watermark of Company Logo in Background -->
  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  ${Array.from({ length: Math.max(1, Number(options?.copies || 1)) }, () => `
  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 55px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 12px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.legalName && branding.legalName !== branding.name ? `${branding.legalName} • ` : ''}Commercial Distribution Division<br>
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">${docTitleBadge}</span>
            <div class="doc-ref">${isBasicDelivery ? 'CHALLAN' : 'INV'}: ${invoice.invoiceNumber}</div>
            <div class="doc-date">Date: ${formattedDate} • Status: ${invoice.postingStatus}</div>
          </td>
        </tr>
      </table>

      <!-- 2-Column Meta Section -->
      <div class="meta-grid">
        <!-- Billed To -->
        <div class="meta-box">
          <div class="meta-box-title">${isBasicDelivery ? 'CONSIGNEE / DISPATCHED TO' : 'CUSTOMER / BILLED TO'}</div>
          <div class="meta-row">
            <span class="meta-label">Shop Name:</span>
            <span class="meta-val" style="font-weight: 700;">${dealerShopName}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Address:</span>
            <span class="meta-val">${dealerAddress}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Area / Territory:</span>
            <span class="meta-val" style="font-weight: 600;">${dealerTerritory}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Contact / Phone:</span>
            <span class="meta-val">${invoice.dealer?.phone || '—'}</span>
          </div>
        </div>

        <!-- Dispatch & Booking Details -->
        <div class="meta-box">
          <div class="meta-box-title">DISPATCH & ORDER DETAILS</div>
          <div class="meta-row">
            <span class="meta-label">Sales Order Ref:</span>
            <span class="meta-val mono">${orderRef}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Area / Territory:</span>
            <span class="meta-val" style="font-weight: 600;">${territoryDisplay}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Warehouse:</span>
            <span class="meta-val">${invoice.warehouse?.name || 'Main Factory Warehouse'}</span>
          </div>
          ${isBasicDelivery ? `
          <div class="meta-row">
            <span class="meta-label">Gate Pass Mode:</span>
            <span class="meta-val">Outward Dispatch Note</span>
          </div>` : ''}
        </div>
      </div>

      <!-- Line Items Table -->
      ${isCommercialFull ? `
      <!-- Option 1: Full Commercial Tax Invoice Table -->
      <table class="items-table">
        <thead>
          <tr>
            <th style="width: 3%;" class="text-center">#</th>
            <th style="width: 7%;" class="text-center">Scheme</th>
            <th style="width: 22%;">Product Description</th>
            <th style="width: 10%;" class="text-center">Batch #</th>
            <th style="width: 9%;" class="text-center">Pack</th>
            <th style="width: 6%;" class="text-center">CTN</th>
            <th style="width: 6%;" class="text-right">Qty</th>
            <th style="width: 9%;" class="text-right">Price (PKR)</th>
            <th style="width: 10%;" class="text-right">Gross (PKR)</th>
            <th style="width: 9%;" class="text-right">Discount</th>
            <th style="width: 9%;" class="text-right">Net Amount</th>
          </tr>
        </thead>
        <tbody>
          ${calculatedItems.map((item, idx) => `
            <tr>
              <td class="text-center mono" style="color: #64748b;">${idx + 1}</td>
              <td class="text-center"><span style="background: #ecfdf5; color: #065f46; font-weight: 700; padding: 2px 5px; border-radius: 3px; font-size: 7pt; border: 1px solid #a7f3d0;">${item.schemeCode}</span></td>
              <td style="font-weight: 600; color: #0f172a;">${item.productName}</td>
              <td class="text-center mono" style="color: #475569; font-weight: 600;">${item.batchNumber || invoice.batchNumber || '-'}</td>
              <td class="text-center" style="color: #475569;">${item.packing || 'Standard'}</td>
              <td class="text-center mono" style="font-weight: 700; color: #1e3a8a;">${item.ctn}</td>
              <td class="text-right mono" style="font-weight: 600;">${item.qty.toLocaleString()}</td>
              <td class="text-right mono">${item.rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right mono">${item.gross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right mono" style="color: ${item.discount > 0 ? '#dc2626' : '#64748b'};">${item.discount > 0 ? `${item.discountPct}% (${item.discount.toLocaleString()})` : '0%'}</td>
              <td class="text-right mono" style="font-weight: 700; color: #0f172a;">${item.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      ` : isStandardSales ? `
      <!-- Option 2: Standard Commercial Sales Slip Table -->
      <table class="items-table">
        <thead>
          <tr>
            <th style="width: 4%;" class="text-center">#</th>
            <th style="width: 34%;">Product Description</th>
            <th style="width: 14%;" class="text-center">Batch #</th>
            <th style="width: 12%;" class="text-center">Packaging</th>
            <th style="width: 8%;" class="text-center">CTN</th>
            <th style="width: 8%;" class="text-right">Qty</th>
            <th style="width: 10%;" class="text-right">Rate (PKR)</th>
            <th style="width: 10%;" class="text-right">Net Total (PKR)</th>
          </tr>
        </thead>
        <tbody>
          ${calculatedItems.map((item, idx) => `
            <tr>
              <td class="text-center mono" style="color: #64748b;">${idx + 1}</td>
              <td style="font-weight: 600; color: #0f172a;">${item.productName}</td>
              <td class="text-center mono" style="color: #475569; font-weight: 600;">${item.batchNumber || invoice.batchNumber || '-'}</td>
              <td class="text-center" style="color: #475569;">${item.packing || 'Standard Pack'}</td>
              <td class="text-center mono" style="font-weight: 700; color: #1e3a8a;">${item.ctn}</td>
              <td class="text-right mono" style="font-weight: 600;">${item.qty.toLocaleString()}</td>
              <td class="text-right mono">PKR ${item.rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right mono" style="font-weight: 700;">PKR ${item.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      ` : `
      <!-- Option 3: Delivery Challan & Gate Pass Table (Zero Financials) -->
      <table class="items-table">
        <thead>
          <tr>
            <th style="width: 5%;" class="text-center">#</th>
            <th style="width: 45%;">Product Description</th>
            <th style="width: 16%;" class="text-center">Batch #</th>
            <th style="width: 14%;" class="text-center">Packaging</th>
            <th style="width: 10%;" class="text-center">CTN</th>
            <th style="width: 10%;" class="text-right">Dispatched Qty</th>
          </tr>
        </thead>
        <tbody>
          ${calculatedItems.map((item, idx) => `
            <tr>
              <td class="text-center mono" style="color: #64748b;">${idx + 1}</td>
              <td style="font-weight: 600; color: #0f172a;">${item.productName}</td>
              <td class="text-center mono" style="color: #475569; font-weight: 600;">${item.batchNumber || invoice.batchNumber || '-'}</td>
              <td class="text-center" style="color: #475569;">${item.packing || 'Commercial Pack'}</td>
              <td class="text-center mono" style="font-weight: 700; color: #1e3a8a;">${item.ctn}</td>
              <td class="text-right mono" style="font-weight: 600;">${item.qty.toLocaleString()}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      `}

      ${isBasicDelivery ? `
      <!-- Delivery Challan Summary (Zero Financials) -->
      <div class="summary-section">
        <div class="words-box">
          <div>
            <div class="words-label">DISPATCH & RECEIPT VERIFICATION:</div>
            <div class="words-val">All goods described above are dispatched in good condition with factory seals intact. Dispatched without commercial valuation on this slip.</div>
          </div>
          ${invoice.notes ? `<div style="margin-top: 6px; padding-top: 4px; border-top: 1px dashed #cbd5e1; color: #475569; font-size: 7.2pt;"><strong>Notes:</strong> ${formatDisplayRemarks(invoice.notes)}</div>` : ''}
        </div>
        <div class="totals-box">
          <div class="totals-row">
            <span style="color: #64748b;">Total Line Items:</span>
            <span class="mono" style="font-weight: 600;">${invoice.items.length} Products</span>
          </div>
          <div class="totals-row">
            <span style="color: #64748b;">Total Cartons:</span>
            <span class="mono" style="font-weight: 700; color: #1e3a8a;">${totalCartons} CTN</span>
          </div>
          <div class="totals-row grand-total">
            <span>TOTAL DISPATCHED UNITS:</span>
            <span class="mono">${totalUnits.toLocaleString()} Units</span>
          </div>
        </div>
      </div>
      ` : `
      <!-- Financial Summary & Words Section -->
      <div class="summary-section">
        <div class="words-box">
          <div>
            <div class="words-label">AMOUNT IN WORDS:</div>
            <div class="words-val">${amountInWords}</div>
          </div>
          ${invoice.notes ? `<div style="margin-top: 6px; padding-top: 4px; border-top: 1px dashed #cbd5e1; color: #475569; font-size: 7.2pt;"><strong>Notes:</strong> ${formatDisplayRemarks(invoice.notes)}</div>` : ''}
        </div>

        <div class="totals-box">
          <div class="totals-row" style="background: #f8fafc;">
            <span style="color: #64748b;">Total Dispatch Volume:</span>
            <span class="mono" style="font-weight: 700; color: #0f172a;">${totalUnits.toLocaleString()} Units • ${totalCartons} CTN</span>
          </div>
          ${isCommercialFull ? `
          <div class="totals-row">
            <span style="color: #64748b;">Gross Total:</span>
            <span class="mono" style="font-weight: 600;">PKR ${gross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="totals-row">
            <span style="color: #64748b;">Discount / Rebate:</span>
            <span class="mono" style="color: #dc2626;">- PKR ${discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="totals-row">
            <span style="color: #64748b;">Sales Tax:</span>
            <span class="mono" style="color: #0f172a;">+ PKR ${tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>` : ''}
          <div class="totals-row grand-total">
            <span>NET AMOUNT PAYABLE:</span>
            <span class="mono">PKR ${net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        </div>
      </div>`}

      <!-- Commercial Notes & Governance Terms -->
      <div class="terms-box">
        <div class="terms-title">Document Governance & Terms:</div>
        ${isBasicDelivery ? `
        <div>1. <strong>Stock Transfer Receipt:</strong> This delivery challan serves solely as a movement record from plant storage to destination. Physical counts must be tallied at vehicle un-boarding.</div>
        <div>2. <strong>Shortages / Leakage:</strong> Any transit breakage or seal tampering must be recorded on the driver gate pass slip before signing receipt.</div>
        ` : `
        <div>1. <strong>Payment Compliance:</strong> Remittance strictly via Crossed Cheque or Direct Bank Transfer in favor of <strong>${branding.name}</strong>. Cash payment to field reps without official computerized receipt is strictly unacknowledged.</div>
        <div>2. <strong>Warranty:</strong> Agrochemical formulations strictly conform to registered chemical assay standards. Claims for transit breakage or leakage must be notified within 48 hours of dispatch.</div>
        `}
      </div>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Footer -->
    <div class="bottom-section">
      <div class="signature-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">${isBasicDelivery ? 'STORE INCHARGE' : 'PREPARED BY'}</div>
          <div class="sig-sub">${isBasicDelivery ? 'Warehouse Dispatch' : 'Commercial Billing'}</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">${isBasicDelivery ? 'GATE SECURITY' : 'DISPATCH OFFICER'}</div>
          <div class="sig-sub">${isBasicDelivery ? 'Gate Pass Inspection' : 'Warehouse & Logistics'}</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">${isBasicDelivery ? 'CARRIER / DRIVER' : 'SALES MANAGER'}</div>
          <div class="sig-sub">${isBasicDelivery ? 'Vehicle / Transport Sign' : 'Territory Head'}</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">${isBasicDelivery ? 'RECEIVER ACKNOWLEDGMENT' : 'CUSTOMER ACKNOWLEDGMENT'}</div>
          <div class="sig-sub">Dealer Stamp & Sign</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>${docTitleBadge} • ${branding.name} • VERIFIED DIGITAL DOCUMENT</div>
        <div>Page 1 of 1</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->`).join('\n')}

  ${options?.directPrint ? '' : `
  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>`}
</body>
</html>`;

  if (options?.directPrint) {
    if (typeof document !== 'undefined') {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.top = '-10000px';
      iframe.style.left = '-10000px';
      iframe.style.width = '0px';
      iframe.style.height = '0px';
      iframe.style.border = 'none';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      const doc = iframe.contentWindow?.document || iframe.contentDocument;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
      }
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch (_) {}
        setTimeout(() => {
          try {
            document.body.removeChild(iframe);
          } catch (_) {}
        }, 60000);
      }, 350);
    }
    return;
  }

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};

export const exportMultiFormatSalesInvoicesToPdf = (
  invoice: SalesInvoiceExportData,
  formats: Array<'BASIC_DELIVERY' | 'STANDARD_SALES' | 'COMMERCIAL_FULL' | string>,
  options?: { copies?: number; directPrint?: boolean }
) => {
  const copies = Math.max(1, Number(options?.copies || 1));
  const validFormats = formats.length > 0 ? formats : ['COMMERCIAL_FULL'];
  const directPrint = options?.directPrint !== false; // Default to direct background printing!

  validFormats.forEach((fmt, idx) => {
    setTimeout(() => {
      exportSalesInvoiceToPdf(invoice, fmt, { directPrint, copies });
    }, idx * 1000);
  });
};

export const exportPendingOrdersReportToPdf = (data: {
  orders: any[];
  companyName?: string;
  filterSummary?: string;
}) => {
  const { orders, companyName } = data;
  const generatedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Group orders by Sales Officer
  const groupedBySO: { [soName: string]: any[] } = {};
  for (const o of orders) {
    const soName = o.salesOfficer
      ? `${o.salesOfficer.firstName || ''} ${o.salesOfficer.lastName || ''}`.trim() || o.salesOfficer.name || 'Unassigned / Direct'
      : 'Unassigned / Direct';
    if (!groupedBySO[soName]) groupedBySO[soName] = [];
    groupedBySO[soName].push(o);
  }

  const totalOrdersCount = orders.length;
  const totalOrdersValue = orders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
  const branding = resolveCompanyBranding({
    companyName,
    defaultDivision: 'Commercial Division • Consolidated Pending Sales Orders Report',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Pending_Sales_Orders_Report</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-size: 8.5pt; }
    .screen-toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px 20px; display: flex; justify-content: space-between; align-items: center; z-index: 1000; }
    .screen-toolbar button { background: #1e293b; color: #fff; border: 1px solid #475569; padding: 6px 14px; border-radius: 4px; cursor: pointer; font-weight: 600; }
    @media print { .screen-toolbar { display: none !important; } }
    .header-table { width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
    .logo-img { height: 44px; width: auto; }
    .so-banner { background: #1e293b; color: #ffffff; padding: 6px 12px; border-radius: 4px; font-weight: 700; font-size: 9pt; margin-top: 14px; margin-bottom: 6px; display: flex; justify-content: space-between; }
    .report-table { width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 10px; border: 1px solid #cbd5e1; }
    .report-table th { background: #0f172a; color: #ffffff; padding: 6px 8px; text-align: left; font-size: 7.5pt; text-transform: uppercase; border-right: 1px solid #334155; }
    .report-table td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; vertical-align: middle; }
    .report-table tr:nth-child(even) { background: #f8fafc; }
    .mono { font-family: monospace; }
    .ack-badge { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 7pt; font-weight: 700; }
    .ack-rec { background: #dcfce7; color: #15803d; border: 1px solid #86efac; }
    .ack-pend { background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }
    .summary-cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .sum-card { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 12px; background: #f8fafc; }
    .sum-card .lbl { font-size: 7pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .sum-card .val { font-size: 11pt; font-weight: 800; color: #0f172a; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div><strong>PENDING SALES ORDERS REPORT</strong> • ${branding.name}</div>
    <div><button onclick="window.print()">Print / Save PDF</button></div>
  </div>

  <div style="padding: 14px;">
    <table class="header-table">
      <tr>
        <td style="width: 50px; vertical-align: middle;"><img class="logo-img" src="${branding.logo}" alt="${branding.name}"></td>
        <td style="padding-left: 10px; vertical-align: middle;">
          <div style="font-size: 12pt; font-weight: 800; text-transform: uppercase;">${branding.name}</div>
          <div style="font-size: 7.5pt; color: #475569;">${branding.metaLine}</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <div style="display: inline-block; background: #0f172a; color: #fff; padding: 3px 10px; border-radius: 3px; font-weight: 700; font-size: 8pt;">PENDING ORDERS</div>
          <div style="font-size: 7.5pt; color: #64748b; margin-top: 3px;">Generated: ${generatedDate}</div>
        </td>
      </tr>
    </table>

    <div class="summary-cards">
      <div class="sum-card">
        <div class="lbl">Total Pending Orders</div>
        <div class="val">${totalOrdersCount} Orders</div>
      </div>
      <div class="sum-card">
        <div class="lbl">Total Order Value</div>
        <div class="val">PKR ${totalOrdersValue.toLocaleString()}</div>
      </div>
      <div class="sum-card">
        <div class="lbl">Field Sales Officers</div>
        <div class="val">${Object.keys(groupedBySO).length} Officers</div>
      </div>
      <div class="sum-card">
        <div class="lbl">Company Scope</div>
        <div class="val">${branding.name}</div>
      </div>
    </div>

    ${Object.entries(groupedBySO).map(([soName, soOrders]) => {
      const soTotal = soOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
      return `
        <div class="so-banner">
          <span>Sales Officer: ${soName}</span>
          <span>${soOrders.length} Order(s) • Total: PKR ${soTotal.toLocaleString()}</span>
        </div>
        <table class="report-table">
          <thead>
            <tr>
              <th style="width: 3%; text-align: center;">#</th>
              <th style="width: 10%;">Order # / Date</th>
              <th style="width: 11%;">Sales Officer</th>
              <th style="width: 25%;">Dealer & Shop (Hierarchy & Address)</th>
              <th style="width: 38%;">Product Details (Qty, Scheme, Rate, Discount, Net)</th>
              <th style="width: 8%; text-align: right;">Total (PKR)</th>
              <th style="width: 5%; text-align: center;">Ack</th>
            </tr>
          </thead>
          <tbody>
            ${soOrders.map((o, idx) => {
              const d = o.dealer;
              const terr = d?.territory;
              const zone = terr?.zone;
              const reg = zone?.region;
              const prov = (reg as any)?.province || (reg?.name?.includes('Sindh') ? 'Sindh' : (reg?.name?.includes('KPK') ? 'KPK' : (reg?.name?.includes('Baloch') ? 'Balochistan' : 'Punjab')));
              const isAck = Boolean(o.isAcknowledged);
              const orderDateStr = new Date(o.orderDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
              const orderSO = o.salesOfficer
                ? (`${o.salesOfficer.firstName || ''} ${o.salesOfficer.lastName || ''}`.trim() || o.salesOfficer.name || soName)
                : soName;
              const shopName = d?.businessName || (d as any)?.shopName;

              return `
                <tr>
                  <td style="text-align: center; vertical-align: top;" class="mono">${idx + 1}</td>
                  <td style="vertical-align: top;">
                    <div class="mono" style="font-weight: 700; color: #1d4ed8; font-size: 8.5pt;">${o.orderNumber}</div>
                    <div style="font-size: 7pt; color: #64748b; margin-top: 2px;">${orderDateStr}</div>
                  </td>
                  <td style="vertical-align: top;">
                    <strong style="color: #0f172a; font-size: 8pt;">${orderSO}</strong>
                    ${o.salesOfficer?.email ? `<div style="font-size: 6.5pt; color: #64748b;">${o.salesOfficer.email}</div>` : ''}
                  </td>
                  <td style="vertical-align: top;">
                    <div style="font-weight: 700; font-size: 8pt; color: #0f172a;">
                      ${d?.name || '—'}
                    </div>
                    ${shopName && shopName !== d?.name ? `<div style="font-size: 7.5pt; color: #0284c7; font-weight: 600;">Shop: ${shopName}</div>` : ''}
                    ${d?.address ? `<div style="font-size: 7pt; color: #475569; margin-top: 1px;">📍 ${d.address}</div>` : ''}
                    <div style="font-size: 6.5pt; color: #1e3a8a; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 3px; padding: 2px 5px; margin-top: 4px; display: inline-block; line-height: 1.3;">
                      <strong>Hierarchy:</strong> ${prov} • ${reg?.name || 'Region'} • ${zone?.name || 'Zone'} • <strong>${terr?.name || 'Territory'}</strong>
                    </div>
                  </td>
                  <td style="vertical-align: top; padding: 4px;">
                    ${(o.items && o.items.length > 0) ? `
                      <table style="width: 100%; border-collapse: collapse; font-size: 7pt;">
                        <thead>
                          <tr style="background: #f1f5f9; color: #334155; font-size: 6.5pt; border-bottom: 1px solid #cbd5e1;">
                            <th style="padding: 2px 4px; text-align: left; background: #f1f5f9; color: #334155;">Product</th>
                            <th style="padding: 2px 4px; text-align: center; background: #f1f5f9; color: #334155;">Qty</th>
                            <th style="padding: 2px 4px; text-align: center; background: #f1f5f9; color: #334155;">Scheme</th>
                            <th style="padding: 2px 4px; text-align: right; background: #f1f5f9; color: #334155;">Rate</th>
                            <th style="padding: 2px 4px; text-align: center; background: #f1f5f9; color: #334155;">Disc</th>
                            <th style="padding: 2px 4px; text-align: right; background: #f1f5f9; color: #334155;">Net</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${o.items.map((it: any) => {
                            const pName = it.productName || it.finishedProduct?.productName || 'Product';
                            const pack = it.packing || it.packSize || it.finishedProduct?.packing || '';
                            const qty = Number(it.quantity) || 1;
                            const scCode = it.scheme?.code || it.scheme?.name || it.schemeCode || o.appliedSchemeName || o.scheme?.code || '—';
                            const base = Number(it.baseRate !== undefined && it.baseRate !== null ? it.baseRate : (it.unitPrice || 0));
                            const discPct = Number(it.discountPercent || 0);
                            const discAmt = Number(it.discountAmount || 0);
                            const discLabel = discPct > 0 ? `${discPct}% (-${discAmt})` : (discAmt > 0 ? `-${discAmt}` : '—');
                            const netLine = Number(it.totalPrice || ((base - discAmt) * qty));
                            return `
                              <tr style="border-bottom: 1px dotted #e2e8f0;">
                                <td style="padding: 2px 4px; font-weight: 600;">${pName}${pack ? ` <span style="color:#64748b; font-size:6pt;">(${pack})</span>` : ''}</td>
                                <td style="padding: 2px 4px; text-align: center; font-weight: 700; color: #0f172a;">${qty}</td>
                                <td style="padding: 2px 4px; text-align: center;"><span style="background: #fef3c7; color: #92400e; font-weight: 700; padding: 1px 3px; border-radius: 2px;">${scCode}</span></td>
                                <td style="padding: 2px 4px; text-align: right; color: #475569;">PKR ${base.toLocaleString()}</td>
                                <td style="padding: 2px 4px; text-align: center; color: #15803d; font-weight: 600;">${discLabel}</td>
                                <td style="padding: 2px 4px; text-align: right; font-weight: 700; color: #047857;">PKR ${netLine.toLocaleString()}</td>
                              </tr>
                            `;
                          }).join('')}
                        </tbody>
                      </table>
                    ` : `<span style="color: #94a3b8; font-style: italic; font-size: 7pt;">No line items detailed</span>`}
                  </td>
                  <td style="text-align: right; vertical-align: top; font-weight: 700; color: #047857;" class="mono">
                    PKR ${Number(o.totalAmount || (o as any).netTotal || 0).toLocaleString()}
                  </td>
                  <td style="text-align: center; vertical-align: top;">
                    <span class="ack-badge ${isAck ? 'ack-rec' : 'ack-pend'}">${isAck ? '✓ Received' : 'Pending'}</span>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `;
    }).join('')}

    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 30px; text-align: center;">
      <div>
        <div style="border-top: 1px solid #475569; margin-bottom: 4px;"></div>
        <div style="font-weight: 700; font-size: 8pt;">PREPARED BY (ERP OPERATOR)</div>
      </div>
      <div>
        <div style="border-top: 1px solid #475569; margin-bottom: 4px;"></div>
        <div style="font-weight: 700; font-size: 8pt;">AREA / REGIONAL SALES MANAGER</div>
      </div>
      <div>
        <div style="border-top: 1px solid #475569; margin-bottom: 4px;"></div>
        <div style="font-weight: 700; font-size: 8pt;">DIRECTOR COMMERCIAL / GM SALES</div>
      </div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface PurchaseInvoicePdfItem {
  itemName: string;
  materialType?: string;
  packSize?: string;
  unit?: string;
  quantity: number;
  rate: number;
  taxPercent?: number;
  netAmount: number;
  batchNumber?: string;
}

export interface PurchaseInvoiceExportData {
  voucherNumber: string;
  vendorInvoiceNo?: string;
  reference?: string;
  date: string;
  postingStatus?: string;
  vendor?: {
    id?: string;
    name: string;
    code?: string;
    legalName?: string;
    ntn?: string;
    strn?: string;
    phone?: string;
    city?: string;
    address?: string;
  };
  warehouse?: {
    id?: string;
    name: string;
    code?: string;
    location?: string;
  };
  grossAmount?: number;
  taxAmount?: number;
  discountAmount?: number;
  netAmount: number;
  notes?: string;
  items: PurchaseInvoicePdfItem[];
  company?: {
    name?: string;
    address?: string;
    ntn?: string;
    strn?: string;
  };
}

export const generatePurchaseInvoiceHtml = (invoice: PurchaseInvoiceExportData): string => {
  const gross = Number(
    invoice.grossAmount ??
    invoice.items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.rate || 0), 0)
  );
  const discount = Number(invoice.discountAmount || 0);
  const tax = Number(invoice.taxAmount || 0);
  const net = Number(invoice.netAmount || (gross - discount + tax));
  const amountInWords = convertNumberToWordsPKR(net);

  const formattedDate = new Date(invoice.date || new Date()).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const docTitleBadge = 'COMMERCIAL PURCHASE INVOICE';
  const docSubtitle = 'Official Procurement Goods Receipt & Commercial Inward Voucher';
  const branding = resolveCompanyBranding({
    company: (invoice as any).company,
    defaultDivision: 'Commercial Procurement & Inward Logistics',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Purchase_Invoice_${invoice.voucherNumber}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm 10mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 8.5pt;
      line-height: 1.35;
      width: 100%;
      background: #f8fafc;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #1e293b;
      color: #ffffff;
      border: 1px solid #475569;
      padding: 7px 16px;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.2s ease;
    }
    .screen-toolbar button:hover {
      background: #334155;
    }
    .screen-toolbar .close-btn {
      margin-left: 8px;
    }

    /* Background Watermark */
    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.035;
      z-index: 0;
      pointer-events: none;
      width: 440px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    @media screen {
      body {
        padding-bottom: 40px;
      }
      .page-container {
        width: 210mm;
        min-height: 282mm;
        height: auto;
        margin: 20px auto;
        padding: 10mm 12mm;
        background: #ffffff;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
        border: 1px solid #e2e8f0;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
        border-radius: 4px;
      }
    }

    @media print {
      .screen-toolbar { display: none !important; }
      html, body {
        width: 100% !important;
        height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        overflow: hidden !important;
      }
      .page-container {
        width: 100% !important;
        height: calc(297mm - 20mm) !important;
        max-height: calc(297mm - 20mm) !important;
        min-height: calc(297mm - 20mm) !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        page-break-inside: avoid !important;
        page-break-after: always !important;
        page-break-before: avoid !important;
        overflow: hidden !important;
        box-shadow: none !important;
        border: none !important;
      }
      .page-container:last-child {
        page-break-after: avoid !important;
      }
      .bottom-section {
        margin-top: auto !important;
        page-break-inside: avoid !important;
      }
    }

    .content-body {
      flex: 1 0 auto;
    }
    .bottom-section {
      margin-top: auto;
      flex-shrink: 0;
      padding-top: 10px;
      page-break-inside: avoid;
    }

    .header-table {
      width: 100%;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      border-collapse: collapse;
    }
    .logo-img {
      height: 50px;
      width: auto;
      object-fit: contain;
    }
    .company-title {
      font-size: 13pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: 0.02em;
      margin: 0;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #475569;
      margin-top: 2px;
      line-height: 1.35;
    }
    .doc-badge {
      display: inline-block;
      padding: 3px 12px;
      background: #0f172a;
      color: #ffffff;
      border-radius: 3px;
      font-size: 8.5pt;
      font-weight: 800;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .doc-ref {
      font-size: 8.5pt;
      color: #0f172a;
      font-weight: 700;
      margin-top: 4px;
      font-family: monospace;
    }
    .doc-date {
      font-size: 7.5pt;
      color: #64748b;
      margin-top: 2px;
    }

    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      margin-bottom: 12px;
    }
    .meta-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 12px;
      background: #ffffff;
    }
    .meta-box-title {
      font-size: 7.5pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0f172a;
      padding-bottom: 4px;
      margin-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 3px;
      font-size: 7.6pt;
    }
    .meta-label {
      color: #64748b;
    }
    .meta-val {
      font-weight: 600;
      color: #0f172a;
      text-align: right;
    }
    .mono {
      font-family: monospace;
      font-size: 8pt;
    }

    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 8pt;
      border: 1px solid #cbd5e1;
    }
    .items-table thead th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 8px;
      font-weight: 700;
      font-size: 7.5pt;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      border-right: 1px solid #334155;
    }
    .items-table thead th:last-child {
      border-right: none;
      text-align: right;
    }
    .items-table tbody tr {
      border-bottom: 1px solid #e2e8f0;
    }
    .items-table tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .items-table tbody td {
      padding: 6px 8px;
      vertical-align: top;
      border-right: 1px solid #e2e8f0;
      word-break: break-word;
      overflow-wrap: break-word;
    }
    .items-table tbody td:last-child {
      border-right: none;
    }
    .text-right { text-align: right; }
    .text-center { text-align: center; }

    .summary-section {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 14px;
      margin-bottom: 10px;
    }
    .words-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 12px;
      font-size: 7.5pt;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .words-label {
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
      color: #64748b;
      margin-bottom: 4px;
    }
    .words-val {
      font-weight: 700;
      color: #0f172a;
      line-height: 1.4;
      font-size: 8pt;
    }

    .totals-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      overflow: hidden;
      background: #ffffff;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 4px 10px;
      font-size: 7.5pt;
      border-bottom: 1px solid #f1f5f9;
    }
    .totals-row.grand-total {
      background: #0f172a;
      color: #ffffff;
      padding: 7px 10px;
      font-size: 9pt;
      font-weight: 800;
      border-bottom: none;
    }

    .terms-box {
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      padding: 6px 10px;
      font-size: 6.8pt;
      color: #475569;
      line-height: 1.35;
      margin-bottom: 8px;
      background: #f8fafc;
    }
    .terms-title {
      font-weight: 700;
      font-size: 7pt;
      text-transform: uppercase;
      color: #0f172a;
      margin-bottom: 2px;
    }

    .signature-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 14px;
      padding-top: 8px;
      border-top: 1.5px solid #cbd5e1;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      height: 22px;
      border-bottom: 1px dashed #94a3b8;
      margin-bottom: 4px;
    }
    .sig-title {
      font-size: 7pt;
      font-weight: 700;
      color: #0f172a;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.2pt;
      color: #64748b;
    }

    .doc-footer {
      margin-top: 6px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>${docTitleBadge} — ${invoice.voucherNumber}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${docSubtitle})</span>
    </div>
    <div>
      <button onclick="window.print()">Print / Save PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <!-- Watermark of Company Logo in Background -->
  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 55px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 12px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.legalName && branding.legalName !== branding.name ? `${branding.legalName} • ` : ''}Commercial Procurement & Inward Logistics<br>
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">${docTitleBadge}</span>
            <div class="doc-ref">VOUCHER: ${invoice.voucherNumber}</div>
            <div class="doc-date">Date: ${formattedDate} • Status: ${invoice.postingStatus || 'POSTED'}</div>
          </td>
        </tr>
      </table>

      <!-- 2-Column Meta Section -->
      <div class="meta-grid">
        <!-- Supplier Box -->
        <div class="meta-box">
          <div class="meta-box-title">SUPPLIER / VENDOR DETAILS</div>
          <div class="meta-row">
            <span class="meta-label">Vendor Name:</span>
            <span class="meta-val" style="font-weight: 700;">${invoice.vendor?.name || 'Authorized Supplier'}</span>
          </div>
          ${invoice.vendor?.ntn || invoice.vendor?.strn ? `
          <div class="meta-row">
            <span class="meta-label">NTN / STRN:</span>
            <span class="meta-val mono">${invoice.vendor?.ntn || '—'} / ${invoice.vendor?.strn || '—'}</span>
          </div>` : ''}
          <div class="meta-row">
            <span class="meta-label">Phone:</span>
            <span class="meta-val">${invoice.vendor?.phone || '—'}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">City / Address:</span>
            <span class="meta-val">${invoice.vendor?.address || invoice.vendor?.city || 'Pakistan'}</span>
          </div>
        </div>

        <!-- Inward Logistics & Order Box -->
        <div class="meta-box">
          <div class="meta-box-title">RECEIVING & PROCUREMENT DETAILS</div>
          <div class="meta-row">
            <span class="meta-label">Purchase Voucher #:</span>
            <span class="meta-val mono">${invoice.voucherNumber}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Vendor Bill / Inv #:</span>
            <span class="meta-val mono">${invoice.vendorInvoiceNo || invoice.reference || '—'}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Receiving Warehouse:</span>
            <span class="meta-val">${invoice.warehouse?.name || 'Main Factory Warehouse'}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Transaction Type:</span>
            <span class="meta-val">Inward Commercial Purchase (Billed)</span>
          </div>
        </div>
      </div>

      <!-- Line Items Table -->
      <table class="items-table">
        <thead>
          <tr>
            <th style="width: 5%;" class="text-center">#</th>
            <th style="width: 33%;">Material / Product Description</th>
            <th style="width: 14%;" class="text-center">Classification</th>
            <th style="width: 12%;" class="text-center">Batch / Ref</th>
            <th style="width: 12%;" class="text-center">Pack Size</th>
            <th style="width: 8%;" class="text-right">Qty</th>
            <th style="width: 13%;" class="text-right">Rate (PKR)</th>
            <th style="width: 15%;" class="text-right">Net Total (PKR)</th>
          </tr>
        </thead>
        <tbody>
          ${invoice.items.map((item, idx) => {
    const matTypeLabel =
      item.materialType === 'PACKING_MATERIAL'
        ? 'Packaging'
        : item.materialType === 'FINISHED_PRODUCT'
          ? 'Finished Good'
          : item.materialType === 'OTHER'
            ? 'Other Product'
            : 'Raw Material';
    return `
            <tr>
              <td class="text-center mono" style="color: #64748b;">${idx + 1}</td>
              <td style="font-weight: 600; color: #0f172a;">${item.itemName}</td>
              <td class="text-center" style="color: #475569; font-size: 7.2pt;">${matTypeLabel}</td>
              <td class="text-center mono" style="color: #475569;">${item.batchNumber || '—'}</td>
              <td class="text-center" style="color: #475569;">${item.packSize || `1 ${item.unit || 'KG'}`}</td>
              <td class="text-right mono" style="font-weight: 600;">${Number(item.quantity).toLocaleString()} <span style="font-size: 6.8pt; color: #64748b;">${item.unit || ''}</span></td>
              <td class="text-right mono">PKR ${Number(item.rate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td class="text-right mono" style="font-weight: 700;">PKR ${Number(item.netAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
          `;
  }).join('')}
        </tbody>
      </table>

      <!-- Financial Summary & Words Section -->
      <div class="summary-section">
        <div class="words-box">
          <div>
            <div class="words-label">AMOUNT IN WORDS:</div>
            <div class="words-val">${amountInWords}</div>
          </div>
          ${invoice.notes ? `<div style="margin-top: 6px; padding-top: 4px; border-top: 1px dashed #cbd5e1; color: #475569; font-size: 7.2pt;"><strong>Notes:</strong> ${formatDisplayRemarks(invoice.notes)}</div>` : ''}
        </div>

        <div class="totals-box">
          <div class="totals-row">
            <span style="color: #64748b;">Gross Total:</span>
            <span class="mono" style="font-weight: 600;">PKR ${gross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          ${discount > 0 ? `
          <div class="totals-row">
            <span style="color: #64748b;">Discount / Rebate:</span>
            <span class="mono" style="color: #dc2626;">- PKR ${discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>` : ''}
          ${tax > 0 ? `
          <div class="totals-row">
            <span style="color: #64748b;">Sales Tax:</span>
            <span class="mono" style="color: #0f172a;">+ PKR ${tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>` : ''}
          <div class="totals-row grand-total">
            <span>NET AMOUNT PAYABLE:</span>
            <span class="mono">PKR ${net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        </div>
      </div>

      <!-- Commercial Notes & Inward Goods Governance Terms -->
      <div class="terms-box">
        <div class="terms-title">Procurement Quality & Commercial Governance Terms:</div>
        <div>1. <strong>Goods Receipt & Quality Inspection:</strong> Inward supplies are accepted subject to quality control inspection, laboratory chemical assay compliance, and official weight verification at factory weighbridge.</div>
        <div>2. <strong>Commercial Liability & Settlement:</strong> Invoiced liability is credited to the Supplier Ledger based on verified net weights and authorized purchase rates. Payments processed via Crossed Cheque or Direct Bank Settlement.</div>
      </div>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Footer -->
    <div class="bottom-section">
      <div class="signature-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">PREPARED BY</div>
          <div class="sig-sub">Procurement Officer</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">STORE INCHARGE</div>
          <div class="sig-sub">Receiving Warehouse</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">QC INSPECTOR</div>
          <div class="sig-sub">Quality Control & Lab</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">ACCOUNTS & FINANCE</div>
          <div class="sig-sub">Authorized Signatory</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>${docTitleBadge} • ${branding.name} • VERIFIED DIGITAL DOCUMENT</div>
        <div>Page 1 of 1</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  return html;
};

export const exportPurchaseInvoiceToPdf = (invoice: PurchaseInvoiceExportData) => {
  const html = generatePurchaseInvoiceHtml(invoice);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


/**
 * Interface and PDF export function for Dealer Ledger / Statement of Account
 */
export interface DealerLedgerExportData {
  dealer: {
    name: string;
    code: string;
    phone?: string;
    city?: string;
    address?: string;
    creditLimit?: number;
    currentBalance?: number;
    usedCredit?: number;
    pendingCredit?: number;
  };
  startDate?: string;
  endDate?: string;
  summary?: {
    openingBalance?: number;
    totalSales?: number;
    totalCollection?: number;
    salesReturns?: number;
    financialAdjustments?: number;
    closingOutstandingBalance?: number;
    creditLimit?: number;
    availableCredit?: number;
    collectionPercent?: number;
  };
  entries: Array<{
    id?: string;
    entryDate: string;
    entryType: string;
    voucherNumber: string;
    description?: string;
    debit: number;
    credit: number;
    collection?: number;
    runningBalance: number;
    items?: Array<{
      productName: string;
      productCode?: string;
      description?: string;
      packSize?: string;
      ppc?: number;
      ctn?: number | string;
      batchNumber?: string;
      quantity: number | string;
      price: number | string;
      discountPercent?: number;
      discountRupees?: number;
      returnCommissionPercent?: number;
      returnCommissionAmount?: number;
      schemeCode?: string;
    }>;
    productName?: string;
    descriptionSummary?: string;
    packSize?: string;
    ctn?: number | string;
    batchNumber?: string;
    quantity?: number | string;
    price?: number | string;
    schemeCode?: string;
    discountPercent?: number;
    discountRupees?: number;
    returnCommissionPercent?: number;
    returnCommissionAmount?: number;
    grossBeforeCommission?: number;
  }>;
}

function formatSmallPdfVoucher(voucher?: string | null): string {
  if (!voucher) return '—';
  const clean = String(voucher).trim();
  if (clean.length <= 10) return clean;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return `#${clean.slice(-6).toUpperCase()}`;
  }
  if (/^IC/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `IC-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }
  if (/SI|INV|SALE/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SI-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }
  if (/PR|RCP|PAY|PMT/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `PR-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }
  if (/SO|ORD/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SO-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }
  if (/SR|RET/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SR-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }
  const lastDigits = clean.match(/\d+$/);
  if (lastDigits) {
    const prefix = clean.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'VCH';
    return `${prefix}-${lastDigits[0].slice(-4)}`;
  }
  return clean.slice(0, 10);
}

export const exportDealerLedgerToPdf = (data: DealerLedgerExportData) => {
  const { dealer, startDate, endDate, entries } = data;
  const branding = resolveCompanyBranding({
    company: (data as any).company,
    companyName: (data as any).companyName,
    companyLogo: (data as any).companyLogo,
    defaultDivision: 'Commercial Credit & Ledger Statements Division',
  });

  const totalDebits = entries.reduce((sum, e) => sum + Number(e.debit || 0), 0);
  const totalCredits = entries.reduce((sum, e) => sum + Number(e.credit || 0), 0);
  const totalCollectionNum = data.summary?.totalCollection ?? entries.reduce((sum, e) => sum + Number(e.collection || 0), 0);
  const openingBalNum = data.summary?.openingBalance ?? entries.filter((e) => (e.entryType || '').toUpperCase() === 'OPENING_BALANCE').reduce((s, e) => s + Number(e.debit || 0) - Number(e.credit || 0), 0);
  const totalSalesNum = data.summary?.totalSales ?? entries.filter((e) => ['SALE_INVOICE', 'SALES_INVOICE'].includes((e.entryType || '').toUpperCase())).reduce((s, e) => s + Number(e.debit || 0), 0);
  const salesReturnsNum = data.summary?.salesReturns ?? entries.filter((e) => (e.entryType || '').toUpperCase() === 'SALES_RETURN').reduce((s, e) => s + Number(e.credit || 0), 0);
  const finAdjNum = data.summary?.financialAdjustments ?? 0;
  const creditLimitNum = Number(dealer.creditLimit || 0);
  const closingBalance = Number(data.summary?.closingOutstandingBalance ?? dealer.currentBalance ?? (totalDebits - totalCredits));
  const usedCreditNum = dealer.usedCredit !== undefined ? Number(dealer.usedCredit) : Math.max(0, closingBalance);
  const pendingCreditNum = dealer.pendingCredit !== undefined ? Number(dealer.pendingCredit) : Math.max(0, creditLimitNum - usedCreditNum);
  const cleanDealerName = stripEntityCode(dealer.name) || dealer.name;
  const closingBalFormatted = Math.abs(closingBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const closingBalSuffix = closingBalance >= 0 ? 'Dr (Receivable)' : 'Cr (Advance/Payable)';

  const periodLabel = startDate && endDate
    ? `${startDate} to ${endDate}`
    : startDate
      ? `From ${startDate}`
      : endDate
        ? `Up to ${endDate}`
        : 'All Recorded Transactions';

  const generatedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Dealer_Ledger_${cleanDealerName.replace(/\s+/g, '_')}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 8pt;
      line-height: 1.35;
      width: 100%;
      background: #f8fafc;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #1e293b;
      color: #ffffff;
      border: 1px solid #475569;
      padding: 7px 16px;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.2s ease;
    }
    .screen-toolbar button:hover {
      background: #334155;
    }
    .screen-toolbar .close-btn {
      margin-left: 8px;
    }

    /* Subtle Watermark of Shehswar Logo in Background */
    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.035;
      z-index: 0;
      pointer-events: none;
      width: 440px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    /* Container for Screen View */
    @media screen {
      body {
        padding-bottom: 40px;
      }
      .page-container {
        width: 297mm;
        min-height: 200mm;
        height: auto;
        margin: 20px auto;
        padding: 8mm 12mm;
        background: #ffffff;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
        border: 1px solid #e2e8f0;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
        border-radius: 4px;
      }
    }

    /* Print Mode */
    @media print {
      .screen-toolbar { display: none !important; }
      html, body {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
      }
      .page-container {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border: none !important;
      }
    }

    .content-body {
      flex: 1 0 auto;
    }
    .bottom-section {
      margin-top: 20px;
      flex-shrink: 0;
      page-break-inside: avoid;
    }

    /* Header */
    .header-table {
      width: 100%;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      border-collapse: collapse;
    }
    .logo-img {
      height: 50px;
      width: auto;
      object-fit: contain;
    }
    .company-title {
      font-size: 13pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: 0.02em;
      margin: 0;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #475569;
      margin-top: 2px;
      line-height: 1.35;
    }
    .doc-badge {
      display: inline-block;
      padding: 3px 12px;
      background: #0f172a;
      color: #ffffff;
      border-radius: 3px;
      font-size: 8.5pt;
      font-weight: 800;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .doc-ref {
      font-size: 8.5pt;
      color: #0f172a;
      font-weight: 700;
      margin-top: 4px;
      font-family: monospace;
    }
    .doc-date {
      font-size: 7.5pt;
      color: #64748b;
      margin-top: 2px;
    }

    /* Dealer Account Summary Cards */
    .account-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 14px;
      margin-bottom: 14px;
    }
    .account-card {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 12px;
      background: #ffffff;
    }
    .card-title {
      font-size: 7.5pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0f172a;
      padding-bottom: 4px;
      margin-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
    }
    .account-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 3px;
      font-size: 7.6pt;
    }
    .account-label {
      color: #64748b;
    }
    .account-val {
      font-weight: 600;
      color: #0f172a;
      text-align: right;
    }
    .mono {
      font-family: monospace;
      font-size: 8pt;
    }

    /* Professional Ledger Table */
    .ledger-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 8pt;
      border: 1px solid #cbd5e1;
    }
    .ledger-table thead th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 8px;
      font-weight: 700;
      font-size: 7.5pt;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      border-right: 1px solid #334155;
    }
    .ledger-table thead th:last-child {
      border-right: none;
      text-align: right;
    }
    .ledger-table tbody tr {
      border-bottom: 1px dashed #cbd5e1;
      page-break-inside: avoid;
    }
    .ledger-table tbody tr.voucher-end {
      border-bottom: 1.5px solid #94a3b8;
    }
    .ledger-table tbody td {
      padding: 5px 6px;
      vertical-align: top;
      border-right: 1px solid #e2e8f0;
      word-break: break-word;
      overflow-wrap: break-word;
    }
    .ledger-table tbody td.voucher-cell {
      border-bottom: 1.5px solid #94a3b8;
    }
    .ledger-table tbody td:last-child {
      border-right: none;
    }
    .ledger-table tfoot tr {
      background: #f1f5f9;
      font-weight: 700;
      border-top: 2px solid #0f172a;
    }
    .ledger-table tfoot td {
      padding: 7px 8px;
      border-right: 1px solid #cbd5e1;
    }
    .ledger-table tfoot td:last-child {
      border-right: none;
    }

    .text-right { text-align: right; }
    .text-center { text-align: center; }

    /* Signature Grid */
    .signature-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      padding-top: 14px;
      border-top: 1.5px solid #cbd5e1;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      height: 28px;
      border-bottom: 1px dashed #94a3b8;
      margin-bottom: 4px;
    }
    .sig-title {
      font-size: 7.2pt;
      font-weight: 700;
      color: #0f172a;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.4pt;
      color: #64748b;
    }

    /* Footer */
    .doc-footer {
      margin-top: 8px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Official Dealer Ledger Statement — ${dealer.name}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${branding.name} Accounting Ledger)</span>
    </div>
    <div>
      <button onclick="window.print()">Print / Save PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <!-- Watermark of Company Logo in Background -->
  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 55px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 12px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.legalName && branding.legalName !== branding.name ? `${branding.legalName} • ` : ''}Commercial Credit & Ledger Statements Division<br>
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">STATEMENT OF ACCOUNT</span>
            <div class="doc-ref">${dealer.name}</div>
            <div class="doc-date">Generated: ${generatedDate}</div>
          </td>
        </tr>
      </table>

      <!-- Dealer Account Summary Cards -->
      <div class="account-grid">
        <div class="account-card">
          <div class="card-title">DEALER ACCOUNT PARTICULARS</div>
          <div class="account-row">
            <span class="account-label">Dealer / Business Name:</span>
            <span class="account-val" style="font-weight: 700;">${dealer.name}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Contact Phone:</span>
            <span class="account-val">${dealer.phone || '—'}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Station / Address:</span>
            <span class="account-val">${(() => {
              const addr = (dealer.address || '').trim();
              const cty = (dealer.city || '').trim();
              if (addr && cty && !addr.toLowerCase().includes(cty.toLowerCase())) {
                return `${addr}, ${cty}`;
              }
              return addr || cty || 'Pakistan';
            })()}</span>
          </div>
        </div>

        <div class="account-card">
          <div class="card-title">STATEMENT FINANCIAL OVERVIEW</div>
          <div class="account-row">
            <span class="account-label">Statement Period:</span>
            <span class="account-val">${periodLabel}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Opening Balance:</span>
            <span class="account-val mono">PKR ${openingBalNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Total Sales:</span>
            <span class="account-val mono">PKR ${totalSalesNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="account-row" style="color: #047857;">
            <span class="account-label" style="color: #047857; font-weight: 700;">Total Collection:</span>
            <span class="account-val mono" style="color: #047857; font-weight: 700;">PKR ${totalCollectionNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Sales Returns / Adjustments:</span>
            <span class="account-val mono">PKR ${salesReturnsNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${finAdjNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="account-row">
            <span class="account-label">Credit Limit / Available Credit:</span>
            <span class="account-val mono">PKR ${creditLimitNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / <strong style="color: #047857;">${pendingCreditNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
          </div>
          <div class="account-row" style="margin-top: 4px; padding-top: 4px; border-top: 1px solid #cbd5e1; font-weight: 800;">
            <span class="account-label" style="color: #0f172a; font-weight: 800;">CLOSING OUTSTANDING BALANCE:</span>
            <span class="account-val mono" style="color: #0f172a; font-size: 8.5pt;">PKR ${closingBalFormatted} ${closingBalSuffix}</span>
          </div>
        </div>
      </div>

      <!-- Ledger Table -->
      <table class="ledger-table">
        <thead>
          <tr>
            <th style="width: 6.5%;" class="text-center">Date</th>
            <th style="width: 6.5%;">Reference</th>
            <th style="width: 6.5%;">Scheme</th>
            <th style="width: 5.5%;" class="text-center">Ack</th>
            <th style="width: 14%;">Product Name</th>
            <th style="width: 11%;">Description</th>
            <th style="width: 5.5%;">Pack Size</th>
            <th style="width: 3.5%;" class="text-center">CTN</th>
            <th style="width: 5.5%;">Batch</th>
            <th style="width: 3.5%;" class="text-center">Qty</th>
            <th style="width: 6%;" class="text-right">Price</th>
            <th style="width: 7.5%;" class="text-right">Disc / Comm (%)</th>
            <th style="width: 6.5%;" class="text-right">Debit</th>
            <th style="width: 6.5%;" class="text-right">Credit</th>
            <th style="width: 7%;" class="text-right">Running Bal.</th>
          </tr>
        </thead>
        <tbody>
          ${entries.length === 0 ? `
            <tr>
              <td colspan="15" class="text-center" style="padding: 20px; color: #64748b;">
                No ledger transactions found for the specified period.
              </td>
            </tr>
          ` : entries.map((entry, entryIdx) => {
    const dateStr = new Date(entry.entryDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const debitNum = Number(entry.debit || 0);
    const creditNum = Number(entry.credit || 0);
    const balNum = Number(entry.runningBalance || 0);
    const balType = balNum >= 0 ? 'Dr' : 'Cr';
    const smallVoucher = formatSmallPdfVoucher(entry.voucherNumber);
    const rowBg = entryIdx % 2 === 0 ? '#ffffff' : '#f8fafc';

    const itemsToRender = (Array.isArray(entry.items) && entry.items.length > 0)
      ? entry.items
      : [{
          productName: entry.productName || (entry.entryType?.includes('PAYMENT') || entry.entryType?.includes('RECEIPT') || entry.entryType === 'PR_ALLOCATION' ? 'Payment Received' : 'Commercial Transaction'),
          description: entry.descriptionSummary || entry.description || '—',
          packSize: entry.packSize || '—',
          ctn: entry.ctn || '—',
          batchNumber: entry.batchNumber || '—',
          quantity: entry.quantity || '—',
          price: entry.price || '—',
          schemeCode: entry.schemeCode || '—',
          discountPercent: entry.discountPercent || 0,
          discountRupees: entry.discountRupees || 0,
        }];

    const rowSpanCount = itemsToRender.length;
    const ackHtml = (entry as any).isAcknowledged
      ? '<span style="color: #15803d; font-weight: 700; background: #dcfce7; padding: 1px 4px; border-radius: 3px; font-size: 6.5pt;">✓ Received</span>'
      : (entry.entryType === 'SALE_INVOICE' || entry.entryType === 'SALES_INVOICE'
        ? '<span style="color: #b45309; font-weight: 700; background: #fef3c7; padding: 1px 4px; border-radius: 3px; font-size: 6.5pt;">Pending</span>'
        : '<span style="color: #94a3b8; font-size: 7pt;">—</span>');

    return itemsToRender.map((it, i) => {
      const isFirst = i === 0;
      const isLast = i === rowSpanCount - 1;
      const isPaymentRow =
        entry.entryType?.includes('PAYMENT') ||
        entry.entryType?.includes('RECEIPT') ||
        entry.entryType === 'PR_ALLOCATION';
      const rawScheme = (it.schemeCode || '').trim();
      const hasExactScheme = !!rawScheme && rawScheme !== '—' && rawScheme.toUpperCase() !== 'RETURN';
      const schemeLabel = hasExactScheme
        ? rawScheme
        : entry.entryType?.includes('REVERSAL')
        ? 'Reversal'
        : entry.entryType?.includes('RETURN')
        ? 'Return'
        : isPaymentRow
        ? 'Payment'
        : entry.entryType === 'OPENING_BALANCE'
        ? 'Opening'
        : entry.entryType?.includes('ADJUSTMENT') || entry.entryType?.includes('NOTE')
        ? 'Adjustment'
        : '—';
      const schemeBg = entry.entryType?.includes('REVERSAL')
        ? '#fef2f2'
        : entry.entryType?.includes('RETURN')
        ? '#fef3c7'
        : hasExactScheme
        ? '#eff6ff'
        : isPaymentRow
        ? '#ecfdf5'
        : '#f1f5f9';
      const schemeColor = entry.entryType?.includes('REVERSAL')
        ? '#b91c1c'
        : entry.entryType?.includes('RETURN')
        ? '#b45309'
        : hasExactScheme
        ? '#1d4ed8'
        : isPaymentRow
        ? '#047857'
        : '#475569';
      const schemeCellHtml = schemeLabel !== '—'
        ? `<span style="font-weight: 700; color: ${schemeColor}; background: ${schemeBg}; padding: 1px 5px; border-radius: 3px; font-size: 6.8pt; white-space: nowrap;">${schemeLabel}</span>`
        : '<span style="color: #94a3b8;">—</span>';
      const discountPctNum = Number(it.discountPercent || 0);
      const retCommPctNum = Number((it as any).returnCommissionPercent || 0);
      const retCommAmtNum = Number((it as any).returnCommissionAmount || 0);
      const entryCommPct = Number((entry as any).returnCommissionPercent || 0);
      const entryCommAmt = Number((entry as any).returnCommissionAmount || 0);
      const entryGrossBeforeComm = Number((entry as any).grossBeforeCommission || 0);
      const isProductLine = Number(it.price || 0) > 0 || (!isPaymentRow && entry.entryType !== 'OPENING_BALANCE');
      const discountPctHtml = retCommPctNum > 0
        ? `<div><span style="font-weight: 700; color: #b45309; background: #fef3c7; border: 1px solid #fcd34d; padding: 1px 4px; border-radius: 3px; font-size: 6.8pt;">Comm. ${retCommPctNum}%</span>${retCommAmtNum > 0 ? `<div style="font-size: 6.5pt; color: #dc2626; font-weight: 700; margin-top: 1px;">-${retCommAmtNum.toLocaleString()}</div>` : ''}</div>`
        : discountPctNum > 0
        ? `<span style="font-weight: 700; color: #047857; background: #ecfdf5; padding: 1px 4px; border-radius: 3px; font-size: 7pt;">${discountPctNum}%</span>`
        : isProductLine
        ? '<span style="color: #94a3b8; font-size: 7pt;">0%</span>'
        : '<span style="color: #94a3b8; font-size: 7pt;">—</span>';
      const creditCellHtml = creditNum > 0
        ? `<div>${creditNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>${entryCommPct > 0 && entryCommAmt > 0 ? `<div style="font-size: 6.2pt; color: #b45309; font-weight: 600; margin-top: 1px;">Gross ${entryGrossBeforeComm.toLocaleString()} − ${entryCommPct}% (-${entryCommAmt.toLocaleString()})</div>` : ''}`
        : '-';
      const cleanDesc = formatDisplayRemarks(it.description, '—');
      const ctnText = it.ctn !== undefined && it.ctn !== null && it.ctn !== '—' ? Number(it.ctn).toLocaleString() : '—';
      const qtyText = it.quantity !== undefined && it.quantity !== null && it.quantity !== '—' && !isNaN(Number(it.quantity)) ? Number(it.quantity).toLocaleString() : (it.quantity || '—');
      const priceText = Number(it.price) > 0 ? Number(it.price).toLocaleString() : '—';

      return `
              <tr class="${isLast ? 'voucher-end' : ''}" style="background: ${rowBg};">
                ${isFirst ? `
                <td rowspan="${rowSpanCount}" class="text-center mono voucher-cell" style="color: #475569; white-space: nowrap;">${dateStr}</td>
                <td rowspan="${rowSpanCount}" class="mono voucher-cell" style="font-weight: 700; color: #1d4ed8; white-space: nowrap;" title="${entry.voucherNumber || ''}">${smallVoucher}</td>
                ` : ''}
                <td>${schemeCellHtml}</td>
                ${isFirst ? `
                <td rowspan="${rowSpanCount}" class="text-center voucher-cell">${ackHtml}</td>
                ` : ''}
                <td style="font-weight: 600; color: #0f172a;">${stripEntityCode(it.productName)}</td>
                <td style="font-size: 7.2pt; color: #475569;">${cleanDesc}</td>
                <td class="mono" style="white-space: nowrap;">${it.packSize || '—'}</td>
                <td class="text-center mono" style="font-weight: 700; white-space: nowrap;">${ctnText}</td>
                <td class="mono" style="font-size: 7pt; color: #0284c7; white-space: nowrap;">${it.batchNumber || '—'}</td>
                <td class="text-center mono" style="font-weight: 700; white-space: nowrap;">${qtyText}</td>
                <td class="text-right mono" style="white-space: nowrap;">${priceText}</td>
                <td class="text-right mono" style="white-space: nowrap;">${discountPctHtml}</td>
                ${isFirst ? `
                <td rowspan="${rowSpanCount}" class="text-right mono voucher-cell" style="white-space: nowrap;">${debitNum > 0 ? debitNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                <td rowspan="${rowSpanCount}" class="text-right mono voucher-cell" style="color: #047857; font-weight: 700; white-space: nowrap;">${creditCellHtml}</td>
                <td rowspan="${rowSpanCount}" class="text-right mono voucher-cell" style="font-weight: 700; white-space: nowrap;">${Math.abs(balNum).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${balType}</td>
                ` : ''}
              </tr>
            `;
    }).join('');
  }).join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="12" class="text-right" style="text-transform: uppercase;">PERIOD TOTALS:</td>
            <td class="text-right mono">PKR ${totalDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right mono" style="color: #047857; font-weight: 800;">PKR ${totalCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right mono" style="font-weight: 800;">PKR ${closingBalFormatted} ${closingBalSuffix}</td>
          </tr>
        </tfoot>
      </table>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Verification -->
    <div class="bottom-section">
      <div class="signature-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">PREPARED BY</div>
          <div class="sig-sub">Commercial Accounts Assistant</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">AUDITED & APPROVED BY</div>
          <div class="sig-sub">Chief Financial Officer / Head of Accounts</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">DEALER ACCEPTANCE</div>
          <div class="sig-sub">Authorized Stamp & Signature</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>OFFICIAL STATEMENT OF ACCOUNT • ${branding.name} • COMPUTER GENERATED</div>
        <div>Total Transactions: ${entries.length}</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface VendorLedgerExportData {
  vendor: {
    id: string;
    name: string;
    code: string;
    legalName?: string;
    ntn?: string;
    strn?: string;
    phone?: string;
    city?: string;
    address?: string;
    paymentTerms?: string;
    creditLimit?: number;
    currentBalance?: number;
    bankDetails?: {
      bankName?: string;
      accountTitle?: string;
      accountNumber?: string;
      iban?: string;
      branchCode?: string;
    };
  };
  startDate?: string;
  endDate?: string;
  entries: Array<{
    id: string;
    entryDate: string;
    entryType: string;
    voucherNumber: string;
    description?: string;
    debit: number;
    credit: number;
    runningBalance: number;
  }>;
}

export const generateVendorLedgerHtml = (data: VendorLedgerExportData): string => {
  const { vendor, startDate, endDate, entries } = data;
  const branding = resolveCompanyBranding({
    company: (data as any).company,
    companyName: (data as any).companyName,
    defaultDivision: 'Accounts Payable & Procurement Sub-Ledger Division',
  });

  // Chronological ascending sorting: earliest entry on top row (e.g. 11/12/2026), latest at bottom
  const sortedEntries = [...entries].sort((a, b) => {
    const timeA = new Date(a.entryDate).getTime();
    const timeB = new Date(b.entryDate).getTime();
    if (timeA !== timeB) return timeA - timeB;
    if (a.entryType === 'OPENING_BALANCE') return -1;
    if (b.entryType === 'OPENING_BALANCE') return 1;
    return (a.id || '').localeCompare(b.id || '');
  });

  const totalCredits = sortedEntries.reduce((sum, e) => sum + Number(e.credit || 0), 0); // Purchases (Payable)
  const totalDebits = sortedEntries.reduce((sum, e) => sum + Number(e.debit || 0), 0);   // Payments (Settlement)
  const closingBalance = Number(vendor.currentBalance ?? (totalCredits - totalDebits));
  const closingBalFormatted = Math.abs(closingBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const closingBalSuffix = closingBalance >= 0 ? 'Cr (Net Payable)' : 'Dr (Advance/Refundable)';

  const periodLabel = startDate && endDate
    ? `${startDate} to ${endDate}`
    : startDate
      ? `From ${startDate}`
      : endDate
        ? `Up to ${endDate}`
        : 'All Recorded Transactions';

  const generatedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Vendor_Ledger_${vendor.code}_${vendor.name.replace(/\\s+/g, '_')}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm 10mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 8.5pt;
      line-height: 1.35;
      width: 100%;
      background: #f8fafc;
    }

    /* Screen Action Bar */
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #1e293b;
      color: #ffffff;
      border: 1px solid #475569;
      padding: 7px 16px;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.2s ease;
    }
    .screen-toolbar button:hover {
      background: #334155;
    }
    .screen-toolbar .close-btn {
      margin-left: 8px;
    }

    .watermark-container {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-10deg);
      opacity: 0.035;
      z-index: 0;
      pointer-events: none;
      width: 440px;
      text-align: center;
    }
    .watermark-container img {
      width: 100%;
      height: auto;
      filter: grayscale(100%);
    }

    @media screen {
      body {
        padding-bottom: 40px;
      }
      .page-container {
        max-width: 210mm;
        margin: 20px auto;
        background: #ffffff;
        padding: 14mm 16mm;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
        border: 1px solid #e2e8f0;
        border-radius: 4px;
        position: relative;
        min-height: 297mm;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
    }

    @media print {
      .screen-toolbar {
        display: none !important;
      }
      body {
        background: #ffffff !important;
      }
      .page-container {
        width: 100% !important;
        padding: 0 !important;
        margin: 0 !important;
        box-shadow: none !important;
        border: none !important;
        min-height: auto !important;
      }
      .bottom-section {
        page-break-inside: avoid;
      }
    }

    .header-table {
      width: 100%;
      border-collapse: collapse;
      border-bottom: 2.5px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .logo-img {
      width: 52px;
      height: auto;
      display: block;
    }
    .company-title {
      font-size: 14pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: -0.3px;
    }
    .company-sub {
      font-size: 7.2pt;
      color: #475569;
      line-height: 1.3;
      margin-top: 2px;
    }
    .doc-badge {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      padding: 3px 10px;
      font-size: 8.5pt;
      font-weight: 700;
      border-radius: 3px;
      letter-spacing: 0.5px;
    }
    .doc-ref {
      font-size: 7.5pt;
      color: #64748b;
      margin-top: 4px;
      font-weight: 600;
      font-family: monospace;
    }

    .info-grid {
      display: grid;
      grid-template-columns: 1.5fr 1fr;
      gap: 12px;
      margin-bottom: 14px;
    }
    .info-card {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .info-title {
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #64748b;
      margin-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 3px;
    }
    .info-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 3px;
      font-size: 8pt;
    }
    .info-row:last-child {
      margin-bottom: 0;
    }
    .info-label {
      color: #64748b;
    }
    .info-value {
      font-weight: 600;
      color: #0f172a;
      text-align: right;
    }

    .kpi-ribbon {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi-card {
      border: 1.5px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 12px;
      background: #ffffff;
      text-align: center;
    }
    .kpi-card.highlight {
      background: #f8fafc;
      border-color: #0f172a;
    }
    .kpi-title {
      font-size: 6.8pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
    }
    .kpi-amount {
      font-size: 11pt;
      font-weight: 800;
      color: #0f172a;
      font-family: monospace;
      margin-top: 2px;
    }

    .ledger-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.8pt;
      margin-bottom: 14px;
    }
    .ledger-table th {
      background: #0f172a;
      color: #ffffff;
      font-weight: 700;
      padding: 6px 8px;
      text-transform: uppercase;
      font-size: 7pt;
      letter-spacing: 0.3px;
      border-right: 1px solid #334155;
    }
    .ledger-table th:last-child {
      border-right: none;
    }
    .ledger-table tbody tr {
      border-bottom: 1px dashed #cbd5e1;
      page-break-inside: avoid;
    }
    .ledger-table tbody tr.voucher-end {
      border-bottom: 1.5px solid #94a3b8;
    }
    .ledger-table tbody td {
      padding: 5px 6px;
      vertical-align: top;
      border-right: 1px solid #e2e8f0;
      word-break: break-word;
      overflow-wrap: break-word;
    }
    .ledger-table tbody td.voucher-cell {
      border-bottom: 1.5px solid #94a3b8;
    }
    .ledger-table tbody td:last-child {
      border-right: none;
    }
    .ledger-table tfoot tr {
      background: #f1f5f9;
      font-weight: 700;
      border-top: 2px solid #0f172a;
    }
    .ledger-table tfoot td {
      padding: 7px 8px;
      border-right: 1px solid #cbd5e1;
    }
    .ledger-table tfoot td:last-child {
      border-right: none;
    }

    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .mono { font-family: monospace; }

    .signature-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      padding-top: 14px;
      border-top: 1.5px solid #cbd5e1;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      height: 28px;
      border-bottom: 1px dashed #94a3b8;
      margin-bottom: 4px;
    }
    .sig-title {
      font-size: 7.2pt;
      font-weight: 700;
      color: #0f172a;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.4pt;
      color: #64748b;
    }

    .doc-footer {
      margin-top: 8px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 6.5pt;
      color: #64748b;
      font-weight: 600;
    }
  </style>
</head>
<body>

  <!-- Screen Toolbar -->
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Official Vendor Ledger Statement — ${vendor.name}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(Shehswar Corporate Accounts Payable Sub-Ledger)</span>
    </div>
    <div>
      <button onclick="window.print()">Print / Save PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="watermark-container">
    <img src="${branding.logo}" alt="${branding.name} Watermark">
  </div>

  <div class="page-container">
    <div class="content-body">

      <!-- Header -->
      <table class="header-table">
        <tr>
          <td style="width: 55px; vertical-align: middle;">
            <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
          </td>
          <td style="padding-left: 12px; vertical-align: middle;">
            <div class="company-title">${branding.name}</div>
            <div class="company-sub">
              ${branding.legalName && branding.legalName !== branding.name ? `${branding.legalName} • ` : ''}Accounts Payable & Procurement Sub-Ledger Division<br>
              ${branding.metaLine}
            </div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span class="doc-badge">VENDOR STATEMENT OF ACCOUNT</span>
            <div class="doc-ref">${vendor.name}</div>
            <div style="font-size: 7.2pt; color: #64748b; margin-top: 2px;">Generated: ${generatedDate}</div>
          </td>
        </tr>
      </table>

      <!-- Info Grid -->
      <div class="info-grid">
        <div class="info-card">
          <div class="info-title">Supplier / Vendor Profile</div>
          <div class="info-row">
            <span class="info-label">Commercial Name:</span>
            <span class="info-value" style="font-weight: 700; font-size: 9pt;">${vendor.name}</span>
          </div>
          ${vendor.legalName ? `
          <div class="info-row">
            <span class="info-label">Legal Entity:</span>
            <span class="info-value">${vendor.legalName}</span>
          </div>` : ''}
          <div class="info-row">
            <span class="info-label">NTN / STRN:</span>
            <span class="info-value mono">${vendor.ntn || '—'} / ${vendor.strn || '—'}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Contact / Phone:</span>
            <span class="info-value">${vendor.phone || '—'}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Registered Address:</span>
            <span class="info-value" style="max-width: 250px;">${vendor.address || vendor.city || '—'}</span>
          </div>
        </div>

        <div class="info-card">
          <div class="info-title">Terms & Settlement Banking</div>
          <div class="info-row">
            <span class="info-label">Payment Terms:</span>
            <span class="info-value">${(vendor.paymentTerms || '30 Days Net').replace(/_/g, ' ')}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Credit Limit:</span>
            <span class="info-value mono">PKR ${(vendor.creditLimit || 0).toLocaleString()}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Settlement Bank:</span>
            <span class="info-value">${vendor.bankDetails?.bankName || '—'}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Account / IBAN:</span>
            <span class="info-value mono">${vendor.bankDetails?.accountNumber || vendor.bankDetails?.iban || '—'}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Statement Period:</span>
            <span class="info-value">${periodLabel}</span>
          </div>
        </div>
      </div>

      <!-- KPI Summary Ribbon -->
      <div class="kpi-ribbon">
        <div class="kpi-card">
          <div class="kpi-title">Total Purchases Invoiced (Cr)</div>
          <div class="kpi-amount" style="color: #0f172a;">PKR ${totalCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Total Payments Settled (Dr)</div>
          <div class="kpi-amount" style="color: #16a34a;">PKR ${totalDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        </div>
        <div class="kpi-card highlight">
          <div class="kpi-title">Net Outstanding Balance</div>
          <div class="kpi-amount" style="color: #b91c1c;">PKR ${closingBalFormatted} <span style="font-size: 8pt; font-weight: 600;">${closingBalSuffix}</span></div>
        </div>
      </div>

      <!-- Ledger Transactions Table -->
      <table class="ledger-table">
        <thead>
          <tr>
            <th style="width: 75px;" class="text-center">Date</th>
            <th style="width: 120px;">Entry Type</th>
            <th style="width: 110px;">Voucher #</th>
            <th>Particulars / Reference</th>
            <th style="width: 95px;" class="text-right">Debit (Paid)</th>
            <th style="width: 95px;" class="text-right">Credit (Purchased)</th>
            <th style="width: 110px;" class="text-right">Running Balance</th>
          </tr>
        </thead>
        <tbody>
          ${sortedEntries.length === 0 ? `
            <tr>
              <td colspan="7" class="text-center" style="padding: 30px; color: #94a3b8;">
                No financial ledger transactions recorded for this vendor in the selected period.
              </td>
            </tr>
          ` : sortedEntries.map((entry) => {
    const dateStr = new Date(entry.entryDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const debitNum = Number(entry.debit || 0);
    const creditNum = Number(entry.credit || 0);
    const balNum = Number(entry.runningBalance || 0);
    const balType = balNum >= 0 ? 'Cr' : 'Dr';
    return `
              <tr>
                <td class="text-center mono" style="color: #475569;">${dateStr}</td>
                <td><span style="font-weight: 600;">${entry.entryType.replace(/_/g, ' ')}</span></td>
                <td class="mono" style="font-weight: 600;">${entry.voucherNumber || '—'}</td>
                <td style="color: #334155; font-size: 7.5pt;">${formatDisplayRemarks(entry.description, 'Commercial Procurement Transaction')}</td>
                <td class="text-right mono">${debitNum > 0 ? debitNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                <td class="text-right mono">${creditNum > 0 ? creditNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                <td class="text-right mono" style="font-weight: 700;">${Math.abs(balNum).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${balType}</td>
              </tr>
            `;
  }).join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4" class="text-right" style="text-transform: uppercase;">PERIOD TOTALS:</td>
            <td class="text-right mono">PKR ${totalDebits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right mono">PKR ${totalCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="text-right mono" style="font-weight: 800;">PKR ${closingBalFormatted} ${closingBalSuffix}</td>
          </tr>
        </tfoot>
      </table>

    </div><!-- End content-body -->

    <!-- Bottom Section: Signatures & Verification -->
    <div class="bottom-section">
      <div class="signature-grid">
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">PREPARED BY</div>
          <div class="sig-sub">Accounts Payable Officer</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">AUDITED & APPROVED BY</div>
          <div class="sig-sub">Head of Procurement & Finance</div>
        </div>
        <div class="sig-box">
          <div class="sig-line"></div>
          <div class="sig-title">VENDOR ACKNOWLEDGEMENT</div>
          <div class="sig-sub">Authorized Seal & Signature</div>
        </div>
      </div>

      <div class="doc-footer">
        <div>OFFICIAL STATEMENT OF ACCOUNT • ${branding.name} • COMPUTER GENERATED</div>
        <div>Total Ledger Entries: ${entries.length}</div>
      </div>
    </div><!-- End bottom-section -->

  </div><!-- End page-container -->

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  return html;
};

export const exportVendorLedgerToPdf = (data: VendorLedgerExportData) => {
  const html = generateVendorLedgerHtml(data);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface MarketPerformancePdfCell {
  text: string | number;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  color?: string;
  isBadge?: boolean;
  badgeBg?: string;
  badgeColor?: string;
}

export interface MarketPerformancePdfData {
  tierName: string;
  scopeTitle: string;
  periodLabel: string;
  metaFields?: Array<{ label: string; value: string }>;
  kpis: Array<{ label: string; value: string; sub?: string; color?: string }>;
  tableTitle: string;
  tableSubtitle?: string;
  headers: Array<{ label: string; align?: 'left' | 'center' | 'right'; width?: string }>;
  rows: MarketPerformancePdfCell[][];
  extraSections?: Array<{
    title: string;
    subtitle?: string;
    headers: Array<{ label: string; align?: 'left' | 'center' | 'right'; width?: string }>;
    rows: MarketPerformancePdfCell[][];
  }>;
}

export const generateMarketPerformanceHtml = (data: MarketPerformancePdfData): string => {
  const branding = resolveCompanyBranding({
    defaultDivision: 'Commercial Market Performance Division',
  });
  const generatedAt = new Date().toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${data.scopeTitle} — Sales Performance Report</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 12mm 10mm 12mm 10mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    }
    body {
      background: #f8fafc;
      color: #0f172a;
      font-size: 8.5pt;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-container {
      max-width: 1100px;
      margin: 0 auto;
      background: #ffffff;
      padding: 16px 20px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.06);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2.5px solid #0d9488;
      padding-bottom: 12px;
      margin-bottom: 12px;
    }
    .logo-block {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .logo-img {
      height: 48px;
      width: auto;
      object-fit: contain;
    }
    .brand-title {
      font-size: 15pt;
      font-weight: 900;
      letter-spacing: -0.5px;
      color: #0f766e;
    }
    .brand-subtitle {
      font-size: 7.5pt;
      font-weight: 700;
      color: #475569;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    .doc-meta {
      text-align: right;
    }
    .doc-title {
      font-size: 13pt;
      font-weight: 800;
      color: #0f172a;
      text-transform: uppercase;
      letter-spacing: -0.3px;
    }
    .doc-tag {
      display: inline-block;
      margin-top: 4px;
      padding: 2px 8px;
      background: #042f2e;
      color: #2dd4bf;
      border-radius: 4px;
      font-size: 7pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .sub-meta {
      display: flex;
      justify-content: space-between;
      background: #f0fdfa;
      border: 1px solid #ccfbf1;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
      font-size: 8pt;
    }
    .meta-item strong {
      color: #0f172a;
    }
    .meta-item span {
      color: #0f766e;
      font-weight: 600;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 10px;
      border-top: 3px solid #0d9488;
    }
    .kpi-label {
      font-size: 6.8pt;
      font-weight: 800;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    .kpi-val {
      font-size: 11pt;
      font-weight: 900;
      color: #0f172a;
      font-family: 'JetBrains Mono', 'Courier New', monospace;
      margin-top: 2px;
    }
    .kpi-sub {
      font-size: 6.5pt;
      color: #059669;
      font-weight: 600;
      margin-top: 1px;
    }
    .section-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 6px;
      margin-top: 12px;
    }
    .section-title {
      font-size: 9.5pt;
      font-weight: 800;
      color: #0f172a;
      text-transform: uppercase;
      letter-spacing: 0.2px;
    }
    .section-sub {
      font-size: 7.2pt;
      color: #64748b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      overflow: hidden;
      font-size: 7.8pt;
    }
    thead {
      background: #0f172a;
      color: #ffffff;
    }
    th {
      padding: 6px 8px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      font-size: 7pt;
      border-right: 1px solid #334155;
    }
    th:last-child {
      border-right: none;
    }
    td {
      padding: 5px 8px;
      border-bottom: 1px solid #e2e8f0;
      border-right: 1px solid #f1f5f9;
      color: #1e293b;
    }
    tr:nth-child(even) td {
      background-color: #f8fafc;
    }
    tr:last-child td {
      border-bottom: none;
    }
    .text-left { text-align: left; }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .mono {
      font-family: 'JetBrains Mono', 'Courier New', monospace;
    }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 6.8pt;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      margin-top: 24px;
      padding-top: 14px;
      border-top: 1px dashed #cbd5e1;
    }
    .sig-line {
      border-bottom: 1px solid #0f172a;
      height: 32px;
      margin-bottom: 4px;
    }
    .sig-label {
      font-size: 7pt;
      font-weight: 800;
      color: #0f172a;
      text-transform: uppercase;
    }
    .sig-sub {
      font-size: 6.5pt;
      color: #64748b;
    }
    .footer {
      margin-top: 14px;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      color: #94a3b8;
      font-size: 6.5pt;
      text-transform: uppercase;
      letter-spacing: 0.4px;
    }
    @media print {
      body { background: #ffffff; }
      .page-container {
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="page-container">
    <div class="header">
      <div class="logo-block">
        <img class="logo-img" src="${branding.logo}" alt="${branding.name}" />
        <div>
          <div class="brand-title">${branding.name}</div>
          <div class="brand-subtitle">${branding.metaLine}</div>
        </div>
      </div>
      <div class="doc-meta">
        <div class="doc-title">${data.tierName} Performance Report</div>
        <div class="doc-tag">Strictly Posted Financial Sales</div>
      </div>
    </div>

    <div class="sub-meta">
      <div class="meta-item">Scope: <span>${data.scopeTitle}</span></div>
      <div class="meta-item">Evaluation Period: <span>${data.periodLabel}</span></div>
      <div class="meta-item">Generated: <span>${generatedAt}</span></div>
      ${data.metaFields ? data.metaFields.map((m) => `<div class="meta-item">${m.label}: <span>${m.value}</span></div>`).join('') : ''}
    </div>

    <!-- KPI Ribbon -->
    <div class="kpi-grid">
      ${data.kpis.map((k) => `
        <div class="kpi-card" ${k.color ? `style="border-top-color: ${k.color};"` : ''}>
          <div class="kpi-label">${k.label}</div>
          <div class="kpi-val" ${k.color ? `style="color: ${k.color};"` : ''}>${k.value}</div>
          ${k.sub ? `<div class="kpi-sub">${k.sub}</div>` : ''}
        </div>
      `).join('')}
    </div>

    <!-- Primary Tier Table -->
    <div class="section-head">
      <div class="section-title">${data.tableTitle}</div>
      ${data.tableSubtitle ? `<div class="section-sub">${data.tableSubtitle}</div>` : ''}
    </div>

    <table>
      <thead>
        <tr>
          ${data.headers.map((h) => `<th class="text-${h.align || 'left'}" ${h.width ? `style="width:${h.width};"` : ''}>${h.label}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${data.rows.length === 0 ? `
          <tr>
            <td colspan="${data.headers.length}" class="text-center" style="padding: 16px; color: #94a3b8;">
              No records found for this hierarchy scope in the selected period.
            </td>
          </tr>
        ` : data.rows.map((row) => `
          <tr>
            ${row.map((cell) => {
    const alignClass = `text-${cell.align || 'left'}`;
    const boldStyle = cell.bold ? 'font-weight: 700;' : '';
    const colorStyle = cell.color ? `color: ${cell.color};` : '';
    if (cell.isBadge) {
      return `
                  <td class="${alignClass}">
                    <span class="badge" style="background: ${cell.badgeBg || '#e0f2fe'}; color: ${cell.badgeColor || '#0369a1'};">
                      ${cell.text}
                    </span>
                  </td>
                `;
    }
    return `<td class="${alignClass} ${cell.align === 'right' ? 'mono' : ''}" style="${boldStyle} ${colorStyle}">${cell.text}</td>`;
  }).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>

    <!-- Extra Sections (e.g. Products Breakdown, Posted Invoices) -->
    ${data.extraSections ? data.extraSections.map((sec) => `
      <div class="section-head" style="margin-top: 14px;">
        <div class="section-title">${sec.title}</div>
        ${sec.subtitle ? `<div class="section-sub">${sec.subtitle}</div>` : ''}
      </div>
      <table>
        <thead>
          <tr>
            ${sec.headers.map((h) => `<th class="text-${h.align || 'left'}" ${h.width ? `style="width:${h.width};"` : ''}>${h.label}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${sec.rows.length === 0 ? `
            <tr>
              <td colspan="${sec.headers.length}" class="text-center" style="padding: 12px; color: #94a3b8;">
                No records found.
              </td>
            </tr>
          ` : sec.rows.map((row) => `
            <tr>
              ${row.map((cell) => {
    const alignClass = `text-${cell.align || 'left'}`;
    const boldStyle = cell.bold ? 'font-weight: 700;' : '';
    const colorStyle = cell.color ? `color: ${cell.color};` : '';
    if (cell.isBadge) {
      return `
                    <td class="${alignClass}">
                      <span class="badge" style="background: ${cell.badgeBg || '#e0f2fe'}; color: ${cell.badgeColor || '#0369a1'};">
                        ${cell.text}
                      </span>
                    </td>
                  `;
    }
    return `<td class="${alignClass} ${cell.align === 'right' ? 'mono' : ''}" style="${boldStyle} ${colorStyle}">${cell.text}</td>`;
  }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `).join('') : ''}

    <!-- Signatures -->
    <div class="signatures">
      <div>
        <div class="sig-line"></div>
        <div class="sig-label">PREPARED BY</div>
        <div class="sig-sub">Market Performance Analyst • ERP Systems</div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="sig-label">REVIEWED & AUDITED BY</div>
        <div class="sig-sub">Regional Business Manager / Financial Controller</div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="sig-label">APPROVED BY</div>
        <div class="sig-sub">Commercial Director • ${branding.name}</div>
      </div>
    </div>

    <!-- Footer -->
    <div class="footer">
      <div>OFFICIAL ${branding.name} • COMMERCIAL DIVISION • COMPUTER GENERATED</div>
      <div>CONFIDENTIAL • FOR AUTHORIZED MANAGEMENT REVIEW ONLY</div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`;

  return html;
};

export const exportMarketPerformancePdf = (data: MarketPerformancePdfData) => {
  const html = generateMarketPerformanceHtml(data);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface BalanceSheetPdfData {
  companyName: string;
  companyLogo?: string | null;
  asOfDate: string;
  data: {
    currentAssets?: {
      cashAndBank?: number;
      accountsReceivable?: number;
      inventory?: number;
      otherAssets?: number;
      total?: number;
    };
    nonCurrentAssets?: {
      fixedAssets?: number;
      total?: number;
    };
    totalAssets?: number;
    currentLiabilities?: {
      accountsPayable?: number;
      taxesPayable?: number;
      otherLiabilities?: number;
      total?: number;
    };
    totalLiabilities?: number;
    equity?: {
      shareCapital?: number;
      retainedEarnings?: number;
      currentPeriodProfit?: number;
      total?: number;
    };
    totalLiabilitiesAndEquity?: number;
    isBalanced?: boolean;
    variance?: number;
  };
}

export const exportBalanceSheetToPdf = (report: BalanceSheetPdfData) => {
  const { companyName, companyLogo, asOfDate, data } = report;
  const branding = resolveCompanyBranding({
    companyName,
    companyLogo,
    defaultDivision: 'Financial Control & General Ledger Division • Enterprise Accounting Records',
  });
  const ca = data.currentAssets || {};
  const nca = data.nonCurrentAssets || {};
  const cl = data.currentLiabilities || {};
  const eq = data.equity || {};

  const totalAssets = Number(data.totalAssets || 0);
  const totalLiabEquity = Number(data.totalLiabilitiesAndEquity || 0);
  const isBalanced = data.isBalanced ?? (Math.abs(totalAssets - totalLiabEquity) < 1.0);

  const formatPKR = (v: number | undefined | null) =>
    Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Balance_Sheet_${companyName.replace(/\\s+/g, '_')}_${asOfDate}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8.5pt; line-height: 1.35; width: 100%; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857; color: #ffffff; border: none; padding: 6px 14px;
      font-weight: 600; border-radius: 5px; cursor: pointer; font-size: 13px;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
    }
    .page-container {
      max-width: 210mm; margin: 0 auto; padding: 12px 16px; background: #ffffff;
    }
    .header-table {
      width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;
    }
    .logo-img { height: 44px; width: auto; object-fit: contain; }
    .company-title { font-size: 13pt; font-weight: 800; color: #0f172a; letter-spacing: 0.02em; }
    .company-sub { font-size: 7.5pt; color: #64748b; margin-top: 2px; }
    .report-title { font-size: 11pt; font-weight: 800; color: #047857; text-transform: uppercase; margin-top: 4px; }
    .meta-box {
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px;
      margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;
    }
    .meta-item { display: flex; flex-direction: column; }
    .meta-label { font-size: 6.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .meta-val { font-size: 9pt; font-weight: 700; color: #0f172a; }
    .balance-status {
      display: inline-block; padding: 4px 10px; border-radius: 4px; font-weight: 700; font-size: 7.5pt;
      background: ${isBalanced ? '#ecfdf5' : '#fef2f2'};
      color: ${isBalanced ? '#047857' : '#b91c1c'};
      border: 1px solid ${isBalanced ? '#a7f3d0' : '#fecaca'};
    }
    .statement-table {
      width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 16px;
    }
    .statement-table th {
      background: #0f172a; color: #ffffff; padding: 6px 10px; font-size: 7.5pt;
      text-transform: uppercase; font-weight: 700; letter-spacing: 0.03em;
    }
    .statement-table td {
      padding: 5px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: middle;
    }
    .category-header {
      background: #f1f5f9; font-weight: 800; color: #0f172a; font-size: 8pt;
      border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1;
    }
    .subtotal-row {
      font-weight: 700; background: #f8fafc; border-top: 1px solid #cbd5e1;
    }
    .grand-total-row {
      font-weight: 800; font-size: 9pt; background: #e2e8f0;
      border-top: 2px solid #0f172a; border-bottom: 3px double #0f172a;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .text-right { text-align: right; }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
      margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0;
    }
    .sig-box { text-align: center; }
    .sig-line { height: 28px; border-bottom: 1px dashed #64748b; margin-bottom: 6px; }
    .sig-label { font-size: 7pt; font-weight: 700; text-transform: uppercase; color: #1e293b; }
    .sig-sub { font-size: 6.2pt; color: #64748b; }
    .footer {
      margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; font-size: 6.5pt; color: #94a3b8; font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Authoritative Balance Sheet — ${branding.name}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(As of ${asOfDate})</span>
    </div>
    <div>
      <button onclick="window.print()">Download / Print PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="page-container">
    <table class="header-table">
      <tr>
        <td style="width: 50px; vertical-align: middle;">
          <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
        </td>
        <td style="padding-left: 12px; vertical-align: middle;">
          <div class="company-title">${branding.name}</div>
          <div class="company-sub">${branding.metaLine}</div>
          <div class="report-title">STATEMENT OF FINANCIAL POSITION (BALANCE SHEET)</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <div class="balance-status">${isBalanced ? 'ACCOUNTING EQUATION BALANCED' : 'EQUATION IMBALANCE'}</div>
          <div style="font-size: 7pt; color: #64748b; margin-top: 4px; font-family: monospace;">
            ENTITY: ${branding.name}<br>
            AS OF: ${asOfDate}
          </div>
        </td>
      </tr>
    </table>

    <div class="meta-box">
      <div class="meta-item">
        <span class="meta-label">Reporting Entity</span>
        <span class="meta-val">${branding.name}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Financial Position As Of</span>
        <span class="meta-val">${asOfDate}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Total Assets</span>
        <span class="meta-val mono" style="color: #047857;">PKR ${formatPKR(totalAssets)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Total Liabilities & Equity</span>
        <span class="meta-val mono" style="color: #047857;">PKR ${formatPKR(totalLiabEquity)}</span>
      </div>
    </div>

    <!-- BALANCE SHEET STATEMENT TABLE -->
    <table class="statement-table">
      <thead>
        <tr>
          <th style="width: 55%; text-align: left;">Account / Financial Classification</th>
          <th style="width: 20%; text-align: right;">Detail (PKR)</th>
          <th style="width: 25%; text-align: right;">Amount (PKR)</th>
        </tr>
      </thead>
      <tbody>
        <!-- ASSETS -->
        <tr class="category-header">
          <td colspan="3">1. ASSETS</td>
        </tr>
        <tr>
          <td style="padding-left: 18px; font-weight: 600;">Current Assets</td>
          <td></td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Cash on Hand & Bank Accounts (101000 / 102000)</td>
          <td class="text-right mono">${formatPKR(ca.cashAndBank)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Trade Debtors / Accounts Receivable (103000)</td>
          <td class="text-right mono">${formatPKR(ca.accountsReceivable)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Commercial Finished Goods & Materials Inventory (104000 / 105000)</td>
          <td class="text-right mono">${formatPKR(ca.inventory)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Advances & Other Current Assets</td>
          <td class="text-right mono">${formatPKR(ca.otherAssets)}</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="padding-left: 18px;">Total Current Assets</td>
          <td></td>
          <td class="text-right mono" style="color: #047857;">${formatPKR(ca.total)}</td>
        </tr>

        <tr>
          <td style="padding-left: 18px; font-weight: 600;">Non-Current Assets</td>
          <td></td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Property, Plant & Equipment (Fixed Assets)</td>
          <td class="text-right mono">${formatPKR(nca.fixedAssets)}</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="padding-left: 18px;">Total Non-Current Assets</td>
          <td></td>
          <td class="text-right mono">${formatPKR(nca.total)}</td>
        </tr>

        <tr class="grand-total-row">
          <td>TOTAL ASSETS (A)</td>
          <td></td>
          <td class="text-right mono" style="color: #047857;">PKR ${formatPKR(totalAssets)}</td>
        </tr>

        <!-- LIABILITIES -->
        <tr class="category-header" style="margin-top: 10px;">
          <td colspan="3">2. LIABILITIES</td>
        </tr>
        <tr>
          <td style="padding-left: 18px; font-weight: 600;">Current Liabilities</td>
          <td></td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Accounts Payable / Trade Creditors (201000)</td>
          <td class="text-right mono">${formatPKR(cl.accountsPayable)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Sales Tax & Statutory Payables (STRN) (202000)</td>
          <td class="text-right mono">${formatPKR(cl.taxesPayable)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Accrued Expenses & Other Current Liabilities</td>
          <td class="text-right mono">${formatPKR(cl.otherLiabilities)}</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="padding-left: 18px;">Total Current Liabilities</td>
          <td></td>
          <td class="text-right mono" style="color: #b91c1c;">${formatPKR(cl.total)}</td>
        </tr>

        <tr class="subtotal-row" style="background: #f1f5f9;">
          <td>TOTAL LIABILITIES (B)</td>
          <td></td>
          <td class="text-right mono" style="color: #b91c1c; font-weight: 800;">${formatPKR(data.totalLiabilities)}</td>
        </tr>

        <!-- EQUITY -->
        <tr class="category-header">
          <td colspan="3">3. SHAREHOLDERS' EQUITY</td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Share Capital / Paid-Up Equity (301000)</td>
          <td class="text-right mono">${formatPKR(eq.shareCapital)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Retained Earnings Brought Forward (302000)</td>
          <td class="text-right mono">${formatPKR(eq.retainedEarnings)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 32px;">Current Financial Period Net Earnings / (Loss)</td>
          <td class="text-right mono" style="color: ${Number(eq.currentPeriodProfit || 0) >= 0 ? '#047857' : '#b91c1c'}; font-weight: 700;">
            ${formatPKR(eq.currentPeriodProfit)}
          </td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="padding-left: 18px;">Total Shareholders' Equity</td>
          <td></td>
          <td class="text-right mono" style="color: #0369a1; font-weight: 700;">${formatPKR(eq.total)}</td>
        </tr>

        <tr class="grand-total-row">
          <td>TOTAL LIABILITIES & EQUITY (B + C)</td>
          <td></td>
          <td class="text-right mono" style="color: #047857;">PKR ${formatPKR(totalLiabEquity)}</td>
        </tr>
      </tbody>
    </table>

    <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 4px; padding: 6px 12px; font-size: 7.2pt; color: #475569;">
      <strong>Audit Verification Note:</strong> Total Assets (PKR ${formatPKR(totalAssets)}) vs Total Liabilities & Equity (PKR ${formatPKR(totalLiabEquity)}). Variance: PKR ${formatPKR(data.variance || 0)}. Accounting books are strictly closed and reconciled in accordance with double-entry principles.
    </div>

    <!-- Signatures -->
    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">PREPARED BY</div>
        <div class="sig-sub">Senior General Accountant • One360 ERP</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">REVIEWED & AUDITED BY</div>
        <div class="sig-sub">Head of Internal Audit & Financial Control</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">APPROVED BY</div>
        <div class="sig-sub">Chief Financial Officer • ${branding.name}</div>
      </div>
    </div>

    <div class="footer">
      <div>OFFICIAL ${branding.name} • CORPORATE FINANCIAL CONTROL • GENERAL LEDGER DERIVED</div>
      <div>CONFIDENTIAL • FOR BOARD & STATUTORY MANAGEMENT USE ONLY</div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface ProfitLossPdfData {
  companyName: string;
  companyLogo?: string | null;
  period: string;
  startDate?: string;
  endDate?: string;
  data: {
    revenue?: {
      grossSales?: number;
      discounts?: number;
      netSales?: number;
    };
    costOfGoodsSold?: {
      cogs?: number;
    };
    grossProfit?: number;
    grossMarginPercent?: number;
    operatingExpenses?: {
      sellingAndDistribution?: number;
      marketingAndSchemes?: number;
      administrative?: number;
      otherExpenses?: number;
      total?: number;
    };
    operatingProfit?: number;
    netProfit?: number;
    netMarginPercent?: number;
  };
}

export const exportProfitLossToPdf = (report: ProfitLossPdfData) => {
  const { companyName, companyLogo, period, data } = report;
  const branding = resolveCompanyBranding({
    companyName,
    companyLogo,
    defaultDivision: 'Financial Control & Commercial Accounting • General Ledger Derived',
  });
  const rev = data.revenue || {};
  const cogs = data.costOfGoodsSold || {};
  const exp = data.operatingExpenses || {};

  const grossSales = Number(rev.grossSales || 0);
  const discounts = Number(rev.discounts || 0);
  const netSales = Number(rev.netSales || (grossSales - discounts));
  const cogsTotal = Number(cogs.cogs || 0);
  const grossProfit = Number(data.grossProfit || (netSales - cogsTotal));
  const grossMarginPct = Number(data.grossMarginPercent || (netSales > 0 ? (grossProfit / netSales) * 100 : 0));

  const totalExpenses = Number(exp.total || 0);
  const operatingProfit = Number(data.operatingProfit || (grossProfit - totalExpenses));
  const netProfit = Number(data.netProfit || operatingProfit);
  const netMarginPct = Number(data.netMarginPercent || (netSales > 0 ? (netProfit / netSales) * 100 : 0));

  const formatPKR = (v: number | undefined | null) =>
    Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Profit_Loss_Statement_${companyName.replace(/\\s+/g, '_')}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8.5pt; line-height: 1.35; width: 100%; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857; color: #ffffff; border: none; padding: 6px 14px;
      font-weight: 600; border-radius: 5px; cursor: pointer; font-size: 13px;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
    }
    .page-container {
      max-width: 210mm; margin: 0 auto; padding: 12px 16px; background: #ffffff;
    }
    .header-table {
      width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;
    }
    .logo-img { height: 44px; width: auto; object-fit: contain; }
    .company-title { font-size: 13pt; font-weight: 800; color: #0f172a; letter-spacing: 0.02em; }
    .company-sub { font-size: 7.5pt; color: #64748b; margin-top: 2px; }
    .report-title { font-size: 11pt; font-weight: 800; color: #047857; text-transform: uppercase; margin-top: 4px; }
    .kpi-grid {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px;
    }
    .kpi-card {
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; text-align: center;
    }
    .kpi-label { font-size: 6.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .kpi-val { font-size: 11pt; font-weight: 800; margin-top: 2px; }
    .statement-table {
      width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 16px;
    }
    .statement-table th {
      background: #0f172a; color: #ffffff; padding: 6px 10px; font-size: 7.5pt;
      text-transform: uppercase; font-weight: 700;
    }
    .statement-table td {
      padding: 5px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: middle;
    }
    .category-header {
      background: #f1f5f9; font-weight: 800; color: #0f172a; font-size: 8pt;
      border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1;
    }
    .subtotal-row {
      font-weight: 700; background: #f8fafc; border-top: 1px solid #cbd5e1;
    }
    .grand-total-row {
      font-weight: 800; font-size: 9.5pt; background: #ecfdf5;
      border-top: 2px solid #047857; border-bottom: 3px double #047857;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .text-right { text-align: right; }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
      margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0;
    }
    .sig-box { text-align: center; }
    .sig-line { height: 28px; border-bottom: 1px dashed #64748b; margin-bottom: 6px; }
    .sig-label { font-size: 7pt; font-weight: 700; text-transform: uppercase; color: #1e293b; }
    .sig-sub { font-size: 6.2pt; color: #64748b; }
    .footer {
      margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; font-size: 6.5pt; color: #94a3b8; font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Statement of Profit & Loss — ${branding.name}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${period})</span>
    </div>
    <div>
      <button onclick="window.print()">Download / Print PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="page-container">
    <table class="header-table">
      <tr>
        <td style="width: 50px; vertical-align: middle;">
          <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
        </td>
        <td style="padding-left: 12px; vertical-align: middle;">
          <div class="company-title">${branding.name}</div>
          <div class="company-sub">${branding.metaLine}</div>
          <div class="report-title">STATEMENT OF PROFIT & LOSS (INCOME STATEMENT)</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <div style="font-size: 7.5pt; color: #047857; font-weight: 700; background: #ecfdf5; padding: 4px 10px; border-radius: 4px; border: 1px solid #a7f3d0; display: inline-block;">
            OFFICIAL FINANCIAL AUDIT
          </div>
          <div style="font-size: 7pt; color: #64748b; margin-top: 4px; font-family: monospace;">
            ENTITY: ${branding.name}<br>
            PERIOD: ${period}
          </div>
        </td>
      </tr>
    </table>

    <!-- Key Performance Highlights -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Net Sales Revenue</div>
        <div class="kpi-val mono" style="color: #0369a1;">PKR ${formatPKR(netSales)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Gross Margin</div>
        <div class="kpi-val mono" style="color: #047857;">${grossMarginPct.toFixed(1)}%</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Operating Expenses</div>
        <div class="kpi-val mono" style="color: #b91c1c;">PKR ${formatPKR(totalExpenses)}</div>
      </div>
      <div class="kpi-card" style="border: 1.5px solid #047857; background: #ecfdf5;">
        <div class="kpi-label" style="color: #047857;">NET PROFIT / (LOSS)</div>
        <div class="kpi-val mono" style="color: ${netProfit >= 0 ? '#047857' : '#b91c1c'};">PKR ${formatPKR(netProfit)}</div>
      </div>
    </div>

    <!-- P&L Table -->
    <table class="statement-table">
      <thead>
        <tr>
          <th style="width: 55%; text-align: left;">Operating Financial Item</th>
          <th style="width: 20%; text-align: right;">Breakdown (PKR)</th>
          <th style="width: 25%; text-align: right;">Amount (PKR)</th>
        </tr>
      </thead>
      <tbody>
        <!-- REVENUE -->
        <tr class="category-header">
          <td colspan="3">1. OPERATING REVENUE</td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">Gross Commercial Sales Revenue (401000)</td>
          <td class="text-right mono">${formatPKR(grossSales)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 20px; color: #64748b;">Less: Trade Rebates & Promotional Discounts (402000)</td>
          <td class="text-right mono" style="color: #64748b;">(${formatPKR(discounts)})</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="font-weight: 800;">NET COMMERCIAL SALES REVENUE</td>
          <td></td>
          <td class="text-right mono" style="font-weight: 800; color: #0369a1;">PKR ${formatPKR(netSales)}</td>
        </tr>

        <!-- COGS -->
        <tr class="category-header">
          <td colspan="3">2. COST OF GOODS SOLD</td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">Cost of Commercial Formulations & Bottling (501000)</td>
          <td class="text-right mono">${formatPKR(cogsTotal)}</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="font-weight: 700;">TOTAL COST OF GOODS SOLD (COGS)</td>
          <td></td>
          <td class="text-right mono" style="color: #b91c1c;">(${formatPKR(cogsTotal)})</td>
        </tr>

        <!-- GROSS PROFIT -->
        <tr class="grand-total-row" style="background: #f8fafc; border-top: 1.5px solid #0f172a; border-bottom: 1.5px solid #0f172a;">
          <td style="font-weight: 800;">GROSS PROFIT (${grossMarginPct.toFixed(1)}% Gross Margin)</td>
          <td></td>
          <td class="text-right mono" style="font-weight: 800; color: #047857;">PKR ${formatPKR(grossProfit)}</td>
        </tr>

        <!-- OPERATING EXPENSES -->
        <tr class="category-header">
          <td colspan="3">3. OPERATING & ADMINISTRATIVE EXPENSES</td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">General & Administrative Overheads (601000)</td>
          <td class="text-right mono">${formatPKR(exp.administrative)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">Selling & Commercial Distribution Costs (602000)</td>
          <td class="text-right mono">${formatPKR(exp.sellingAndDistribution)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">Field Marketing & Farmer Incentive Schemes (603000)</td>
          <td class="text-right mono">${formatPKR(exp.marketingAndSchemes)}</td>
          <td></td>
        </tr>
        <tr>
          <td style="padding-left: 20px;">Freight, Utilities & Other Operational Overheads (604000/605000)</td>
          <td class="text-right mono">${formatPKR(exp.otherExpenses)}</td>
          <td></td>
        </tr>
        <tr class="subtotal-row">
          <td style="font-weight: 700;">TOTAL OPERATING EXPENSES</td>
          <td></td>
          <td class="text-right mono" style="color: #b91c1c;">(${formatPKR(totalExpenses)})</td>
        </tr>

        <!-- OPERATING PROFIT -->
        <tr class="subtotal-row" style="background: #f1f5f9;">
          <td style="font-weight: 800;">OPERATING PROFIT BEFORE TAX (EBIT)</td>
          <td></td>
          <td class="text-right mono" style="font-weight: 800; color: ${operatingProfit >= 0 ? '#047857' : '#b91c1c'};">PKR ${formatPKR(operatingProfit)}</td>
        </tr>

        <!-- NET PROFIT -->
        <tr class="grand-total-row">
          <td style="font-weight: 800; font-size: 10pt;">NET PROFIT / (LOSS) FOR THE FINANCIAL PERIOD (${netMarginPct.toFixed(1)}% Net Margin)</td>
          <td></td>
          <td class="text-right mono" style="font-weight: 800; font-size: 10pt; color: ${netProfit >= 0 ? '#047857' : '#b91c1c'};">
            PKR ${formatPKR(netProfit)}
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Signatures -->
    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">PREPARED BY</div>
        <div class="sig-sub">Commercial Accountant • One360 ERP</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">REVIEWED & AUDITED BY</div>
        <div class="sig-sub">Financial Controller • ${branding.name}</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">APPROVED BY</div>
        <div class="sig-sub">Managing Director • Executive Board</div>
      </div>
    </div>

    <div class="footer">
      <div>OFFICIAL ${branding.name} • COMMERCIAL DIVISION • COMPUTER GENERATED</div>
      <div>CONFIDENTIAL • FOR AUTHORIZED MANAGEMENT & AUDIT REVIEW ONLY</div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface GeneralLedgerPdfData {
  companyName: string;
  companyLogo?: string | null;
  startDate?: string;
  endDate?: string;
  entries: Array<{
    id: string;
    entryDate: string;
    entryNumber: string;
    sourceType: string;
    description: string;
    totalDebit: number;
    totalCredit: number;
    company?: { name: string; code: string };
    lines?: Array<{
      id: string;
      accountId: string;
      account?: { accountCode: string; accountName: string };
      description?: string;
      debit: number;
      credit: number;
    }>;
  }>;
}

export const exportGeneralLedgerToPdf = (report: GeneralLedgerPdfData) => {
  const { companyName, companyLogo, startDate, endDate, entries } = report;
  const branding = resolveCompanyBranding({
    companyName,
    companyLogo,
    defaultDivision: 'Financial Control & Audit Division • General Ledger Double-Entry Register',
  });

  const totalDebits = entries.reduce((sum, e) => sum + Number(e.totalDebit || 0), 0);
  const totalCredits = entries.reduce((sum, e) => sum + Number(e.totalCredit || 0), 0);
  const periodLabel = startDate && endDate ? `${startDate} to ${endDate}` : 'Complete Historical General Ledger';

  const formatPKR = (v: number | undefined | null) =>
    Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>General_Ledger_${companyName.replace(/\\s+/g, '_')}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8pt; line-height: 1.35; width: 100%; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857; color: #ffffff; border: none; padding: 6px 14px;
      font-weight: 600; border-radius: 5px; cursor: pointer; font-size: 13px;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
    }
    .page-container {
      max-width: 210mm; margin: 0 auto; padding: 12px 16px; background: #ffffff;
    }
    .header-table {
      width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;
    }
    .logo-img { height: 44px; width: auto; object-fit: contain; }
    .company-title { font-size: 13pt; font-weight: 800; color: #0f172a; letter-spacing: 0.02em; }
    .company-sub { font-size: 7.5pt; color: #64748b; margin-top: 2px; }
    .report-title { font-size: 11pt; font-weight: 800; color: #047857; text-transform: uppercase; margin-top: 4px; }
    .meta-box {
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px;
      margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;
    }
    .meta-item { display: flex; flex-direction: column; }
    .meta-label { font-size: 6.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .meta-val { font-size: 9pt; font-weight: 700; color: #0f172a; }
    .data-table {
      width: 100%; border-collapse: collapse; font-size: 7.5pt; margin-bottom: 16px;
    }
    .data-table th {
      background: #0f172a; color: #ffffff; padding: 6px 8px; font-size: 7pt;
      text-transform: uppercase; font-weight: 700; letter-spacing: 0.02em;
    }
    .data-table td {
      padding: 5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top;
    }
    .entry-main-row {
      background: #f8fafc; font-weight: 700; border-top: 1px solid #cbd5e1;
    }
    .line-row {
      font-size: 7pt; color: #475569; background: #ffffff;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .total-row {
      font-weight: 800; background: #e2e8f0; border-top: 2px solid #0f172a; border-bottom: 3px double #0f172a;
    }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
      margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0;
    }
    .sig-box { text-align: center; }
    .sig-line { height: 28px; border-bottom: 1px dashed #64748b; margin-bottom: 6px; }
    .sig-label { font-size: 7pt; font-weight: 700; text-transform: uppercase; color: #1e293b; }
    .sig-sub { font-size: 6.2pt; color: #64748b; }
    .footer {
      margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; font-size: 6.5pt; color: #94a3b8; font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Authoritative General Ledger — ${branding.name}</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${entries.length} Balanced Journal Entries)</span>
    </div>
    <div>
      <button onclick="window.print()">Download / Print PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="page-container">
    <table class="header-table">
      <tr>
        <td style="width: 50px; vertical-align: middle;">
          <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
        </td>
        <td style="padding-left: 12px; vertical-align: middle;">
          <div class="company-title">${branding.name}</div>
          <div class="company-sub">${branding.metaLine}</div>
          <div class="report-title">AUTHORITATIVE GENERAL LEDGER JOURNAL ENTRIES</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <div style="font-size: 7.5pt; color: #047857; font-weight: 700; background: #ecfdf5; padding: 4px 10px; border-radius: 4px; border: 1px solid #a7f3d0; display: inline-block;">
            BALANCED AUDIT REGISTER
          </div>
          <div style="font-size: 7pt; color: #64748b; margin-top: 4px; font-family: monospace;">
            ENTITY: ${branding.name}<br>
            PERIOD: ${periodLabel}
          </div>
        </td>
      </tr>
    </table>

    <div class="meta-box">
      <div class="meta-item">
        <span class="meta-label">Total Journal Vouchers</span>
        <span class="meta-val">${entries.length} Entries</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Total Debits</span>
        <span class="meta-val mono" style="color: #047857;">PKR ${formatPKR(totalDebits)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Total Credits</span>
        <span class="meta-val mono" style="color: #047857;">PKR ${formatPKR(totalCredits)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Audit Verification</span>
        <span class="meta-val" style="color: #047857;">Strict Double-Entry Balanced</span>
      </div>
    </div>

    <!-- Table -->
    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 10%;">Date</th>
          <th style="width: 16%;">Voucher #</th>
          <th style="width: 14%;">Source Type</th>
          <th style="width: 30%;">Description / Sub-Account</th>
          <th class="text-right" style="width: 15%;">Debit (PKR)</th>
          <th class="text-right" style="width: 15%;">Credit (PKR)</th>
        </tr>
      </thead>
      <tbody>
        ${entries.map((entry) => `
          <tr class="entry-main-row">
            <td>${new Date(entry.entryDate).toLocaleDateString('en-GB')}</td>
            <td class="mono" style="color: #0369a1;">${entry.entryNumber}</td>
            <td><span style="background: #e2e8f0; padding: 2px 6px; border-radius: 3px; font-size: 6.8pt;">${entry.sourceType}</span></td>
            <td><strong>${entry.description || '—'}</strong></td>
            <td class="text-right mono" style="font-weight: 800;">${formatPKR(entry.totalDebit)}</td>
            <td class="text-right mono" style="font-weight: 800;">${formatPKR(entry.totalCredit)}</td>
          </tr>
          ${(entry.lines || []).map((l) => `
            <tr class="line-row">
              <td></td>
              <td class="mono" style="padding-left: 12px; color: #64748b;">└ ${l.account?.accountCode || l.accountId}</td>
              <td colspan="2" style="color: #334155;">${l.account?.accountName || l.description || '—'}</td>
              <td class="text-right mono" style="color: #047857;">${Number(l.debit) > 0 ? formatPKR(l.debit) : '—'}</td>
              <td class="text-right mono" style="color: #0369a1;">${Number(l.credit) > 0 ? formatPKR(l.credit) : '—'}</td>
            </tr>
          `).join('')}
        `).join('')}
        <tr class="total-row">
          <td colspan="4" style="text-align: right; font-weight: 800;">CUMULATIVE GENERAL LEDGER AUDIT TOTAL:</td>
          <td class="text-right mono" style="font-weight: 800; color: #047857;">PKR ${formatPKR(totalDebits)}</td>
          <td class="text-right mono" style="font-weight: 800; color: #047857;">PKR ${formatPKR(totalCredits)}</td>
        </tr>
      </tbody>
    </table>

    <!-- Signatures -->
    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">POSTED & AUDITED BY</div>
        <div class="sig-sub">General Ledger Accountant</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">FINANCIAL CONTROLLER</div>
        <div class="sig-sub">Corporate Finance Division</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">MANAGING DIRECTOR</div>
        <div class="sig-sub">Executive Board • ${branding.name}</div>
      </div>
    </div>

    <div class="footer">
      <div>OFFICIAL ${branding.name} • AUTHORITATIVE GENERAL LEDGER • COMPUTER GENERATED</div>
      <div>CONFIDENTIAL • FOR AUTHORIZED MANAGEMENT & AUDIT REVIEW ONLY</div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


export interface DealersListPdfData {
  dealers: Array<{
    code: string;
    name: string;
    businessName?: string;
    phone?: string;
    city?: string;
    address?: string;
    creditLimit?: number;
    currentBalance?: number;
    status: string;
    territory?: { name: string; zone?: { name: string; region?: { name: string } } };
    assignedOfficer?: { firstName: string; lastName: string };
  }>;
}

export const exportDealersListPdf = (report: DealersListPdfData) => {
  const { dealers } = report;
  const branding = resolveCompanyBranding({
    defaultDivision: 'Commercial Division • Market Hierarchy & Territory Attribution',
  });
  const totalReceivables = dealers.reduce((sum, d) => sum + Number(d.currentBalance || 0), 0);
  const totalCreditLimit = dealers.reduce((sum, d) => sum + Number(d.creditLimit || 0), 0);
  const activeCount = dealers.filter((d) => d.status === 'ACTIVE').length;

  const formatPKR = (v: number | undefined | null) =>
    Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Dealers_Market_Hierarchy_Directory</title>
  <style>
    @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8pt; line-height: 1.35; width: 100%; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857; color: #ffffff; border: none; padding: 6px 14px;
      font-weight: 600; border-radius: 5px; cursor: pointer; font-size: 13px;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
    }
    .page-container {
      max-width: 210mm; margin: 0 auto; padding: 12px 16px; background: #ffffff;
    }
    .header-table {
      width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;
    }
    .logo-img { height: 44px; width: auto; object-fit: contain; }
    .company-title { font-size: 13pt; font-weight: 800; color: #0f172a; letter-spacing: 0.02em; }
    .company-sub { font-size: 7.5pt; color: #64748b; margin-top: 2px; }
    .report-title { font-size: 11pt; font-weight: 800; color: #047857; text-transform: uppercase; margin-top: 4px; }
    .kpi-grid {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px;
    }
    .kpi-card {
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; text-align: center;
    }
    .kpi-label { font-size: 6.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .kpi-val { font-size: 11pt; font-weight: 800; margin-top: 2px; }
    .data-table {
      width: 100%; border-collapse: collapse; font-size: 7.5pt; margin-bottom: 16px;
    }
    .data-table th {
      background: #0f172a; color: #ffffff; padding: 6px 8px; font-size: 7pt;
      text-transform: uppercase; font-weight: 700;
    }
    .data-table td {
      padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .total-row {
      font-weight: 800; background: #e2e8f0; border-top: 2px solid #0f172a; border-bottom: 3px double #0f172a;
    }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
      margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0;
    }
    .sig-box { text-align: center; }
    .sig-line { height: 28px; border-bottom: 1px dashed #64748b; margin-bottom: 6px; }
    .sig-label { font-size: 7pt; font-weight: 700; text-transform: uppercase; color: #1e293b; }
    .sig-sub { font-size: 6.2pt; color: #64748b; }
    .footer {
      margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; font-size: 6.5pt; color: #94a3b8; font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">
      <span>Dealers & Market Hierarchy Directory</span>
      <span style="font-size: 11px; color: #94a3b8; margin-left: 12px;">(${dealers.length} Registered Dealerships)</span>
    </div>
    <div>
      <button onclick="window.print()">Download / Print PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="page-container">
    <table class="header-table">
      <tr>
        <td style="width: 50px; vertical-align: middle;">
          <img class="logo-img" src="${branding.logo}" alt="${branding.name}">
        </td>
        <td style="padding-left: 12px; vertical-align: middle;">
          <div class="company-title">${branding.name}</div>
          <div class="company-sub">${branding.metaLine}</div>
          <div class="report-title">AUTHORIZED DEALERS & RUNNING BALANCE DIRECTORY</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <div style="font-size: 7.5pt; color: #047857; font-weight: 700; background: #ecfdf5; padding: 4px 10px; border-radius: 4px; border: 1px solid #a7f3d0; display: inline-block;">
            CANONICAL ERP ROSTER
          </div>
          <div style="font-size: 7pt; color: #64748b; margin-top: 4px; font-family: monospace;">
            GENERATED: ${new Date().toLocaleDateString('en-GB')}
          </div>
        </td>
      </tr>
    </table>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Registered Dealers</div>
        <div class="kpi-val mono">${dealers.length} (${activeCount} Active)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Credit Limits Authorized</div>
        <div class="kpi-val mono" style="color: #0369a1;">PKR ${formatPKR(totalCreditLimit)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Trade Receivables Outstanding</div>
        <div class="kpi-val mono" style="color: #b91c1c;">PKR ${formatPKR(totalReceivables)}</div>
      </div>
      <div class="kpi-card" style="border: 1.5px solid #047857; background: #ecfdf5;">
        <div class="kpi-label" style="color: #047857;">OVERALL CREDIT UTILIZATION</div>
        <div class="kpi-val mono" style="color: #047857;">
          ${totalCreditLimit > 0 ? ((totalReceivables / totalCreditLimit) * 100).toFixed(1) : 0}%
        </div>
      </div>
    </div>

    <!-- Dealers Table -->
    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 30%;">Dealer Name & Shop</th>
          <th style="width: 22%;">Market Hierarchy</th>
          <th style="width: 15%;">Sales Officer</th>
          <th class="text-right" style="width: 11%;">Credit Limit</th>
          <th class="text-right" style="width: 11%;">Used Credit</th>
          <th class="text-right" style="width: 11%;">Pending Credit</th>
        </tr>
      </thead>
      <tbody>
        ${dealers.map((d) => {
    const terr = d.territory;
    const officer = d.assignedOfficer;
    const isOverLimit = Number(d.creditLimit || 0) > 0 && Number(d.currentBalance || 0) > Number(d.creditLimit || 0);
    const usedCr = Math.max(0, Number(d.currentBalance || 0));
    const pendCr = Math.max(0, Number(d.creditLimit || 0) - usedCr);
    return `
            <tr>
              <td>
                <div style="font-weight: 700;">${d.name}</div>
                ${d.businessName ? `<div style="font-size: 6.8pt; color: #64748b;">${d.businessName}</div>` : ''}
                ${(d.address || d.city) ? `<div style="font-size: 6.8pt; color: #64748b;">${d.address && d.city && !d.address.toLowerCase().includes(d.city.toLowerCase()) ? `${d.address}, ${d.city}` : (d.address || d.city)}</div>` : ''}
              </td>
              <td>
                <div style="font-weight: 600;">${terr?.name || 'Unassigned'}</div>
                <div style="font-size: 6.8pt; color: #64748b;">
                  ${terr?.zone?.name ? `${terr.zone.name} → ${terr.zone.region?.name || ''}` : 'Direct ERP Scope'}
                </div>
              </td>
              <td>
                <div style="font-weight: 600; color: #1e40af;">
                  ${officer ? `${officer.firstName} ${officer.lastName}` : 'Direct / Unassigned'}
                </div>
              </td>
              <td class="text-right mono">PKR ${formatPKR(d.creditLimit)}</td>
              <td class="text-right mono" style="font-weight: 800; color: ${isOverLimit ? '#b91c1c' : '#0f172a'};">
                PKR ${formatPKR(usedCr)}
                ${isOverLimit ? '<div style="font-size: 6pt; color: #b91c1c; font-weight: 700;">OVER LIMIT</div>' : ''}
              </td>
              <td class="text-right mono" style="font-weight: 800; color: #16a34a;">
                PKR ${formatPKR(pendCr)}
              </td>
            </tr>
          `;
  }).join('')}
        <tr class="total-row">
          <td colspan="4" style="text-align: right; font-weight: 800;">PORTFOLIO TOTAL:</td>
          <td class="text-right mono" style="font-weight: 800;">PKR ${formatPKR(totalCreditLimit)}</td>
          <td class="text-right mono" style="font-weight: 800; color: #b91c1c;">PKR ${formatPKR(totalReceivables)}</td>
          <td class="text-right mono" style="font-weight: 800; color: #16a34a;">PKR ${formatPKR(Math.max(0, totalCreditLimit - totalReceivables))}</td>
        </tr>
      </tbody>
    </table>

    <!-- Signatures -->
    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">REGIONAL SALES MANAGER</div>
        <div class="sig-sub">Commercial Distribution Head</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">CREDIT CONTROLLER</div>
        <div class="sig-sub">Financial Control & Risk Division</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">COMMERCIAL DIRECTOR</div>
        <div class="sig-sub">Executive Board • ${branding.name}</div>
      </div>
    </div>

    <div class="footer">
      <div>OFFICIAL ${branding.name} • AUTHORIZED DEALER DIRECTORY • COMPUTER GENERATED</div>
      <div>CONFIDENTIAL • FOR AUTHORIZED MANAGEMENT & AUDIT REVIEW ONLY</div>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


/**
 * EXPORT PROVISIONAL RECEIPT (PR) TO OFFICIAL PDF
 * Matching official physical receipt layout with Products table & Dealer Allocations
 */
export const exportProvisionalReceiptToPdf = (pr: any) => {
  const branding = resolveCompanyBranding({
    company: pr.company,
    defaultDivision: 'Commercial Collection & Clearing Division',
  });
  const companyName = branding.name;
  const prNumber = pr.prNumber || 'PR-000000';
  const receiptDate = pr.receiptDate ? new Date(pr.receiptDate).toLocaleDateString('en-GB') : '-';
  const issueDate = pr.issueDate ? new Date(pr.issueDate).toLocaleDateString('en-GB') : receiptDate;
  const receivedFrom = stripEntityCode(pr.receivedFrom) || '-';
  const regionName = stripEntityCode(pr.region?.name) || '-';
  const territoryName = stripEntityCode(pr.territory?.name) || '-';
  const salesOfficerName = pr.salesOfficer
    ? `${pr.salesOfficer.firstName || ''} ${pr.salesOfficer.lastName || ''}`.trim()
    : pr.salesOfficerName || '-';
  const paymentMethod = pr.paymentMethod || 'ONLINE';
  const refNo = pr.paymentReferenceNumber || '-';
  const bankDetails = `${pr.bankName || ''} ${pr.branchName ? `(${pr.branchName})` : ''}`.trim() || 'N/A';
  const totalAmount = Number(pr.totalAmount || 0);
  const totalInWords = pr.totalAmountInWords || '';

  const productsHtml = (pr.products || []).map((p: any, idx: number) => `
    <tr>
      <td style="text-align: center;">${p.srNo || idx + 1}</td>
      <td style="font-weight: 600;">${stripEntityCode(p.productName)}</td>
      <td>${p.packSize || '-'}</td>
      <td style="text-align: right;">${Number(p.quantity || 0).toLocaleString()}</td>
      <td style="text-align: right;">PKR ${Number(p.policyRate || 0).toLocaleString()}</td>
      <td style="text-align: right; font-weight: 700;">PKR ${Number(p.amount || 0).toLocaleString()}</td>
    </tr>
  `).join('');

  const allocationsHtml = (pr.allocations || []).map((a: any) => `
    <tr>
      <td style="font-weight: 600;">${stripEntityCode(a.dealer?.name || a.dealerName)}</td>
      <td>${stripEntityCode(a.dealer?.territory?.name) || '-'}</td>
      <td style="text-align: right; font-weight: 700; color: #047857;">PKR ${Number(a.allocatedAmount || 0).toLocaleString()}</td>
      <td>${a.status || 'POSTED'}</td>
      <td>${stripEntityCode(a.remarks) || '-'}</td>
    </tr>
  `).join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Provisional Receipt - ${prNumber}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8.5pt; line-height: 1.4; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #d97706; color: #ffffff; border: none; padding: 6px 14px;
      font-weight: 600; border-radius: 5px; cursor: pointer; font-size: 13px;
    }
    .screen-toolbar button:hover { background: #b45309; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
    }
    .doc-container {
      max-width: 190mm; margin: 0 auto; padding: 16px; border: 2px solid #0f172a;
    }
    .header-table { width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
    .company-name { font-size: 14pt; font-weight: 800; color: #0f172a; text-transform: uppercase; }
    .company-sub { font-size: 7.5pt; color: #64748b; }
    .doc-badge {
      display: inline-block; background: #d97706; color: #ffffff; font-size: 11pt;
      font-weight: 800; padding: 4px 12px; border-radius: 4px; text-transform: uppercase;
    }
    .info-grid {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px; margin-bottom: 14px;
    }
    .info-item { font-size: 8pt; }
    .info-label { font-size: 7pt; font-weight: 700; color: #64748b; text-transform: uppercase; }
    .info-val { font-size: 8.5pt; font-weight: 700; color: #0f172a; margin-top: 1px; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 14px; }
    .data-table th { background: #0f172a; color: #ffffff; padding: 6px 8px; font-size: 7.5pt; text-transform: uppercase; }
    .data-table td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
    .total-box {
      background: #fef3c7; border: 1.5px solid #d97706; border-radius: 6px; padding: 10px 14px;
      display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;
    }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px;
      margin-top: 36px; padding-top: 16px; border-top: 1px solid #e2e8f0;
    }
    .sig-box { text-align: center; }
    .sig-line { height: 32px; border-bottom: 1px dashed #64748b; margin-bottom: 6px; }
    .sig-label { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; }
    .sig-sub { font-size: 6.5pt; color: #64748b; }
    .footer {
      margin-top: 14px; font-size: 6.5pt; color: #94a3b8; text-align: center; font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">Provisional Receipt (PR) • ${prNumber}</div>
    <div>
      <button onclick="window.print()">Print / Save as PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="doc-container">
    <table class="header-table">
      <tr>
        <td style="width: 58px; vertical-align: middle;">
          <img src="${branding.logo}" alt="${companyName}" style="height: 46px; width: auto; max-width: 130px; object-fit: contain;" />
        </td>
        <td style="padding-left: 10px; vertical-align: middle;">
          <div class="company-name">${companyName}</div>
          <div class="company-sub">${branding.legalName && branding.legalName !== companyName ? `${branding.legalName} • ` : ''}Commercial Collection & Clearing Division</div>
          <div class="company-sub">${branding.metaLine}</div>
        </td>
        <td style="text-align: right; vertical-align: top;">
          <div class="doc-badge">PROVISIONAL RECEIPT</div>
          <div style="font-size: 11pt; font-weight: 800; font-family: monospace; color: #d97706; margin-top: 4px;">
            ${prNumber}
          </div>
        </td>
      </tr>
    </table>

    <div class="info-grid">
      <div class="info-item">
        <div class="info-label">PR Issue Date</div>
        <div class="info-val">${issueDate}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Payment Receipt Date</div>
        <div class="info-val">${receiptDate}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Payment Method</div>
        <div class="info-val">${paymentMethod}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Received From M/s</div>
        <div class="info-val">${receivedFrom}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Sales Officer</div>
        <div class="info-val">${salesOfficerName}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Reference / Instrument #</div>
        <div class="info-val">${refNo}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Region</div>
        <div class="info-val">${regionName}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Territory</div>
        <div class="info-val">${territoryName}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Bank & Branch</div>
        <div class="info-val">${bankDetails}</div>
      </div>
      <div class="info-item">
        <div class="info-label">Commercial Scheme</div>
        <div class="info-val">${pr.schemeName ? String(pr.schemeName) : 'Unassigned'}</div>
      </div>
    </div>

    <!-- Products Section -->
    ${productsHtml ? `
      <div style="font-weight: 700; text-transform: uppercase; font-size: 8pt; margin-bottom: 4px;">Product Lines</div>
      <table class="data-table">
        <thead>
          <tr>
            <th style="width: 30px; text-align: center;">Sr #</th>
            <th>Product Description</th>
            <th>Pack Size</th>
            <th style="text-align: right;">Quantity</th>
            <th style="text-align: right;">Policy Rate (PKR)</th>
            <th style="text-align: right;">Amount (PKR)</th>
          </tr>
        </thead>
        <tbody>
          ${productsHtml}
        </tbody>
      </table>
    ` : ''}

    <!-- Total Received Box -->
    <div class="total-box">
      <div>
        <div style="font-size: 7.5pt; font-weight: 700; color: #92400e; text-transform: uppercase;">
          Total Amount in Words
        </div>
        <div style="font-size: 9pt; font-weight: 700; color: #0f172a; margin-top: 2px;">
          ${totalInWords}
        </div>
      </div>
      <div style="text-align: right;">
        <div style="font-size: 7.5pt; font-weight: 700; color: #92400e; text-transform: uppercase;">
          Total Received (PKR)
        </div>
        <div style="font-size: 14pt; font-weight: 800; color: #b45309;">
          PKR ${totalAmount.toLocaleString()}
        </div>
      </div>
    </div>

    <!-- Dealer Allocations Section -->
    ${allocationsHtml ? `
      <div style="font-weight: 700; text-transform: uppercase; font-size: 8pt; margin-bottom: 4px;">
        Dealer Ledger Allocations & Settlements
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Dealer Name</th>
            <th>Territory</th>
            <th style="text-align: right;">Allocated Credit (PKR)</th>
            <th>Status</th>
            <th>Remarks</th>
          </tr>
        </thead>
        <tbody>
          ${allocationsHtml}
        </tbody>
      </table>
    ` : ''}

    <!-- Signatures -->
    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">RECEIVED BY (FIELD STAFF)</div>
        <div class="sig-sub">Sales Officer / Field Representative</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">ACCOUNTS VERIFICATION</div>
        <div class="sig-sub">Finance & Accounts Department</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">AUTHORIZED SIGNATURE</div>
        <div class="sig-sub">Commercial / Credit Controller</div>
      </div>
    </div>

    <div class="footer">
      OFFICIAL ${companyName} • PROVISIONAL RECEIPT SYSTEM • COMPUTER GENERATED AUTHORITATIVE DOCUMENT
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};





export const exportRateListToPdf = (rateList: any) => {
  const branding = resolveCompanyBranding({
    company: rateList.company,
    defaultDivision: 'Commercial Pricing Directorate • Official Scheme Rate List',
  });
  const schemeName = rateList.schemeName || rateList.scheme?.name || rateList.name || 'Official Rate List';
  const schemeCode = rateList.schemeShortCode || rateList.scheme?.shortCode || rateList.code || 'RL';
  const schemeType = rateList.scheme?.schemeTypeRef?.name || rateList.scheme?.schemeTypeCode || rateList.schemeTypeCode || 'General Rate List';
  const activeVersion = rateList.versions?.find((v: any) => v.status === 'ACTIVE') || rateList.versions?.[0];
  const validityStart = rateList.validFrom || activeVersion?.effectiveFrom || rateList.effectiveFrom
    ? new Date(rateList.validFrom || activeVersion?.effectiveFrom || rateList.effectiveFrom).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'Immediate';
  const validityEnd = rateList.validTo || activeVersion?.effectiveTo || rateList.effectiveTo
    ? new Date(rateList.validTo || activeVersion?.effectiveTo || rateList.effectiveTo).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'Ongoing';
  const version = activeVersion?.versionNumber || rateList.version || 1;
  const items = (rateList.items && rateList.items.length > 0)
    ? rateList.items
    : (activeVersion?.items && activeVersion.items.length > 0)
      ? activeVersion.items
      : rateList.versions?.[0]?.items || [];

  const rowsHtml = items.map((item: any, index: number) => {
    const product = item.finishedProduct || item.product || {};
    const code = product.productCode || item.productCode || '-';
    const name = product.productName || item.productName || 'Product';

    const packSizeStr =
      product.packSize?.name
        ? product.packSize.name
        : typeof product.packSize === 'string'
          ? product.packSize
          : item.packSize?.name
            ? item.packSize.name
            : typeof item.packSize === 'string'
              ? item.packSize
              : product.packingQuantity
                ? `${product.packingQuantity} ${product.packingUnit || ''}`.trim()
                : '-';

    const packagingStr =
      product.packagingMaterial?.materialName
        ? product.packagingMaterial.materialName
        : typeof product.packagingMaterial === 'string'
          ? product.packagingMaterial
          : '';

    const fullPackText = packagingStr && !packSizeStr.toLowerCase().includes(packagingStr.toLowerCase())
      ? `${packSizeStr} • ${packagingStr}`
      : packSizeStr;

    const categoryText =
      (product.mType && product.mType.trim()) ||
      (item.mType && item.mType.trim()) ||
      (typeof item.category === 'string' && item.category.trim() && item.category.trim().toLowerCase() !== 'finished goods' ? item.category.trim() : '') ||
      (product.category?.name && product.category.name.trim() && product.category.name.trim().toLowerCase() !== 'finished goods' ? product.category.name.trim() : '') ||
      (typeof product.category === 'string' && product.category.trim() && product.category.trim().toLowerCase() !== 'finished goods' ? product.category.trim() : '') ||
      (product.productType && product.productType.trim()) ||
      (product.fertilizerType && product.fertilizerType.trim()) ||
      product.category?.name ||
      item.category ||
      '';

    const basePrice = Number(item.baseRate || item.basePrice || item.baseSellingPrice || 0);
    const schemeRate = Number(item.schemeRate ?? item.fixedNetRate ?? item.customPrice ?? item.baseRate ?? basePrice);
    const discount = Number(item.discountPercent || item.discountValue || 0);
    const rateType = item.rateType || (discount > 0 ? 'DISCOUNT' : 'DIRECT');
    const activeBatch = product.batches?.find((b: any) => b.isActive) || product.batches?.[0];
    const batchNum = item.batchNumber || activeBatch?.batchNumber || '-';

    return `
      <tr>
        <td style="text-align: center; color: #64748b; font-weight: 600;">${index + 1}</td>
        <td style="font-family: monospace; font-size: 8pt; font-weight: 700; color: #1e293b;">${code}</td>
        <td>
          <div style="font-weight: 700; color: #0f172a; font-size: 8.5pt;">${name}</div>
          ${categoryText ? `<div style="display: inline-block; font-size: 6.8pt; font-weight: 600; padding: 1px 6px; border-radius: 3px; background: #f1f5f9; color: #475569; margin-top: 2px;">${categoryText}</div>` : ''}
        </td>
        <td style="font-family: monospace; font-size: 7.5pt; font-weight: 600; color: #334155;">
          ${batchNum !== '-' ? `<span style="display: inline-block; padding: 1px 6px; border-radius: 3px; background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0;">${batchNum}</span>` : '<span style="color: #94a3b8;">-</span>'}
        </td>
        <td style="font-size: 8pt; color: #334155; font-weight: 500;">${fullPackText}</td>
        <td style="text-align: right; font-size: 8pt; color: #64748b;">
          ${basePrice > 0 ? `PKR ${basePrice.toLocaleString()}` : '-'}
        </td>
        <td style="text-align: center; font-size: 7.5pt;">
          <span style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: 600; font-size: 7pt; background: ${discount > 0 ? '#eff6ff; color: #1d4ed8;' : '#f1f5f9; color: #475569;'}">
            ${rateType === 'NET_NET' ? 'Net Net' : discount > 0 ? `${discount}% Off` : 'Direct Rate'}
          </span>
        </td>
        <td style="text-align: right; font-weight: 800; font-size: 9pt; color: #059669;">
          PKR ${schemeRate.toLocaleString()}
        </td>
      </tr>
    `;
  }).join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${schemeName} - Rate List</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 10mm 15mm 10mm;
    }
    body {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
      margin: 0;
      padding: 0;
      color: #0f172a;
      background: #ffffff;
      font-size: 8.5pt;
      line-height: 1.35;
    }
    .page-container {
      max-width: 100%;
      margin: 0 auto;
    }
    .header {
      border-bottom: 2px solid #059669;
      padding-bottom: 10px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand-title {
      font-size: 16pt;
      font-weight: 900;
      color: #065f46;
      letter-spacing: -0.5px;
      text-transform: uppercase;
    }
    .brand-sub {
      font-size: 8pt;
      color: #475569;
      font-weight: 500;
    }
    .scheme-badge {
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      padding: 6px 12px;
      border-radius: 6px;
      text-align: right;
    }
    .scheme-code {
      font-size: 13pt;
      font-weight: 900;
      color: #047857;
      letter-spacing: 0.5px;
    }
    .scheme-type {
      font-size: 7.5pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #065f46;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
    }
    .meta-item label {
      display: block;
      font-size: 7pt;
      text-transform: uppercase;
      color: #64748b;
      font-weight: 700;
    }
    .meta-item span {
      display: block;
      font-size: 8.5pt;
      font-weight: 700;
      color: #1e293b;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }
    .data-table th {
      background: #065f46;
      color: #ffffff;
      font-size: 7.5pt;
      text-transform: uppercase;
      font-weight: 700;
      letter-spacing: 0.5px;
      padding: 6px 8px;
      border: 1px solid #047857;
    }
    .data-table td {
      padding: 6px 8px;
      border: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    .data-table tr:nth-child(even) {
      background: #f8fafc;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      margin-top: 25px;
      page-break-inside: avoid;
    }
    .sig-box {
      text-align: center;
      padding-top: 35px;
      border-top: 1px dashed #94a3b8;
    }
    .sig-label {
      font-size: 7.5pt;
      font-weight: 800;
      text-transform: uppercase;
      color: #1e293b;
    }
    .sig-sub {
      font-size: 6.5pt;
      color: #64748b;
    }
    .footer {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      font-size: 7pt;
      color: #64748b;
      text-align: center;
      page-break-inside: avoid;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="page-container">
    <div class="header">
      <div style="display: flex; align-items: center; gap: 12px;">
        <img src="${branding.logo}" alt="${branding.name}" style="height: 46px; width: auto; max-width: 130px; object-fit: contain;" />
        <div>
          <div class="brand-title">${branding.name}</div>
          <div class="brand-sub">${branding.metaLine}</div>
          <div style="font-size: 11pt; font-weight: 800; color: #0f172a; margin-top: 4px;">
            ${schemeName}
          </div>
        </div>
      </div>
      <div class="scheme-badge">
        <div class="scheme-code">${schemeCode}</div>
        <div class="scheme-type">${schemeType}</div>
      </div>
    </div>

    <div class="meta-grid">
      <div class="meta-item">
        <label>Scheme Name</label>
        <span>${schemeName}</span>
      </div>
      <div class="meta-item">
        <label>Validity Window</label>
        <span>${validityStart} → ${validityEnd}</span>
      </div>
      <div class="meta-item">
        <label>Rate List Version</label>
        <span>v${version}.0</span>
      </div>
      <div class="meta-item">
        <label>Products Listed</label>
        <span>${items.length} Finished Products</span>
      </div>
    </div>

    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 30px; text-align: center;">#</th>
          <th style="width: 80px; text-align: left;">Product Code</th>
          <th style="text-align: left;">Sellable Finished Product</th>
          <th style="width: 85px; text-align: left;">Batch #</th>
          <th style="width: 95px; text-align: left;">Pack Size</th>
          <th style="width: 85px; text-align: right;">Base Price</th>
          <th style="width: 75px; text-align: center;">Pricing Rule</th>
          <th style="width: 95px; text-align: right;">Scheme Rate</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="8" style="text-align: center; padding: 20px; color: #94a3b8;">No finished goods found in this rate list.</td></tr>'}
      </tbody>
    </table>

    <div class="signatures">
      <div class="sig-box">
        <div class="sig-label">Commercial Pricing Analyst</div>
        <div class="sig-sub">Prepared By</div>
      </div>
      <div class="sig-box">
        <div class="sig-label">Head of Marketing & Sales</div>
        <div class="sig-sub">Verified & Recommended</div>
      </div>
      <div class="sig-box">
        <div class="sig-label">Managing Director / CEO</div>
        <div class="sig-sub">Final Executive Approval</div>
      </div>
    </div>

    <div class="footer">
      OFFICIAL ${branding.name} • COMPUTER GENERATED OFFICIAL SCHEME RATE LIST • STRICTLY CONFIDENTIAL
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};

export interface SourceDocumentExportData {
  sourceType: string;
  sourceNumber: string;
  documentDate: string;
  status: string;
  company?: { name: string; code?: string };
  party?: { name: string; code?: string; type?: string; phone?: string; address?: string };
  warehouse?: { name: string; code?: string };
  reference?: string;
  notes?: string;
  grossAmount: number;
  taxAmount: number;
  discountAmount: number;
  netAmount: number;
  paidAmount?: number;
  remainingAmount?: number;
  items: Array<{
    productCode?: string;
    itemName: string;
    materialType?: string;
    packSize?: string;
    batchNumber?: string;
    quantity: number;
    unitRate: number;
    taxPercent?: number;
    taxAmount?: number;
    grossAmount?: number;
    netAmount: number;
  }>;
  auditChain?: Array<{
    step: string;
    title: string;
    documentNumber: string;
    status: string;
    date: string;
    amount?: number;
  }>;
}

export const exportSourceDocumentToPdf = (doc: SourceDocumentExportData) => {
  const branding = resolveCompanyBranding({
    company: doc.company,
    defaultDivision: 'Authoritative Integrated ERP System',
  });
  const formattedDate = new Date(doc.documentDate).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const printDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const documentTitle = doc.sourceType.replace(/_/g, ' ');

  const rowsHtml = doc.items
    .map(
      (it, idx) => `
    <tr>
      <td style="text-align: center;">${idx + 1}</td>
      <td>
        <div style="font-weight: 600; color: #0f172a;">${it.itemName}</div>
        ${it.materialType ? `<div style="font-size: 7.5pt; color: #64748b;">${it.materialType}</div>` : ''}
      </td>
      <td style="text-align: center;">${it.packSize || '-'}</td>
      <td style="text-align: center; font-family: monospace; font-size: 8pt;">${it.batchNumber || '-'}</td>
      <td style="text-align: right; font-weight: 600;">${Number(it.quantity).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
      <td style="text-align: right;">${Number(it.unitRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="text-align: right;">${Number(it.taxAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td style="text-align: right; font-weight: 700; color: #0f172a;">${Number(it.netAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
    </tr>
  `
    )
    .join('');

  const chainHtml = (doc.auditChain || [])
    .map(
      (node, idx) => `
    <div style="display: flex; align-items: center; gap: 8px; font-size: 8pt; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 12px;">
      <div style="font-weight: 700; color: #0284c7; background: #e0f2fe; border-radius: 50%; width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; font-size: 7.5pt;">${idx + 1}</div>
      <div>
        <div style="font-weight: 600; color: #0f172a;">${node.title}</div>
        <div style="color: #64748b; font-family: monospace;">${node.documentNumber} • ${node.status}</div>
      </div>
      ${node.amount !== undefined ? `<div style="margin-left: auto; font-weight: 700; color: #0f172a;">PKR ${Number(node.amount).toLocaleString()}</div>` : ''}
    </div>
  `
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${doc.sourceNumber}_${documentTitle.replace(/\\s+/g, '_')}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm 10mm 12mm;
    }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8.5pt; line-height: 1.35; width: 100%; background: #f8fafc;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 24px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2); font-size: 13px;
    }
    .screen-toolbar button {
      background: #1e293b; color: #ffffff; border: 1px solid #475569; padding: 7px 16px;
      font-weight: 600; border-radius: 6px; cursor: pointer; font-size: 13px;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .screen-toolbar button:hover { background: #334155; }
    .page-container {
      max-width: 210mm; margin: 16px auto; background: #ffffff; padding: 16mm 14mm;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08); border-radius: 4px; position: relative;
    }
    @media print {
      body { background: #ffffff !important; }
      .screen-toolbar { display: none !important; }
      .page-container { max-width: 100% !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; }
    }
    .header {
      display: flex; justify-content: space-between; align-items: flex-start;
      border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px;
    }
    .logo-block img { max-height: 48px; width: auto; object-fit: contain; }
    .company-title { font-size: 16pt; font-weight: 800; color: #0f172a; letter-spacing: -0.5px; }
    .company-subtitle { font-size: 8.5pt; color: #475569; font-weight: 500; }
    .doc-badge-block { text-align: right; }
    .doc-type-pill {
      display: inline-block; background: #0f172a; color: #ffffff; font-weight: 700;
      font-size: 9pt; padding: 4px 12px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;
    }
    .doc-number { font-size: 14pt; font-weight: 800; font-family: monospace; color: #0284c7; margin-top: 4px; }
    .meta-grid {
      display: grid; grid-template-columns: 1fr 1fr; gap: 12px;
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px;
    }
    .meta-row { display: flex; justify-content: space-between; padding: 2px 0; }
    .meta-label { color: #64748b; font-weight: 500; }
    .meta-value { font-weight: 600; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th {
      background: #f1f5f9; color: #334155; font-weight: 700; text-transform: uppercase;
      font-size: 7.5pt; letter-spacing: 0.5px; padding: 6px 8px; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1;
    }
    td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; font-size: 8pt; vertical-align: middle; }
    tr:nth-child(even) { background-color: #fbfcfe; }
    .totals-box {
      margin-left: auto; width: 280px; background: #f8fafc; border: 1px solid #e2e8f0;
      border-radius: 6px; padding: 8px 12px; margin-bottom: 16px;
    }
    .totals-row { display: flex; justify-content: space-between; padding: 3px 0; font-size: 8.5pt; }
    .grand-total {
      border-top: 1.5px solid #0f172a; margin-top: 4px; padding-top: 6px;
      font-weight: 800; font-size: 10.5pt; color: #0f172a;
    }
    .chain-section { margin-bottom: 16px; }
    .chain-title { font-size: 8.5pt; font-weight: 700; color: #475569; text-transform: uppercase; margin-bottom: 6px; }
    .signatures {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
      margin-top: 24px; padding-top: 24px; border-top: 1px dashed #cbd5e1;
    }
    .sig-box { text-align: center; }
    .sig-line { border-top: 1px solid #94a3b8; width: 80%; margin: 0 auto 6px auto; }
    .sig-label { font-weight: 600; font-size: 8pt; color: #334155; }
    .sig-sub { font-size: 7pt; color: #64748b; }
    .footer {
      margin-top: 20px; text-align: center; font-size: 7pt; color: #94a3b8;
      border-top: 1px solid #f1f5f9; padding-top: 8px;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div><strong>${branding.name}</strong> • Official Source Document Voucher (${doc.sourceNumber})</div>
    <div>
      <button onclick="window.print()">Print Document</button>
      <button onclick="window.close()" style="margin-left: 8px;">Close Window</button>
    </div>
  </div>

  <div class="page-container">
    <div class="header">
      <div class="logo-block">
        <img src="${branding.logo}" alt="${branding.name}" />
        <div class="company-title">${branding.name}</div>
        <div class="company-subtitle">${branding.metaLine}</div>
      </div>
      <div class="doc-badge-block">
        <div class="doc-type-pill">${documentTitle}</div>
        <div class="doc-number">${doc.sourceNumber}</div>
        <div style="font-size: 8pt; color: #64748b; margin-top: 2px;">Status: <strong style="color: #0f172a;">${doc.status}</strong></div>
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div class="meta-row"><span class="meta-label">Party / Entity:</span><span class="meta-value">${doc.party?.name || 'N/A'}</span></div>
        ${doc.party?.phone ? `<div class="meta-row"><span class="meta-label">Phone:</span><span class="meta-value">${doc.party.phone}</span></div>` : ''}
        ${doc.party?.address ? `<div class="meta-row"><span class="meta-label">Address:</span><span class="meta-value">${doc.party.address}</span></div>` : ''}
        ${doc.warehouse ? `<div class="meta-row"><span class="meta-label">Warehouse:</span><span class="meta-value">${doc.warehouse.name}</span></div>` : ''}
      </div>
      <div>
        <div class="meta-row"><span class="meta-label">Document Date:</span><span class="meta-value">${formattedDate}</span></div>
        <div class="meta-row"><span class="meta-label">Reference / Bill #:</span><span class="meta-value">${doc.reference || doc.sourceNumber}</span></div>
        <div class="meta-row"><span class="meta-label">Printed On:</span><span class="meta-value">${printDate}</span></div>
        ${doc.notes ? `<div class="meta-row"><span class="meta-label">Remarks:</span><span class="meta-value">${formatDisplayRemarks(doc.notes)}</span></div>` : ''}
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width: 30px; text-align: center;">#</th>
          <th>Description & Specification</th>
          <th style="width: 70px; text-align: center;">Pack Size</th>
          <th style="width: 80px; text-align: center;">Batch</th>
          <th style="width: 70px; text-align: right;">Quantity</th>
          <th style="width: 85px; text-align: right;">Rate (PKR)</th>
          <th style="width: 75px; text-align: right;">Tax (PKR)</th>
          <th style="width: 95px; text-align: right;">Total (PKR)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="8" style="text-align: center; padding: 20px; color: #94a3b8;">No line items in this document.</td></tr>'}
      </tbody>
    </table>

    <div class="totals-box">
      <div class="totals-row"><span>Gross Subtotal:</span><span>PKR ${Number(doc.grossAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
      ${doc.taxAmount > 0 ? `<div class="totals-row"><span>Sales Tax:</span><span>PKR ${Number(doc.taxAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>` : ''}
      ${doc.discountAmount > 0 ? `<div class="totals-row"><span>Discount:</span><span>- PKR ${Number(doc.discountAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>` : ''}
      <div class="totals-row grand-total"><span>Net Payable / Total:</span><span>PKR ${Number(doc.netAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
    </div>

    ${doc.auditChain && doc.auditChain.length > 0 ? `
    <div class="chain-section">
      <div class="chain-title">Verified Transaction Lifecycle & Audit Trail</div>
      <div style="display: flex; flex-direction: column; gap: 6px;">
        ${chainHtml}
      </div>
    </div>
    ` : ''}

    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">Prepared By</div>
        <div class="sig-sub">Data Entry & Officer</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">Verified By</div>
        <div class="sig-sub">Department Incharge</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">Authorized Signatory</div>
        <div class="sig-sub">Finance & Audit Approval</div>
      </div>
    </div>

    <div class="footer">
      OFFICIAL ${branding.name} • COMPUTER GENERATED AUDITABLE TRANSACTION VOUCHER • FULL TRACEABILITY
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};


// ============================================================================
// EXPENSE LEDGER (RUNNING BALANCES) PDF EXPORT
// ============================================================================

export interface ExpenseLedgerExportData {
  companyName: string;
  companyLogo?: string | null;
  companyAddress?: string;
  companyPhone?: string;
  ledgerTitle: string;
  ledgerSubtitle?: string;
  startDate?: string;
  endDate?: string;
  filters: {
    division?: string;
    head?: string;
    subCategory?: string;
    item?: string;
    paymentMethod?: string;
    search?: string;
  };
  summary: {
    openingBalance: number;
    totalDebit: number;
    totalCredit: number;
    closingBalance: number;
    transactionCount: number;
  };
  itemBreakdown?: Array<{
    code?: string;
    name: string;
    amount: number;
    count: number;
  }>;
  entries: Array<{
    id: string;
    transactionDate: string;
    voucherNumber: string;
    mainDivision: string;
    headName: string;
    subCategoryName: string;
    expenseItemName: string;
    description: string;
    partyName?: string;
    paymentMethod: string;
    sourceType: string;
    referenceNumber?: string;
    accountName: string;
    contraAccountName: string;
    debit: number;
    credit: number;
    runningBalance: number;
  }>;
}

export const exportExpenseLedgerToPdf = (data: ExpenseLedgerExportData) => {
  const {
    companyName,
    companyLogo,
    companyAddress,
    companyPhone,
    ledgerTitle = 'Expense & Liability Ledger (Running Balances)',
    ledgerSubtitle = 'Official Financial Running Balance Statement',
    startDate,
    endDate,
    filters,
    summary,
    itemBreakdown = [],
    entries = [],
  } = data;

  const branding = resolveCompanyBranding({
    companyName,
    companyLogo,
    companyAddress,
    companyPhone,
    defaultDivision: 'Financial Control & Expense Ledger Division',
  });

  const formatPKR = (v: number | undefined | null) =>
    Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const formatDate = (dateStr: string | undefined | null) => {
    if (!dateStr) return '-';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  const periodLabel = startDate && endDate
    ? `${formatDate(startDate)} to ${formatDate(endDate)}`
    : startDate
      ? `From ${formatDate(startDate)}`
      : endDate
        ? `Up to ${formatDate(endDate)}`
        : 'All Time Historical';

  const filterItems = [
    { label: 'Division', value: filters.division || 'All Divisions' },
    { label: 'Expense Head', value: filters.head || 'All Heads' },
    { label: 'Sub-Category', value: filters.subCategory || 'All Sub-Categories' },
    { label: 'Expense Item / Account', value: filters.item || 'All Accounts / Items' },
    { label: 'Payment Method', value: filters.paymentMethod || 'All Methods' },
    ...(filters.search ? [{ label: 'Search Keyword', value: filters.search }] : []),
  ];

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Expense_Ledger_${(companyName || 'Shehswar').replace(/\\s+/g, '_')}_${(filters.head || 'Whole_Head').replace(/\\s+/g, '_')}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm 10mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 8pt;
      line-height: 1.35;
      width: 100%;
      background: #ffffff;
    }
    .screen-toolbar {
      position: sticky;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      z-index: 9999;
      box-shadow: 0 2px 8px rgba(0,0,0,0.25);
      font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857;
      color: #ffffff;
      border: none;
      padding: 6px 16px;
      font-weight: 600;
      border-radius: 5px;
      cursor: pointer;
      font-size: 13px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.2s;
    }
    .screen-toolbar button:hover { background: #065f46; }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    .screen-toolbar .close-btn:hover { background: #334155; }
    @media print {
      .screen-toolbar { display: none !important; }
      body { background: #ffffff !important; }
      .page-container { padding: 0 !important; width: 100% !important; max-width: 100% !important; }
    }
    .page-container {
      max-width: 287mm;
      margin: 0 auto;
      padding: 12px 18px;
      background: #ffffff;
      position: relative;
    }
    .watermark {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-25deg);
      font-size: 80pt;
      font-weight: 900;
      color: rgba(4, 120, 87, 0.035);
      letter-spacing: 0.1em;
      pointer-events: none;
      z-index: 0;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .header-table {
      width: 100%;
      border-bottom: 2.5px solid #047857;
      padding-bottom: 10px;
      margin-bottom: 10px;
    }
    .company-title {
      font-size: 14pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }
    .company-sub {
      font-size: 7.5pt;
      color: #64748b;
      margin-top: 2px;
    }
    .report-title {
      font-size: 12pt;
      font-weight: 800;
      color: #047857;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-top: 2px;
    }
    .report-subtitle {
      font-size: 8pt;
      color: #475569;
      font-weight: 500;
      margin-top: 1px;
    }
    .meta-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 8px;
    }
    .meta-item {
      display: flex;
      flex-direction: column;
    }
    .meta-label {
      font-size: 6.5pt;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 700;
      letter-spacing: 0.03em;
    }
    .meta-val {
      font-size: 8pt;
      font-weight: 700;
      color: #0f172a;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 8px;
      margin-bottom: 12px;
    }
    .kpi-card {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      padding: 6px 10px;
      background: #fdfdfd;
    }
    .kpi-card.highlight {
      border-color: #047857;
      background: #f0fdf4;
    }
    .kpi-label {
      font-size: 6.5pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
    }
    .kpi-card.highlight .kpi-label {
      color: #047857;
    }
    .kpi-value {
      font-size: 10.5pt;
      font-weight: 800;
      color: #0f172a;
      margin-top: 2px;
      font-family: "Courier New", Courier, monospace;
    }
    .kpi-card.highlight .kpi-value {
      color: #047857;
    }
    .breakdown-box {
      margin-bottom: 12px;
      background: #fafafa;
      border: 1px dashed #cbd5e1;
      border-radius: 5px;
      padding: 6px 10px;
    }
    .breakdown-title {
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
      color: #475569;
      margin-bottom: 4px;
    }
    .breakdown-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .breakdown-pill {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      padding: 2px 8px;
      font-size: 7pt;
      display: inline-flex;
      gap: 5px;
      align-items: center;
    }
    .breakdown-pill strong {
      color: #047857;
      font-family: "Courier New", Courier, monospace;
    }
    .ledger-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.5pt;
      margin-bottom: 14px;
    }
    .ledger-table th {
      background: #0f172a;
      color: #ffffff;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 6.5pt;
      letter-spacing: 0.04em;
      padding: 6px 7px;
      text-align: left;
      border: 1px solid #1e293b;
    }
    .ledger-table th.num { text-align: right; }
    .ledger-table th.center { text-align: center; }
    .ledger-table td {
      padding: 5px 7px;
      border: 1px solid #e2e8f0;
      vertical-align: top;
      color: #1e293b;
    }
    .ledger-table tr:nth-child(even) td { background: #f8fafc; }
    .ledger-table td.num {
      text-align: right;
      font-family: "Courier New", Courier, monospace;
      font-weight: 600;
      white-space: nowrap;
    }
    .ledger-table td.center { text-align: center; }
    .ledger-table tr.opening-row td {
      background: #f1f5f9;
      font-weight: 700;
      color: #334155;
      border-top: 1.5px solid #94a3b8;
      border-bottom: 1.5px solid #94a3b8;
    }
    .ledger-table tr.closing-row td {
      background: #0f172a;
      color: #ffffff;
      font-weight: 800;
      font-size: 8pt;
      border: 1px solid #0f172a;
    }
    .ledger-table tr.closing-row td.num {
      color: #4ade80;
    }
    .badge-division {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 6pt;
      font-weight: 700;
      text-transform: uppercase;
      background: #e2e8f0;
      color: #334155;
    }
    .signatures {
      display: flex;
      justify-content: space-between;
      margin-top: 24px;
      page-break-inside: avoid;
    }
    .sig-box {
      width: 28%;
      text-align: center;
    }
    .sig-line {
      border-bottom: 1.5px solid #64748b;
      margin-bottom: 5px;
      height: 32px;
    }
    .sig-title {
      font-size: 7.5pt;
      font-weight: 700;
      color: #0f172a;
    }
    .sig-subtitle {
      font-size: 6.5pt;
      color: #64748b;
    }
    .footer {
      border-top: 1px solid #cbd5e1;
      padding-top: 6px;
      margin-top: 14px;
      font-size: 6.5pt;
      color: #94a3b8;
      display: flex;
      justify-content: space-between;
      page-break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div>
      <strong>${branding.name}</strong> &nbsp;|&nbsp;
      <span>Expense & Liability Running Balances Ledger Statement</span>
    </div>
    <div>
      <button onclick="window.print()">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        Print / Save PDF
      </button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <div class="page-container">
    <div class="watermark">${branding.name}</div>

    <table class="header-table">
      <tr>
        <td style="width: 60%; vertical-align: top;">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 4px;">
            <img src="${branding.logo}" alt="${branding.name}" style="height: 44px; width: auto; max-width: 120px; object-fit: contain;" />
            <div>
              <div class="company-title">${branding.name}</div>
              <div class="company-sub">${branding.metaLine}</div>
            </div>
          </div>
          <div class="report-title">${ledgerTitle}</div>
          <div class="report-subtitle">${ledgerSubtitle}</div>
        </td>
        <td style="width: 40%; text-align: right; vertical-align: top;">
          <table style="margin-left: auto; font-size: 7.5pt; border-collapse: collapse; text-align: right;">
            <tr>
              <td style="color: #64748b; padding: 2px 6px;">Statement Period:</td>
              <td style="font-weight: 700; color: #047857; padding: 2px 6px;">${periodLabel}</td>
            </tr>
            <tr>
              <td style="color: #64748b; padding: 2px 6px;">Generated Date:</td>
              <td style="font-weight: 600; padding: 2px 6px;">${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</td>
            </tr>
            <tr>
              <td style="color: #64748b; padding: 2px 6px;">Total Transactions:</td>
              <td style="font-weight: 700; padding: 2px 6px;">${summary.transactionCount} records</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <div class="meta-box">
      <div class="meta-grid">
        ${filterItems.map(f => `
          <div class="meta-item">
            <span class="meta-label">${f.label}</span>
            <span class="meta-val" title="${f.value}">${f.value}</span>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">Opening Balance B/F</div>
        <div class="kpi-value">PKR ${formatPKR(summary.openingBalance)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Debits (Expenses Incurred)</div>
        <div class="kpi-value" style="color: #b91c1c;">PKR ${formatPKR(summary.totalDebit)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Credits (Adjustments/Refunds)</div>
        <div class="kpi-value" style="color: #047857;">PKR ${formatPKR(summary.totalCredit)}</div>
      </div>
      <div class="kpi-card highlight">
        <div class="kpi-label">Closing Net Balance</div>
        <div class="kpi-value">PKR ${formatPKR(summary.closingBalance)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Filtered Transactions</div>
        <div class="kpi-value">${summary.transactionCount}</div>
      </div>
    </div>

    ${itemBreakdown.length > 0 ? `
      <div class="breakdown-box">
        <div class="breakdown-title">Expense Item Distribution Summary:</div>
        <div class="breakdown-pills">
          ${itemBreakdown.map(ib => `
            <div class="breakdown-pill">
              <span>${ib.name}:</span>
              <strong>PKR ${formatPKR(ib.amount)}</strong>
              <span style="color: #64748b;">(${ib.count} txns)</span>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <table class="ledger-table">
      <thead>
        <tr>
          <th style="width: 28px;" class="center">#</th>
          <th style="width: 65px;">Date</th>
          <th style="width: 75px;">Voucher No</th>
          <th style="width: 100px;">Head & Sub-Cat</th>
          <th style="width: 105px;">Expense Item / Target</th>
          <th>Particulars / Payee / Description</th>
          <th style="width: 60px;">Payment Mode</th>
          <th style="width: 80px;" class="num">Debit (PKR)</th>
          <th style="width: 80px;" class="num">Credit (PKR)</th>
          <th style="width: 90px;" class="num">Balance (PKR)</th>
        </tr>
      </thead>
      <tbody>
        <tr class="opening-row">
          <td class="center">-</td>
          <td>${startDate ? formatDate(startDate) : '-'}</td>
          <td><strong>OPENING</strong></td>
          <td colspan="4">OPENING BALANCE BROUGHT FORWARD</td>
          <td class="num">-</td>
          <td class="num">-</td>
          <td class="num">PKR ${formatPKR(summary.openingBalance)}</td>
        </tr>

        ${entries.length === 0 ? `
          <tr>
            <td colspan="10" style="text-align: center; padding: 18px; color: #64748b; font-style: italic;">
              No financial expense transactions found for the selected filters and date range.
            </td>
          </tr>
        ` : entries.map((entry, idx) => `
          <tr>
            <td class="center" style="color: #64748b;">${idx + 1}</td>
            <td style="white-space: nowrap;">${formatDate(entry.transactionDate)}</td>
            <td style="font-family: monospace; font-weight: 700; color: #0284c7;">${entry.voucherNumber || entry.referenceNumber || '-'}</td>
            <td>
              <div style="font-weight: 700;">${entry.headName || '-'}</div>
              <div style="font-size: 6.5pt; color: #64748b;">${entry.subCategoryName || ''}</div>
            </td>
            <td>
              <div style="font-weight: 600;">${entry.expenseItemName || '-'}</div>
              <span class="badge-division">${entry.mainDivision || ''}</span>
            </td>
            <td>
              ${entry.partyName ? `<span style="font-weight: 700; color: #0f172a;">${entry.partyName}</span> &bull; ` : ''}
              <span>${entry.description || '-'}</span>
              ${entry.contraAccountName ? `<div style="font-size: 6.5pt; color: #64748b;">A/C: ${entry.accountName || ''} &harr; ${entry.contraAccountName}</div>` : ''}
            </td>
            <td style="text-transform: capitalize; font-size: 7pt;">${(entry.paymentMethod || '-').replace(/_/g, ' ')}</td>
            <td class="num" style="${entry.debit > 0 ? 'color: #b91c1c; font-weight: 700;' : 'color: #94a3b8;'}">
              ${entry.debit > 0 ? formatPKR(entry.debit) : '-'}
            </td>
            <td class="num" style="${entry.credit > 0 ? 'color: #047857; font-weight: 700;' : 'color: #94a3b8;'}">
              ${entry.credit > 0 ? formatPKR(entry.credit) : '-'}
            </td>
            <td class="num" style="font-weight: 700; color: #0f172a;">
              PKR ${formatPKR(entry.runningBalance)}
            </td>
          </tr>
        `).join('')}

        <tr class="closing-row">
          <td colspan="7" style="text-align: right; text-transform: uppercase; letter-spacing: 0.04em;">
            STATEMENT TOTALS & CLOSING RUNNING BALANCE:
          </td>
          <td class="num">PKR ${formatPKR(summary.totalDebit)}</td>
          <td class="num">PKR ${formatPKR(summary.totalCredit)}</td>
          <td class="num">PKR ${formatPKR(summary.closingBalance)}</td>
        </tr>
      </tbody>
    </table>

    <div class="signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-title">Prepared By</div>
        <div class="sig-subtitle">Accounts & Operations Officer</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-title">Checked & Verified By</div>
        <div class="sig-subtitle">Internal Audit & Finance Manager</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-title">Authorized Signatory</div>
        <div class="sig-subtitle">Chief Executive / Director Finance</div>
      </div>
    </div>

    <div class="footer">
      <span>${branding.name} &bull; System-Generated Auditable Ledger Statement &bull; Strict Integrity & Traceability</span>
      <span>Page 1 of 1</span>
    </div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};

export interface SalesOfficerReconciliationExportData {
  companyName?: string;
  companyLogo?: string | null;
  officer: {
    name: string;
    territory?: string;
    phone?: string;
  };
  period?: {
    startDate?: string | null;
    endDate?: string | null;
  };
  summary: {
    openingBalance: number;
    totalPayments: number;
    totalPrs: number;
    closingBalance: number;
    status: 'PR_PENDING' | 'FULLY_RECONCILED' | 'PAYMENT_PENDING' | string;
    statusLabel: string;
  };
  entries: Array<{
    entryType: string;
    entryDate: string;
    prIssueDate?: string | null;
    displayParty: string;
    displayRefOrBank: string;
    prAmount: number;
    receivedAmount: number;
    runningBalance: number;
    remarks?: string | null;
  }>;
}

const escapeReconHtml = (v?: string | null): string =>
  String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const generateSalesOfficerReconciliationHtml = (
  data: SalesOfficerReconciliationExportData,
  autoPrint = false,
): string => {
  const branding = resolveCompanyBranding({
    companyName: data.companyName,
    companyLogo: data.companyLogo,
    defaultDivision: 'Cash & Bank • Sales Officer Payment & PR Reconciliation Ledger',
  });
  const formatPKR = (n: number) =>
    Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const generatedAt = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const periodLabel =
    data.period?.startDate || data.period?.endDate
      ? `${data.period?.startDate ? fmtDate(data.period.startDate) : 'Beginning'} to ${data.period?.endDate ? fmtDate(data.period.endDate) : 'Present'}`
      : 'All Time (Full Reconciliation History)';

  const statusColor =
    data.summary.status === 'PR_PENDING'
      ? '#b45309'
      : data.summary.status === 'PAYMENT_PENDING'
      ? '#b91c1c'
      : '#047857';
  const statusBg =
    data.summary.status === 'PR_PENDING'
      ? '#fef3c7'
      : data.summary.status === 'PAYMENT_PENDING'
      ? '#fee2e2'
      : '#dcfce7';

  const visibleRows = data.entries.filter((e) => e.entryType !== 'OPENING_BALANCE');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>SO_Reconciliation_${escapeReconHtml(data.officer.name).replace(/\s+/g, '_')}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 12mm 12mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a; margin: 0; padding: 0; font-size: 8.5pt; line-height: 1.4; background: #ffffff;
    }
    .screen-toolbar {
      position: sticky; top: 0; background: #0f172a; color: #ffffff; padding: 10px 20px;
      display: flex; justify-content: space-between; align-items: center; z-index: 9999; font-size: 13px;
    }
    .screen-toolbar button {
      background: #047857; color: #ffffff; border: none; padding: 6px 14px; font-weight: 600;
      border-radius: 5px; cursor: pointer; font-size: 12.5px;
    }
    .screen-toolbar .close-btn { background: #475569; margin-left: 8px; }
    @media print { .screen-toolbar { display: none !important; } }
    .container { max-width: 210mm; margin: 0 auto; padding: 14px 18px; }
    .header { width: 100%; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; border-collapse: collapse; }
    .logo { height: 42px; width: auto; max-width: 110px; object-fit: contain; }
    .company-name { font-size: 13pt; font-weight: 800; color: #0f172a; }
    .company-sub { font-size: 7.5pt; color: #64748b; margin-top: 2px; }
    .doc-badge { display: inline-block; background: #0f172a; color: #fff; font-size: 7pt; font-weight: 700; padding: 3px 8px; border-radius: 4px; letter-spacing: 0.04em; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
    .meta-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px; }
    .meta-row { display: flex; justify-content: space-between; font-size: 8pt; padding: 2px 0; }
    .meta-lbl { color: #64748b; font-weight: 600; }
    .meta-val { color: #0f172a; font-weight: 700; }
    .summary-strip { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
    .sum-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; background: #fff; }
    .sum-lbl { font-size: 6.8pt; text-transform: uppercase; font-weight: 700; color: #64748b; }
    .sum-val { font-size: 10pt; font-weight: 800; margin-top: 2px; font-family: ui-monospace, Consolas, monospace; }
    table.ledger { width: 100%; border-collapse: collapse; font-size: 8pt; }
    table.ledger th {
      background: #1e293b; color: #f8fafc; padding: 7px 8px; font-size: 7.5pt; font-weight: 700;
      text-align: left; border: 1px solid #1e293b;
    }
    table.ledger td {
      padding: 6px 8px; border: 1px solid #cbd5e1; vertical-align: middle;
    }
    .num { text-align: right !important; font-family: ui-monospace, Consolas, monospace; white-space: nowrap; }
    .opening-row { background: #f1f5f9; font-weight: 700; }
    .totals-row { background: #e2e8f0; font-weight: 800; border-top: 2px solid #0f172a; }
    .signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 26px; }
    .sig-box { text-align: center; }
    .sig-line { height: 26px; border-bottom: 1px dashed #64748b; margin-bottom: 5px; }
    .sig-title { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; color: #1e293b; }
    .footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 6.8pt; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="screen-toolbar">
    <div style="font-weight: 600;">Sales Officer Payment &amp; PR Reconciliation — ${escapeReconHtml(data.officer.name)}</div>
    <div>
      <button onclick="window.print()">Download / Print PDF</button>
      <button class="close-btn" onclick="window.close()">Close</button>
    </div>
  </div>
  <div class="container">
    <table class="header">
      <tr>
        <td style="width: 55px; vertical-align: middle;">
          <img class="logo" src="${branding.logo}" alt="${escapeReconHtml(branding.name)}" />
        </td>
        <td style="padding-left: 12px; vertical-align: middle;">
          <div class="company-name">${escapeReconHtml(branding.name)}</div>
          <div class="company-sub">${escapeReconHtml(branding.metaLine)}</div>
        </td>
        <td style="text-align: right; vertical-align: middle;">
          <span class="doc-badge">PAYMENT &amp; PR RECONCILIATION</span>
          <div style="font-size: 10pt; font-weight: 800; margin-top: 4px;">${escapeReconHtml(data.officer.name)}</div>
          <div style="font-size: 7.2pt; color: #64748b;">Generated: ${generatedAt}</div>
        </td>
      </tr>
    </table>

    <div class="meta-grid">
      <div class="meta-card">
        <div class="meta-row"><span class="meta-lbl">Sales Officer:</span><span class="meta-val">${escapeReconHtml(data.officer.name)}</span></div>
        <div class="meta-row"><span class="meta-lbl">Assigned Territory:</span><span class="meta-val">${escapeReconHtml(data.officer.territory || 'Unassigned')}</span></div>
      </div>
      <div class="meta-card">
        <div class="meta-row"><span class="meta-lbl">Statement Period:</span><span class="meta-val">${escapeReconHtml(periodLabel)}</span></div>
        <div class="meta-row">
          <span class="meta-lbl">Reconciliation Status:</span>
          <span style="padding: 1px 7px; border-radius: 4px; font-weight: 800; font-size: 7.5pt; color: ${statusColor}; background: ${statusBg};">${escapeReconHtml(data.summary.statusLabel)}</span>
        </div>
      </div>
    </div>

    <div class="summary-strip">
      <div class="sum-box">
        <div class="sum-lbl">Opening Balance</div>
        <div class="sum-val">PKR ${formatPKR(data.summary.openingBalance)}</div>
      </div>
      <div class="sum-box" style="background: #ecfdf5; border-color: #a7f3d0;">
        <div class="sum-lbl" style="color: #047857;">Total Payments Received</div>
        <div class="sum-val" style="color: #047857;">PKR ${formatPKR(data.summary.totalPayments)}</div>
      </div>
      <div class="sum-box" style="background: #fef2f2; border-color: #fecaca;">
        <div class="sum-lbl" style="color: #b91c1c;">Total PRs Submitted</div>
        <div class="sum-val" style="color: #b91c1c;">PKR ${formatPKR(data.summary.totalPrs)}</div>
      </div>
      <div class="sum-box" style="background: ${statusBg}; border-color: ${statusColor};">
        <div class="sum-lbl" style="color: ${statusColor};">Closing Balance</div>
        <div class="sum-val" style="color: ${statusColor};">PKR ${formatPKR(data.summary.closingBalance)}</div>
      </div>
    </div>

    <table class="ledger">
      <thead>
        <tr>
          <th style="width: 13%;">Date</th>
          <th style="width: 27%;">Dealer Name / Payment</th>
          <th style="width: 18%;">PR # / Bank</th>
          <th class="num" style="width: 14%;">PR Amount</th>
          <th class="num" style="width: 14%;">Received Amount</th>
          <th class="num" style="width: 14%;">Running Balance</th>
        </tr>
      </thead>
      <tbody>
        <tr class="opening-row">
          <td>${data.period?.startDate ? fmtDate(data.period.startDate) : 'Opening'}</td>
          <td>Opening Balance Brought Forward</td>
          <td>—</td>
          <td class="num">—</td>
          <td class="num">—</td>
          <td class="num">${formatPKR(data.summary.openingBalance)}</td>
        </tr>
        ${visibleRows.length === 0 ? `
        <tr>
          <td colspan="6" style="text-align: center; padding: 16px; color: #64748b;">
            No reconciliation entries in the selected period.
          </td>
        </tr>` : visibleRows.map((r) => `
        <tr>
          <td style="white-space: nowrap;">${fmtDate(r.entryDate)}</td>
          <td style="font-weight: ${r.entryType === 'PAYMENT' ? '700' : '600'}; color: ${r.entryType === 'PAYMENT' ? '#047857' : '#0f172a'};">
            ${escapeReconHtml(r.displayParty)}
            ${r.remarks ? `<div style="font-size: 6.8pt; color: #64748b; font-weight: 400;">${escapeReconHtml(r.remarks)}</div>` : ''}
          </td>
          <td style="font-family: ui-monospace, Consolas, monospace; font-weight: 600;">${escapeReconHtml(r.displayRefOrBank)}</td>
          <td class="num" style="color: ${r.prAmount > 0 ? '#b91c1c' : '#94a3b8'}; font-weight: ${r.prAmount > 0 ? '700' : '400'};">
            ${r.prAmount > 0 ? formatPKR(r.prAmount) : '—'}
          </td>
          <td class="num" style="color: ${r.receivedAmount > 0 ? '#047857' : '#94a3b8'}; font-weight: ${r.receivedAmount > 0 ? '700' : '400'};">
            ${r.receivedAmount > 0 ? formatPKR(r.receivedAmount) : '—'}
          </td>
          <td class="num" style="font-weight: 700; color: ${r.runningBalance < 0 ? '#b91c1c' : r.runningBalance > 0 ? '#b45309' : '#047857'};">
            ${formatPKR(r.runningBalance)}
          </td>
        </tr>`).join('')}
        <tr class="totals-row">
          <td colspan="3" style="text-align: right; text-transform: uppercase;">TOTALS &amp; CLOSING BALANCE (${escapeReconHtml(data.summary.statusLabel)}):</td>
          <td class="num" style="color: #b91c1c;">PKR ${formatPKR(data.summary.totalPrs)}</td>
          <td class="num" style="color: #047857;">PKR ${formatPKR(data.summary.totalPayments)}</td>
          <td class="num" style="color: ${statusColor};">PKR ${formatPKR(data.summary.closingBalance)}</td>
        </tr>
      </tbody>
    </table>

    <div class="signatures">
      <div class="sig-box"><div class="sig-line"></div><div class="sig-title">Prepared By (Accountant)</div></div>
      <div class="sig-box"><div class="sig-line"></div><div class="sig-title">Sales Officer Verification</div></div>
      <div class="sig-box"><div class="sig-line"></div><div class="sig-title">Finance Manager</div></div>
    </div>

    <div class="footer">
      <span>${escapeReconHtml(branding.name)} • Independent Sales Officer Payment &amp; PR Reconciliation Ledger</span>
      <span>Computer Generated Statement</span>
    </div>
  </div>
  ${autoPrint ? `<script>window.onload = function() { setTimeout(function() { window.print(); }, 350); };</script>` : ''}
</body>
</html>`;
};

export const exportSalesOfficerReconciliationToPdf = (data: SalesOfficerReconciliationExportData) => {
  const html = generateSalesOfficerReconciliationHtml(data, true);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }
};

export interface DailyReconciliationReportData {
  company: { name: string; legalName?: string; logoUrl?: string | null };
  mode: 'INDIVIDUAL' | 'CONSOLIDATED';
  period: { startDate?: string | null; endDate?: string | null; label: string };
  appliedFilters: Array<{ label: string; value: string }>;
  generatedAt: string;
  grandTotals: {
    officerCount: number;
    openingBalance: number;
    totalPaymentsReceived: number;
    totalPrsSubmitted: number;
    pendingPrAmount: number;
    pendingPrCount: number;
    approvedPrAmount: number;
    approvedPrCount: number;
    rejectedPrAmount: number;
    rejectedPrCount: number;
    reversedPrAmount: number;
    reversedPrCount: number;
    closingBalance: number;
  };
  officers: Array<{
    salesOfficerId: string;
    salesOfficerName: string;
    regionName: string;
    zoneName: string;
    territoryName: string;
    openingBalance: number;
    totalPaymentsReceived: number;
    totalPrsSubmitted: number;
    pendingPrAmount: number;
    pendingPrCount: number;
    approvedPrAmount: number;
    approvedPrCount: number;
    rejectedPrAmount: number;
    rejectedPrCount: number;
    reversedPrAmount: number;
    reversedPrCount: number;
    closingBalance: number;
    status: string;
    statusLabel: string;
    entries: Array<{
      entryType: string;
      entryDate: string;
      prIssueDate?: string | null;
      receiptDate?: string | null;
      paymentMethod?: string | null;
      bankName?: string | null;
      referenceNumber?: string | null;
      receivedAmount: number;
      prNumber?: string | null;
      dealerName?: string | null;
      dealerShopName?: string | null;
      schemeName?: string | null;
      prAmount: number;
      prStatus?: string | null;
      isExcludedFromTotals?: boolean;
      runningBalance: number;
      remarks?: string | null;
    }>;
  }>;
}

export const generateDailyReconciliationReportHtml = (
  report: DailyReconciliationReportData,
  autoPrint = false,
): string => {
  const branding = resolveCompanyBranding({
    companyName: report.company?.name,
    companyLogo: report.company?.logoUrl || undefined,
    defaultDivision: 'Cash & Bank • Daily Sales Officer Payment & PR Reconciliation Report',
  });
  const fmtPKR = (n: number) =>
    Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const titleText =
    report.mode === 'INDIVIDUAL' && report.officers[0]
      ? `Daily Reconciliation Ledger — ${report.officers[0].salesOfficerName}`
      : `Consolidated Daily Sales Officer Payment & PR Reconciliation Report`;

  const filterChips = (report.appliedFilters || [])
    .map((f) => `<span class="chip"><strong>${escapeReconHtml(f.label)}:</strong> ${escapeReconHtml(f.value)}</span>`)
    .join('');

  const statusPill = (st?: string | null) => {
    const s = String(st || 'MANUAL').toUpperCase();
    if (s === 'POSTED' || s === 'APPROVED') return `<span class="st-pill st-ok">Approved / Posted</span>`;
    if (s === 'PENDING_APPROVAL' || s === 'DRAFT') return `<span class="st-pill st-pend">Pending Approval</span>`;
    if (s === 'REJECTED') return `<span class="st-pill st-rej">Rejected (Excl.)</span>`;
    if (s === 'REVERSED' || s === 'CANCELLED') return `<span class="st-pill st-rej">Reversed (Excl.)</span>`;
    return `<span class="st-pill st-man">Manual Entry</span>`;
  };

  const sectionsHtml = report.officers.length === 0
    ? `<div style="text-align:center;padding:30px;color:#64748b;border:1px solid #cbd5e1;border-radius:8px;">No Sales Officer reconciliation records found for the selected filters.</div>`
    : report.officers
        .map(
          (off, idx) => `
      <div class="officer-block ${idx > 0 && report.mode === 'CONSOLIDATED' ? 'block-sep' : ''}">
        <div class="off-header">
          <div>
            <div class="off-name">${escapeReconHtml(off.salesOfficerName)}</div>
            <div class="off-geo">Region: ${escapeReconHtml(off.regionName)} · Zone: ${escapeReconHtml(off.zoneName)} · Territory: ${escapeReconHtml(off.territoryName)}</div>
          </div>
          <div style="text-align:right;">
            <span class="badge-status">${escapeReconHtml(off.statusLabel)}</span>
            <div style="font-size:7.5pt;color:#475569;margin-top:2px;">
              Pending PRs: <strong>${off.pendingPrCount}</strong> (PKR ${fmtPKR(off.pendingPrAmount)}) ·
              Approved PRs: <strong>${off.approvedPrCount}</strong> (PKR ${fmtPKR(off.approvedPrAmount)}) ·
              Rejected/Rev: <strong>${off.rejectedPrCount + off.reversedPrCount}</strong> (PKR ${fmtPKR(off.rejectedPrAmount + off.reversedPrAmount)})
            </div>
          </div>
        </div>

        <table class="ledger">
          <thead>
            <tr>
              <th style="width:9%;">Date</th>
              <th style="width:8%;">Issue Date</th>
              <th style="width:17%;">Dealer / Shop or Payment</th>
              <th style="width:11%;">PR # / Bank &amp; Ref</th>
              <th style="width:9%;">Scheme</th>
              <th style="width:10%;">PR Status</th>
              <th class="num" style="width:12%;">Payment Received</th>
              <th class="num" style="width:12%;">PR Submitted</th>
              <th class="num" style="width:12%;">Running Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr class="opening-row">
              <td>${report.period.startDate ? fmtDate(report.period.startDate) : 'Opening'}</td>
              <td>—</td>
              <td colspan="4">Opening Reconciliation Balance Brought Forward</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">${fmtPKR(off.openingBalance)}</td>
            </tr>
            ${
              off.entries.length === 0
                ? `<tr><td colspan="9" style="text-align:center;color:#64748b;padding:10px;">No transactions in selected date window.</td></tr>`
                : off.entries
                    .map((e) => {
                      const isPay = e.entryType === 'PAYMENT';
                      const partyLabel = isPay
                        ? `Payment (${e.paymentMethod || 'CASH'}${e.bankName && e.bankName !== 'Cash' ? ` • ${e.bankName}` : ''})`
                        : `${e.dealerName || 'Dealer'}${e.dealerShopName ? ` — ${e.dealerShopName}` : ''}`;
                      const refLabel = isPay
                        ? `${e.bankName || 'Cash'}${e.referenceNumber ? ` • Ref: ${e.referenceNumber}` : ''}`
                        : `${e.prNumber || '—'}${e.paymentMethod ? ` (${e.paymentMethod}${e.bankName && e.bankName !== 'Cash' ? ` / ${e.bankName}` : ''})` : ''}`;
                      return `<tr class="${e.isExcludedFromTotals ? 'excluded-row' : ''}">
                        <td style="white-space:nowrap;">${fmtDate(e.entryDate)}</td>
                        <td style="white-space:nowrap;">${isPay ? '—' : fmtDate(e.prIssueDate || e.entryDate)}</td>
                        <td>
                          <div style="font-weight:700;color:${isPay ? '#047857' : '#0f172a'};">${escapeReconHtml(partyLabel)}</div>
                          ${e.remarks ? `<div style="font-size:6.8pt;color:#64748b;">${escapeReconHtml(e.remarks)}</div>` : ''}
                        </td>
                        <td style="font-family:monospace;">${escapeReconHtml(refLabel)}</td>
                        <td>${isPay ? '—' : escapeReconHtml(e.schemeName || 'Unassigned')}</td>
                        <td>${isPay ? '<span class="st-pill st-pay">Payment</span>' : statusPill(e.prStatus)}</td>
                        <td class="num" style="color:#047857;font-weight:${e.receivedAmount > 0 ? '700' : '400'};">${e.receivedAmount > 0 ? fmtPKR(e.receivedAmount) : '—'}</td>
                        <td class="num" style="color:${e.isExcludedFromTotals ? '#94a3b8' : '#b91c1c'};${e.isExcludedFromTotals ? 'text-decoration:line-through;' : ''}font-weight:${e.prAmount > 0 ? '700' : '400'};">${e.prAmount > 0 ? fmtPKR(e.prAmount) : '—'}</td>
                        <td class="num" style="font-weight:700;">${fmtPKR(e.runningBalance)}</td>
                      </tr>`;
                    })
                    .join('')
            }
          </tbody>
          <tfoot>
            <tr class="totals-row">
              <td colspan="6" style="text-align:right;">OFFICER CLOSING BALANCE (${escapeReconHtml(off.statusLabel)}):</td>
              <td class="num" style="color:#047857;">PKR ${fmtPKR(off.totalPaymentsReceived)}</td>
              <td class="num" style="color:#b91c1c;">PKR ${fmtPKR(off.totalPrsSubmitted)}</td>
              <td class="num">PKR ${fmtPKR(off.closingBalance)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    `,
        )
        .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeReconHtml(titleText)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm 10mm 12mm 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; font-size: 8pt; }
    .toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 8px 14px; display: flex; justify-content: space-between; align-items: center; margin: -12px -12px 12px -12px; }
    .toolbar button { background: #059669; color: #fff; border: none; border-radius: 5px; padding: 5px 12px; font-weight: 700; cursor: pointer; margin-left: 6px; }
    .toolbar .close { background: #475569; }
    @media print { .toolbar { display: none !important; } body { padding: 0; } }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 8px; }
    .hdr-left { display: flex; gap: 10px; align-items: center; }
    .hdr-logo { height: 42px; width: auto; max-width: 120px; object-fit: contain; }
    .co-name { font-size: 13pt; font-weight: 800; text-transform: uppercase; }
    .rep-title { font-size: 10.5pt; font-weight: 700; color: #1d4ed8; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .chip { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px 7px; font-size: 7.4pt; }
    .kpi-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 10px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; background: #f8fafc; }
    .kpi-l { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .kpi-v { font-size: 9.2pt; font-weight: 800; font-family: monospace; margin-top: 2px; }
    .officer-block { margin-bottom: 14px; }
    .block-sep { border-top: 2px dashed #94a3b8; padding-top: 10px; }
    .off-header { display: flex; justify-content: space-between; align-items: center; background: #f1f5f9; border: 1px solid #cbd5e1; border-bottom: none; padding: 6px 10px; border-radius: 6px 6px 0 0; }
    .off-name { font-size: 9.8pt; font-weight: 800; }
    .off-geo { font-size: 7.4pt; color: #475569; }
    .badge-status { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #0f172a; color: #fff; font-size: 7.2pt; font-weight: 700; }
    table.ledger { width: 100%; border-collapse: collapse; font-size: 7.5pt; }
    table.ledger thead { display: table-header-group; }
    table.ledger tfoot { display: table-footer-group; }
    table.ledger tr { page-break-inside: avoid; break-inside: avoid; }
    table.ledger th { background: #1e293b; color: #fff; padding: 5px 6px; border: 1px solid #1e293b; text-align: left; }
    table.ledger td { padding: 4.5px 6px; border: 1px solid #cbd5e1; vertical-align: top; }
    .num { text-align: right !important; font-family: monospace; white-space: nowrap; }
    .opening-row { background: #eff6ff; font-weight: 700; }
    .totals-row td { background: #e2e8f0; font-weight: 800; border-top: 2px solid #0f172a; }
    .excluded-row { background: #fef2f2; opacity: 0.85; }
    .st-pill { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 6.8pt; font-weight: 700; }
    .st-ok { background: #dcfce7; color: #047857; }
    .st-pend { background: #fef3c7; color: #b45309; }
    .st-rej { background: #fee2e2; color: #b91c1c; }
    .st-man { background: #e2e8f0; color: #334155; }
    .st-pay { background: #d1fae5; color: #065f46; }
    .footer { margin-top: 10px; border-top: 1px solid #cbd5e1; padding-top: 5px; display: flex; justify-content: space-between; font-size: 7pt; color: #64748b; }
  </style>
</head>
<body>
  ${autoPrint ? `<div class="toolbar"><div><strong>${escapeReconHtml(titleText)}</strong></div><div><button onclick="window.print()">Download / Print PDF</button><button class="close" onclick="window.close()">Close</button></div></div>` : ''}
  <div class="hdr">
    <div class="hdr-left">
      <img class="hdr-logo" src="${branding.logo}" alt="${escapeReconHtml(branding.name)}" />
      <div>
        <div class="co-name">${escapeReconHtml(branding.name)}</div>
        <div class="rep-title">${escapeReconHtml(titleText)}</div>
        <div style="font-size:7.3pt;color:#64748b;">Independent Operational Reconciliation Ledger (Pending PRs tracked separately from official posted collections)</div>
      </div>
    </div>
    <div style="text-align:right;font-size:7.6pt;">
      <div><strong>Period:</strong> ${escapeReconHtml(report.period.label)}</div>
      <div><strong>Officers:</strong> ${report.grandTotals.officerCount}</div>
      <div><strong>Generated:</strong> ${fmtDate(report.generatedAt)}</div>
    </div>
  </div>
  ${filterChips ? `<div class="chips">${filterChips}</div>` : ''}
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Opening Balance</div><div class="kpi-v">PKR ${fmtPKR(report.grandTotals.openingBalance)}</div></div>
    <div class="kpi" style="background:#ecfdf5;"><div class="kpi-l" style="color:#047857;">Payments Received</div><div class="kpi-v" style="color:#047857;">PKR ${fmtPKR(report.grandTotals.totalPaymentsReceived)}</div></div>
    <div class="kpi" style="background:#fffbeb;"><div class="kpi-l" style="color:#b45309;">Pending PRs (${report.grandTotals.pendingPrCount})</div><div class="kpi-v" style="color:#b45309;">PKR ${fmtPKR(report.grandTotals.pendingPrAmount)}</div></div>
    <div class="kpi" style="background:#eff6ff;"><div class="kpi-l" style="color:#1d4ed8;">Approved PRs (${report.grandTotals.approvedPrCount})</div><div class="kpi-v" style="color:#1d4ed8;">PKR ${fmtPKR(report.grandTotals.approvedPrAmount)}</div></div>
    <div class="kpi" style="background:#fef2f2;"><div class="kpi-l" style="color:#b91c1c;">Rejected / Rev (${report.grandTotals.rejectedPrCount + report.grandTotals.reversedPrCount})</div><div class="kpi-v" style="color:#b91c1c;">PKR ${fmtPKR(report.grandTotals.rejectedPrAmount + report.grandTotals.reversedPrAmount)}</div></div>
    <div class="kpi" style="background:#f1f5f9;"><div class="kpi-l">Closing Balance</div><div class="kpi-v">PKR ${fmtPKR(report.grandTotals.closingBalance)}</div></div>
  </div>
  ${sectionsHtml}
  <div class="footer">
    <span>${escapeReconHtml(branding.name)} — Formula: Closing Balance = Opening Balance + Payments Received − Eligible PRs Submitted (Rejected/Reversed Excluded)</span>
    <span>Generated ${fmtDate(report.generatedAt)}</span>
  </div>
  ${autoPrint ? `<script>window.onload = function() { setTimeout(function() { window.print(); }, 250); };</script>` : ''}
</body>
</html>`;
};

export const exportDailyReconciliationToPdf = (report: DailyReconciliationReportData) => {
  const html = generateDailyReconciliationReportHtml(report, true);
  const w = window.open('', '_blank', 'width=1280,height=860');
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
  }
};

export const printDailyReconciliationReport = (report: DailyReconciliationReportData) => {
  const html = generateDailyReconciliationReportHtml(report, false);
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
};

export const exportSalesOfficerReconciliationToExcel = (data: SalesOfficerReconciliationExportData) => {
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const visibleRows = data.entries.filter((e) => e.entryType !== 'OPENING_BALANCE');
  const htmlTable = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8" /></head>
    <body>
      <table border="1">
        <tr><th colspan="6" style="font-size:14pt;background:#0f172a;color:#fff;">${escapeReconHtml(data.companyName || 'Shehswar ONE360')} — Sales Officer Payment &amp; PR Reconciliation</th></tr>
        <tr><td colspan="2"><b>Sales Officer:</b> ${escapeReconHtml(data.officer.name)}</td><td colspan="2"><b>Territory:</b> ${escapeReconHtml(data.officer.territory || 'Unassigned')}</td><td colspan="2"><b>Status:</b> ${escapeReconHtml(data.summary.statusLabel)}</td></tr>
        <tr></tr>
        <tr style="background:#1e293b;color:#fff;font-weight:bold;">
          <th>Date</th>
          <th>Dealer Name / Payment</th>
          <th>PR # / Bank</th>
          <th>PR Amount</th>
          <th>Received Amount</th>
          <th>Running Balance</th>
        </tr>
        <tr style="background:#f1f5f9;font-weight:bold;">
          <td>${data.period?.startDate ? fmtDate(data.period.startDate) : 'Opening'}</td>
          <td>Opening Balance Brought Forward</td>
          <td>-</td>
          <td>0</td>
          <td>0</td>
          <td>${data.summary.openingBalance}</td>
        </tr>
        ${visibleRows.map((r) => `
          <tr>
            <td>${fmtDate(r.entryDate)}</td>
            <td>${escapeReconHtml(r.displayParty)}</td>
            <td>${escapeReconHtml(r.displayRefOrBank)}</td>
            <td>${r.prAmount}</td>
            <td>${r.receivedAmount}</td>
            <td>${r.runningBalance}</td>
          </tr>
        `).join('')}
        <tr style="background:#e2e8f0;font-weight:bold;">
          <td colspan="3">TOTALS / CLOSING BALANCE</td>
          <td>${data.summary.totalPrs}</td>
          <td>${data.summary.totalPayments}</td>
          <td>${data.summary.closingBalance}</td>
        </tr>
      </table>
    </body>
    </html>
  `;
  const blob = new Blob(['\ufeff', htmlTable], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeName = (data.officer.name || 'SalesOfficer').replace(/[^a-z0-9]+/gi, '_');
  link.download = `SO_PR_Reconciliation_${safeName}_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
