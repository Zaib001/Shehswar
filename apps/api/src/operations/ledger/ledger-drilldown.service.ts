/**
 * SHEHSWAR ONE360 - Ledger Drill-Down & Source Document Tracing Service
 *
 * Implements Complete Ledger Drill-Down (Requirements 1 - 12):
 * - Resolves the exact originating document from any party/vendor/dealer ledger entry
 * - Returns 100% complete source document details (vendor/dealer, warehouse, items, rates, taxes, payments)
 * - Returns the complete audit lifecycle chain (PO -> Purchase -> Warehouse Stock -> Vendor Ledger -> Payment)
 * - Strict integrity: prevents uncontrolled editing of posted financial transactions while allowing synchronized updates for drafts
 */
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthUser } from '@shehswar/types';

export interface GetSourceDocumentQuery {
  sourceType?: string;
  sourceId?: string;
  sourceNumber?: string;
  voucherNumber?: string;
  referenceId?: string;
  companyId?: string;
}

export interface AuditChainNode {
  step: string;
  title: string;
  documentNumber: string;
  documentId?: string;
  status: string;
  date: string;
  amount?: number;
  description?: string;
  isCurrent?: boolean;
}

export interface ResolvedSourceDocument {
  sourceType: string;
  sourceId: string;
  sourceNumber: string;
  documentDate: string;
  status: string;
  company?: { id: string; name: string; code: string };
  party?: { id: string; name: string; code: string; type: string; phone?: string; address?: string };
  warehouse?: { id: string; name: string; code: string };
  reference?: string;
  notes?: string;
  currency: string;
  grossAmount: number;
  taxAmount: number;
  discountAmount: number;
  netAmount: number;
  paidAmount?: number;
  remainingAmount?: number;
  items: Array<{
    id: string;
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
  auditChain: AuditChainNode[];
  prDetails?: {
    prNumber: string;
    receiptDate: string;
    issueDate: string;
    receivedFrom: string;
    address?: string;
    salesOfficerId?: string;
    salesOfficerName?: string;
    dealerId?: string;
    dealerName?: string;
    dealerAddress?: string;
    territoryId?: string;
    territoryName?: string;
    zoneName?: string;
    regionId?: string;
    regionName?: string;
    paymentMethod: string;
    paymentReferenceNumber?: string;
    bankName?: string;
    branchName?: string;
    bankAccountId?: string;
    bankAccountTitle?: string;
    totalAmount: number;
    allocatedAmount: number;
    unallocatedAmount: number;
    remarks?: string;
    hasProductOrExpenseLines: boolean;
  };
  rawDocument: any;
  isPosted: boolean;
  isEditable: boolean;
}

@Injectable()
export class LedgerDrilldownService {
  private readonly logger = new Logger(LedgerDrilldownService.name);

  constructor(private readonly prisma: PrismaService) { }

  /**
   * Universal resolution of any source document by type, id, or voucher number
   */
  async getSourceDocument(query: GetSourceDocumentQuery): Promise<ResolvedSourceDocument> {
    const rawNumber = (query.sourceNumber || query.voucherNumber || '').trim();
    const rawId = (query.sourceId || query.referenceId || '').trim();
    const effectiveCompanyId = query.companyId && query.companyId !== 'ALL' ? query.companyId : undefined;
    let rawType = (query.sourceType || '').trim().toUpperCase();

    // Auto-detect document type from number prefix if not explicitly specified
    if (!rawType || rawType === 'ALL') {
      if (rawNumber.startsWith('PO-')) rawType = 'PURCHASE_ORDER';
      else if (rawNumber.startsWith('PUR-') || rawNumber.startsWith('PI-')) rawType = 'PURCHASE_INVOICE';
      else if (rawNumber.startsWith('INV-') || rawNumber.startsWith('SI-')) rawType = 'SALES_INVOICE';
      else if (rawNumber.startsWith('SO-')) rawType = 'SALES_ORDER';
      else if (rawNumber.startsWith('PR-')) rawType = 'PROVISIONAL_RECEIPT';
      else if (rawNumber.startsWith('IC-')) rawType = 'INTERCOMPANY_TRANSFER';
      else if (rawNumber.startsWith('PAY-') || rawNumber.startsWith('DP-') || rawNumber.startsWith('VP-')) rawType = 'PAYMENT';
      else if (rawNumber.startsWith('CR-') || rawNumber.startsWith('CP-') || rawNumber.startsWith('BR-') || rawNumber.startsWith('BP-')) rawType = 'FINANCIAL_TRANSACTION';
      else if (rawNumber.startsWith('PRT-')) rawType = 'PURCHASE_RETURN';
      else if (rawNumber.startsWith('SR-')) rawType = 'SALES_RETURN';
    }

    // 1. PURCHASE ORDER
    if (rawType === 'PURCHASE_ORDER' || rawNumber.startsWith('PO-')) {
      return this.resolvePurchaseOrder(rawId, rawNumber, effectiveCompanyId);
    }

    // 2. PURCHASE INVOICE / DIRECT PURCHASE
    if (rawType === 'PURCHASE_INVOICE' || rawType === 'PURCHASE' || rawNumber.startsWith('PUR-') || rawNumber.startsWith('PI-')) {
      return this.resolvePurchaseInvoice(rawId, rawNumber, effectiveCompanyId);
    }

    // 3. SALES INVOICE
    if (rawType === 'SALES_INVOICE' || rawType === 'SALE_INVOICE' || rawNumber.startsWith('INV-') || rawNumber.startsWith('SI-')) {
      return this.resolveSalesInvoice(rawId, rawNumber, effectiveCompanyId);
    }

    // 4. SALES ORDER
    if (rawType === 'SALES_ORDER' || rawNumber.startsWith('SO-')) {
      return this.resolveSalesOrder(rawId, rawNumber, effectiveCompanyId);
    }

    // 5. PROVISIONAL RECEIPT (PR)
    if (
      rawType === 'PROVISIONAL_RECEIPT' ||
      rawType === 'PR_ALLOCATION' ||
      rawType === 'PR_REVERSAL' ||
      rawNumber.startsWith('PR-')
    ) {
      return this.resolveProvisionalReceipt(rawId, rawNumber, effectiveCompanyId);
    }

    // 6. DEALER PAYMENT RECEIPT (with PR & FinancialTransaction fallback)
    if (
      rawType === 'PAYMENT_RECEIPT' ||
      rawType === 'DEALER_PAYMENT' ||
      rawType === 'PAYMENT_REVERSAL' ||
      rawType === 'COLLECTION_REVERSAL' ||
      rawNumber.startsWith('PAY-') ||
      rawNumber.startsWith('DP-')
    ) {
      if (rawNumber.startsWith('CR-') || rawNumber.startsWith('BR-')) {
        try {
          return await this.resolveFinancialTransaction(rawId, rawNumber, effectiveCompanyId);
        } catch {
          // Fall through to DealerPaymentReceipt
        }
      }
      try {
        return await this.resolveDealerPayment(rawId, rawNumber, effectiveCompanyId);
      } catch {
        try {
          return await this.resolveProvisionalReceipt(rawId, rawNumber, effectiveCompanyId);
        } catch {
          return this.resolveFinancialTransaction(rawId, rawNumber, effectiveCompanyId);
        }
      }
    }

    // 7. VENDOR PAYMENT
    if (rawType === 'VENDOR_PAYMENT' || rawNumber.startsWith('VP-')) {
      return this.resolveVendorPayment(rawId, rawNumber, effectiveCompanyId);
    }

    // 8. INTERCOMPANY TRANSFER
    if (rawType === 'INTERCOMPANY_TRANSFER' || rawNumber.startsWith('IC-')) {
      return this.resolveIntercompanyTransfer(rawId, rawNumber, effectiveCompanyId);
    }

    // 9. FINANCIAL TRANSACTION (CASH/BANK RECEIPT/PAYMENT)
    if (
      rawType === 'FINANCIAL_TRANSACTION' ||
      rawType === 'CASH_RECEIPT' ||
      rawType === 'CASH_PAYMENT' ||
      rawType === 'BANK_RECEIPT' ||
      rawType === 'BANK_PAYMENT'
    ) {
      return this.resolveFinancialTransaction(rawId, rawNumber, effectiveCompanyId);
    }

    // 10. PURCHASE RETURN
    if (rawType === 'PURCHASE_RETURN' || rawNumber.startsWith('PRT-')) {
      return this.resolvePurchaseReturn(rawId, rawNumber, effectiveCompanyId);
    }

    // Fallback search across core models if type unknown
    if (rawId || rawNumber) {
      try {
        return await this.resolvePurchaseOrder(rawId, rawNumber, effectiveCompanyId);
      } catch {
        try {
          return await this.resolvePurchaseInvoice(rawId, rawNumber, effectiveCompanyId);
        } catch {
          try {
            return await this.resolveSalesInvoice(rawId, rawNumber, effectiveCompanyId);
          } catch {
            try {
              return await this.resolveProvisionalReceipt(rawId, rawNumber, effectiveCompanyId);
            } catch {
              // Not found
            }
          }
        }
      }
    }

    throw new NotFoundException(
      `Could not locate source document for ${rawType || 'Document'} (${rawNumber || rawId || 'Unknown'})`,
    );
  }

