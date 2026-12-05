import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function InventoryExpirationView({
  slug,
  business,
  branches,
  warehouses,
  permissions,
  mode,
}: {
  slug: string;
  business: any;
  branches: any[];
  warehouses: any[];
  permissions: Set<string>;
  mode: 'inventory' | 'expiration';
}) {
  const { language } = useAuth();
  const [batches, setBatches] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [expiryFilter, setExpiryFilter] = useState(mode === 'expiration' ? 'all' : 'active_stock');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Receive New Batch form
  const [rxProductId, setRxProductId] = useState('');
  const [rxQty, setRxQty] = useState('10');
  const [rxBatchNum, setRxBatchNum] = useState('');
  const [rxDateReceived, setRxDateReceived] = useState(new Date().toISOString().slice(0, 10));
  const [rxPurchaseDate, setRxPurchaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [rxExpirationDate, setRxExpirationDate] = useState('');
  const [rxCost, setRxCost] = useState('0');
  const [rxBranchId, setRxBranchId] = useState('');
  const [rxWarehouseId, setRxWarehouseId] = useState('');

  // Stock Adjustment form
  const [adjBatchId, setAdjBatchId] = useState('');
  const [adjType, setAdjType] = useState('DAMAGED');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  // Physical Stock Count Reconciliation
  const [cntProductId, setCntProductId] = useState('');
  const [cntQty, setCntQty] = useState('0');

  const canAdjust = permissions.has('inventory.adjust');

  const loadData = async () => {
    try {
      const [batchRes, movRes, prodRes] = await Promise.all([
        apiRequest(`/api/businesses/${slug}/batches?filter=${expiryFilter}`),
        apiRequest(`/api/businesses/${slug}/stock-movements`),
        apiRequest(`/api/businesses/${slug}/products?pageSize=200`),
      ]);
      setBatches(batchRes.batches || []);
      setMovements(movRes.movements || []);
      setProducts(prodRes.products || []);
      if (prodRes.products?.length > 0 && !rxProductId) {
        setRxProductId(prodRes.products[0].id);
        setRxCost(String(prodRes.products[0].purchase_price));
        setCntProductId(prodRes.products[0].id);
      }
      if (batchRes.batches?.length > 0 && !adjBatchId) {
        setAdjBatchId(batchRes.batches[0].id);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, expiryFilter]);

  const handleReceiveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/businesses/${slug}/batches`, {
        method: 'POST',
        body: {
          productId: rxProductId,
          quantity: Number(rxQty),
          batchNumber: rxBatchNum || undefined,
          dateReceived: rxDateReceived,
          purchaseDate: rxPurchaseDate,
          expirationDate: rxExpirationDate || null,
          purchasePrice: Number(rxCost),
          branchId: rxBranchId || branches[0]?.id || null,
          warehouseId: rxWarehouseId || warehouses[0]?.id || null,
        },
      });
      setRxBatchNum('');
      setNotice(language === 'rw' ? 'Icyiciro gishya cy’ububiko cyabitswe neza.' : 'New independent batch recorded.');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const batch = batches.find((b) => b.id === adjBatchId);
    if (!batch) return;
    try {
      await apiRequest(`/api/businesses/${slug}/stock-adjustments`, {
        method: 'POST',
        body: {
          productId: batch.product_id,
          batchId: batch.id,
          movementType: adjType,
          quantity: Number(adjQty),
          reason: adjReason,
        },
      });
      setAdjReason('');
      setNotice(language === 'rw' ? 'Ububiko bwavuguruwe mu gitabo.' : 'Stock adjustment recorded in ledger.');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleStockCount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest(`/api/businesses/${slug}/stock-counts`, {
        method: 'POST',
        body: { productId: cntProductId, countedQuantity: Number(cntQty) },
      });
      setNotice(`Count saved. Variance: ${res.variance}`);
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const bucketLabels: Record<string, { label: string; color: string }> = {
    expired: { label: language === 'rw' ? 'Byarangiye' : 'Expired', color: 'text-red-700 font-semibold' },
    today: { label: language === 'rw' ? 'Birangira uyu munsi' : 'Expires Today', color: 'text-red-700 font-semibold' },
    within_7: { label: language === 'rw' ? 'Mu minsi 7' : 'Within 7 Days', color: 'text-amber-700 font-semibold' },
    within_30: { label: language === 'rw' ? 'Mu minsi 30' : 'Within 30 Days', color: 'text-amber-700' },
    within_60: { label: language === 'rw' ? 'Mu minsi 60' : 'Within 60 Days', color: 'text-slate-700' },
    longer: { label: language === 'rw' ? 'Igihe kirekire' : 'Long Shelf Life', color: 'text-emerald-700' },
    no_expiry: { label: language === 'rw' ? 'Nta tariki yo kurangira' : 'No Expiration Date', color: 'text-slate-500' },
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      {/* Expiration Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          ['all', language === 'rw' ? 'Byose' : 'All Batches'],
          ['expired', language === 'rw' ? 'Byarangiye' : 'Expired'],
          ['today', language === 'rw' ? 'Uyu munsi' : 'Today'],
          ['within_7', '<= 7d'],
          ['within_30', '<= 30d'],
          ['within_60', '<= 60d'],
          ['longer', '> 60d'],
          ['no_expiry', language === 'rw' ? 'Nta tariki' : 'No Expiry'],
        ].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setExpiryFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
              expiryFilter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Batches Table (Independent Batch Records + Exact Days Remaining) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">
            {language === 'rw' ? 'Ibyiciro by’Ububiko (FEFO & Itariki yo Kurangira)' : 'Independent Stock Batches & FEFO Queue'}
          </h2>
          <span className="text-xs text-slate-500 font-mono">{batches.length} batches</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Batch</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Igicuruzwa' : 'Product'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Yakiriwe' : 'Date Received'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Izarangira' : 'Expiration Date'}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{language === 'rw' ? 'Iminsi isigaye' : 'Days Remaining'}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{language === 'rw' ? 'Byakiriwe' : 'Received'}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{language === 'rw' ? 'Bisigaye' : 'Remaining'}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{language === 'rw' ? 'Ikiguzi' : 'Unit Cost'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Imiterere' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => {
                const statusMeta = bucketLabels[b.expiry_bucket] || bucketLabels.no_expiry;
                return (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-700">{b.batch_number}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {b.product_name}
                      <span className="text-slate-400 font-mono ml-1.5">{b.sku}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{b.date_received}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{b.expiration_date || '—'}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${statusMeta.color}`}>
                      {b.days_remaining !== null ? `${b.days_remaining}d` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {b.quantity_received} {b.unit_symbol}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {b.remaining_quantity} {b.unit_symbol}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {formatMoney(b.purchase_price, business.currency)}
                    </td>
                    <td className={`px-4 py-2.5 ${statusMeta.color}`}>{statusMeta.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inventory Operations (Receive Batch, Adjust Stock, Physical Count) */}
      {canAdjust && mode === 'inventory' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleReceiveBatch} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">
              {language === 'rw' ? 'Kwakira Ububiko Bushya (Batch)' : 'Receive Independent Stock Batch'}
            </h3>
            <select
              value={rxProductId}
              onChange={(e) => {
                setRxProductId(e.target.value);
                const p = products.find((pr) => pr.id === e.target.value);
                if (p) setRxCost(String(p.purchase_price));
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.01"
                required
                value={rxQty}
                onChange={(e) => setRxQty(e.target.value)}
                placeholder="Qty"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={rxCost}
                onChange={(e) => setRxCost(e.target.value)}
                placeholder="Unit cost"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>
            <input
              type="text"
              value={rxBatchNum}
              onChange={(e) => setRxBatchNum(e.target.value)}
              placeholder="Batch number (auto if blank)"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{language === 'rw' ? 'Yakiriwe' : 'Date Received'}</label>
                <input
                  type="date"
                  required
                  value={rxDateReceived}
                  onChange={(e) => setRxDateReceived(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{language === 'rw' ? 'Izarangira' : 'Expiration'}</label>
                <input
                  type="date"
                  value={rxExpirationDate}
                  onChange={(e) => setRxExpirationDate(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <button type="submit" className="w-full py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              {t(language, 'receiveGoods')}
            </button>
          </form>

          <form onSubmit={handleAdjust} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">
              {language === 'rw' ? 'Guhindura / Gusohora Ibyangiritse' : 'Stock Adjustment / Damaged / Expired'}
            </h3>
            <select
              value={adjBatchId}
              onChange={(e) => setAdjBatchId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.product_name} · {b.batch_number} ({b.remaining_quantity} rem)
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="DAMAGED">Damaged Stock</option>
                <option value="EXPIRED">Expired Write-off</option>
                <option value="ISSUING">Internal Issuing</option>
                <option value="ADJUSTMENT">Manual Adjustment (+)</option>
              </select>
              <input
                type="number"
                step="0.01"
                required
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>
            <input
              type="text"
              required
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder={language === 'rw' ? 'Impamvu' : 'Reason for adjustment'}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <button type="submit" className="w-full py-2 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer">
              {t(language, 'save')}
            </button>
          </form>

          <form onSubmit={handleStockCount} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">
              {language === 'rw' ? 'Kubara Ububiko & Guhuza Imibare' : 'Stock Count & Reconciliation'}
            </h3>
            <select
              value={cntProductId}
              onChange={(e) => setCntProductId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (System: {p.total_stock})
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              required
              value={cntQty}
              onChange={(e) => setCntQty(e.target.value)}
              placeholder="Physical counted qty"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <button type="submit" className="w-full py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              {language === 'rw' ? 'Huza Ububiko' : 'Reconcile Stock'}
            </button>
          </form>
        </div>
      )}

      {/* Permanent Stock Movement Ledger */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="font-display text-sm font-bold text-slate-900">
            {language === 'rw' ? 'Igitabo cy’Imigendekere y’Ububiko (Stock Ledger)' : 'Permanent Stock Movement Ledger'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Itariki' : 'Timestamp'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Igicuruzwa' : 'Product'}</th>
                <th className="px-4 py-2.5 font-semibold">Batch</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Ubwoko' : 'Type'}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{language === 'rw' ? 'Umubare' : 'Qty'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Impamvu' : 'Reason'}</th>
                <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Uwabikoze' : 'User'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((mv) => (
                <tr key={mv.id}>
                  <td className="px-4 py-2 font-mono text-slate-500">{formatDateTime(mv.created_at, business.timezone)}</td>
                  <td className="px-4 py-2 font-medium text-slate-900">{mv.product_name}</td>
                  <td className="px-4 py-2 font-mono text-slate-600">{mv.batch_number || '—'}</td>
                  <td className="px-4 py-2 font-mono text-slate-700">{mv.movement_type}</td>
                  <td className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${Number(mv.quantity) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {Number(mv.quantity) > 0 ? `+${mv.quantity}` : mv.quantity}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{mv.reason}</td>
                  <td className="px-4 py-2 text-slate-600">{mv.user_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
