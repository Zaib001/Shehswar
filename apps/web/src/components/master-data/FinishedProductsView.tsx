'use client';

/**
 * SHEHSWAR ONE360 - Product & Item Management Workspace
 *
 * Full Enterprise UI matching Canonical Shehswar ERP Design System:
 * - ListPageTemplate structure with breadcrumbs and actions
 * - 4 Executive KpiCard metrics with standard SVG icons
 * - Card & CardContent filter toolbar with Input (startIcon) and Select components
 * - DataTable with monospace codes, Urdu RTL typography, packaging pills, status badges
 * - Strict separation between Product Master and Product Costing
 * - One professional "+ Add Item" modal and dynamic file import
 * - Zero hardcoded mock data; connected directly to live PostgreSQL
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';
import { useCompany } from '../../context/company-context';
import { useAuth } from '../../context/auth-context';
import { hasPermission } from '../../lib/rbac';
import { ListPageTemplate } from '../templates';
import {
  Card,
  CardContent,
  Button,
  Input,
  Select,
  DataTable,
  KpiCard,
  StatusBadge,
  TableSkeleton,
  EmptyState,
  ErrorState,
  Modal,
} from '../ui';
import {
  IconFlask,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconDownload,
  IconSearch,
  IconEye,
  IconEdit,
  IconTrendingUp,
  IconBuilding,
  IconTrash,
} from '../icons';
import { AddFinishedProductModal } from './AddFinishedProductModal';
import { ProductImportModal } from './ProductImportModal';
import { AddBatchModal } from '../operations/AddBatchModal';

interface FinishedProductItem {
  id: string;
  productCode: string;
  productName: string;
  urduName?: string;
  categoryId?: string;
  category?: { id: string; code: string; name: string };
  packagingMaterialId?: string;
  packagingMaterial?: { id: string; materialCode: string; materialName: string; standardCost?: number; lastPurchaseCost?: number };
  packingQuantity?: number;
  packingUnit?: string;
  ppc?: number;
  mType?: string;
  productType?: string;
  defaultSellingPrice?: number;
  standardCost?: number;
  availableStock?: number;
  stockOnHand?: number;
  stockBreakdown?: Array<{
    warehouseId: string;
    warehouseName: string;
    warehouseCode: string;
    quantityOnHand: number;
    averageCost?: number | null;
  }>;
  customFields?: Record<string, any>;
  status: string;
  createdAt?: string;
  batches?: Array<{
    id: string;
    batchNumber: string;
    isActive: boolean;
    expiryDate?: string | null;
    availableQuantity?: number;
  }>;
}

export const FinishedProductsView: React.FC = () => {
  const { showToast } = useToast();
  const { activeCompany, isParentActive, activeCompanyId } = useCompany();
  const { user } = useAuth();
  const canCreateProduct = hasPermission(user, 'finished_product:create');
  const canEditProduct = hasPermission(user, 'finished_product:edit');
  const canDeleteProduct = hasPermission(user, 'finished_product:delete');
  const [products, setProducts] = useState<FinishedProductItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [mTypeFilter, setMTypeFilter] = useState('ALL');
  const [costingFilter, setCostingFilter] = useState('ALL');
  const [stockFilter, setStockFilter] = useState('ALL');

  // Modals
  const [isAddItemOpen, setIsAddItemOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<FinishedProductItem | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [viewingProduct, setViewingProduct] = useState<FinishedProductItem | null>(null);
  const [productToDelete, setProductToDelete] = useState<FinishedProductItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [batchModalProduct, setBatchModalProduct] = useState<any | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [productCostHistory, setProductCostHistory] = useState<any | null>(null);
  const [isLoadingProductCostHistory, setIsLoadingProductCostHistory] = useState(false);
  const [viewingRecipeRecord, setViewingRecipeRecord] = useState<any | null>(null);

  // Fetch live product cost history only for parent manufacturing company (child companies do not see manufacturing BOMs)
  useEffect(() => {
    if (viewingProduct?.id && isParentActive) {
      setIsLoadingProductCostHistory(true);
      ApiClient.get<any>(`/api/v1/costing/product/${viewingProduct.id}/cost-history`)
        .then((res) => {
          setProductCostHistory(res.data || res);
        })
        .catch((err) => {
          console.error('Failed to load cost history for product:', err);
          setProductCostHistory(null);
        })
        .finally(() => {
          setIsLoadingProductCostHistory(false);
        });
    } else {
      setProductCostHistory(null);
    }
  }, [viewingProduct, isParentActive]);

  // Load Products
  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const effectiveCompId = activeCompanyId || activeCompany?.id;
      const companyParam = effectiveCompId ? `?companyId=${effectiveCompId}` : '';
      const prodRes = await ApiClient.get<any[]>(`/api/v1/master-data/finished-products${companyParam}`);

      const rawList = Array.isArray(prodRes.data)
        ? prodRes.data
        : (prodRes.data as any)?.data || [];

      // Strict company isolation: in child company mode, never show parent company products
      const prodList = (!isParentActive && effectiveCompId)
        ? rawList.filter((p: any) => !p.companyId || p.companyId === effectiveCompId)
        : rawList;

      setProducts(prodList);
    } catch (err: any) {
      setError(err?.message || 'Failed to load product catalog records');
      showToast({
        title: 'Error',
        message: err?.message || 'Failed to load catalog data from server',
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  }, [showToast, activeCompanyId, activeCompany?.id, isParentActive]);

  const handleConfirmDelete = async () => {
    if (!productToDelete) return;
    setIsDeleting(true);
    try {
      await ApiClient.delete(`/api/v1/master-data/finished-products/${productToDelete.id}`);
      showToast({
        title: 'Product Deleted',
        message: `Product "${productToDelete.productName}" (${productToDelete.productCode}) was deleted`,
        type: 'success',
      });
      if (viewingProduct?.id === productToDelete.id) {
        setViewingProduct(null);
      }
      setProductToDelete(null);
      await loadData();
    } catch (err: any) {
      showToast({
        title: 'Delete Failed',
        message: err.response?.data?.message || err.message || 'Failed to delete product',
        type: 'error',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedProductIds(filteredProducts.map((p) => p.id));
    } else {
      setSelectedProductIds([]);
    }
  };

  const handleToggleSelectProduct = (id: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((pId) => pId !== id) : [...prev, id]
    );
  };

  const handleDeleteSelected = async () => {
    if (selectedProductIds.length === 0) return;
    if (!window.confirm(`Are you sure you want to permanently delete the ${selectedProductIds.length} selected finished products and their associated batches and BOMs? This cannot be undone.`)) {
      return;
    }
    try {
      await ApiClient.delete('/api/v1/master-data/finished-products/bulk', {
        data: { ids: selectedProductIds },
      });
      showToast({
        title: 'Bulk Delete Successful',
        message: `${selectedProductIds.length} finished products deleted.`,
        type: 'success',
      });
      setSelectedProductIds([]);
      await loadData();
    } catch (err: any) {
      showToast({
        title: 'Bulk Delete Failed',
        message: err?.response?.data?.message || err?.message || 'Failed to delete selected products',
        type: 'error',
      });
    }
  };

  const handleDeleteAll = async () => {
    if (products.length === 0) return;
    if (!window.confirm(`CRITICAL: Are you sure you want to delete ALL ${products.length} finished products and all associated data in the catalog? This action cannot be undone.`)) {
      return;
    }
    try {
      const effectiveCompId = activeCompanyId || activeCompany?.id;
      const companyParam = effectiveCompId ? `?companyId=${encodeURIComponent(effectiveCompId)}` : '';
      await ApiClient.delete(`/api/v1/master-data/finished-products/purge/all${companyParam}`);
      showToast({
        title: 'All Products Deleted',
        message: 'All finished products have been permanently deleted from the catalog.',
        type: 'success',
      });
      setSelectedProductIds([]);
      await loadData();
    } catch (err: any) {
      showToast({
        title: 'Purge Failed',
        message: err?.response?.data?.message || err?.message || 'Failed to delete all products',
        type: 'error',
      });
    }
  };

  useEffect(() => {
    loadData();
  }, [loadData, activeCompanyId, activeCompany?.id]);

  // Executive KPI Calculations
  const totalCount = products.length;
  const activeCount = products.filter((p) => p.status === 'ACTIVE' || !p.status).length;
  const totalPhysicalStock = products.reduce((sum, p) => sum + Number(p.availableStock ?? p.stockOnHand ?? 0), 0);
  const inStockCount = products.filter((p) => Number(p.availableStock ?? p.stockOnHand ?? 0) > 0).length;
  const costedCount = products.filter((p) => Number(p.standardCost || 0) > 0).length;
  const uncostedCount = totalCount - costedCount;
  const pricedCount = products.filter((p) => Number(p.defaultSellingPrice || 0) > 0).length;
  const coveragePct = totalCount > 0 ? Math.round((pricedCount / totalCount) * 100) : 0;

  // Filtered Products
  const availableMTypes = useMemo(() => {
    const list = products.map((p) => p.mType).filter(Boolean) as string[];
    const defaults = ['Insecticides', 'Herbicides', 'Fungicides', 'Fertilizers', 'Seeds', 'PGRs / Nutrients', 'Granules', 'Acaricides', 'Weedicides'];
    return Array.from(new Set([...list, ...defaults]));
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        p.productName.toLowerCase().includes(q) ||
        p.productCode.toLowerCase().includes(q) ||
        (p.urduName && p.urduName.includes(q)) ||
        (p.packagingMaterial?.materialName && p.packagingMaterial.materialName.toLowerCase().includes(q));

      const matchesMType =
        mTypeFilter === 'ALL' ||
        p.mType === mTypeFilter;

      const hasCost = Number(p.standardCost || 0) > 0;
      const matchesCosting =
        costingFilter === 'ALL' ||
        (costingFilter === 'COSTED' && hasCost) ||
        (costingFilter === 'UNCOSTED' && !hasCost);

      const stockQty = Number(p.availableStock ?? p.stockOnHand ?? 0);
      const matchesStock =
        stockFilter === 'ALL' ||
        (stockFilter === 'IN_STOCK' && stockQty > 0) ||
        (stockFilter === 'OUT_OF_STOCK' && stockQty === 0);

      return matchesSearch && matchesMType && matchesCosting && matchesStock;
    });
  }, [products, searchQuery, mTypeFilter, costingFilter, stockFilter]);

  // Navigate to Product Costing Engine for a specific product
  const handleNavigateToCosting = (productId: string) => {
    window.location.hash = `#product-costing?product=${productId}`;
    showToast({
      title: 'Routing to Product Costing',
      message: 'Loading recipe and procurement rates in Costing Engine...',
      type: 'info',
    });
  };

  // Enterprise DataTable Columns
  const columns = [
    {
      key: 'select',
      label: (
        <input
          type="checkbox"
          checked={filteredProducts.length > 0 && selectedProductIds.length === filteredProducts.length}
          onChange={(e) => handleSelectAll(e.target.checked)}
          style={{ cursor: 'pointer', width: '16px', height: '16px' }}
          title="Select All"
        />
      ),
      render: (row: FinishedProductItem) => (
        <input
          type="checkbox"
          checked={selectedProductIds.includes(row.id)}
          onChange={() => handleToggleSelectProduct(row.id)}
          style={{ cursor: 'pointer', width: '16px', height: '16px' }}
        />
      ),
    },
    {
      key: 'productCode',
      label: 'Product Code',
      sortable: true,
      render: (row: FinishedProductItem) => (
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontWeight: 700,
            color: 'var(--color-primary-600, #2563EB)',
            fontSize: '0.85rem',
            letterSpacing: '0.5px',
          }}
        >
          {row.productCode}
        </span>
      ),
    },
    {
      key: 'productName',
      label: 'Product Name / Account',
      sortable: true,
      render: (row: FinishedProductItem) => (
        <div>
          <div style={{ fontWeight: 600, color: 'var(--text-primary, #0F172A)', fontSize: '0.88rem' }}>
            {row.productName}
          </div>
          {row.urduName && (
            <div
              style={{
                fontSize: '0.78rem',
                color: 'var(--text-secondary, #64748B)',
                marginTop: '2px',
                fontFamily: 'sans-serif',
              }}
              dir="rtl"
            >
              {row.urduName}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'mType',
      label: 'Product Category',
      render: (row: FinishedProductItem) => {
        const val = row.mType || 'Insecticides';
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '3px 10px',
              borderRadius: '999px',
              fontSize: '0.74rem',
              fontWeight: 600,
              backgroundColor: '#EEF2FF',
              color: '#4F46E5',
              border: '1px solid #C7D2FE',
            }}
          >
            {val}
          </span>
        );
      },
    },
    {
      key: 'packaging',
      label: 'Packaging & Pack Size',
      render: (row: FinishedProductItem) => (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                fontFamily: 'var(--font-mono, monospace)',
                fontWeight: 700,
                color: 'var(--text-primary, #0F172A)',
                padding: '2px 8px',
                background: '#F1F5F9',
                borderRadius: '6px',
                fontSize: '0.78rem',
                border: '1px solid #E2E8F0',
              }}
            >
              {row.packingQuantity ? `${row.packingQuantity} ${row.packingUnit || 'Gram'}` : '—'}
            </span>
            <span
              style={{
                fontSize: '0.74rem',
                fontWeight: 700,
                color: '#047857',
                background: '#ECFDF5',
                padding: '2px 8px',
                borderRadius: '6px',
                border: '1px solid #A7F3D0',
                cursor: 'pointer',
              }}
              onClick={(e) => {
                e.stopPropagation();
                setEditingProduct(row);
              }}
              title="Pack Per Cotton / Carton (PPC) — Click to Edit"
            >
              PPC: {row.ppc || row.customFields?.ppc || 1}
            </span>
            {row.customFields?.packagingContainer && (
              <span
                style={{
                  fontSize: '0.7rem',
                  color: '#475569',
                  background: '#F8FAFC',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  border: '1px solid #E2E8F0',
                }}
                title="Packaging Container Count / Size"
              >
                Cnt: {row.customFields.packagingContainer}
              </span>
            )}
          </div>
          {row.packagingMaterial && (
            <div
              style={{
                fontSize: '0.72rem',
                color: 'var(--text-muted, #64748B)',
                marginTop: '3px',
                fontFamily: 'var(--font-mono, monospace)',
              }}
            >
              {row.packagingMaterial.materialName} ({row.packagingMaterial.materialCode})
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'batchNumber',
      label: 'Batch Number',
      render: (row: FinishedProductItem) => {
        const productBatches = row.batches || (row as any).batches || [];
        const activeBatch = productBatches.find((b: any) => b.isActive) || productBatches[0];
        const batchNum = activeBatch?.batchNumber;
        const totalBatches = productBatches.length;
        const isExpired = activeBatch?.expiryDate ? new Date(activeBatch.expiryDate) < new Date() : false;

        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBatchModalProduct({
                id: row.id,
                productName: row.productName,
                productCode: row.productCode,
                packSize: row.packingQuantity ? `${row.packingQuantity} ${row.packingUnit || ''}`.trim() : undefined,
                category: row.category,
              });
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: batchNum ? '4px 10px' : '3px 9px',
              borderRadius: '6px',
              backgroundColor: batchNum ? '#F0FDF4' : '#F8FAFC',
              border: batchNum ? '1px solid #BBF7D0' : '1px dashed #CBD5E1',
              color: batchNum ? '#166534' : '#64748B',
              cursor: 'pointer',
              transition: 'all 120ms ease',
            }}
            title={batchNum ? `Active Batch: ${batchNum} (${totalBatches} registered). Click to manage batches.` : 'No batch assigned. Click to assign a batch.'}
          >
            {batchNum ? (
              <>
                <span
                  style={{
                    fontFamily: 'var(--font-mono, monospace)',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    letterSpacing: '0.3px',
                  }}
                >
                  {batchNum}
                </span>
                {totalBatches > 1 && (
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      background: '#DCFCE7',
                      color: '#15803D',
                      padding: '1px 5px',
                      borderRadius: '4px',
                    }}
                    title={`${totalBatches} batches registered`}
                  >
                    +{totalBatches - 1}
                  </span>
                )}
                {isExpired && (
                  <span
                    style={{
                      fontSize: '0.65rem',
                      color: '#DC2626',
                      fontWeight: 700,
                      background: '#FEE2E2',
                      padding: '1px 4px',
                      borderRadius: '3px',
                    }}
                  >
                    EXP
                  </span>
                )}
              </>
            ) : (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 600 }}>
                <IconPlus size={11} /> Add Batch
              </span>
            )}
          </button>
        );
      },
    },
    {
      key: 'availableStock',
      label: 'Warehouse Stock',
      sortable: true,
      align: 'right' as const,
      render: (row: FinishedProductItem) => {
        const stockQty = Number(row.availableStock ?? row.stockOnHand ?? 0);
        const hasStock = stockQty > 0;
        const breakdowns = row.stockBreakdown || [];

        return (
          <div style={{ textAlign: 'right' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '3px 10px',
                borderRadius: '6px',
                fontWeight: 700,
                fontSize: '0.82rem',
                fontFamily: 'var(--font-mono, monospace)',
                backgroundColor: hasStock ? '#ECFDF5' : '#F8FAFC',
                color: hasStock ? '#047857' : '#64748B',
                border: hasStock ? '1px solid #A7F3D0' : '1px solid #E2E8F0',
                cursor: breakdowns.length > 0 ? 'help' : 'default',
              }}
              title={
                breakdowns.length > 0
                  ? breakdowns
                    .map((b) => `${b.warehouseName}: ${Number(b.quantityOnHand).toLocaleString()} ${row.packingUnit || 'Units'}`)
                    .join('\n')
                  : hasStock
                    ? `${stockQty.toLocaleString()} ${row.packingUnit || 'Units'} available`
                    : 'Zero stock in warehouse'
              }
            >
              {hasStock ? (
                <>
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      backgroundColor: '#10B981',
                      display: 'inline-block',
                    }}
                  />
                  {stockQty.toLocaleString()} {row.packingUnit || 'Units'}
                </>
              ) : (
                <span style={{ color: '#94A3B8' }}>0 {row.packingUnit || 'Units'}</span>
              )}
            </span>
            {breakdowns.length > 1 && (
              <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '2px' }}>
                {breakdowns.length} warehouses
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'ppc',
      label: 'PPC (Pack/Cotton)',
      align: 'center' as const,
      sortable: true,
      render: (row: FinishedProductItem) => (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            padding: '2px 8px',
            borderRadius: '6px',
            backgroundColor: '#F8FAFC',
            border: '1px solid #E2E8F0',
            fontFamily: 'var(--font-mono, monospace)',
            fontWeight: 600,
            fontSize: '0.78rem',
            color: '#334155',
          }}
          title={`${row.ppc || 1} packs per master carton / cotton`}
        >
          {row.ppc || 1} <span style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: 500 }}>/ctn</span>
        </span>
      ),
    },
    {
      key: 'defaultSellingPrice',
      label: 'Base Selling Price',
      sortable: true,
      align: 'right' as const,
      render: (row: FinishedProductItem) => (
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontWeight: 700,
            color: 'var(--text-primary, #0F172A)',
            fontSize: '0.85rem',
          }}
        >
          {row.defaultSellingPrice !== null && row.defaultSellingPrice !== undefined && Number(row.defaultSellingPrice) > 0
            ? `PKR ${Number(row.defaultSellingPrice).toLocaleString()}`
            : '—'}
        </span>
      ),
    },
    {
      key: 'costingStatus',
      label: isParentActive ? 'Manufacturing Cost' : 'Source / Rate',
      render: (row: FinishedProductItem) => {
        if (!isParentActive) {
          const isTransferred = Boolean(
            row.customFields?.sourceCompanyName ||
            row.customFields?.lastTransferredAt ||
            row.customFields?.transferredAt ||
            row.customFields?.intercompanyTransferRate ||
            row.customFields?.lastTransferRate
          );
          const rate = Number(row.standardCost || row.customFields?.lastTransferRate || row.customFields?.intercompanyTransferRate || 0);
          const srcName = row.customFields?.sourceCompanyName || 'Shehswar Group';
          const lastDate = row.customFields?.lastTransferredAt || row.customFields?.transferredAt || row.createdAt;
          if (!isTransferred && rate <= 0) {
            return (
              <div>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 8px',
                    borderRadius: '6px',
                    backgroundColor: '#F0F9FF',
                    color: '#0369A1',
                    border: '1px solid #BAE6FD',
                    fontWeight: 700,
                    fontSize: '0.72rem',
                  }}
                >
                  COMPANY CATALOG
                </span>
                <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '2px' }}>
                  Added directly
                </div>
              </div>
            );
          }
          return (
            <div>
              <span
                style={{
                  display: 'inline-block',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  backgroundColor: '#ECFDF5',
                  color: '#059669',
                  border: '1px solid #A7F3D0',
                  fontFamily: 'var(--font-mono, monospace)',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                }}
              >
                PKR {rate.toLocaleString()} / Pack
              </span>
              <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '2px' }}>
                {isTransferred
                  ? `From ${srcName}${lastDate ? ` • ${new Date(lastDate).toLocaleDateString()}` : ''}`
                  : 'Company Catalog Cost'}
              </div>
            </div>
          );
        }

        const hasCost = Number(row.standardCost || 0) > 0;
        if (hasCost) {
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  display: 'inline-block',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  backgroundColor: '#ECFDF5',
                  color: '#059669',
                  border: '1px solid #A7F3D0',
                  fontFamily: 'var(--font-mono, monospace)',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                }}
              >
                PKR {Number(row.standardCost).toLocaleString()} / Pack
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleNavigateToCosting(row.id)}
                style={{ fontSize: '0.72rem', padding: '2px 6px', height: '24px' }}
                title="Recalculate Costing in Costing Engine"
              >
                Recalculate
              </Button>
            </div>
          );
        }

        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                display: 'inline-block',
                padding: '3px 8px',
                borderRadius: '6px',
                backgroundColor: '#FEF3C7',
                color: '#D97706',
                border: '1px solid #FDE68A',
                fontWeight: 700,
                fontSize: '0.7rem',
                letterSpacing: '0.4px',
              }}
            >
              NOT CONFIGURED
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleNavigateToCosting(row.id)}
              style={{
                fontSize: '0.72rem',
                padding: '2px 8px',
                height: '24px',
                borderColor: '#10B981',
                color: '#059669',
                backgroundColor: '#F0FDF4',
                fontWeight: 600,
              }}
            >
              Cost Now →
            </Button>
          </div>
        );
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (row: FinishedProductItem) => (
        <StatusBadge status={row.status || 'ACTIVE'} />
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right' as const,
      render: (row: FinishedProductItem) => (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', alignItems: 'center' }}>
          {canEditProduct && (
            <Button
              variant="ghost"
              size="sm"
              icon={<IconEdit size={14} />}
              onClick={() => setEditingProduct(row)}
              title="Edit Finished Product & PPC (or Double-Click row)"
              style={{ color: '#047857', backgroundColor: '#f0fdf4', borderColor: '#bbf7d0', fontSize: '0.75rem', height: '28px', padding: '0 8px' }}
            >
              Edit
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon={<IconEye size={14} />}
            onClick={() => setViewingProduct(row)}
            title="View Product Master Details"
          >
            View
          </Button>
          {isParentActive && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleNavigateToCosting(row.id)}
              style={{ fontSize: '0.75rem', height: '28px' }}
            >
              Cost Engine
            </Button>
          )}
          {canDeleteProduct && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setProductToDelete(row)}
              style={{
                color: '#DC2626',
                backgroundColor: '#FEF2F2',
                borderColor: '#FEE2E2',
                fontSize: '0.75rem',
                height: '28px',
                padding: '0 8px',
              }}
              title="Delete Finished Product"
            >
              Delete
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <ListPageTemplate
      title={!isParentActive ? `${activeCompany?.name || 'Child Entity'} — Finished Products` : "Product & Item Master"}
      subtitle={
        !isParentActive
          ? "Finished Products managed by this company (direct catalog entries and items received via Intercompany Transfers). Stock is segregated per warehouse."
          : "Commercial finished formulations, packaging configurations, PPC, and sales base prices. Cost calculation is segregated into Product Costing."
      }
      breadcrumbs={[
        { label: 'Master Data', href: '#' },
        { label: 'Finished Products Catalog' },
      ]}
      actions={
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {canCreateProduct && (
            <Button
              variant="outline"
              size="sm"
              startIcon={<IconDownload size={14} />}
              onClick={() => setIsImportOpen(true)}
            >
              Import Products
            </Button>
          )}
          {isParentActive && canDeleteProduct && (
            <Button
              variant="outline"
              size="sm"
              style={{ color: '#ef4444', borderColor: '#fca5a5' }}
              startIcon={<IconTrash size={14} />}
              onClick={handleDeleteAll}
              disabled={products.length === 0}
            >
              Delete All
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            startIcon={<IconRefresh size={14} />}
            onClick={loadData}
          >
            Refresh
          </Button>
          {canCreateProduct && (
            <Button
              variant="primary"
              size="sm"
              startIcon={<IconPlus size={14} />}
              onClick={() => setIsAddItemOpen(true)}
              style={{ backgroundColor: '#10B981', borderColor: '#10B981', color: '#fff' }}
            >
              + Add Product
            </Button>
          )}
        </div>
      }
    >
      {/* 4 Executive KPI Cards matching Shehswar ERP standard */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '16px',
          marginBottom: '24px',
        }}
      >
        <KpiCard
          title="Total Products in Master"
          value={totalCount}
          subtitle={`${activeCount} Active in Commercial Catalog`}
          icon={<IconFlask size={20} />}
          accentColor="#10B981"
        />
        <KpiCard
          title="Warehouse Stock"
          value={`${totalPhysicalStock.toLocaleString()} Units`}
          subtitle={`${inStockCount} of ${totalCount} Products in Stock`}
          icon={<IconPackage size={20} />}
          accentColor="#059669"
        />
        <KpiCard
          title="Costed Formulations"
          value={costedCount}
          subtitle={`${uncostedCount} Pending Batch Costing`}
          icon={<IconTrendingUp size={20} />}
          accentColor="#6366F1"
        />
        <KpiCard
          title="Commercial Rate Coverage"
          value={`${coveragePct}%`}
          subtitle={`${pricedCount} of ${totalCount} Have Base Rates`}
          icon={<IconBuilding size={20} />}
          accentColor="#06B6D4"
        />
      </div>

      {/* Selected Items Bulk Action Banner */}
      {selectedProductIds.length > 0 && (
        <div
          style={{
            padding: '12px 18px',
            backgroundColor: '#FEF2F2',
            border: '1.5px solid #FECACA',
            borderRadius: '10px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '16px',
            boxShadow: '0 2px 6px rgba(220, 38, 38, 0.08)',
          }}
        >
          <span style={{ fontWeight: 700, color: '#991B1B', fontSize: '13px' }}>
            ✓ {selectedProductIds.length} of {filteredProducts.length} finished products selected
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button size="sm" variant="ghost" onClick={() => setSelectedProductIds([])}>
              Deselect All
            </Button>
            {canDeleteProduct && (
              <Button
                size="sm"
                variant="primary"
                style={{ backgroundColor: '#DC2626', borderColor: '#DC2626', color: '#fff' }}
                startIcon={<IconTrash size={14} />}
                onClick={handleDeleteSelected}
              >
                Delete Selected ({selectedProductIds.length})
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Filter Toolbar matching SalesOrdersView and RawMaterialsView */}
      <Card style={{ marginBottom: '20px' }}>
        <CardContent style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: '260px' }}>
              <Input
                placeholder="Search by code, product name, packaging, or Urdu..."
                startIcon={<IconSearch size={16} />}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div style={{ minWidth: '220px' }}>
              <Select
                value={mTypeFilter}
                onChange={(e) => setMTypeFilter(typeof e === 'string' ? e : e.target?.value || 'ALL')}
                options={[
                  { label: 'All Product Categories (MType)', value: 'ALL' },
                  ...availableMTypes.map((m) => ({
                    label: m,
                    value: m,
                  })),
                ]}
              />
            </div>

            <div style={{ minWidth: '180px' }}>
              <Select
                value={costingFilter}
                onChange={(e) => setCostingFilter(typeof e === 'string' ? e : e.target?.value || 'ALL')}
                options={[
                  { label: 'All Costing States', value: 'ALL' },
                  { label: 'Cost Configured', value: 'COSTED' },
                  { label: 'Not Configured', value: 'UNCOSTED' },
                ]}
              />
            </div>

            <div style={{ minWidth: '160px' }}>
              <Select
                value={stockFilter}
                onChange={(e) => setStockFilter(typeof e === 'string' ? e : e.target?.value || 'ALL')}
                options={[
                  { label: 'All Stock Levels', value: 'ALL' },
                  { label: 'In Stock Only', value: 'IN_STOCK' },
                  { label: 'Out of Stock', value: 'OUT_OF_STOCK' },
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Table View */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={9} />
      ) : error ? (
        <ErrorState
          title="Failed to Load Product Master Records"
          message={error}
          onRetry={loadData}
        />
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          title="No Products Found"
          description={
            searchQuery
              ? 'No products match your current search or filter criteria.'
              : 'No finished products have been registered yet.'
          }
          actionLabel={canCreateProduct ? '+ Add First Item' : undefined}
          onAction={canCreateProduct ? () => setIsAddItemOpen(true) : undefined}
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredProducts}
          searchable={false}
          pageSize={10}
          onRowDoubleClick={(row) => {
            if (canEditProduct) setEditingProduct(row);
            else setViewingProduct(row);
          }}
        />
      )}

      {/* Product Detail Modal matching Shehswar UI Modal */}
      {viewingProduct && (
        <Modal
          isOpen={!!viewingProduct}
          onClose={() => {
            setViewingProduct(null);
            setViewingRecipeRecord(null);
          }}
          title="Product Master & Costing Specification"
          description={`Identity, technical packaging, live cost history, and recipe snapshots for ${viewingProduct.productCode}`}
          size="xl"
          footer={
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const target = viewingProduct;
                  setViewingProduct(null);
                  setProductToDelete(target);
                }}
                style={{ color: '#DC2626', backgroundColor: '#FEF2F2', borderColor: '#FEE2E2', fontSize: '0.78rem' }}
              >
                Delete Product
              </Button>
              <div style={{ display: 'flex', gap: '8px' }}>
                {canEditProduct && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      const target = viewingProduct;
                      setViewingProduct(null);
                      setEditingProduct(target);
                    }}
                    style={{ backgroundColor: '#059669', borderColor: '#059669', color: '#fff' }}
                  >
                    <IconEdit size={14} /> Edit Product
                  </Button>
                )}
                {isParentActive && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const pid = viewingProduct.id;
                      setViewingProduct(null);
                      handleNavigateToCosting(pid);
                    }}
                    style={{ backgroundColor: '#EEF2FF', color: '#4F46E5', borderColor: '#C7D2FE' }}
                  >
                    Open in Product Costing Engine →
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setViewingProduct(null)}>
                  Close
                </Button>
              </div>
            </div>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '0.85rem' }}>
            {/* Top Metric Strip: Current Cost, Current Batch, Production Quantity (Requirement 14) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
              <div style={{ padding: '14px', background: '#ECFDF5', borderRadius: '10px', border: '1.5px solid #A7F3D0' }}>
                <div style={{ fontSize: '11px', color: '#047857', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Current Active Cost
                </div>
                <div style={{ marginTop: '6px', fontSize: '1.4rem', fontWeight: 900, color: '#065F46', fontFamily: 'var(--font-mono, monospace)' }}>
                  PKR {Number(productCostHistory?.currentCost ?? viewingProduct.standardCost ?? 0).toFixed(2)}
                </div>
                <div style={{ fontSize: '11px', color: '#059669', marginTop: '4px' }}>
                  Standard active unit cost
                </div>
              </div>

              <div style={{ padding: '14px', background: '#EFF6FF', borderRadius: '10px', border: '1.5px solid #BFDBFE' }}>
                <div style={{ fontSize: '11px', color: '#1E40AF', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Current Batch
                </div>
                <div style={{ marginTop: '6px', fontSize: '1.4rem', fontWeight: 900, color: '#1D4ED8', fontFamily: 'var(--font-mono, monospace)' }}>
                  {productCostHistory?.history?.[0]?.batchNumber || '—'}
                </div>
                <div style={{ fontSize: '11px', color: '#2563EB', marginTop: '4px' }}>
                  Active batch number
                </div>
              </div>

              <div style={{ padding: '14px', background: '#F8FAFC', borderRadius: '10px', border: '1.5px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#475569', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Batch Quantity Output
                </div>
                <div style={{ marginTop: '6px', fontSize: '1.4rem', fontWeight: 900, color: '#0F172A', fontFamily: 'var(--font-mono, monospace)' }}>
                  {productCostHistory?.history?.[0]?.batchOutputQuantity
                    ? `${Number(productCostHistory.history[0].batchOutputQuantity).toLocaleString()} Units`
                    : '—'}
                </div>
                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                  Quantity from latest finalized costing
                </div>
              </div>

              <div style={{ padding: '14px', background: '#F0FDF4', borderRadius: '10px', border: '1.5px solid #86EFAC' }}>
                <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Warehouse Stock
                </div>
                <div style={{ marginTop: '6px', fontSize: '1.4rem', fontWeight: 900, color: '#15803D', fontFamily: 'var(--font-mono, monospace)' }}>
                  {Number(viewingProduct.availableStock ?? viewingProduct.stockOnHand ?? 0).toLocaleString()} {viewingProduct.packingUnit || 'Units'}
                </div>
                <div style={{ fontSize: '11px', color: '#16A34A', marginTop: '4px' }}>
                  {(viewingProduct.stockBreakdown || []).length > 0
                    ? `${(viewingProduct.stockBreakdown || []).length} warehouse(s) on hand`
                    : 'Physical available stock'}
                </div>
              </div>
            </div>

            {/* Live Warehouse Breakdown */}
            {(viewingProduct.stockBreakdown || []).length > 0 && (
              <div style={{ padding: '14px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '0.72rem', color: '#047857', fontWeight: 700, textTransform: 'uppercase', marginBottom: '8px' }}>
                  Warehouse Locations & Quantities on Hand
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                  {viewingProduct.stockBreakdown!.map((wh) => (
                    <div
                      key={wh.warehouseId}
                      style={{
                        padding: '8px 12px',
                        background: '#FFFFFF',
                        borderRadius: '6px',
                        border: '1px solid #CBD5E1',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, color: '#0F172A', fontSize: '0.82rem' }}>{wh.warehouseName}</div>
                        {wh.warehouseCode && (
                          <div style={{ fontSize: '0.7rem', color: '#64748B', fontFamily: 'var(--font-mono, monospace)' }}>
                            {wh.warehouseCode}
                          </div>
                        )}
                      </div>
                      <span
                        style={{
                          fontWeight: 800,
                          color: '#047857',
                          fontFamily: 'var(--font-mono, monospace)',
                          fontSize: '0.9rem',
                        }}
                      >
                        {Number(wh.quantityOnHand).toLocaleString()} {viewingProduct.packingUnit || 'Units'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Specifications Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
              <div style={{ padding: '12px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600, textTransform: 'uppercase' }}>
                  Product Identity
                </div>
                <div style={{ marginTop: '8px', fontWeight: 700, fontSize: '1rem', color: '#0F172A' }}>
                  {viewingProduct.productName}
                </div>
                {viewingProduct.urduName && (
                  <div style={{ color: '#475569', marginTop: '4px', fontSize: '0.9rem' }} dir="rtl">
                    {viewingProduct.urduName}
                  </div>
                )}
                <div style={{ marginTop: '8px', fontFamily: 'var(--font-mono, monospace)', fontWeight: 600, color: '#2563EB' }}>
                  Code: {viewingProduct.productCode}
                </div>
                <div style={{ marginTop: '4px', color: '#64748B' }}>
                  Classification: <strong>{viewingProduct.mType || 'Insecticides'}</strong>
                </div>
              </div>

              <div style={{ padding: '12px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600, textTransform: 'uppercase' }}>
                  Packaging & Carton Logistics
                </div>
                <div style={{ marginTop: '8px', fontWeight: 600, color: '#0F172A' }}>
                  Pack Size: {viewingProduct.packingQuantity ? `${viewingProduct.packingQuantity} ${viewingProduct.packingUnit || 'Liter'}` : 'Not Specified'}
                </div>
                <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: '#475569' }}>
                    PPC (Pack Per Cotton / Carton): <strong style={{ color: '#047857', fontSize: '13px' }}>{viewingProduct.ppc || 1} packs/carton</strong>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const target = viewingProduct;
                      setViewingProduct(null);
                      setEditingProduct(target);
                    }}
                    style={{ color: '#047857', backgroundColor: '#ECFDF5', fontSize: '11px', height: '22px', padding: '0 8px', border: '1px solid #A7F3D0' }}
                  >
                    Edit PPC
                  </Button>
                </div>
                <div style={{ marginTop: '4px', color: '#475569' }}>
                  Packaging Material: <strong>{viewingProduct.packagingMaterial?.materialName || 'None Assigned'}</strong>
                </div>
                {viewingProduct.packagingMaterial?.materialCode && (
                  <div style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '0.75rem', color: '#64748B' }}>
                    Material Code: {viewingProduct.packagingMaterial.materialCode}
                  </div>
                )}
              </div>
            </div>

            {!isParentActive ? (
              (() => {
                const isTransferred = Boolean(
                  viewingProduct.customFields?.sourceCompanyName ||
                  viewingProduct.customFields?.lastTransferredAt ||
                  viewingProduct.customFields?.transferredAt ||
                  viewingProduct.customFields?.intercompanyTransferRate ||
                  viewingProduct.customFields?.lastTransferRate
                );
                return (
                  <div style={{ padding: '16px', background: '#FFFFFF', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                      <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isTransferred ? 'Intercompany Receipt & Sourcing' : 'Company Product Origin'}
                      </h4>
                      <span style={{ fontSize: '11px', color: isTransferred ? '#059669' : '#0369A1', fontWeight: 600 }}>
                        {isTransferred ? 'Received from Shehswar' : `Direct Entry • ${activeCompany?.name || 'Company'}`}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                      <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>SOURCE ENTITY</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '4px' }}>
                          {isTransferred
                            ? (viewingProduct.customFields?.sourceCompanyName || 'Shehswar Group (Parent)')
                            : (activeCompany?.name || 'Direct Company Entry')}
                        </div>
                      </div>
                      <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>
                          {isTransferred ? 'INTERCOMPANY TRANSFER RATE' : 'CATALOG COST'}
                        </div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#059669', marginTop: '4px', fontFamily: 'var(--font-mono, monospace)' }}>
                          PKR {Number(viewingProduct.standardCost || viewingProduct.customFields?.lastTransferRate || viewingProduct.customFields?.intercompanyTransferRate || 0).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>ACTIVE BATCH NUMBER</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#2563EB', marginTop: '4px', fontFamily: 'var(--font-mono, monospace)' }}>
                          {viewingProduct.batches?.[0]?.batchNumber || viewingProduct.customFields?.batchNumber || 'Not Assigned'}
                        </div>
                      </div>
                      <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>CURRENT WAREHOUSE STOCK</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '4px', fontFamily: 'var(--font-mono, monospace)' }}>
                          {Number(viewingProduct.availableStock || 0).toLocaleString()} {viewingProduct.packingUnit || 'Units'}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()
            ) : (
              <>
                {/* COST HISTORY TABLE (Requirement 14) */}
                <div style={{ padding: '16px', background: '#FFFFFF', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Cost History
                    </h4>
                    <span style={{ fontSize: '11px', color: '#64748B' }}>
                      {(productCostHistory?.history || []).length} Recorded cost change(s)
                    </span>
                  </div>

                  {isLoadingProductCostHistory ? (
                    <div style={{ padding: '20px', textAlign: 'center', color: '#64748B' }}>Loading cost history...</div>
                  ) : (productCostHistory?.history || []).length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#94A3B8', fontSize: '12.5px', background: '#F8FAFC', borderRadius: '6px' }}>
                      No historical cost transitions recorded yet. Costings finalized with &ldquo;Add Cost to Product&rdquo; will show here.
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                        <thead>
                          <tr style={{ background: '#F8FAFC', borderBottom: '1.5px solid #E2E8F0' }}>
                            <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700, color: '#475569' }}>Date</th>
                            <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 700, color: '#475569' }}>Batch</th>
                            <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569' }}>Previous Cost</th>
                            <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569' }}>New Cost</th>
                            <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#475569' }}>Difference</th>
                          </tr>
                        </thead>
                        <tbody>
                          {productCostHistory.history.map((h: any, idx: number) => (
                            <tr key={h.id || idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                              <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono, monospace)', color: '#64748B' }}>
                                {h.date ? h.date.split('T')[0] : ''}
                              </td>
                              <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono, monospace)', fontWeight: 700, color: '#1D4ED8' }}>
                                {h.batchNumber || '—'}
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)', color: '#64748B' }}>
                                {h.previousCost !== null ? `PKR ${Number(h.previousCost).toFixed(2)}` : '—'}
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)', fontWeight: 800, color: '#059669' }}>
                                PKR {Number(h.newCost).toFixed(2)}
                              </td>
                              <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)', fontWeight: 700 }}>
                                {h.costDifference !== null ? (
                                  <span style={{ color: h.costDifference > 0 ? '#DC2626' : h.costDifference < 0 ? '#059669' : '#64748B' }}>
                                    {h.costDifference > 0 ? `+PKR ${Number(h.costDifference).toFixed(2)}` : `PKR ${Number(h.costDifference).toFixed(2)}`}
                                    {h.costDifferencePct !== null && ` (${h.costDifferencePct}%)`}
                                  </span>
                                ) : (
                                  <span style={{ color: '#94A3B8' }}>—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* RECIPE HISTORY SECTION (Requirement 14) */}
                <div style={{ padding: '16px', background: '#FFFFFF', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Recipe History
                    </h4>
                    <span style={{ fontSize: '11px', color: '#64748B' }}>
                      Immutable Production Compositions
                    </span>
                  </div>

                  {isLoadingProductCostHistory ? (
                    <div style={{ padding: '20px', textAlign: 'center', color: '#64748B' }}>Loading recipes...</div>
                  ) : (productCostHistory?.history || []).length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#94A3B8', fontSize: '12.5px', background: '#F8FAFC', borderRadius: '6px' }}>
                      No saved costing recipes found for this product. Cost this product in the Costing Engine to generate recipes.
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                      {productCostHistory.history.map((h: any, idx: number) => (
                        <div
                          key={h.id || idx}
                          style={{
                            padding: '12px',
                            borderRadius: '8px',
                            border: '1px solid #E2E8F0',
                            background: '#F8FAFC',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '11px', fontFamily: 'var(--font-mono, monospace)', color: '#64748B' }}>
                              {h.date ? h.date.split('T')[0] : ''}
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#0F766E', fontFamily: 'var(--font-mono, monospace)' }}>
                              {h.costingCode}
                            </span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>Batch: {h.batchNumber}</span>
                            <span style={{ fontSize: '13px', fontWeight: 800, color: '#059669', fontFamily: 'var(--font-mono, monospace)' }}>
                              PKR {Number(h.newCost).toFixed(2)}
                            </span>
                          </div>
                          <div style={{ marginTop: '4px' }}>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setViewingRecipeRecord(h)}
                              style={{ width: '100%', justifyContent: 'center', fontSize: '11.5px', height: '28px' }}
                            >
                              <IconEye size={12} style={{ marginRight: '4px' }} />
                              View Recipe
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {viewingProduct.customFields && Object.keys(viewingProduct.customFields).length > 0 && (
              <div style={{ padding: '12px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600, textTransform: 'uppercase', marginBottom: '8px' }}>
                  Dynamic File Import Fields (customFields)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px' }}>
                  {Object.entries(viewingProduct.customFields).map(([k, v]) => (
                    <div key={k} style={{ padding: '6px 10px', background: '#FFFFFF', borderRadius: '6px', border: '1px solid #E2E8F0', fontSize: '0.78rem' }}>
                      <span style={{ color: '#64748B', display: 'block', fontSize: '0.7rem' }}>{k}</span>
                      <strong style={{ color: '#0F172A' }}>{String(v)}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Viewing Specific Recipe Snapshot Modal */}
      {viewingRecipeRecord && (
        <Modal
          isOpen={true}
          onClose={() => setViewingRecipeRecord(null)}
          title={`Recipe Snapshot — ${viewingRecipeRecord.costingCode}`}
          description={`Immutable formulation recipe for Batch ${viewingRecipeRecord.batchNumber}`}
          size="lg"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', padding: '12px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
              <div>
                <span style={{ fontSize: '11px', color: '#64748B', textTransform: 'uppercase' }}>Date:</span>
                <p style={{ margin: '2px 0 0', fontWeight: 700 }}>{viewingRecipeRecord.date ? viewingRecipeRecord.date.split('T')[0] : ''}</p>
              </div>
              <div>
                <span style={{ fontSize: '11px', color: '#64748B', textTransform: 'uppercase' }}>Batch Number:</span>
                <p style={{ margin: '2px 0 0', fontWeight: 800, color: '#1D4ED8', fontFamily: 'var(--font-mono, monospace)' }}>
                  {viewingRecipeRecord.batchNumber}
                </p>
              </div>
              <div>
                <span style={{ fontSize: '11px', color: '#64748B', textTransform: 'uppercase' }}>Batch Output:</span>
                <p style={{ margin: '2px 0 0', fontWeight: 800, fontFamily: 'var(--font-mono, monospace)' }}>
                  {Number(viewingRecipeRecord.batchOutputQuantity).toLocaleString()} units
                </p>
              </div>
              <div>
                <span style={{ fontSize: '11px', color: '#64748B', textTransform: 'uppercase' }}>Unit Cost:</span>
                <p style={{ margin: '2px 0 0', fontWeight: 900, color: '#059669', fontFamily: 'var(--font-mono, monospace)' }}>
                  PKR {Number(viewingRecipeRecord.newCost).toFixed(2)}
                </p>
              </div>
            </div>

            <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ background: '#F1F5F9', borderBottom: '1px solid #CBD5E1' }}>
                    <th style={{ padding: '8px 10px', textAlign: 'center', width: '35px' }}>#</th>
                    <th style={{ padding: '8px 10px', textAlign: 'left' }}>Component Name</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>Type</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', width: '80px' }}>Qty</th>
                    <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>UoM</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', width: '100px' }}>Rate (PKR)</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', width: '110px' }}>Cost (PKR)</th>
                  </tr>
                </thead>
                <tbody>
                  {(viewingRecipeRecord.lines || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: '24px', textAlign: 'center', color: '#94A3B8' }}>
                        No individual line items detailed in this voucher snapshot.
                      </td>
                    </tr>
                  ) : (
                    viewingRecipeRecord.lines.map((l: any, i: number) => (
                      <tr key={i} style={{ borderBottom: '1px solid #F1F5F9' }}>
                        <td style={{ padding: '8px 10px', textAlign: 'center', color: '#94A3B8' }}>{i + 1}</td>
                        <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0F172A' }}>
                          {l.materialName}
                          {l.sourcePoNumber && (
                            <span style={{ display: 'block', fontSize: '10.5px', color: '#059669', fontFamily: 'var(--font-mono, monospace)' }}>
                              PO: {l.sourcePoNumber} ({l.vendorName || ''})
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                          <span style={{ padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 700, backgroundColor: '#F1F5F9' }}>
                            {l.type}
                          </span>
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)' }}>
                          {Number(l.quantity).toLocaleString()}
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'center', fontFamily: 'var(--font-mono, monospace)' }}>
                          {l.uom || 'LTR'}
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)' }}>
                          {Number(l.rate).toLocaleString()}
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono, monospace)', fontWeight: 700 }}>
                          {Number(l.cost).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ECFDF5', padding: '12px 16px', borderRadius: '8px', border: '1px solid #A7F3D0' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: '#065F46' }}>TOTAL BATCH COST:</span>
              <strong style={{ fontSize: '16px', fontFamily: 'var(--font-mono, monospace)', color: '#047857' }}>
                PKR {Number(viewingRecipeRecord.totalBatchCost).toLocaleString()}
              </strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '6px' }}>
              <Button variant="outline" size="sm" onClick={() => setViewingRecipeRecord(null)}>
                Close Recipe
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Product Deletion Confirmation Modal */}
      {productToDelete && (
        <Modal
          isOpen={!!productToDelete}
          onClose={() => !isDeleting && setProductToDelete(null)}
          title="Delete Finished Product"
          description="Are you sure you want to delete this finished product? This action cannot be undone."
          size="sm"
          footer={
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', width: '100%' }}>
              <Button variant="secondary" size="sm" onClick={() => setProductToDelete(null)} disabled={isDeleting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleConfirmDelete}
                isLoading={isDeleting}
                style={{ backgroundColor: '#DC2626', borderColor: '#DC2626', color: '#fff' }}
              >
                Delete Product
              </Button>
            </div>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                padding: '12px 14px',
                background: '#FEF2F2',
                borderRadius: '8px',
                border: '1px solid #FEE2E2',
              }}
            >
              <div style={{ fontWeight: 700, color: '#991B1B', fontSize: '0.9rem' }}>
                {productToDelete.productName}
              </div>
              <div
                style={{
                  fontSize: '0.78rem',
                  color: '#B91C1C',
                  marginTop: '3px',
                  fontFamily: 'var(--font-mono, monospace)',
                }}
              >
                Code: {productToDelete.productCode}
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  marginTop: '8px',
                  paddingTop: '8px',
                  borderTop: '1px solid #FECACA',
                  fontSize: '0.78rem',
                  color: '#991B1B',
                }}
              >
                <div>
                  Pack Size: <strong>{productToDelete.packingQuantity ? `${productToDelete.packingQuantity} ${productToDelete.packingUnit || ''}` : 'N/A'}</strong>
                </div>
                <span>•</span>
                <div>
                  PPC (Pack Per Cotton / Carton): <strong>{productToDelete.ppc || 1}</strong>
                </div>
              </div>
            </div>
            <p style={{ fontSize: '0.82rem', color: '#64748B', margin: 0, lineHeight: 1.4 }}>
              This will permanently delete or deactivate this finished product from the master catalog.
            </p>
          </div>
        </Modal>
      )}

      {/* Dedicated Add Finished Product Modal */}
      <AddFinishedProductModal
        isOpen={isAddItemOpen}
        onClose={() => setIsAddItemOpen(false)}
        onProductCreated={() => {
          setIsAddItemOpen(false);
          loadData();
        }}
      />

      {/* Dedicated Edit Finished Product Modal */}
      {editingProduct && (
        <AddFinishedProductModal
          isOpen={!!editingProduct}
          onClose={() => setEditingProduct(null)}
          productToEdit={editingProduct}
          onProductUpdated={() => {
            setEditingProduct(null);
            loadData();
          }}
        />
      )}

      {/* Dynamic Product Import Modal */}
      <ProductImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportComplete={() => {
          setIsImportOpen(false);
          loadData();
        }}
      />

      {/* Product Batch Management Modal */}
      {batchModalProduct && (
        <AddBatchModal
          isOpen={Boolean(batchModalProduct)}
          onClose={() => setBatchModalProduct(null)}
          product={batchModalProduct}
          onBatchSaved={() => {
            setBatchModalProduct(null);
            loadData();
          }}
        />
      )}
    </ListPageTemplate>
  );
};