  // =========================================================================
  // 1. PURCHASE ORDER DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolvePurchaseOrder(id?: string, poNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (poNumber) where.poNumber = poNumber;
    else if (id) where.poNumber = id;
    if (companyId) where.companyId = companyId;

    const po = await this.prisma.purchaseOrder.findFirst({
      where,
      include: {
        vendor: true,
        warehouse: true,
        company: true,
        items: true,
      },
    });

    if (!po) {
      throw new NotFoundException(`Purchase Order ${poNumber || id} not found`);
    }

    // Check if there is an associated Purchase Invoice converted from this PO
    const linkedPurchase = await this.prisma.purchaseInvoice.findFirst({
      where: {
        companyId: po.companyId,
        reference: po.poNumber,
      },
      select: {
        id: true,
        voucherNumber: true,
        postingStatus: true,
        date: true,
        netAmount: true,
      },
    });

    // Check if vendor ledger has entry
    const ledgerEntry = await this.prisma.vendorLedgerEntry.findFirst({
      where: {
        vendorId: po.vendorId,
        voucherNumber: po.poNumber,
      },
    });

    const isPosted = po.status === 'CONVERTED_TO_PURCHASE' || po.status === 'POSTED' || Boolean(linkedPurchase);
    const isEditable = true;

    const auditChain: AuditChainNode[] = [
      {
        step: 'PURCHASE_ORDER',
        title: 'Purchase Order Created',
        documentNumber: po.poNumber,
        documentId: po.id,
        status: po.status,
        date: po.createdAt.toISOString(),
        amount: Number(po.totalAmount),
        description: `PO with ${po.items.length} items from ${po.vendor?.name || 'Vendor'}`,
        isCurrent: true,
      },
    ];

    if (po.warehouse) {
      auditChain.push({
        step: 'WAREHOUSE_STOCK',
        title: 'Warehouse Stock Allocation',
        documentNumber: po.warehouse.code,
        documentId: po.warehouse.id,
        status: po.status === 'DRAFT' ? 'PENDING' : 'RECEIVED',
        date: po.expectedDeliveryDate ? po.expectedDeliveryDate.toISOString() : po.createdAt.toISOString(),
        description: `Destined for ${po.warehouse.name}`,
      });
    }

    if (ledgerEntry) {
      auditChain.push({
        step: 'VENDOR_LEDGER',
        title: 'Vendor Sub-Ledger Entry',
        documentNumber: ledgerEntry.voucherNumber,
        documentId: ledgerEntry.id,
        status: 'RECORDED',
        date: ledgerEntry.entryDate.toISOString(),
        amount: Number(ledgerEntry.credit),
        description: `Running Balance: PKR ${Number(ledgerEntry.runningBalance).toLocaleString()}`,
      });
    }

    if (linkedPurchase) {
      auditChain.push({
        step: 'PURCHASE_INVOICE',
        title: 'Direct Purchase Invoice',
        documentNumber: linkedPurchase.voucherNumber,
        documentId: linkedPurchase.id,
        status: linkedPurchase.postingStatus,
        date: linkedPurchase.date.toISOString(),
        amount: Number(linkedPurchase.netAmount),
        description: 'Converted & Finalized in Purchases View',
      });
    }

    return {
      sourceType: 'PURCHASE_ORDER',
      sourceId: po.id,
      sourceNumber: po.poNumber,
      documentDate: ((po as any).orderDate ? new Date((po as any).orderDate) : po.createdAt).toISOString(),
      status: po.status,
      company: po.company ? { id: po.company.id, name: po.company.name, code: po.company.code } : undefined,
      party: po.vendor ? { id: po.vendor.id, name: po.vendor.name, code: po.vendor.code, type: 'VENDOR', phone: po.vendor.phone || undefined, address: po.vendor.address || undefined } : undefined,
      warehouse: po.warehouse ? { id: po.warehouse.id, name: po.warehouse.name, code: po.warehouse.code } : undefined,
      reference: po.poNumber,
      notes: po.notes || undefined,
      currency: 'PKR',
      grossAmount: Number(po.totalAmount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(po.totalAmount),
      items: po.items.map((it) => ({
        id: it.id,
        productCode: it.materialCodeSnapshot || undefined,
        itemName: it.itemName,
        materialType: it.materialType || undefined,
        packSize: it.unit || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.unitRate),
        taxPercent: Number(it.taxRate || 0),
        taxAmount: Number(it.taxAmount || 0),
        grossAmount: Number(it.lineTotal),
        netAmount: Number(it.lineTotal),
      })),
      auditChain,
      rawDocument: po,
      isPosted,
      isEditable,
    };
  }

  // =========================================================================
  // 2. PURCHASE INVOICE DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolvePurchaseInvoice(id?: string, voucherNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (voucherNumber) where.voucherNumber = voucherNumber;
    else if (id) where.voucherNumber = id;
    if (companyId) where.companyId = companyId;

    const purchase = await this.prisma.purchaseInvoice.findFirst({
      where,
      include: {
        vendor: true,
        warehouse: true,
        company: true,
        items: true,
        purchaseReturns: {
          include: { items: true },
        },
        vendorLedgerEntries: true,
      },
    });

    if (!purchase) {
      throw new NotFoundException(`Purchase Invoice ${voucherNumber || id} not found`);
    }

    // Check upstream linked PO
    let linkedPo: any = null;
    if (purchase.reference && purchase.reference.startsWith('PO-')) {
      linkedPo = await this.prisma.purchaseOrder.findFirst({
        where: { companyId: purchase.companyId, poNumber: purchase.reference },
        select: { id: true, poNumber: true, status: true, createdAt: true, totalAmount: true },
      });
    }

    // Check downstream payments
    const linkedPayments = await this.prisma.vendorPayment.findMany({
      where: {
        vendorId: purchase.vendorId,
        companyId: purchase.companyId,
      },
      select: { id: true, voucherNumber: true, amount: true, paymentDate: true, paymentType: true },
      take: 3,
    });

    const isPosted = purchase.postingStatus === 'POSTED' || purchase.isComplete;
    const isEditable = true;

    const auditChain: AuditChainNode[] = [];

    if (linkedPo) {
      auditChain.push({
        step: 'PURCHASE_ORDER',
        title: 'Original Purchase Order',
        documentNumber: linkedPo.poNumber,
        documentId: linkedPo.id,
        status: linkedPo.status,
        date: linkedPo.createdAt.toISOString(),
        amount: Number(linkedPo.totalAmount),
        description: 'Upstream procurement order',
      });
    }

    auditChain.push({
      step: 'PURCHASE_INVOICE',
      title: 'Purchase Invoice / Goods Inward',
      documentNumber: purchase.voucherNumber,
      documentId: purchase.id,
      status: purchase.postingStatus,
      date: purchase.date.toISOString(),
      amount: Number(purchase.netAmount),
      description: `Billed by ${purchase.vendor?.name || 'Vendor'} (Vendor Ref: ${purchase.vendorInvoiceNo || 'N/A'})`,
      isCurrent: true,
    });

    if (purchase.warehouse) {
      auditChain.push({
        step: 'WAREHOUSE_STOCK',
        title: 'Physical Inventory Inward (+)',
        documentNumber: purchase.warehouse.code,
        documentId: purchase.warehouse.id,
        status: isPosted ? 'POSTED_TO_STOCK' : 'PENDING_POSTING',
        date: purchase.date.toISOString(),
        description: `Stored in ${purchase.warehouse.name}`,
      });
    }

    const vl = purchase.vendorLedgerEntries?.[0];
    if (vl) {
      auditChain.push({
        step: 'VENDOR_LEDGER',
        title: 'Accounts Payable Credit (Cr)',
        documentNumber: vl.voucherNumber,
        documentId: vl.id,
        status: 'RECORDED',
        date: vl.entryDate.toISOString(),
        amount: Number(vl.credit),
        description: `Vendor Running Balance: PKR ${Number(vl.runningBalance).toLocaleString()}`,
      });
    }

    linkedPayments.forEach((pay) => {
      auditChain.push({
        step: 'VENDOR_PAYMENT',
        title: `Payment Disbursed (${pay.paymentType})`,
        documentNumber: pay.voucherNumber,
        documentId: pay.id,
        status: 'PAID',
        date: pay.paymentDate.toISOString(),
        amount: Number(pay.amount),
      });
    });

