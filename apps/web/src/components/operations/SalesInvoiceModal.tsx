'use client';

/**
 * SHEHSWAR ONE360 - Clean, Simple & Professional Sales Invoice Modal
 *
 * Implements the 3 Document Presentation Formats:
 * 1. Option 1: Basic Delivery Format (Delivery Challan / Gate Pass - Zero Financials)
 * 2. Option 2: Standard Sales Format (Product, Qty, Rate, Net Total)
 * 3. Option 3: Full Commercial Invoice (Schemes, Cash Discount %, Sales Tax STRN, Net Amount, Words)
 */
import React, { useState, useEffect } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { IconFileText, IconPrinter } from '../icons';
import { useCompany } from '../../context/company-context';
import { resolveCompanyBranding } from '../../lib/company-branding';
import { exportSalesInvoiceToPdf, exportMultiFormatSalesInvoicesToPdf, SalesInvoiceExportData, convertNumberToWordsPKR } from '../../lib/pdf-export';
import { formatDisplayRemarks } from '../../lib/display-cleanup';

interface SalesInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: SalesInvoiceExportData | null;
}

export const SalesInvoiceModal: React.FC<SalesInvoiceModalProps> = ({
  isOpen,
  onClose,
  invoice,
}) => {
  const { activeCompany } = useCompany();
  const [selectedFormat, setSelectedFormat] = useState<'BASIC_DELIVERY' | 'STANDARD_SALES' | 'COMMERCIAL_FULL'>('COMMERCIAL_FULL');

  useEffect(() => {
    if (invoice) {
      const initial = (invoice.documentFormat as any) || (invoice.isDeliveryChallan ? 'BASIC_DELIVERY' : 'COMMERCIAL_FULL');
      setSelectedFormat(initial);
    }
  }, [invoice]);

  if (!invoice) return null;

  const branding = resolveCompanyBranding({
    company: (invoice as any).company || activeCompany,
    defaultDivision: 'Commercial Distribution Division',
  });

  const isBasicDelivery = selectedFormat === 'BASIC_DELIVERY';
  const isStandardSales = selectedFormat === 'STANDARD_SALES';
  const isCommercialFull = selectedFormat === 'COMMERCIAL_FULL';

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

  const calculatedItems = invoice.items.map((item) => {
    const qty = Number(item.quantity || 0);
    const rate = Number(item.rate || 0);
    const itemGross = Number(item.grossAmount) || (qty * rate);
    const itemNet = Number(item.netAmount);
    const itemDiscount = Number(item.discountAmount) || Math.max(0, itemGross - itemNet);
    const discountPct = itemGross > 0 ? Math.round((itemDiscount / itemGross) * 100 * 10) / 10 : (item.discountPercent ? Number(item.discountPercent) : 0);
    const ppc = item.ppc && item.ppc > 0 ? item.ppc : null;
    const ctn = item.ctn ?? (ppc ? Math.ceil(qty / ppc) : 1);
    const schemeCode = getSchemeCode(item.scheme, item.schemeCode);

    return {
      ...item,
      qty,
      rate,
      gross: itemGross,
      discount: itemDiscount,
      discountPct,
      net: itemNet,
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

  const titleBadge = isBasicDelivery
    ? 'DELIVERY CHALLAN & GATE PASS'
    : isStandardSales
      ? 'SALES RECEIPT / SLIP'
      : 'SALES TAX COMMERCIAL INVOICE';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${titleBadge} — ${invoice.invoiceNumber}`}
      size="xl"
    >
      {/* Top Toolbar: 3 Document Formats Segmented Switcher & Print Action */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
        {/* Document Format Switcher */}
        <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <button
            type="button"
            onClick={() => setSelectedFormat('COMMERCIAL_FULL')}
            style={{
              padding: '6px 14px',
              fontSize: '12px',
              fontWeight: selectedFormat === 'COMMERCIAL_FULL' ? 700 : 500,
              background: selectedFormat === 'COMMERCIAL_FULL' ? '#0f172a' : 'transparent',
              color: selectedFormat === 'COMMERCIAL_FULL' ? '#ffffff' : '#475569',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Option 1: Full Commercial Invoice
          </button>
          <button
            type="button"
            onClick={() => setSelectedFormat('STANDARD_SALES')}
            style={{
              padding: '6px 14px',
              fontSize: '12px',
              fontWeight: selectedFormat === 'STANDARD_SALES' ? 700 : 500,
              background: selectedFormat === 'STANDARD_SALES' ? '#0f172a' : 'transparent',
              color: selectedFormat === 'STANDARD_SALES' ? '#ffffff' : '#475569',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Option 2: Standard Sales Format
          </button>
          <button
            type="button"
            onClick={() => setSelectedFormat('BASIC_DELIVERY')}
            style={{
              padding: '6px 14px',
              fontSize: '12px',
              fontWeight: selectedFormat === 'BASIC_DELIVERY' ? 700 : 500,
              background: selectedFormat === 'BASIC_DELIVERY' ? '#0f172a' : 'transparent',
              color: selectedFormat === 'BASIC_DELIVERY' ? '#ffffff' : '#475569',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Option 3: Delivery Challan / Gate Pass
          </button>
        </div>

        {/* Print / Close Actions */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <Button
            variant="primary"
            onClick={() => exportSalesInvoiceToPdf(invoice, selectedFormat)}
            style={{
              background: '#0f172a',
              borderColor: '#334155',
              color: '#ffffff',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <IconFileText size={15} /> Print {selectedFormat === 'COMMERCIAL_FULL' ? 'Invoice 1' : selectedFormat === 'STANDARD_SALES' ? 'Invoice 2' : 'Invoice 3'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => exportMultiFormatSalesInvoicesToPdf(invoice, ['COMMERCIAL_FULL', 'STANDARD_SALES', 'BASIC_DELIVERY'])}
            style={{
              background: '#f8fafc',
              borderColor: '#cbd5e1',
              color: '#0f172a',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <IconPrinter size={15} /> Print All 3 Formats
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {/* Invoice Sheet Container with Watermark */}
      <div
        style={{
          position: 'relative',
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: '6px',
          padding: '24px',
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.05)',
          overflow: 'hidden',
          color: '#0f172a',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        }}
      >
        {/* Watermark of SHEHSWAR Logo in Background */}
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%) rotate(-10deg)',
            opacity: 0.035,
            zIndex: 0,
            pointerEvents: 'none',
            width: '420px',
            textAlign: 'center',
          }}
        >
          <img
            src={branding.logo}
            alt={`${branding.name} Watermark`}
            style={{ width: '100%', height: 'auto', filter: 'grayscale(100%)' }}
          />
        </div>

        {/* Content with Z-Index over Watermark */}
        <div style={{ position: 'relative', zIndex: 1 }}>

          {/* Header */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: '2px solid #0f172a',
              paddingBottom: '14px',
              marginBottom: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <img
                src={branding.logo}
                alt={branding.name}
                style={{ height: '52px', width: 'auto', maxWidth: '150px', objectFit: 'contain' }}
              />
              <div>
                <h2
                  style={{
                    margin: 0,
                    fontSize: '17px',
                    fontWeight: 800,
                    color: '#0f172a',
                    letterSpacing: '0.02em',
                    textTransform: 'uppercase',
                  }}
                >
                  {branding.name}
                </h2>
                <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px', lineHeight: 1.35 }}>
                  {branding.legalName && branding.legalName !== branding.name ? `${branding.legalName} • ` : ''}
                  Commercial Distribution Division<br />
                  {branding.metaLine}
                </div>
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              <span
                style={{
                  display: 'inline-block',
                  padding: '3px 12px',
                  background: isBasicDelivery ? '#1e293b' : '#0f172a',
                  color: '#ffffff',
                  borderRadius: '3px',
                  fontSize: '11px',
                  fontWeight: 800,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                {titleBadge}
              </span>
              <div style={{ fontSize: '13px', color: '#0f172a', fontWeight: 800, marginTop: '4px', fontFamily: 'monospace' }}>
                {isBasicDelivery ? 'CHALLAN' : 'INV'}: {invoice.invoiceNumber}
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                Date: {formattedDate} • Status: <strong style={{ color: '#0f172a' }}>{invoice.postingStatus}</strong>
                {((invoice as any).financialPostingStatus || (invoice as any).inventoryPostingStatus) && (
                  <span>
                    {' '}• Fin: <strong>{(invoice as any).financialPostingStatus || 'PENDING'}</strong> • Inv:{' '}
                    <strong>{(invoice as any).inventoryPostingStatus || 'PENDING'}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 2-Column Meta Section */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '14px',
              marginBottom: '16px',
            }}
          >
            {/* Dealer Card */}
            <div
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: '4px',
                padding: '10px 14px',
                background: '#ffffff',
                fontSize: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  color: '#0f172a',
                  textTransform: 'uppercase',
                  marginBottom: '6px',
                  paddingBottom: '4px',
                  borderBottom: '1px solid #f1f5f9',
                  letterSpacing: '0.05em',
                }}
              >
                {isBasicDelivery ? 'CONSIGNEE / DISPATCHED TO' : 'CUSTOMER / BILLED TO'}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Shop Name:</span>
                <span style={{ fontWeight: 700, color: '#0f172a' }}>{dealerShopName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Dealer Code:</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{invoice.dealer?.code || 'DLR-GEN'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Address:</span>
                <span style={{ maxWidth: '65%', textAlign: 'right' }}>{dealerAddress}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Area / Territory:</span>
                <span style={{ fontWeight: 600, color: '#0f172a' }}>{dealerTerritory}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#64748b' }}>Contact / Phone:</span>
                <span>{invoice.dealer?.phone || '—'}</span>
              </div>
            </div>

            {/* Dispatch / Order Details Card */}
            <div
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: '4px',
                padding: '10px 14px',
                background: '#ffffff',
                fontSize: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  color: '#0f172a',
                  textTransform: 'uppercase',
                  marginBottom: '6px',
                  paddingBottom: '4px',
                  borderBottom: '1px solid #f1f5f9',
                  letterSpacing: '0.05em',
                }}
              >
                DISPATCH & ORDER DETAILS
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Sales Order Ref:</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{orderRef}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Area / Territory:</span>
                <span style={{ fontWeight: 600, color: '#0f172a' }}>{territoryDisplay}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ color: '#64748b' }}>Warehouse:</span>
                <span>{invoice.warehouse?.name || 'Main Factory Warehouse'}</span>
              </div>
              {isBasicDelivery ? (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748b' }}>Gate Pass Mode:</span>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>Outward Delivery Note</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* Line Items Table */}
          {isCommercialFull ? (
            /* Option 1: Full Commercial Tax Invoice Table */
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                marginBottom: '16px',
                fontSize: '12px',
                border: '1px solid #cbd5e1',
              }}
            >
              <thead>
                <tr style={{ background: '#0f172a', color: '#ffffff', textAlign: 'left' }}>
                  <th style={{ padding: '8px 6px', width: '3%', textAlign: 'center' }}>#</th>
                  <th style={{ padding: '8px 8px', width: '7%', textAlign: 'center' }}>Scheme</th>
                  <th style={{ padding: '8px 8px', width: '23%' }}>Product Description</th>
                  <th style={{ padding: '8px 8px', width: '10%', textAlign: 'center' }}>Batch #</th>
                  <th style={{ padding: '8px 8px', width: '9%', textAlign: 'center' }}>Pack</th>
                  <th style={{ padding: '8px 8px', width: '6%', textAlign: 'center' }}>CTN</th>
                  <th style={{ padding: '8px 8px', width: '6%', textAlign: 'right' }}>Qty</th>
                  <th style={{ padding: '8px 8px', width: '9%', textAlign: 'right' }}>Price (PKR)</th>
                  <th style={{ padding: '8px 8px', width: '10%', textAlign: 'right' }}>Gross (PKR)</th>
                  <th style={{ padding: '8px 8px', width: '9%', textAlign: 'right' }}>Discount</th>
                  <th style={{ padding: '8px 8px', width: '10%', textAlign: 'right' }}>Net Amount</th>
                </tr>
              </thead>
              <tbody>
                {calculatedItems.map((item, idx) => (
                  <tr
                    key={idx}
                    style={{
                      borderBottom: '1px solid #e2e8f0',
                      background: idx % 2 === 1 ? '#f8fafc' : '#ffffff',
                    }}
                  >
                    <td style={{ padding: '8px 6px', textAlign: 'center', color: '#64748b', fontFamily: 'monospace' }}>
                      {idx + 1}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                      <span style={{ background: '#ecfdf5', color: '#065f46', fontWeight: 700, padding: '2px 6px', borderRadius: '4px', fontSize: '11px', border: '1px solid #a7f3d0' }}>
                        {item.schemeCode}
                      </span>
                    </td>
                    <td style={{ padding: '8px 8px', fontWeight: 600, color: '#0f172a' }}>{item.productName}</td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', color: '#475569', fontFamily: 'monospace', fontWeight: 600 }}>
                      {item.batchNumber || invoice.batchNumber || '-'}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', color: '#475569' }}>
                      {item.packing || 'Standard'}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', fontWeight: 700, color: '#1e3a8a', fontFamily: 'monospace' }}>
                      {item.ctn}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontWeight: 600, fontFamily: 'monospace' }}>
                      {item.qty.toLocaleString()}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontFamily: 'monospace' }}>
                      {item.rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontFamily: 'monospace' }}>
                      {item.gross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontFamily: 'monospace', color: item.discount > 0 ? '#dc2626' : '#64748b' }}>
                      {item.discount > 0 ? `${item.discountPct}% (${item.discount.toLocaleString()})` : '0%'}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'monospace', color: '#0f172a' }}>
                      {item.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isStandardSales ? (
            /* Option 2: Standard Sales Format Table */
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                marginBottom: '16px',
                fontSize: '12.5px',
                border: '1px solid #cbd5e1',
              }}
            >
              <thead>
                <tr style={{ background: '#0f172a', color: '#ffffff', textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px', width: '4%', textAlign: 'center' }}>#</th>
                  <th style={{ padding: '8px 10px', width: '34%' }}>Product Description</th>
                  <th style={{ padding: '8px 10px', width: '14%', textAlign: 'center' }}>Batch #</th>
                  <th style={{ padding: '8px 10px', width: '14%', textAlign: 'center' }}>Packaging</th>
                  <th style={{ padding: '8px 10px', width: '8%', textAlign: 'center' }}>CTN</th>
                  <th style={{ padding: '8px 10px', width: '8%', textAlign: 'right' }}>Qty</th>
                  <th style={{ padding: '8px 10px', width: '10%', textAlign: 'right' }}>Rate (PKR)</th>
                  <th style={{ padding: '8px 10px', width: '10%', textAlign: 'right' }}>Net Total (PKR)</th>
                </tr>
              </thead>
              <tbody>
                {calculatedItems.map((item, idx) => (
                  <tr
                    key={idx}
                    style={{
                      borderBottom: '1px solid #e2e8f0',
                      background: idx % 2 === 1 ? '#f8fafc' : '#ffffff',
                    }}
                  >
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#64748b', fontFamily: 'monospace' }}>
                      {idx + 1}
                    </td>
                    <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{item.productName}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#475569', fontFamily: 'monospace', fontWeight: 600 }}>
                      {item.batchNumber || invoice.batchNumber || '-'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#475569' }}>
                      {item.packing || 'Standard Pack'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700, color: '#1e3a8a', fontFamily: 'monospace' }}>
                      {item.ctn}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, fontFamily: 'monospace' }}>
                      {item.qty.toLocaleString()}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace' }}>
                      PKR {item.rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, fontFamily: 'monospace' }}>
                      PKR {item.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            /* Option 3: Delivery Challan & Gate Pass Table (Zero Financials) */
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                marginBottom: '16px',
                fontSize: '12.5px',
                border: '1px solid #cbd5e1',
              }}
            >
              <thead>
                <tr style={{ background: '#0f172a', color: '#ffffff', textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px', width: '5%', textAlign: 'center' }}>#</th>
                  <th style={{ padding: '8px 10px', width: '45%' }}>Product Description</th>
                  <th style={{ padding: '8px 10px', width: '16%', textAlign: 'center' }}>Batch #</th>
                  <th style={{ padding: '8px 10px', width: '14%', textAlign: 'center' }}>Packaging</th>
                  <th style={{ padding: '8px 10px', width: '10%', textAlign: 'center' }}>CTN</th>
                  <th style={{ padding: '8px 10px', width: '10%', textAlign: 'right' }}>Dispatched Qty</th>
                </tr>
              </thead>
              <tbody>
                {calculatedItems.map((item, idx) => (
                  <tr
                    key={idx}
                    style={{
                      borderBottom: '1px solid #e2e8f0',
                      background: idx % 2 === 1 ? '#f8fafc' : '#ffffff',
                    }}
                  >
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#64748b', fontFamily: 'monospace' }}>
                      {idx + 1}
                    </td>
                    <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{item.productName}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#475569', fontFamily: 'monospace', fontWeight: 600 }}>
                      {item.batchNumber || invoice.batchNumber || '-'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#475569' }}>
                      {item.packing || 'Commercial Pack'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700, color: '#1e3a8a', fontFamily: 'monospace' }}>
                      {item.ctn}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, fontFamily: 'monospace' }}>
                      {item.qty.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {/* Delivery Challan Non-Financial Summary vs Financial Summary */}
          {isBasicDelivery ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '4px',
                  padding: '12px 14px',
                  fontSize: '12px',
                  background: '#ffffff',
                }}
              >
                <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                  DISPATCH & RECEIPT VERIFICATION:
                </div>
                <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '12px', lineHeight: 1.4 }}>
                  All goods described above are dispatched in good condition with factory seals intact. Dispatched without commercial valuation or price consideration on this delivery slip.
                </div>
                {invoice.notes && (
                  <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed #cbd5e1', color: '#475569', fontSize: '11px' }}>
                    <strong>Notes:</strong> {formatDisplayRemarks(invoice.notes)}
                  </div>
                )}
              </div>

              <div
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '4px',
                  overflow: 'hidden',
                  fontSize: '12px',
                  background: '#ffffff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ color: '#64748b' }}>Total Distinct Line Items:</span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{invoice.items.length} Products</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ color: '#64748b' }}>Total Cartons:</span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#1e3a8a' }}>{totalCartons} CTN</span>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 12px',
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: '13.5px',
                    fontWeight: 800,
                  }}
                >
                  <span>TOTAL DISPATCHED UNITS:</span>
                  <span style={{ fontFamily: 'monospace' }}>{totalUnits.toLocaleString()} Units</span>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '4px',
                  padding: '12px 14px',
                  fontSize: '12px',
                  background: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                    AMOUNT IN WORDS:
                  </div>
                  <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '13px', lineHeight: 1.4 }}>
                    {amountInWords}
                  </div>
                </div>
                {invoice.notes && (
                  <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed #cbd5e1', color: '#475569', fontSize: '11px' }}>
                    <strong>Notes:</strong> {formatDisplayRemarks(invoice.notes)}
                  </div>
                )}
              </div>

              <div
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '4px',
                  overflow: 'hidden',
                  fontSize: '12px',
                  background: '#ffffff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9', background: '#f8fafc' }}>
                  <span style={{ color: '#64748b' }}>Total Dispatch Volume:</span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#0f172a' }}>
                    {totalUnits.toLocaleString()} Units • {totalCartons} CTN
                  </span>
                </div>
                {isCommercialFull && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9' }}>
                      <span style={{ color: '#64748b' }}>Gross Subtotal:</span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                        PKR {gross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9' }}>
                      <span style={{ color: '#64748b' }}>Discount / Rebate:</span>
                      <span style={{ fontFamily: 'monospace', color: '#dc2626' }}>
                        - PKR {discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid #f1f5f9' }}>
                      <span style={{ color: '#64748b' }}>Sales Tax:</span>
                      <span style={{ fontFamily: 'monospace', color: '#0f172a' }}>
                        + PKR {tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  </>
                )}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '9px 12px',
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: '13.5px',
                    fontWeight: 800,
                  }}
                >
                  <span>NET AMOUNT PAYABLE:</span>
                  <span style={{ fontFamily: 'monospace' }}>
                    PKR {net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Governance Notes */}
          <div
            style={{
              border: '1px solid #e2e8f0',
              borderRadius: '4px',
              padding: '8px 12px',
              fontSize: '11px',
              color: '#475569',
              lineHeight: 1.4,
              marginBottom: '16px',
              background: '#f8fafc',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '11px', textTransform: 'uppercase', color: '#0f172a', marginBottom: '3px' }}>
              Document Governance & Legal Terms:
            </div>
            {isBasicDelivery ? (
              <div>
                1. <strong>Stock Transfer Receipt:</strong> This delivery challan serves solely as a movement record from plant storage to destination. Physical counts must be tallied at vehicle un-boarding.<br />
                2. <strong>Shortages / Leakage:</strong> Any transit breakage or seal tampering must be recorded on the driver gate pass slip before signing receipt.
              </div>
            ) : (
              <div>
                1. <strong>Payment Terms:</strong> Remittance strictly via Crossed Cheque or Direct Bank Transfer in favor of <strong>{branding.name}</strong>. Cash payment to field reps without official computerized receipt is strictly unacknowledged.<br />
                2. <strong>Warranty:</strong> Agrochemical formulations strictly conform to registered chemical assay standards. Claims for transit breakage or leakage must be notified within 48 hours of dispatch.
              </div>
            )}
          </div>

          {/* Signatures */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: '14px',
              paddingTop: '12px',
              borderTop: '1.5px solid #cbd5e1',
              textAlign: 'center',
            }}
          >
            <div>
              <div style={{ height: '24px', borderBottom: '1px dashed #94a3b8', marginBottom: '4px' }} />
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>{isBasicDelivery ? 'STORE INCHARGE' : 'PREPARED BY'}</div>
              <div style={{ fontSize: '10px', color: '#64748b' }}>{isBasicDelivery ? 'Warehouse Dispatch' : 'Commercial Billing'}</div>
            </div>
            <div>
              <div style={{ height: '24px', borderBottom: '1px dashed #94a3b8', marginBottom: '4px' }} />
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>{isBasicDelivery ? 'GATE SECURITY' : 'DISPATCH OFFICER'}</div>
              <div style={{ fontSize: '10px', color: '#64748b' }}>{isBasicDelivery ? 'Gate Pass Inspection' : 'Warehouse & Logistics'}</div>
            </div>
            <div>
              <div style={{ height: '24px', borderBottom: '1px dashed #94a3b8', marginBottom: '4px' }} />
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>{isBasicDelivery ? 'CARRIER / DRIVER' : 'SALES MANAGER'}</div>
              <div style={{ fontSize: '10px', color: '#64748b' }}>{isBasicDelivery ? 'Vehicle / Transport' : 'Territory Head'}</div>
            </div>
            <div>
              <div style={{ height: '24px', borderBottom: '1px dashed #94a3b8', marginBottom: '4px' }} />
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>{isBasicDelivery ? 'RECEIVER ACKNOWLEDGMENT' : 'CUSTOMER ACKNOWLEDGMENT'}</div>
              <div style={{ fontSize: '10px', color: '#64748b' }}>Dealer Stamp & Sign</div>
            </div>
          </div>

        </div>
      </div>
    </Modal>
  );
};
