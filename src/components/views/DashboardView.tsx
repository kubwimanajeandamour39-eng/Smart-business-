import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function DashboardView({
  slug,
  business,
  branches,
  onNavigateTab,
}: {
  slug: string;
  business: any;
  branches: any[];
  onNavigateTab: (tab: string) => void;
}) {
  const { language } = useAuth();
  const [data, setData] = useState<any>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      if (branchId) params.set('branchId', branchId);
      const res = await apiRequest(`/api/businesses/${slug}/dashboard?${params.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [slug, fromDate, toDate, branchId]);

  const workspaceUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/b/${business.slug}` : business.businessUrl;

  const copyLink = () => {
    navigator.clipboard?.writeText(workspaceUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const m = data?.metrics || {};
  const hasFinancial = Boolean(data?.hasFinancialAccess);
  const currency = business.currency || 'RWF';

  const kpis = [
    { label: t(language, 'todaySales'), value: formatMoney(m.todaySales || 0, currency), tone: 'text-slate-900' },
    { label: t(language, 'monthlySales'), value: formatMoney(m.monthlySales || 0, currency), tone: 'text-slate-900' },
    ...(hasFinancial
      ? [
          {
            label: t(language, 'availableCashBalance'),
            value: formatMoney(m.availableCashBalance || 0, currency),
            tone: (m.availableCashBalance || 0) >= 0 ? 'text-teal-800' : 'text-red-700',
          },
        ]
      : []),
    { label: t(language, 'inventoryValue'), value: formatMoney(m.totalInventoryValue || 0, currency), tone: 'text-slate-900' },
    { label: t(language, 'totalStockQty'), value: Number(m.totalStockQuantity || 0).toLocaleString(), tone: 'text-slate-900' },
    ...(hasFinancial
      ? [
          { label: t(language, 'salesRevenue'), value: formatMoney(m.revenue || 0, currency), tone: 'text-slate-900' },
          { label: t(language, 'grossProfit'), value: formatMoney(m.grossProfit || 0, currency), tone: 'text-emerald-700' },
          { label: t(language, 'totalExpenses'), value: formatMoney(m.totalExpenses || 0, currency), tone: 'text-amber-700' },
          {
            label: t(language, 'netProfit'),
            value: formatMoney(m.netProfit || 0, currency),
            tone: (m.netProfit || 0) >= 0 ? 'text-emerald-700' : 'text-red-700',
          },
        ]
      : []),
    { label: t(language, 'totalProducts'), value: String(m.totalProducts ?? 0), tone: 'text-slate-900' },
    { label: t(language, 'totalCategories'), value: String(m.totalCategories ?? 0), tone: 'text-slate-900' },
    { label: t(language, 'lowStock'), value: String(m.lowStockCount ?? 0), tone: m.lowStockCount > 0 ? 'text-amber-700' : 'text-slate-900' },
    { label: t(language, 'expiringSoon'), value: String(m.expiringCount ?? 0), tone: m.expiringCount > 0 ? 'text-amber-700' : 'text-slate-900' },
    { label: t(language, 'expiredItems'), value: String(m.expiredCount ?? 0), tone: m.expiredCount > 0 ? 'text-red-700' : 'text-slate-900' },
  ];

  return (
    <div className="space-y-6">
      {/* Prominent Platform Welcome Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 text-balance">
            {t(language, 'welcomeHeadline')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            <span>{t(language, 'welcomeSubtitle')}</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span className="font-semibold text-slate-800">{business.name}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateTab('pos')}
            className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 whitespace-nowrap cursor-pointer"
          >
            {t(language, 'nav_pos')}
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('support')}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            {t(language, 'contactSupport')}
          </button>
        </div>
      </section>

      {/* Workspace URL & Date Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-xs font-semibold text-slate-500">
            {language === 'rw' ? 'Link y’urubuga rw’ubucuruzi' : 'Unique Business Workspace URL'}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm text-teal-800 break-all">{workspaceUrl}</span>
            <button
              onClick={copyLink}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t(language, 'copied') : t(language, 'copyUrl')}
            </button>
          </div>
          <div className="text-xs text-slate-500">
            <span>{business.businessType}</span>
            <span className="mx-1.5">·</span>
            <span>{business.currency}</span>
            <span className="mx-1.5">·</span>
            <span>{business.timezone}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            aria-label="From date"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            aria-label="To date"
          />
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">{language === 'rw' ? 'Amashami Yose' : 'All Branches'}</option>
            {branches.map((br) => (
              <option key={br.id} value={br.id}>
                {br.name}
              </option>
            ))}
          </select>
          {(fromDate || toDate || branchId) && (
            <button
              onClick={() => {
                setFromDate('');
                setToDate('');
                setBranchId('');
              }}
              className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
            >
              {language === 'rw' ? 'Sukura' : 'Reset'}
            </button>
          )}
        </div>
      </div>

      {/* KPI Metric Grid */}
      {loading && !data ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {kpis.map((item) => (
            <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 truncate">{item.label}</div>
              <div className={`text-lg font-bold font-mono tabular-nums ${item.tone}`}>{item.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Operational Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">{t(language, 'recentTransactions')}</h3>
            <button
              onClick={() => onNavigateTab('pos')}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              POS
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {(data?.recentTransactions || []).length === 0 ? (
              <p className="p-5 text-xs text-slate-500">{t(language, 'noData')}</p>
            ) : (
              data.recentTransactions.map((tx: any) => (
                <div key={tx.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-900">{tx.transaction_number}</div>
                    <div className="text-slate-500 truncate">
                      {tx.cashier_name} · {formatDateTime(tx.created_at, business.timezone)}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                    {formatMoney(tx.total, currency)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">{t(language, 'recentMovements')}</h3>
            <button
              onClick={() => onNavigateTab('inventory')}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              {t(language, 'nav_inventory')}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {(data?.recentMovements || []).length === 0 ? (
              <p className="p-5 text-xs text-slate-500">{t(language, 'noData')}</p>
            ) : (
              data.recentMovements.map((mv: any) => (
                <div key={mv.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{mv.product_name}</div>
                    <div className="text-slate-500 truncate">
                      {mv.movement_type} · {mv.reason}
                    </div>
                  </div>
                  <div
                    className={`font-mono tabular-nums font-semibold shrink-0 ${
                      Number(mv.quantity) >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {Number(mv.quantity) > 0 ? `+${mv.quantity}` : mv.quantity}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">{t(language, 'bestSelling')}</h3>
            <button
              onClick={() => onNavigateTab('reports')}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              {t(language, 'nav_reports')}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {(data?.bestSelling || []).length === 0 ? (
              <p className="p-5 text-xs text-slate-500">{t(language, 'noData')}</p>
            ) : (
              data.bestSelling.map((bs: any) => (
                <div key={bs.product_name} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{bs.product_name}</div>
                    <div className="text-slate-500 tabular-nums">{bs.units_sold} sold</div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                    {formatMoney(bs.revenue, currency)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Low Stock Watchlist */}
      {(data?.lowStockProducts || []).length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-amber-800">{t(language, 'lowStock')}</h3>
            <button
              onClick={() => onNavigateTab('purchases')}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              {t(language, 'nav_purchases')}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">SKU</th>
                  <th className="px-5 py-2.5 font-semibold">{language === 'rw' ? 'Igicuruzwa' : 'Product'}</th>
                  <th className="px-5 py-2.5 font-semibold text-right">{language === 'rw' ? 'Bisigaye' : 'On Hand'}</th>
                  <th className="px-5 py-2.5 font-semibold text-right">{language === 'rw' ? 'Urugabano ruto' : 'Minimum'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.lowStockProducts.map((p: any) => (
                  <tr key={p.id}>
                    <td className="px-5 py-2.5 font-mono text-slate-600">{p.sku}</td>
                    <td className="px-5 py-2.5 font-medium text-slate-900">{p.name}</td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums font-semibold text-red-700">
                      {p.total_stock}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-600">{p.min_stock_level}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
