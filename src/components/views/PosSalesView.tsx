import React, { useEffect, useState } from 'react';
import { Download, Minus, Package, Plus, Printer, RotateCcw, Search, ShoppingCart, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { downloadCsv, formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';
import { OFFICIAL_SUPPORT } from './SupportView.tsx';

interface CartLine {
  productId: string;
  name: string;
  sku: string;
  baseUnitId: string;
  baseUnitName: string;
  unitId: string;
  quantity: number;
  unitPrice: number;
  availableStock: number;
  expiredStock: number;
}

export function PosSalesView({
  slug,
  business,
  settings,
  permissions,
}: {
  slug: string;
  business: any;
  settings: any;
  permissions: Set<string>;
}) {
  const { language, isOnline } = useAuth();
  const [subTab, setSubTab] = useState<'pos' | 'history'>('pos');
  const [products, setProducts] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [conversions, setConversions] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [hasFinancialAccess, setHasFinancialAccess] = useState(false);

  const [search, setSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState('0');
  const [applyTax, setApplyTax] = useState(false);
  const [customerId, setCustomerId] = useState('');

  // Payment & split payment
  const [payMethod1, setPayMethod1] = useState('Cash');
  const [payAmount1, setPayAmount1] = useState('');
  const [showSplitPay, setShowSplitPay] = useState(false);
  const [payMethod2, setPayMethod2] = useState('Mobile Money');
  const [payAmount2, setPayAmount2] = useState('0');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  // Sales history filters
  const [historySearch, setHistorySearch] = useState('');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');

  const [pendingOfflineSales, setPendingOfflineSales] = useState<any[]>([]);
  const [receiptData, setReceiptData] = useState<{
    sale: any;
    items: any[];
    payments: any[];
    refunds?: any[];
    hasFinancialAccess?: boolean;
  } | null>(null);
  const [refundSale, setRefundSale] = useState<any | null>(null);
  const [refundItems, setRefundItems] = useState<any[]>([]);
  const [refundReason, setRefundReason] = useState('');
  const [refundCondition, setRefundCondition] = useState<'resellable' | 'damaged' | 'expired'>('resellable');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canRefund = permissions.has('sales.refund');
  const allowNegativeStock = Boolean(settings?.allow_negative_stock);
  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods_json || '["Cash","Mobile Money","Bank Transfer","Card"]');
    } catch {
      return ['Cash', 'Mobile Money', 'Bank Transfer', 'Card'];
    }
  })();

  const loadSalesHistory = async (searchQ = historySearch, fromQ = historyFrom, toQ = historyTo) => {
    const qs = new URLSearchParams();
    if (searchQ.trim()) qs.set('search', searchQ.trim());
    if (fromQ) qs.set('from', fromQ);
    if (toQ) qs.set('to', toQ);
    const salesRes = await apiRequest(`/api/businesses/${slug}/sales?${qs.toString()}`);
    setSales(salesRes.sales || []);
    setHasFinancialAccess(Boolean(salesRes.hasFinancialAccess));
  };

  const loadData = async () => {
    try {
      const [prodRes, unitRes] = await Promise.all([
        apiRequest(`/api/businesses/${slug}/products?status=active&pageSize=200`),
        apiRequest(`/api/businesses/${slug}/units`),
      ]);
      setProducts(prodRes.products || []);
      setUnits(unitRes.units || []);
      setConversions(unitRes.conversions || []);
      await loadSalesHistory();
      if (permissions.has('customers.manage')) {
        const custRes = await apiRequest(`/api/businesses/${slug}/customers`);
        setCustomers(custRes.customers || []);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug]);

  useEffect(() => {
    if (subTab === 'history') {
      loadSalesHistory().catch((err: any) => setError(err.message));
    }
  }, [historySearch, historyFrom, historyTo, subTab]);

  const getMultiplier = (baseUnitId: string, selectedUnitId: string): number => {
    if (!selectedUnitId || selectedUnitId === baseUnitId) return 1;
    const conv = conversions.find((c) => c.from_unit_id === selectedUnitId && c.to_unit_id === baseUnitId);
    if (conv) return Number(conv.multiplier);
    const rev = conversions.find((c) => c.from_unit_id === baseUnitId && c.to_unit_id === selectedUnitId);
    if (rev) return 1 / Number(rev.multiplier);
    return 1;
  };

  const addToCart = (p: any) => {
    setError('');
    setNotice('');
    const sellable = Number(p.sellable_stock ?? p.total_stock ?? 0);
    const expired = Number(p.expired_stock ?? 0);

    if (sellable <= 0) {
      if (expired > 0) {
        setError(
          language === 'rw'
            ? `"${p.name}" ifite ububiko bwarangiye gusa (${expired}). Ntishobora kugurishwa.`
            : `"${p.name}" only has expired stock (${expired}) and cannot be sold.`
        );
        return;
      }
      if (!allowNegativeStock) {
        setError(
          language === 'rw'
            ? `"${p.name}" yashize mu bubiko (0 ${p.unit_symbol || ''}).`
            : `"${p.name}" is out of stock (0 ${p.unit_symbol || ''}).`
        );
        return;
      }
    }

    setIdempotencyKey(crypto.randomUUID());
    setCart((prev) => {
      const existing = prev.find((c) => c.productId === p.id && c.unitId === p.base_unit_id);
      if (existing) {
        const mult = getMultiplier(existing.baseUnitId, existing.unitId);
        const nextBaseQty = (existing.quantity + 1) * mult;
        if (nextBaseQty > sellable && !allowNegativeStock) {
          setError(
            language === 'rw'
              ? `Ububiko buhari bwa "${p.name}" ni ${sellable} ${p.unit_symbol || ''} gusa.`
              : `Only ${sellable} ${p.unit_symbol || ''} available in stock for "${p.name}".`
          );
          return prev;
        }
        return prev.map((c) =>
          c.productId === p.id && c.unitId === p.base_unit_id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          sku: p.sku,
          baseUnitId: p.base_unit_id,
          baseUnitName: p.unit_symbol || p.unit_name || 'Unit',
          unitId: p.base_unit_id,
          quantity: 1,
          unitPrice: Number(p.selling_price),
          availableStock: sellable,
          expiredStock: expired,
        },
      ];
    });
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    const match = products.find((p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase());
    if (match) {
      addToCart(match);
      setBarcodeInput('');
    } else {
      setError(`No product matched barcode/SKU "${code}"`);
    }
  };

  const subtotal = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const discNum = Math.max(0, Number(discount || 0));
  const taxRate = applyTax ? Number(settings?.tax_rate ?? 0) : 0;
  const taxAmount = Number((((Math.max(0, subtotal - discNum)) * taxRate) / 100).toFixed(2));
  const total = Number((Math.max(0, subtotal - discNum) + taxAmount).toFixed(2));
  const paid1 = payAmount1 === '' ? total : Math.max(0, Number(payAmount1 || 0));
  const paid2 = showSplitPay ? Math.max(0, Number(payAmount2 || 0)) : 0;
  const totalPaid = paid1 + paid2;
  const changeAmount = Math.max(0, totalPaid - total);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    setError('');
    setNotice('');

    if (!allowNegativeStock) {
      for (const item of cart) {
        const mult = getMultiplier(item.baseUnitId, item.unitId);
        const needed = item.quantity * mult;
        if (needed > item.availableStock) {
          setError(
            language === 'rw'
              ? `Ububiko ntibuhagije kuri "${item.name}" (usabye ${needed}, uhari ni ${item.availableStock}).`
              : `Insufficient stock for "${item.name}" (requested ${needed}, available ${item.availableStock}).`
          );
          return;
        }
      }
    }

    setBusy(true);

    const payload = {
      idempotencyKey,
      customerId: customerId || null,
      discount: discNum,
      applyTax,
      items: cart.map((c) => ({
        productId: c.productId,
        quantity: c.quantity,
        unitId: c.unitId,
        unitPrice: c.unitPrice,
      })),
      payments: [
        { method: payMethod1, amount: paid1 },
        ...(paid2 > 0 ? [{ method: payMethod2, amount: paid2 }] : []),
      ],
    };

    if (!isOnline) {
      setPendingOfflineSales((prev) => [...prev, { ...payload, queuedAt: new Date().toISOString(), total }]);
      setCart([]);
      setIdempotencyKey(crypto.randomUUID());
      setNotice(
        language === 'rw'
          ? 'Ibyacurujwe byabitswe mu murongo utegereje interineti (ntibiremezwa na seriveri).'
          : 'Sale queued offline with unique ID. Sync when connection returns.'
      );
      setBusy(false);
      return;
    }

    try {
      const res = await apiRequest(`/api/businesses/${slug}/sales`, { method: 'POST', body: payload });
      setReceiptData({
        sale: res.sale,
        items: res.items,
        payments: res.payments,
        hasFinancialAccess,
      });
      setCart([]);
      setDiscount('0');
      setPayAmount1('');
      setPayAmount2('0');
      setShowSplitPay(false);
      setIdempotencyKey(crypto.randomUUID());
      setNotice(
        language === 'rw'
          ? `Igurisha ${res.sale?.transaction_number || ''} ryemejwe kandi ububiko n’imibare byavuguruwe.`
          : `Sale ${res.sale?.transaction_number || ''} confirmed. Stock and accounting updated.`
      );
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const syncOfflineQueue = async () => {
    setError('');
    setNotice('');
    const remaining: any[] = [];
    let syncedCount = 0;
    for (const salePayload of pendingOfflineSales) {
      try {
        await apiRequest(`/api/businesses/${slug}/sales`, { method: 'POST', body: salePayload });
        syncedCount += 1;
      } catch (err: any) {
        remaining.push({ ...salePayload, syncError: err.message });
      }
    }
    setPendingOfflineSales(remaining);
    if (syncedCount > 0) {
      setNotice(`Synced ${syncedCount} offline sale(s).`);
      loadData();
    }
    if (remaining.length > 0) {
      setError(`${remaining.length} queued sale(s) failed conflict/stock check.`);
    }
  };

  const openReceipt = async (saleId: string) => {
    const res = await apiRequest(`/api/businesses/${slug}/sales/${saleId}`);
    setReceiptData(res);
  };

  const openRefundDialog = async (saleId: string) => {
    const res = await apiRequest(`/api/businesses/${slug}/sales/${saleId}`);
    setRefundSale(res.sale);
    setRefundItems(res.items || []);
    setRefundReason('');
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundSale || refundItems.length === 0) return;
    setError('');
    try {
      await apiRequest(`/api/businesses/${slug}/sales/${refundSale.id}/refunds`, {
        method: 'POST',
        body: {
          refundType: 'full',
          reason: refundReason,
          items: refundItems
            .filter((i) => i.product_id)
            .map((i) => ({
              productId: i.product_id,
              quantity: Number(i.quantity),
              condition: refundCondition,
              refundAmount: Number(i.line_total),
            })),
        },
      });
      setRefundSale(null);
      setNotice(language === 'rw' ? 'Gusubiza amafaranga byemejwe.' : 'Refund approved and recorded.');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const filteredProducts = products.filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.barcode || '').includes(q);
  });

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-slate-900">
            {t(language, 'salesModuleTitle')}
          </h1>
          <p className="text-xs text-slate-500">
            {language === 'rw'
              ? 'Gucuruza, kubona ububiko buhari, gusohora inyemezabuguzi, no kugenzura amateka y’ibyagurishijwe.'
              : 'Create sales, verify live stock, print receipts, and review immutable sales history.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('pos')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                subTab === 'pos' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t(language, 'newSale')}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('history')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                subTab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t(language, 'salesHistory')}
            </button>
          </div>

          {pendingOfflineSales.length > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueue}
              disabled={!isOnline}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-md disabled:opacity-50 cursor-pointer"
            >
              {t(language, 'syncPending')} ({pendingOfflineSales.length})
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      {/* Printable Receipt & Sale Details Modal */}
      {receiptData && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="text-center border-b border-slate-200 pb-3 space-y-0.5">
              <div className="font-display text-lg font-bold text-slate-900">{business.name}</div>
              <div className="text-[11px] font-mono text-slate-500">ID: {business.slug}</div>
              <div className="text-xs text-slate-500">
                {business.address} · {business.phone}
              </div>
              <div className="text-xs font-mono font-semibold text-slate-800 pt-1">
                {receiptData.sale.transaction_number}
              </div>
              <div className="text-[11px] text-slate-500">
                {formatDateTime(receiptData.sale.created_at, business.timezone)}
              </div>
              <div className="text-[11px] text-slate-600">
                {receiptData.sale.cashier_name ? `${language === 'rw' ? 'Umucuruzi' : 'Cashier'}: ${receiptData.sale.cashier_name}` : ''}
                {receiptData.sale.customer_name ? ` · ${receiptData.sale.customer_name}` : ''}
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {receiptData.items.map((item) => (
                <div key={item.id} className="py-2 flex justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-900">{item.product_name}</div>
                    <div className="text-slate-500 font-mono">
                      {item.quantity} {item.unit_name} × {formatMoney(item.unit_price, business.currency)}
                    </div>
                    {receiptData.hasFinancialAccess && item.cogs_amount !== undefined && (
                      <div className="text-[10px] text-slate-400 font-mono no-print">
                        COGS: {formatMoney(item.cogs_amount, business.currency)}
                      </div>
                    )}
                  </div>
                  <div className="font-mono tabular-nums font-semibold">
                    {formatMoney(item.line_total, business.currency)}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">{t(language, 'subtotal')}</span>
                <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.subtotal, business.currency)}</span>
              </div>
              {Number(receiptData.sale.discount) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">{t(language, 'discount')}</span>
                  <span className="font-mono tabular-nums">-{formatMoney(receiptData.sale.discount, business.currency)}</span>
                </div>
              )}
              {Number(receiptData.sale.tax) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">{t(language, 'taxLabel')}</span>
                  <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.tax, business.currency)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-1">
                <span>TOTAL</span>
                <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.total, business.currency)}</span>
              </div>
              {receiptData.hasFinancialAccess && receiptData.sale.cogs_total !== undefined && (
                <div className="flex justify-between text-[11px] text-slate-500 no-print">
                  <span>{t(language, 'costOfGoodsSold')}</span>
                  <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.cogs_total, business.currency)}</span>
                </div>
              )}
              {receiptData.payments?.length > 0 && (
                <div className="pt-1 space-y-0.5 text-slate-600">
                  {receiptData.payments.map((p: any, idx: number) => (
                    <div key={p.id || idx} className="flex justify-between">
                      <span>
                        {t(language, 'paymentMethod')}: {p.method}
                      </span>
                      <span className="font-mono tabular-nums">{formatMoney(p.amount, business.currency)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>{t(language, 'amountReceived')}</span>
                <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.paid_amount, business.currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>{t(language, 'changeLabel')}</span>
                <span className="font-mono tabular-nums">{formatMoney(receiptData.sale.change_amount, business.currency)}</span>
              </div>
            </div>

            {settings?.receipt_footer && (
              <p className="text-center text-xs text-slate-500 border-t border-slate-100 pt-3">{settings.receipt_footer}</p>
            )}

            <div className="text-center text-[10px] text-slate-400 border-t border-slate-100 pt-2">
              {OFFICIAL_SUPPORT.title}: {OFFICIAL_SUPPORT.email} · {OFFICIAL_SUPPORT.phone}
            </div>

            <div className="flex gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {t(language, 'printReceipt')}
              </button>
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-md cursor-pointer"
              >
                {t(language, 'cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Refund Approval Modal */}
      {refundSale && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleRefundSubmit} className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              Refund: {refundSale.transaction_number}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Returned Goods Condition</label>
              <select
                value={refundCondition}
                onChange={(e) => setRefundCondition(e.target.value as any)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="resellable">Resellable (Restore to Stock)</option>
                <option value="damaged">Damaged (Do NOT add to sellable stock)</option>
                <option value="expired">Expired (Do NOT add to sellable stock)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Return Reason</label>
              <input
                type="text"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundSale(null)} className="px-3 py-2 text-xs border border-slate-300 rounded-md cursor-pointer">
                {t(language, 'cancel')}
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-red-600 text-white rounded-md cursor-pointer">
                Approve Refund
              </button>
            </div>
          </form>
        </div>
      )}

      {subTab === 'pos' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Product Selection Grid */}
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t(language, 'productSearch')}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                />
              </div>
              <form onSubmit={handleBarcodeSubmit}>
                <input
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder={language === 'rw' ? 'Soma Barcode cyangwa SKU + Enter' : 'Scan Barcode / SKU + Enter'}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white font-mono"
                />
              </form>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const avail = Number(p.sellable_stock ?? p.total_stock ?? 0);
                const expiredQty = Number(p.expired_stock ?? 0);
                const unavailable = avail <= 0 && !allowNegativeStock;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addToCart(p)}
                    className={`bg-white border rounded-xl p-3 text-left transition-colors flex flex-col gap-2 cursor-pointer ${
                      unavailable
                        ? 'border-slate-200 opacity-70 hover:border-red-300'
                        : 'border-slate-200 hover:border-teal-600'
                    }`}
                  >
                    <div className="aspect-square rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center">
                      {p.image_url ? (
                        <img src={p.image_url} alt={p.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                      ) : (
                        <Package className="w-6 h-6 text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 truncate">{p.name}</div>
                      <div
                        className={`text-[11px] font-mono tabular-nums ${
                          avail <= 0 ? 'text-red-600 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {t(language, 'availableStock')}: {avail} {p.unit_symbol}
                      </div>
                      {expiredQty > 0 && (
                        <div className="text-[10px] font-mono text-amber-700">
                          {t(language, 'expiredItems')}: {expiredQty}
                        </div>
                      )}
                      <div className="text-xs font-bold font-mono tabular-nums text-teal-800 pt-0.5">
                        {formatMoney(p.selling_price, business.currency)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cart & Payment Checkout */}
          <form onSubmit={handleCheckout} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                <span>{t(language, 'shoppingCart')}</span>
              </div>
              <span className="text-xs font-mono text-slate-500">{cart.length} items</span>
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {cart.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  {language === 'rw' ? 'Kanda ku gicuruzwa kugira ngo ucyongere hano.' : 'Select products to add to cart.'}
                </p>
              ) : (
                cart.map((item, idx) => (
                  <div key={`${item.productId}-${idx}`} className="py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {t(language, 'availableStock')}: {item.availableStock} {item.baseUnitName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIdempotencyKey(crypto.randomUUID());
                          setCart((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-12 gap-1.5 items-center text-xs">
                      <div className="col-span-5 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setIdempotencyKey(crypto.randomUUID());
                            setCart((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, quantity: Math.max(0.1, Number((c.quantity - 1).toFixed(2))) } : c))
                            );
                          }}
                          className="p-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={item.quantity}
                          onChange={(e) => {
                            const q = Math.max(0.1, Number(e.target.value || 1));
                            setIdempotencyKey(crypto.randomUUID());
                            setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, quantity: q } : c)));
                          }}
                          className="w-full px-1.5 py-1 border border-slate-300 rounded font-mono text-center"
                          aria-label={t(language, 'quantity')}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setIdempotencyKey(crypto.randomUUID());
                            setCart((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, quantity: Number((c.quantity + 1).toFixed(2)) } : c))
                            );
                          }}
                          className="p-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <select
                        value={item.unitId}
                        onChange={(e) => {
                          const nextUnitId = e.target.value;
                          const prod = products.find((p) => p.id === item.productId);
                          const mult = getMultiplier(item.baseUnitId, nextUnitId);
                          const baseSell = prod ? Number(prod.selling_price) : item.unitPrice;
                          setIdempotencyKey(crypto.randomUUID());
                          setCart((prev) =>
                            prev.map((c, i) =>
                              i === idx ? { ...c, unitId: nextUnitId, unitPrice: baseSell * mult } : c
                            )
                          );
                        }}
                        className="col-span-3 px-1.5 py-1 border border-slate-300 rounded bg-white"
                        aria-label={t(language, 'unitLabel')}
                      >
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.symbol}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0"
                        value={item.unitPrice}
                        onChange={(e) => {
                          const price = Math.max(0, Number(e.target.value || 0));
                          setIdempotencyKey(crypto.randomUUID());
                          setCart((prev) => prev.map((c, i) => (i === idx ? { ...c, unitPrice: price } : c)));
                        }}
                        className="col-span-4 px-1.5 py-1 border border-slate-300 rounded font-mono text-right"
                        aria-label={t(language, 'sellingPrice')}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>{t(language, 'sellingPrice')}</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-800">
                        {formatMoney(item.quantity * item.unitPrice, business.currency)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Customer, Discount & Tax */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">{t(language, 'nav_customers')}</label>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  <option value="">{language === 'rw' ? 'Umukiriya usanzwe (Walk-in)' : 'Walk-in Customer'}</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">{t(language, 'discount')}</label>
                <input
                  type="number"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={applyTax} onChange={(e) => setApplyTax(e.target.checked)} />
              <span>
                {t(language, 'taxLabel')} ({settings?.tax_rate ?? 18}%)
              </span>
            </label>

            {/* Totals Summary */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">{t(language, 'subtotal')}</span>
                <span className="font-mono tabular-nums">{formatMoney(subtotal, business.currency)}</span>
              </div>
              {discNum > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">{t(language, 'discount')}</span>
                  <span className="font-mono tabular-nums">-{formatMoney(discNum, business.currency)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">{t(language, 'taxLabel')}</span>
                <span className="font-mono tabular-nums">{formatMoney(taxAmount, business.currency)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 pt-1 border-t border-slate-200">
                <span>{t(language, 'totalAmount')}</span>
                <span className="font-mono tabular-nums text-teal-800">{formatMoney(total, business.currency)}</span>
              </div>
            </div>

            {/* Payment Method, Amount Received & Change */}
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">{t(language, 'paymentMethod')}</span>
                <button
                  type="button"
                  onClick={() => setShowSplitPay((prev) => !prev)}
                  className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  {showSplitPay
                    ? language === 'rw'
                      ? 'Uburyo Bumwe'
                      : 'Single Payment'
                    : language === 'rw'
                    ? '+ Kwishyura mu Buryo Bwinshi'
                    : '+ Split Payment'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{t(language, 'paymentMethod')}</label>
                  <select
                    value={payMethod1}
                    onChange={(e) => setPayMethod1(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{t(language, 'amountReceived')}</label>
                  <input
                    type="number"
                    min="0"
                    value={payAmount1}
                    onChange={(e) => setPayAmount1(e.target.value)}
                    placeholder={String(total)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
              {showSplitPay && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={payMethod2}
                    onChange={(e) => setPayMethod2(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    value={payAmount2}
                    onChange={(e) => setPayAmount2(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              )}
              <div className="flex justify-between text-slate-700 pt-1 font-medium">
                <span>{t(language, 'changeLabel')}</span>
                <span className="font-mono tabular-nums font-semibold">{formatMoney(changeAmount, business.currency)}</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || cart.length === 0}
              className="w-full py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
            >
              {busy ? t(language, 'loading') : t(language, 'confirmSale')}
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Sales History Search & Date Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={language === 'rw' ? 'Shakisha TXN #, igicuruzwa...' : 'Search TXN #, product, customer...'}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-56"
                />
              </div>
              <input
                type="date"
                value={historyFrom}
                onChange={(e) => setHistoryFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="date"
                value={historyTo}
                onChange={(e) => setHistoryTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
              />
              {(historySearch || historyFrom || historyTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setHistorySearch('');
                    setHistoryFrom('');
                    setHistoryTo('');
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `${slug}-sales-history.csv`,
                  ['TXN #', 'Date', 'Cashier', 'Customer', 'Payment', 'Subtotal', 'Discount', 'Tax', 'Total', 'Status'],
                  sales.map((s) => [
                    s.transaction_number,
                    s.created_at,
                    s.cashier_name,
                    s.customer_name || 'Walk-in',
                    s.payment_methods || '',
                    s.subtotal,
                    s.discount,
                    s.tax,
                    s.total,
                    s.status,
                  ])
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {t(language, 'exportCsv')}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">TXN #</th>
                    <th className="px-4 py-3 font-semibold">{language === 'rw' ? 'Itariki' : 'Date'}</th>
                    <th className="px-4 py-3 font-semibold">{language === 'rw' ? 'Umucuruzi' : 'Cashier'}</th>
                    <th className="px-4 py-3 font-semibold">{t(language, 'nav_customers')}</th>
                    <th className="px-4 py-3 font-semibold">{t(language, 'paymentMethod')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{t(language, 'totalAmount')}</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">{language === 'rw' ? 'Ibikorwa' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sales.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                        {t(language, 'noData')}
                      </td>
                    </tr>
                  ) : (
                    sales.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{s.transaction_number}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {formatDateTime(s.created_at, business.timezone)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{s.cashier_name}</td>
                        <td className="px-4 py-2.5 text-slate-600">{s.customer_name || 'Walk-in'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{s.payment_methods || 'Cash'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                          {formatMoney(s.total, business.currency)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-700">{s.status}</td>
                        <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openReceipt(s.id)}
                            className="text-teal-700 hover:underline font-medium cursor-pointer"
                          >
                            {t(language, 'saleDetails')}
                          </button>
                          {canRefund && s.status !== 'refunded' && (
                            <button
                              type="button"
                              onClick={() => openRefundDialog(s.id)}
                              className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