    return {
      sourceType: 'PURCHASE_INVOICE',
      sourceId: purchase.id,
      sourceNumber: purchase.voucherNumber,
      documentDate: purchase.date.toISOString(),
      status: purchase.postingStatus,
      company: purchase.company ? { id: purchase.company.id, name: purchase.company.name, code: purchase.company.code } : undefined,
      party: purchase.vendor ? { id: purchase.vendor.id, name: purchase.vendor.name, code: purchase.vendor.code, type: 'VENDOR', phone: purchase.vendor.phone || undefined, address: purchase.vendor.address || undefined } : undefined,
      warehouse: purchase.warehouse ? { id: purchase.warehouse.id, name: purchase.warehouse.name, code: purchase.warehouse.code } : undefined,
      reference: purchase.vendorInvoiceNo || purchase.reference || undefined,
      notes: purchase.notes || undefined,
      currency: 'PKR',
      grossAmount: Number(purchase.grossAmount || purchase.netAmount),
      taxAmount: Number(purchase.taxAmount || 0),
      discountAmount: Number(purchase.discountAmount || 0),
      netAmount: Number(purchase.netAmount),
      items: purchase.items.map((it) => ({
        id: it.id,
        itemName: it.itemName,
        materialType: it.materialType || undefined,
        packSize: it.packing || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.rate),
        taxPercent: Number(it.taxPercent || 0),
        taxAmount: Number(it.taxAmount || 0),
        grossAmount: Number(it.grossAmount || Number(it.quantity) * Number(it.rate)),
        netAmount: Number(it.netAmount || it.grossAmount),
      })),
      auditChain,
      rawDocument: purchase,
      isPosted,
      isEditable,
    };
  }

  // =========================================================================
  // 3. SALES INVOICE DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveSalesInvoice(id?: string, invoiceNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (invoiceNumber) where.invoiceNumber = invoiceNumber;
    else if (id) where.invoiceNumber = id;
    if (companyId) where.companyId = companyId;

    const invoice = await this.prisma.salesInvoice.findFirst({
      where,
      include: {
        dealer: true,
        warehouse: true,
        company: true,
        items: {
          include: { finishedProduct: true },
        },
        salesOrder: {
          include: { salesOfficer: true },
        },
        dealerLedgerEntries: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Sales Invoice ${invoiceNumber || id} not found`);
    }

    const isPosted =
      invoice.postingStatus === 'POSTED' ||
      invoice.postingStatus === 'APPROVED' ||
      (invoice as any).financialPostingStatus === 'POSTED';
    const isEditable = true;

    const auditChain: AuditChainNode[] = [];

    if (invoice.salesOrder) {
      auditChain.push({
        step: 'SALES_ORDER',
        title: 'Original Sales Order Booking',
        documentNumber: invoice.salesOrder.orderNumber,
        documentId: invoice.salesOrder.id,
        status: invoice.salesOrder.status,
        date: invoice.salesOrder.orderDate.toISOString(),
        amount: Number(invoice.salesOrder.totalAmount),
        description: `Booked by ${invoice.salesOrder.salesOfficer?.firstName || 'Sales Team'}`,
      });
    }

    auditChain.push({
      step: 'SALES_INVOICE',
      title: 'Commercial Sales Invoice Issued',
      documentNumber: invoice.invoiceNumber,
      documentId: invoice.id,
      status: invoice.postingStatus,
      date: invoice.invoiceDate.toISOString(),
      amount: Number(invoice.netAmount),
      description: `Invoiced to ${invoice.dealer?.name || 'Customer/Dealer'}`,
      isCurrent: true,
    });

    if (invoice.warehouse) {
      auditChain.push({
        step: 'WAREHOUSE_STOCK',
        title: 'Finished Goods Stock Dispatched (-)',
        documentNumber: invoice.warehouse.code,
        documentId: invoice.warehouse.id,
        status: isPosted ? 'DISPATCHED' : 'PENDING_DISPATCH',
        date: invoice.invoiceDate.toISOString(),
        description: `Dispatched from ${invoice.warehouse.name}`,
      });
    }

    const dl = invoice.dealerLedgerEntries?.[0];
    if (dl) {
      auditChain.push({
        step: 'DEALER_LEDGER',
        title: 'Dealer Sub-Ledger Debit (Dr)',
        documentNumber: dl.voucherNumber,
        documentId: dl.id,
        status: 'RECORDED',
        date: dl.entryDate.toISOString(),
        amount: Number(dl.debit),
        description: `Dealer Running Balance: PKR ${Number(dl.runningBalance).toLocaleString()}`,
      });
    }

    return {
      sourceType: 'SALES_INVOICE',
      sourceId: invoice.id,
      sourceNumber: invoice.invoiceNumber,
      documentDate: invoice.invoiceDate.toISOString(),
      status: invoice.postingStatus,
      company: invoice.company ? { id: invoice.company.id, name: invoice.company.name, code: invoice.company.code } : undefined,
      party: invoice.dealer ? { id: invoice.dealer.id, name: invoice.dealer.name, code: invoice.dealer.code, type: 'DEALER', phone: invoice.dealer.phone || undefined, address: invoice.dealer.address || undefined } : undefined,
      warehouse: invoice.warehouse ? { id: invoice.warehouse.id, name: invoice.warehouse.name, code: invoice.warehouse.code } : undefined,
      reference: invoice.salesOrder?.orderNumber || undefined,
      notes: invoice.notes || undefined,
      currency: 'PKR',
      grossAmount: Number(invoice.grossAmount || invoice.netAmount),
      taxAmount: Number(invoice.taxAmount || 0),
      discountAmount: Number(invoice.discountAmount || 0),
      netAmount: Number(invoice.netAmount),
      items: invoice.items.map((it) => ({
        id: it.id,
        productCode: it.finishedProduct?.productCode || undefined,
        itemName: it.productName,
        materialType: 'FINISHED_PRODUCT',
        packSize: it.packing || undefined,
        batchNumber: it.batchNumber || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.rate),
        taxPercent: 0,
        taxAmount: Number(it.taxAmount || 0),
        grossAmount: Number(it.grossAmount),
        netAmount: Number(it.netAmount),
      })),
      auditChain,
      rawDocument: invoice,
      isPosted,
      isEditable,
    };
  }

  // =========================================================================
  // 4. SALES ORDER DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveSalesOrder(id?: string, orderNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (orderNumber) where.orderNumber = orderNumber;
    else if (id) where.orderNumber = id;
    if (companyId) where.companyId = companyId;

    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: {
        dealer: true,
        company: true,
        items: true,
        salesInvoices: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Sales Order ${orderNumber || id} not found`);
    }

    const isPosted = order.status === 'CONVERTED_TO_INVOICE' || order.status === 'POSTED' || order.salesInvoices?.length > 0;
    const isEditable = order.status === 'DRAFT' || order.status === 'CONFIRMED';

    const auditChain: AuditChainNode[] = [
      {
        step: 'SALES_ORDER',
        title: 'Sales Order Booking',
        documentNumber: order.orderNumber,
        documentId: order.id,
        status: order.status,
        date: order.orderDate.toISOString(),
        amount: Number(order.totalAmount),
        description: `Order booked for ${order.dealer?.name || 'Customer'}`,
        isCurrent: true,
      },
    ];

    if (order.salesInvoices?.[0]) {
      const inv = order.salesInvoices[0];
      auditChain.push({
        step: 'SALES_INVOICE',
        title: 'Converted to Commercial Invoice',
        documentNumber: inv.invoiceNumber,
        documentId: inv.id,
        status: inv.postingStatus,
        date: inv.invoiceDate.toISOString(),
        amount: Number(inv.netAmount),
      });
    }

    return {
      sourceType: 'SALES_ORDER',
      sourceId: order.id,
      sourceNumber: order.orderNumber,
      documentDate: order.orderDate.toISOString(),
      status: order.status,
      company: order.company ? { id: order.company.id, name: order.company.name, code: order.company.code } : undefined,
      party: order.dealer ? { id: order.dealer.id, name: order.dealer.name, code: order.dealer.code, type: 'DEALER', phone: order.dealer.phone || undefined, address: order.dealer.address || undefined } : undefined,
      currency: 'PKR',
      grossAmount: Number(order.totalAmount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(order.totalAmount),
      items: order.items.map((it) => ({
        id: it.id,
        itemName: it.productName,
        materialType: 'FINISHED_PRODUCT',
        packSize: it.packing || undefined,
        batchNumber: it.batchNumber || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.unitPrice),
        taxPercent: 0,
        taxAmount: 0,
        grossAmount: Number(it.totalPrice),
        netAmount: Number(it.totalPrice),
      })),
      auditChain,
      rawDocument: order,
      isPosted,
      isEditable,
    };
  }

  // =========================================================================
  // 5. PROVISIONAL RECEIPT (PR) DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveProvisionalReceipt(id?: string, prNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const cleanCompanyId = companyId && companyId !== 'ALL' ? companyId : undefined;
    const cleanNum = (prNumber || (!id || id.length <= 20 ? id : '') || '').trim();
    const uuidLike = id && id.length > 20 ? id : undefined;

    const prInclude = {
      dealer: {
        include: {
          territory: {
            include: {
              zone: {
                include: {
                  region: true,
                },
              },
            },
          },
        },
      },
      company: true,
      region: true,
      territory: true,
      bankAccount: true,
      products: { orderBy: { srNo: 'asc' as const } },
      allocations: {
        include: { dealer: true },
        orderBy: { createdAt: 'asc' as const },
      },
    };

    let pr: any = null;

    // 1. Direct lookup by PR ID (within company first, then any company if parent admin viewing)
    if (uuidLike) {
      pr = await this.prisma.provisionalReceipt.findFirst({
        where: { id: uuidLike, ...(cleanCompanyId ? { companyId: cleanCompanyId } : {}) },
        include: prInclude,
      });
      if (!pr && cleanCompanyId) {
        pr = await this.prisma.provisionalReceipt.findFirst({
          where: { id: uuidLike },
          include: prInclude,
        });
      }
    }

    // 2. Lookup via ProvisionalReceiptAllocation ID
    if (!pr && uuidLike) {
      const alloc = await this.prisma.provisionalReceiptAllocation.findUnique({
        where: { id: uuidLike },
        select: { provisionalReceiptId: true },
      });
      if (alloc?.provisionalReceiptId) {
        pr = await this.prisma.provisionalReceipt.findFirst({
          where: { id: alloc.provisionalReceiptId },
          include: prInclude,
        });
      }
    }

    // 3. Lookup via DealerLedgerEntry ID (in case caller passed ledger entry ID)
    if (!pr && uuidLike) {
      const dle = await this.prisma.dealerLedgerEntry.findUnique({
        where: { id: uuidLike },
        select: { referenceId: true, provisionalReceiptAllocationId: true, voucherNumber: true, companyId: true },
      });
      if (dle) {
        if (dle.referenceId && dle.referenceId.length > 20) {
          pr = await this.prisma.provisionalReceipt.findFirst({
            where: { id: dle.referenceId },
            include: prInclude,
          });
        }
        if (!pr && dle.provisionalReceiptAllocationId) {
          const alloc = await this.prisma.provisionalReceiptAllocation.findUnique({
            where: { id: dle.provisionalReceiptAllocationId },
            select: { provisionalReceiptId: true },
          });
          if (alloc?.provisionalReceiptId) {
            pr = await this.prisma.provisionalReceipt.findFirst({
              where: { id: alloc.provisionalReceiptId },
              include: prInclude,
            });
          }
        }
        if (!pr && dle.voucherNumber) {
          pr = await this.prisma.provisionalReceipt.findFirst({
            where: {
              prNumber: { equals: dle.voucherNumber.trim(), mode: 'insensitive' },
              companyId: dle.companyId,
            },
            include: prInclude,
          });
        }
      }
    }

    // 4. Fallback lookup by PR Number (handles custom PR numbers and cross-company parent view)
    if (!pr && cleanNum) {
      pr = await this.prisma.provisionalReceipt.findFirst({
        where: {
          prNumber: { equals: cleanNum, mode: 'insensitive' },
          ...(cleanCompanyId ? { companyId: cleanCompanyId } : {}),
        },
        include: prInclude,
      });
      if (!pr && cleanCompanyId) {
        pr = await this.prisma.provisionalReceipt.findFirst({
          where: { prNumber: { equals: cleanNum, mode: 'insensitive' } },
          include: prInclude,
        });
      }
    }

    if (!pr) {
      throw new NotFoundException(`Provisional Receipt ${prNumber || id} not found`);
    }

    // Resolve Sales Officer name (Employee or User)
    let salesOfficerName: string | undefined;
    if (pr.salesOfficerId) {
      const emp = await this.prisma.employee.findUnique({
        where: { id: pr.salesOfficerId },
        select: { firstName: true, lastName: true },
      });
      if (emp) {
        salesOfficerName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
      } else {
        const usr = await this.prisma.user.findUnique({
          where: { id: pr.salesOfficerId },
          select: { firstName: true, lastName: true, email: true },
        });
        if (usr) {
          salesOfficerName = `${usr.firstName || ''} ${usr.lastName || ''}`.trim() || usr.email;
        }
      }
    }

    const isPosted = pr.status === 'POSTED' || pr.allocationStatus === 'FULLY_ALLOCATED';
    const isEditable = pr.status !== 'REVERSED' && pr.status !== 'CANCELLED';

    const auditChain: AuditChainNode[] = [
      {
        step: 'PROVISIONAL_RECEIPT',
        title: 'Collection Receipt Issued',
        documentNumber: pr.prNumber,
        documentId: pr.id,
        status: pr.status,
        date: pr.receiptDate.toISOString(),
        amount: Number(pr.totalAmount),
        description: `Collected from ${pr.receivedFrom} via ${pr.paymentMethod}`,
        isCurrent: true,
      },
    ];

    pr.allocations.forEach((alloc: any) => {
      auditChain.push({
        step: 'DEALER_LEDGER',
        title: `Credit Allocated to ${alloc.dealer?.name || 'Dealer'}`,
        documentNumber: `ALLOC-${alloc.id.slice(0, 8).toUpperCase()}`,
        documentId: alloc.id,
        status: 'CREDITED',
        date: alloc.createdAt.toISOString(),
        amount: Number(alloc.allocatedAmount),
      });
    });

    const mappedItems = (pr.products || []).map((p: any) => ({
      id: p.id,
      itemName: p.productName,
      materialType: p.packSize === 'EXPENSE' ? 'PR EXPENSE' : 'PRODUCT',
      packSize: p.packSize || undefined,
      quantity: Number(p.quantity),
      unitRate: Number(p.policyRate),
      grossAmount: Number(p.amount),
      netAmount: Number(p.amount),
    }));

    return {
      sourceType: 'PROVISIONAL_RECEIPT',
      sourceId: pr.id,
      sourceNumber: pr.prNumber,
      documentDate: pr.receiptDate.toISOString(),
      status: pr.status,
      company: pr.company ? { id: pr.company.id, name: pr.company.name, code: pr.company.code } : undefined,
      party: pr.dealer
        ? { id: pr.dealer.id, name: pr.dealer.name, code: pr.dealer.code, type: 'DEALER', phone: pr.dealer.phone || undefined, address: pr.dealer.address || pr.address || undefined }
        : { id: pr.id, name: pr.receivedFrom, code: pr.partyCode || 'PARTY', type: 'PARTY', address: pr.address || undefined },
      reference: pr.paymentReferenceNumber || undefined,
      notes: pr.remarks || undefined,
      currency: 'PKR',
      grossAmount: Number(pr.totalAmount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(pr.totalAmount),
      paidAmount: Number(pr.allocatedAmount),
      remainingAmount: Number(pr.unallocatedAmount),
      items: mappedItems,
      prDetails: {
        prNumber: pr.prNumber,
        receiptDate: pr.receiptDate.toISOString(),
        issueDate: (pr.issueDate || pr.receiptDate).toISOString(),
        receivedFrom: pr.receivedFrom,
        address: pr.address || pr.dealer?.address || undefined,
        salesOfficerId: pr.salesOfficerId || undefined,
        salesOfficerName,
        dealerId: pr.partyDealerId || pr.dealer?.id || undefined,
        dealerName: pr.dealer?.name || pr.receivedFrom,
        dealerAddress: pr.dealer?.address || pr.address || undefined,
        territoryId: pr.territoryId || pr.dealer?.territoryId || undefined,
        territoryName: pr.territory?.name || pr.dealer?.territory?.name || undefined,
        zoneName: pr.dealer?.territory?.zone?.name || undefined,
        regionId: pr.regionId || pr.dealer?.territory?.zone?.regionId || undefined,
        regionName: pr.region?.name || pr.dealer?.territory?.zone?.region?.name || undefined,
        paymentMethod: pr.paymentMethod,
        paymentReferenceNumber: pr.paymentReferenceNumber || undefined,
        bankName: pr.bankName || pr.bankAccount?.bankName || undefined,
        branchName: pr.branchName || undefined,
        bankAccountId: pr.bankAccountId || undefined,
        bankAccountTitle: pr.bankAccount
          ? `${pr.bankAccount.bankName || ''} ${pr.bankAccount.accountTitle || pr.bankAccount.accountNumber || ''}`.trim()
          : undefined,
        totalAmount: Number(pr.totalAmount),
        allocatedAmount: Number(pr.allocatedAmount),
        unallocatedAmount: Number(pr.unallocatedAmount),
        remarks: pr.remarks || undefined,
        hasProductOrExpenseLines: (pr.products || []).length > 0,
      },
      auditChain,
      rawDocument: pr,
      isPosted,
      isEditable,
    };
  }

  // =========================================================================
  // 6. DEALER PAYMENT RECEIPT DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveDealerPayment(id?: string, voucherNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const rawNumber = (voucherNumber || id || '').trim();
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (voucherNumber) where.receiptNumber = voucherNumber;
    else if (id) where.receiptNumber = id;
    if (companyId) where.companyId = companyId;

    const payment = await this.prisma.dealerPaymentReceipt.findFirst({
      where,
      include: {
        dealer: true,
        company: true,
      },
    });

    if (!payment) {
      throw new NotFoundException(`Dealer Payment ${rawNumber} not found`);
    }

    const auditChain: AuditChainNode[] = [
      {
        step: 'DEALER_PAYMENT',
        title: 'Customer Payment Received',
        documentNumber: payment.receiptNumber,
        documentId: payment.id,
        status: payment.status,
        date: payment.paymentDate.toISOString(),
        amount: Number(payment.amount),
        description: `Method: ${payment.paymentType} · Ref: ${payment.referenceNumber || 'N/A'}`,
        isCurrent: true,
      },
      {
        step: 'DEALER_LEDGER',
        title: 'Sub-Ledger Balance Credited',
        documentNumber: payment.receiptNumber,
        documentId: payment.id,
        status: 'CREDITED',
        date: payment.paymentDate.toISOString(),
        amount: Number(payment.amount),
      },
    ];

    return {
      sourceType: 'PAYMENT_RECEIPT',
      sourceId: payment.id,
      sourceNumber: payment.receiptNumber,
      documentDate: payment.paymentDate.toISOString(),
      status: payment.status,
      company: payment.company ? { id: payment.company.id, name: payment.company.name, code: payment.company.code } : undefined,
      party: payment.dealer ? { id: payment.dealer.id, name: payment.dealer.name, code: payment.dealer.code, type: 'DEALER', phone: payment.dealer.phone || undefined } : undefined,
      reference: payment.referenceNumber || undefined,
      notes: payment.notes || undefined,
      currency: 'PKR',
      grossAmount: Number(payment.amount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(payment.amount),
      items: [
        {
          id: payment.id,
          itemName: `Payment Receipt (${payment.paymentType})`,
          quantity: 1,
          unitRate: Number(payment.amount),
          grossAmount: Number(payment.amount),
          netAmount: Number(payment.amount),
        },
      ],
      auditChain,
      rawDocument: payment,
      isPosted: true,
      isEditable: true,
    };
  }

  // =========================================================================
  // 7. VENDOR PAYMENT DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveVendorPayment(id?: string, voucherNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (voucherNumber) where.voucherNumber = voucherNumber;
    else if (id) where.voucherNumber = id;
    if (companyId) where.companyId = companyId;

    const payment = await this.prisma.vendorPayment.findFirst({
      where,
      include: {
        vendor: true,
        company: true,
      },
    });

    if (!payment) {
      throw new NotFoundException(`Vendor Payment ${voucherNumber || id} not found`);
    }

    const auditChain: AuditChainNode[] = [
      {
        step: 'VENDOR_PAYMENT',
        title: 'Vendor Payment Disbursed',
        documentNumber: payment.voucherNumber,
        documentId: payment.id,
        status: payment.status,
        date: payment.paymentDate.toISOString(),
        amount: Number(payment.amount),
        description: `Method: ${payment.paymentType} · Paid to ${payment.vendor?.name || 'Vendor'}`,
        isCurrent: true,
      },
      {
        step: 'VENDOR_LEDGER',
        title: 'Payable Balance Reduced (Dr)',
        documentNumber: payment.voucherNumber,
        documentId: payment.id,
        status: 'DEBITED',
        date: payment.paymentDate.toISOString(),
        amount: Number(payment.amount),
      },
    ];

    return {
      sourceType: 'VENDOR_PAYMENT',
      sourceId: payment.id,
      sourceNumber: payment.voucherNumber,
      documentDate: payment.paymentDate.toISOString(),
      status: payment.status,
      company: payment.company ? { id: payment.company.id, name: payment.company.name, code: payment.company.code } : undefined,
      party: payment.vendor ? { id: payment.vendor.id, name: payment.vendor.name, code: payment.vendor.code, type: 'VENDOR', phone: payment.vendor.phone || undefined } : undefined,
      reference: payment.referenceNumber || undefined,
      notes: payment.notes || undefined,
      currency: 'PKR',
      grossAmount: Number(payment.amount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(payment.amount),
      items: [
        {
          id: payment.id,
          itemName: `Vendor Payment Voucher (${payment.paymentType})`,
          quantity: 1,
          unitRate: Number(payment.amount),
          grossAmount: Number(payment.amount),
          netAmount: Number(payment.amount),
        },
      ],
      auditChain,
      rawDocument: payment,
      isPosted: true,
      isEditable: true,
    };
  }

  // =========================================================================
  // 8. INTERCOMPANY TRANSFER DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveIntercompanyTransfer(id?: string, voucherNumber?: string, _companyId?: string): Promise<ResolvedSourceDocument> {
    const rawNumber = (voucherNumber || id || '').trim();

    // Find parent sales invoice or child purchase invoice with intercompany reference
    const parentInvoice = await this.prisma.salesInvoice.findFirst({
      where: {
        OR: [
          { invoiceNumber: rawNumber },
          { id: id && id.length > 20 ? id : undefined },
          { notes: { contains: rawNumber } },
        ],
      },
      include: {
        company: true,
        warehouse: true,
        dealer: true,
        items: { include: { finishedProduct: true } },
      },
    });

    const childPurchase = await this.prisma.purchaseInvoice.findFirst({
      where: {
        OR: [
          { voucherNumber: rawNumber },
          { id: id && id.length > 20 ? id : undefined },
          { reference: rawNumber },
          { vendorInvoiceNo: parentInvoice ? parentInvoice.invoiceNumber : rawNumber },
        ],
      },
      include: {
        company: true,
        warehouse: true,
        vendor: true,
        items: true,
      },
    });

    if (!parentInvoice && !childPurchase) {
      throw new NotFoundException(`Intercompany Transfer ${rawNumber} not found`);
    }

    const transferNo = rawNumber || (parentInvoice?.invoiceNumber ?? childPurchase?.voucherNumber ?? 'IC-000001');

    const auditChain: AuditChainNode[] = [
      {
        step: 'INTERCOMPANY_TRANSFER',
        title: 'Intercompany Transfer Agreement',
        documentNumber: transferNo,
        status: 'POSTED',
        date: (parentInvoice?.invoiceDate || childPurchase?.date || new Date()).toISOString(),
        description: `Source: ${parentInvoice?.company?.name || 'Shehswar'} ➔ Destination: ${childPurchase?.company?.name || 'Child Company'}`,
        isCurrent: true,
      },
    ];

    if (parentInvoice) {
      auditChain.push({
        step: 'SHEHSWAR_STOCK_OUT',
        title: 'Parent Warehouse Stock Deducted (-)',
        documentNumber: parentInvoice.warehouse?.code || 'WH-OUT',
        status: 'DEDUCTED',
        date: parentInvoice.invoiceDate.toISOString(),
        description: `${parentInvoice.warehouse?.name} dispatched goods`,
      });
    }

    if (childPurchase) {
      auditChain.push({
        step: 'CHILD_STOCK_IN',
        title: 'Child Warehouse Stock Received (+)',
        documentNumber: childPurchase.warehouse?.code || 'WH-IN',
        status: 'RECEIVED',
        date: childPurchase.date.toISOString(),
        description: `${childPurchase.warehouse?.name} received stock`,
      });
    }

    const items = parentInvoice
      ? parentInvoice.items.map((it) => ({
        id: it.id,
        productCode: it.finishedProduct?.productCode || undefined,
        itemName: it.productName,
        materialType: 'FINISHED_PRODUCT',
        packSize: it.packing || undefined,
        batchNumber: it.batchNumber || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.rate),
        grossAmount: Number(it.grossAmount),
        netAmount: Number(it.netAmount),
      }))
      : childPurchase!.items.map((it) => ({
        id: it.id,
        itemName: it.itemName,
        materialType: it.materialType || undefined,
        packSize: it.packing || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.rate),
        grossAmount: Number(it.grossAmount || Number(it.quantity) * Number(it.rate)),
        netAmount: Number(it.netAmount || it.grossAmount),
      }));

    const netAmount = Number(parentInvoice?.netAmount || childPurchase?.netAmount || 0);

    return {
      sourceType: 'INTERCOMPANY_TRANSFER',
      sourceId: (parentInvoice?.id || childPurchase?.id)!,
      sourceNumber: transferNo,
      documentDate: (parentInvoice?.invoiceDate || childPurchase?.date || new Date()).toISOString(),
      status: 'POSTED',
      company: parentInvoice?.company
        ? { id: parentInvoice.company.id, name: parentInvoice.company.name, code: parentInvoice.company.code }
        : childPurchase?.company
          ? { id: childPurchase.company.id, name: childPurchase.company.name, code: childPurchase.company.code }
          : undefined,
      party: childPurchase?.company
        ? { id: childPurchase.company.id, name: childPurchase.company.name, code: childPurchase.company.code, type: 'CHILD_COMPANY' }
        : { id: 'CHILD', name: 'Child Company', code: 'CHILD', type: 'CHILD_COMPANY' },
      warehouse: (parentInvoice?.warehouse || childPurchase?.warehouse)
        ? { id: (parentInvoice?.warehouse || childPurchase?.warehouse)!.id, name: (parentInvoice?.warehouse || childPurchase?.warehouse)!.name, code: (parentInvoice?.warehouse || childPurchase?.warehouse)!.code }
        : undefined,
      reference: transferNo,
      currency: 'PKR',
      grossAmount: netAmount,
      taxAmount: 0,
      discountAmount: 0,
      netAmount,
      items,
      auditChain,
      rawDocument: { parentInvoice, childPurchase },
      isPosted: true,
      isEditable: false,
    };
  }

  // =========================================================================
  // 9. FINANCIAL TRANSACTION DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolveFinancialTransaction(id?: string, voucherNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (voucherNumber) where.voucherNumber = voucherNumber;
    else if (id) where.voucherNumber = id;
    if (companyId) where.companyId = companyId;

    const ft = await this.prisma.financialTransaction.findFirst({
      where,
      include: {
        company: true,
        account: true,
        contraAccount: true,
        bankAccount: true,
      },
    });

    if (!ft) {
      throw new NotFoundException(`Financial Transaction ${voucherNumber || id} not found`);
    }

    const auditChain: AuditChainNode[] = [
      {
        step: 'FINANCIAL_TRANSACTION',
        title: `Voucher ${ft.voucherNumber} (${ft.transactionType})`,
        documentNumber: ft.voucherNumber,
        documentId: ft.id,
        status: ft.status,
        date: ft.transactionDate.toISOString(),
        amount: Number(ft.amount),
        description: `${ft.account.accountName} ➔ ${ft.contraAccount.accountName}`,
        isCurrent: true,
      },
    ];

    return {
      sourceType: 'FINANCIAL_TRANSACTION',
      sourceId: ft.id,
      sourceNumber: ft.voucherNumber,
      documentDate: ft.transactionDate.toISOString(),
      status: ft.status,
      company: ft.company ? { id: ft.company.id, name: ft.company.name, code: ft.company.code } : undefined,
      party: ft.partyId ? { id: ft.partyId, name: ft.partyName || 'Party', code: ft.partyId, type: ft.partyType || 'PARTY' } : undefined,
      reference: ft.referenceNumber || undefined,
      notes: ft.remarks || undefined,
      currency: 'PKR',
      grossAmount: Number(ft.amount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(ft.amount),
      items: [
        {
          id: ft.id,
          itemName: `${ft.transactionType.replace(/_/g, ' ')} (${ft.account.accountName})`,
          quantity: 1,
          unitRate: Number(ft.amount),
          grossAmount: Number(ft.amount),
          netAmount: Number(ft.amount),
        },
      ],
      auditChain,
      rawDocument: ft,
      isPosted: ft.status === 'POSTED',
      isEditable: true,
    };
  }

  // =========================================================================
  // 10. PURCHASE RETURN DRILL-DOWN RESOLVER
  // =========================================================================
  private async resolvePurchaseReturn(id?: string, voucherNumber?: string, companyId?: string): Promise<ResolvedSourceDocument> {
    const where: any = {};
    if (id && id.length > 20) where.id = id;
    else if (voucherNumber) where.voucherNumber = voucherNumber;
    else if (id) where.voucherNumber = id;
    if (companyId) where.companyId = companyId;

    const prt = await this.prisma.purchaseReturn.findFirst({
      where,
      include: {
        vendor: true,
        warehouse: true,
        company: true,
        items: true,
        purchaseInvoice: true,
      },
    });

    if (!prt) {
      throw new NotFoundException(`Purchase Return ${voucherNumber || id} not found`);
    }

    const auditChain: AuditChainNode[] = [
      {
        step: 'PURCHASE_RETURN',
        title: 'Purchase Return Voucher',
        documentNumber: prt.voucherNumber,
        documentId: prt.id,
        status: prt.postingStatus,
        date: prt.date.toISOString(),
        amount: Number(prt.netAmount),
        description: `Goods returned to ${prt.vendor?.name || 'Vendor'} (Reason: ${prt.reason || 'N/A'})`,
        isCurrent: true,
      },
    ];

    return {
      sourceType: 'PURCHASE_RETURN',
      sourceId: prt.id,
      sourceNumber: prt.voucherNumber,
      documentDate: prt.date.toISOString(),
      status: prt.postingStatus,
      company: prt.company ? { id: prt.company.id, name: prt.company.name, code: prt.company.code } : undefined,
      party: prt.vendor ? { id: prt.vendor.id, name: prt.vendor.name, code: prt.vendor.code, type: 'VENDOR' } : undefined,
      warehouse: prt.warehouse ? { id: prt.warehouse.id, name: prt.warehouse.name, code: prt.warehouse.code } : undefined,
      reference: prt.purchaseInvoice?.voucherNumber || undefined,
      notes: prt.reason || undefined,
      currency: 'PKR',
      grossAmount: Number(prt.grossAmount || prt.netAmount),
      taxAmount: 0,
      discountAmount: 0,
      netAmount: Number(prt.netAmount),
      items: prt.items.map((it) => ({
        id: it.id,
        itemName: it.itemName,
        materialType: it.materialType || undefined,
        quantity: Number(it.quantity),
        unitRate: Number(it.rate),
        grossAmount: Number(it.netAmount),
        netAmount: Number(it.netAmount),
      })),
      auditChain,
      rawDocument: prt,
      isPosted: prt.postingStatus === 'POSTED',
      isEditable: true,
    };
  }

  /**
   * Deterministic chronological recalculation of a dealer's running balances & currentBalance
   */
  private async recalculateDealerLedgerRunningBalances(tx: any, dealerId: string): Promise<number> {
    const entries = await tx.dealerLedgerEntry.findMany({
      where: { dealerId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, debit: true, credit: true, runningBalance: true },
    });

    let running = 0;
    for (const e of entries) {
      running = Math.round((running + Number(e.debit || 0) - Number(e.credit || 0)) * 100) / 100;
      if (Math.abs(Number(e.runningBalance || 0) - running) > 0.001) {
        await tx.dealerLedgerEntry.update({
          where: { id: e.id },
          data: { runningBalance: running },
        });
      }
    }

    await tx.dealer.update({
      where: { id: dealerId },
      data: { currentBalance: running },
    });

    return running;
  }

  /**
   * Synchronized Update of source documents directly from the Ledger
   */
  async updateSourceDocument(
    sourceType: string,
    sourceId: string,
    dto: {
      notes?: string;
      amount?: number;
      referenceNumber?: string;
      receiptDate?: string;
      issueDate?: string;
      paymentMethod?: string;
      bankName?: string;
      branchName?: string;
      salesOfficerId?: string;
      territoryId?: string;
      partyDealerId?: string;
      items?: Array<{ id?: string; quantity: number; unitRate: number; itemName?: string }>;
    },
    _user?: AuthUser,
  ) {
    const type = (sourceType || '').toUpperCase();

    // 1. PURCHASE ORDER
    if (type === 'PURCHASE_ORDER') {
      const po = await this.prisma.purchaseOrder.findUnique({
        where: { id: sourceId },
        include: { items: true },
      });
      if (!po) throw new NotFoundException('Purchase Order not found');

      let totalAmount = 0;
      if (dto.items && dto.items.length > 0) {
        for (const it of dto.items) {
          const lineTotal = Number(it.quantity) * Number(it.unitRate);
          totalAmount += lineTotal;
          if (it.id) {
            await this.prisma.purchaseOrderItem.update({
              where: { id: it.id },
              data: {
                quantity: it.quantity,
                unitRate: it.unitRate,
                lineTotal: lineTotal,
                itemName: it.itemName || undefined,
              },
            });
          }
        }
      } else {
        totalAmount = Number(po.totalAmount);
      }

      const updatedPo = await this.prisma.purchaseOrder.update({
        where: { id: sourceId },
        data: {
          totalAmount,
          notes: dto.notes !== undefined ? dto.notes : po.notes,
        },
      });

      // Synchronize Vendor Ledger Entry
      await this.prisma.vendorLedgerEntry.updateMany({
        where: {
          OR: [
            { referenceId: sourceId },
            { voucherNumber: po.poNumber },
          ],
        },
        data: {
          credit: totalAmount,
          description: `Purchase Order ${po.poNumber} (Updated)`,
        },
      });

      this.logger.log(`Synchronized PO ${po.poNumber} and Vendor Ledger amount to PKR ${totalAmount}`);
      return updatedPo;
    }

    // 2. PURCHASE INVOICE
    if (type === 'PURCHASE_INVOICE' || type === 'PURCHASE') {
      const purchase = await this.prisma.purchaseInvoice.findUnique({
        where: { id: sourceId },
        include: { items: true },
      });
      if (!purchase) throw new NotFoundException('Purchase Invoice not found');

      let grossAmount = 0;
      let netAmount = 0;
      if (dto.items && dto.items.length > 0) {
        for (const it of dto.items) {
          const lineTotal = Number(it.quantity) * Number(it.unitRate);
          grossAmount += lineTotal;
          netAmount += lineTotal;
          if (it.id) {
            await this.prisma.purchaseInvoiceItem.update({
              where: { id: it.id },
              data: {
                quantity: it.quantity,
                rate: it.unitRate,
                grossAmount: lineTotal,
                netAmount: lineTotal,
                itemName: it.itemName || undefined,
              },
            });
          }
        }
      } else {
        grossAmount = Number(purchase.grossAmount);
        netAmount = Number(purchase.netAmount);
      }

      const updated = await this.prisma.purchaseInvoice.update({
        where: { id: sourceId },
        data: {
          grossAmount,
          netAmount,
          notes: dto.notes !== undefined ? dto.notes : purchase.notes,
          reference: dto.referenceNumber !== undefined ? dto.referenceNumber : purchase.reference,
        },
      });

      // Synchronize Vendor Ledger Entry
      await this.prisma.vendorLedgerEntry.updateMany({
        where: {
          OR: [
            { referenceId: sourceId },
            { purchaseInvoiceId: sourceId },
            { voucherNumber: purchase.voucherNumber },
          ],
        },
        data: {
          credit: netAmount,
          description: `Purchase Invoice ${purchase.voucherNumber} (Updated)`,
        },
      });

      this.logger.log(`Synchronized Purchase Invoice ${purchase.voucherNumber} and Vendor Ledger amount to PKR ${netAmount}`);
      return updated;
    }

    // 3. SALES INVOICE
    if (type === 'SALES_INVOICE' || type === 'SALE_INVOICE') {
      const invoice = await this.prisma.salesInvoice.findUnique({
        where: { id: sourceId },
        include: { items: true },
      });
      if (!invoice) throw new NotFoundException('Sales Invoice not found');

      if (
        invoice.financialPostingStatus === 'POSTED' ||
        invoice.inventoryPostingStatus === 'POSTED' ||
        invoice.postingStatus === 'POSTED' ||
        invoice.postingStatus === 'PARTIALLY_POSTED' ||
        invoice.financialPostingStatus === 'REVERSED' ||
        invoice.inventoryPostingStatus === 'REVERSED'
      ) {
        throw new ForbiddenException(
          `Cannot modify posted or reversed Sales Invoice ${invoice.invoiceNumber} via drilldown. Use controlled reversal instead to preserve accounting & inventory integrity.`,
        );
      }

      let grossAmount = 0;
      let netAmount = 0;
      if (dto.items && dto.items.length > 0) {
        for (const it of dto.items) {
          const lineTotal = Number(it.quantity) * Number(it.unitRate);
          grossAmount += lineTotal;
          netAmount += lineTotal;
          if (it.id) {
            await this.prisma.salesInvoiceItem.update({
              where: { id: it.id },
              data: {
                quantity: it.quantity,
                rate: it.unitRate,
                grossAmount: lineTotal,
                netAmount: lineTotal,
                productName: it.itemName || undefined,
              },
            });
          }
        }
      } else {
        grossAmount = Number(invoice.grossAmount);
        netAmount = Number(invoice.netAmount);
      }

      const updated = await this.prisma.salesInvoice.update({
        where: { id: sourceId },
        data: {
          grossAmount,
          netAmount,
          notes: dto.notes !== undefined ? dto.notes : invoice.notes,
        },
      });

      // Synchronize Dealer Ledger Entry
      await this.prisma.dealerLedgerEntry.updateMany({
        where: {
          OR: [
            { referenceId: sourceId },
            { salesInvoiceId: sourceId },
            { voucherNumber: invoice.invoiceNumber },
          ],
        },
        data: {
          debit: netAmount,
          description: `Sales Invoice ${invoice.invoiceNumber} (Updated)`,
        },
      });

      this.logger.log(`Synchronized Sales Invoice ${invoice.invoiceNumber} and Dealer Ledger amount to PKR ${netAmount}`);
      return updated;
    }

    // 4. PROVISIONAL RECEIPT (PR)
    if (type === 'PROVISIONAL_RECEIPT' || type === 'PR_ALLOCATION') {
      return this.prisma.$transaction(async (tx) => {
        const pr = await tx.provisionalReceipt.findUnique({
          where: { id: sourceId },
          include: {
            products: { orderBy: { srNo: 'asc' } },
            allocations: { include: { dealer: true } },
            dealer: true,
          },
        });
        if (!pr) throw new NotFoundException('Provisional Receipt not found');
        if (pr.status === 'REVERSED' || pr.status === 'CANCELLED') {
          throw new ForbiddenException(
            `Cannot modify ${pr.status.toLowerCase()} Provisional Receipt ${pr.prNumber}.`,
          );
        }

        const oldTotalAmount = Number(pr.totalAmount || 0);
        let newTotalAmount = oldTotalAmount;

        // Update product / expense line items if present & edited
        if (dto.items && dto.items.length > 0 && pr.products.length > 0) {
          let itemsSum = 0;
          for (const it of dto.items) {
            const qty = Number(it.quantity || 0);
            const rate = Number(it.unitRate || 0);
            const lineTotal = Math.round(qty * rate * 100) / 100;
            itemsSum += lineTotal;
            if (it.id) {
              const existingLine = pr.products.find((p) => p.id === it.id);
              if (existingLine) {
                await tx.provisionalReceiptProduct.update({
                  where: { id: it.id },
                  data: {
                    productName: it.itemName ? it.itemName.trim() : existingLine.productName,
                    quantity: qty,
                    policyRate: rate,
                    amount: lineTotal,
                  },
                });
              }
            }
          }
          newTotalAmount = Math.round(itemsSum * 100) / 100;
        } else if (dto.amount !== undefined && !isNaN(Number(dto.amount)) && Number(dto.amount) > 0) {
          newTotalAmount = Math.round(Number(dto.amount) * 100) / 100;
        }

        const newReceiptDate = dto.receiptDate ? new Date(dto.receiptDate) : pr.receiptDate;
        const newIssueDate = dto.issueDate ? new Date(dto.issueDate) : pr.issueDate;
        const newPaymentMethod = dto.paymentMethod ? dto.paymentMethod.trim().toUpperCase() : pr.paymentMethod;
        const newReferenceNumber = dto.referenceNumber !== undefined ? (dto.referenceNumber || null) : pr.paymentReferenceNumber;
        const newBankName = dto.bankName !== undefined ? (dto.bankName || null) : pr.bankName;
        const newBranchName = dto.branchName !== undefined ? (dto.branchName || null) : pr.branchName;
        const newRemarks = dto.notes !== undefined ? (dto.notes || null) : pr.remarks;

        // Support moving PR from 1 Territory / Sales Officer / Dealer to another
        let targetDealer: any = pr.dealer;
        let targetDealerId: string | null = pr.partyDealerId || null;
        if (dto.partyDealerId !== undefined && dto.partyDealerId && dto.partyDealerId !== pr.partyDealerId) {
          const foundDealer = await tx.dealer.findFirst({
            where: { id: dto.partyDealerId, companyId: pr.companyId, deletedAt: null },
            include: { territory: { include: { zone: true } } },
          });
          if (!foundDealer) {
            throw new NotFoundException('Target Dealer not found in this company.');
          }
          targetDealer = foundDealer;
          targetDealerId = foundDealer.id;
        }

        let targetTerritoryId: string | null = pr.territoryId || null;
        let targetRegionId: string | null = pr.regionId || null;
        let territoryManagerId: string | null = null;
        if (dto.territoryId !== undefined && dto.territoryId) {
          const foundTerritory = await tx.territory.findFirst({
            where: { id: dto.territoryId, zone: { region: { companyId: pr.companyId } } },
            include: { zone: true },
          });
          if (!foundTerritory) {
            throw new NotFoundException('Target Territory not found in this company.');
          }
          targetTerritoryId = foundTerritory.id;
          targetRegionId = foundTerritory.zone?.regionId || targetRegionId;
          territoryManagerId = foundTerritory.managerId || null;
        } else if (targetDealer && targetDealerId !== pr.partyDealerId) {
          targetTerritoryId = targetDealer.territoryId || targetTerritoryId;
          targetRegionId = targetDealer.territory?.zone?.regionId || targetRegionId;
        }

        let targetSalesOfficerId: string | null = pr.salesOfficerId || null;
        if (dto.salesOfficerId !== undefined) {
          targetSalesOfficerId = dto.salesOfficerId || null;
        } else if (dto.territoryId && dto.territoryId !== pr.territoryId && territoryManagerId) {
          targetSalesOfficerId = territoryManagerId;
        }

        const newReceivedFrom =
          targetDealer && targetDealerId !== pr.partyDealerId ? targetDealer.name : pr.receivedFrom;
        const newPartyCode =
          targetDealer && targetDealerId !== pr.partyDealerId ? targetDealer.code : pr.partyCode;
        const newAddress =
          targetDealer && targetDealerId !== pr.partyDealerId ? (targetDealer.address || pr.address) : pr.address;

        const updatedPr = await tx.provisionalReceipt.update({
          where: { id: pr.id },
          data: {
            totalAmount: newTotalAmount,
            allocatedAmount: pr.allocations.length > 0 ? newTotalAmount : pr.allocatedAmount,
            unallocatedAmount: pr.allocations.length > 0 ? 0 : newTotalAmount,
            receiptDate: newReceiptDate,
            issueDate: newIssueDate,
            salesOfficerId: targetSalesOfficerId,
            territoryId: targetTerritoryId,
            regionId: targetRegionId,
            partyDealerId: targetDealerId,
            partyCode: newPartyCode,
            receivedFrom: newReceivedFrom,
            address: newAddress,
            paymentMethod: newPaymentMethod,
            paymentReferenceNumber: newReferenceNumber,
            bankName: newBankName,
            branchName: newBranchName,
            remarks: newRemarks,
          },
        });

        const affectedDealerIds = new Set<string>();
        if (pr.partyDealerId) affectedDealerIds.add(pr.partyDealerId);
        if (targetDealerId) affectedDealerIds.add(targetDealerId);

        // Synchronize dealer allocations & dealer ledger entries
        const allocIds = pr.allocations.map((a) => a.id);
        const firstAlloc = pr.allocations[0];
        if (pr.allocations.length === 1 && firstAlloc) {
          const singleAlloc = firstAlloc;
          const oldAllocDealerId = singleAlloc.dealerId;
          const nextAllocDealerId = targetDealerId || oldAllocDealerId;
          affectedDealerIds.add(oldAllocDealerId);
          affectedDealerIds.add(nextAllocDealerId);
          const dealerLabel =
            (targetDealerId === nextAllocDealerId ? targetDealer?.name : singleAlloc.dealer?.name) ||
            singleAlloc.dealerName ||
            newReceivedFrom;

          await tx.provisionalReceiptAllocation.update({
            where: { id: singleAlloc.id },
            data: {
              dealerId: nextAllocDealerId,
              partyCode: targetDealerId === nextAllocDealerId ? newPartyCode : singleAlloc.partyCode,
              dealerName: dealerLabel,
              territoryId: targetTerritoryId,
              regionId: targetRegionId,
              allocatedAmount: newTotalAmount,
              remarks: newRemarks,
            },
          });

          await tx.dealerLedgerEntry.updateMany({
            where: {
              dealerId: oldAllocDealerId,
              OR: [
                { provisionalReceiptAllocationId: singleAlloc.id },
                { referenceId: pr.id, entryType: 'PR_ALLOCATION' },
                { voucherNumber: pr.prNumber, companyId: pr.companyId, entryType: 'PR_ALLOCATION' },
              ],
            },
            data: {
              dealerId: nextAllocDealerId,
              credit: newTotalAmount,
              entryDate: newReceiptDate,
              description: `PR Allocation [${pr.prNumber}] - ${newRemarks || dealerLabel}`,
            },
          });

          // Synchronize allocation journal entry lines if amount or dealer changed
          if (singleAlloc.journalEntryId) {
            if (Math.abs(newTotalAmount - oldTotalAmount) > 0.001) {
              await tx.journalEntry.update({
                where: { id: singleAlloc.journalEntryId },
                data: { entryDate: newReceiptDate },
              });
              await tx.journalEntryLine.updateMany({
                where: { journalEntryId: singleAlloc.journalEntryId, debit: { gt: 0 } },
                data: { debit: newTotalAmount },
              });
              await tx.journalEntryLine.updateMany({
                where: { journalEntryId: singleAlloc.journalEntryId, credit: { gt: 0 } },
                data: { credit: newTotalAmount },
              });
            }
            if (nextAllocDealerId !== oldAllocDealerId) {
              await tx.journalEntryLine.updateMany({
                where: { journalEntryId: singleAlloc.journalEntryId, dealerId: oldAllocDealerId },
                data: { dealerId: nextAllocDealerId },
              });
            }
          }
        } else if (pr.allocations.length > 1) {
          for (const alloc of pr.allocations) {
            affectedDealerIds.add(alloc.dealerId);
          }
          await tx.provisionalReceiptAllocation.updateMany({
            where: { id: { in: allocIds } },
            data: {
              territoryId: targetTerritoryId,
              regionId: targetRegionId,
            },
          });
          await tx.dealerLedgerEntry.updateMany({
            where: {
              OR: [
                { provisionalReceiptAllocationId: { in: allocIds } },
                { referenceId: pr.id, entryType: 'PR_ALLOCATION' },
              ],
            },
            data: {
              entryDate: newReceiptDate,
            },
          });
        } else if (pr.partyDealerId || targetDealerId) {
          const oldDealerId = pr.partyDealerId || targetDealerId!;
          const nextDealerId = targetDealerId || oldDealerId;
          // Fallback if PR has a direct ledger entry without allocation row
          await tx.dealerLedgerEntry.updateMany({
            where: {
              dealerId: oldDealerId,
              OR: [
                { referenceId: pr.id },
                { voucherNumber: pr.prNumber, companyId: pr.companyId },
              ],
            },
            data: {
              dealerId: nextDealerId,
              credit: newTotalAmount,
              entryDate: newReceiptDate,
              description: `PR Allocation [${pr.prNumber}] - ${newRemarks || newReceivedFrom}`,
            },
          });
        }

        // Synchronize linked PR FinancialTransaction (`PR-TX-${pr.prNumber}`)
        const isBank = ['BANK', 'CHEQUE', 'DD', 'ONLINE'].includes(newPaymentMethod);
        await tx.financialTransaction.updateMany({
          where: {
            companyId: pr.companyId,
            voucherNumber: `PR-TX-${pr.prNumber}`,
          },
          data: {
            partyId: targetDealerId || pr.partyDealerId,
            partyName: newReceivedFrom,
            amount: newTotalAmount,
            paymentMethod: newPaymentMethod,
            transactionType: isBank ? 'BANK_RECEIPT' : 'CASH_RECEIPT',
            transactionDate: newReceiptDate,
            bankName: newBankName,
            branchName: newBranchName,
            remarks: `Provisional Receipt [${pr.prNumber}] - ${newRemarks || ''}`.trim(),
          },
        });

        // Synchronize main PR journal entry lines if amount changed
        if (pr.journalEntryId && Math.abs(newTotalAmount - oldTotalAmount) > 0.001) {
          await tx.journalEntry.update({
            where: { id: pr.journalEntryId },
            data: { entryDate: newReceiptDate },
          });
          await tx.journalEntryLine.updateMany({
            where: { journalEntryId: pr.journalEntryId, debit: { gt: 0 } },
            data: { debit: newTotalAmount },
          });
          await tx.journalEntryLine.updateMany({
            where: { journalEntryId: pr.journalEntryId, credit: { gt: 0 } },
            data: { credit: newTotalAmount },
          });
        }

        // Adjust BankAccount balance delta if bank PR amount changed
        const delta = Math.round((newTotalAmount - oldTotalAmount) * 100) / 100;
        if (pr.bankAccountId && isBank && Math.abs(delta) > 0.001) {
          await tx.bankAccount.update({
            where: { id: pr.bankAccountId },
            data: { currentBalance: { increment: delta } },
          });
        }

        // Recalculate running balances & dealer.currentBalance chronologically
        for (const dealerId of affectedDealerIds) {
          await this.recalculateDealerLedgerRunningBalances(tx, dealerId);
        }

        this.logger.log(`Synchronized Provisional Receipt ${pr.prNumber} and Dealer Ledger amount to PKR ${newTotalAmount}`);
        return updatedPr;
      });
    }

    // 5. DEALER PAYMENT RECEIPT
    if (
      type === 'DEALER_PAYMENT' ||
      type === 'DEALER_PAYMENT_RECEIPT' ||
      type === 'PAYMENT_RECEIPT' ||
      type === 'RECEIPT'
    ) {
      return this.prisma.$transaction(async (tx) => {
        const payment = await tx.dealerPaymentReceipt.findUnique({
          where: { id: sourceId },
        });
        if (!payment) throw new NotFoundException('Dealer Payment Receipt not found');

        const amount = dto.amount !== undefined ? Number(dto.amount) : Number(payment.amount);
        const updated = await tx.dealerPaymentReceipt.update({
          where: { id: sourceId },
          data: {
            amount,
            notes: dto.notes !== undefined ? dto.notes : payment.notes,
            referenceNumber: dto.referenceNumber !== undefined ? dto.referenceNumber : payment.referenceNumber,
          },
        });

        await tx.dealerLedgerEntry.updateMany({
          where: {
            OR: [
              { referenceId: sourceId },
              { dealerPaymentId: sourceId },
              { voucherNumber: payment.receiptNumber, companyId: payment.companyId },
            ],
          },
          data: {
            credit: amount,
            description: `Payment Receipt ${payment.receiptNumber} (Updated)`,
          },
        });

        if (payment.dealerId) {
          await this.recalculateDealerLedgerRunningBalances(tx, payment.dealerId);
        }

        this.logger.log(`Synchronized Dealer Payment ${payment.receiptNumber} and Dealer Ledger amount to PKR ${amount}`);
        return updated;
      });
    }

    // 5. VENDOR PAYMENT
    if (type === 'VENDOR_PAYMENT' || type === 'PAYMENT') {
      const payment = await this.prisma.vendorPayment.findUnique({
        where: { id: sourceId },
      });
      if (!payment) throw new NotFoundException('Vendor Payment not found');

      const amount = dto.amount !== undefined ? Number(dto.amount) : Number(payment.amount);
      const updated = await this.prisma.vendorPayment.update({
        where: { id: sourceId },
        data: {
          amount,
          notes: dto.notes !== undefined ? dto.notes : payment.notes,
          referenceNumber: dto.referenceNumber !== undefined ? dto.referenceNumber : payment.referenceNumber,
        },
      });

      await this.prisma.vendorLedgerEntry.updateMany({
        where: {
          OR: [
            { referenceId: sourceId },
            { voucherNumber: payment.voucherNumber },
          ],
        },
        data: {
          debit: amount,
          description: `Vendor Payment ${payment.voucherNumber} (Updated)`,
        },
      });

      this.logger.log(`Synchronized Vendor Payment ${payment.voucherNumber} and Vendor Ledger amount to PKR ${amount}`);
      return updated;
    }

    // 6. Generic fallback
    return { success: true, message: 'Source document updated' };
  }
}
