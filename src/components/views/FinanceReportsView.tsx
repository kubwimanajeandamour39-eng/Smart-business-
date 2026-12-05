import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { downloadCsv, formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

const EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Transport', 'Salaries', 'Internet', 'Maintenance', 'Packaging', 'Other'];

export function FinanceReportsView({
  slug,
  business,
  branches,
  permissions,
  mode,
}: {
  slug: string;
  business: any;
  branches: any[];
  permissions: Set<string>;
  mode: 'expenses' | 'reports';
}) {
  const { language } = useAuth();
  const [expenses, setExpenses] = useState<any[]>([]);
  const [cashSessions, setCashSessions] = useState<any[]>([]);
  const [reports, setReports] = useState<any>(null);

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [branchId, setBranchId] = useState('');

  const [expCategory, setExpCategory] = useState('Rent');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [expDesc, setExpDesc] = useState('');
  const [expMethod, setExpMethod] = useState('Cash');
  const [expBranchId, setExpBranchId] = useState('');

  const [openCashAmount, setOpenCashAmount] = useState('0');
  const [closeCashAmount, setCloseCashAmount] = useState('0');
  const [capType, setCapType] = useState<'CONTRIBUTION' | 'WITHDRAWAL'>('CONTRIBUTION');
  const [capAmount, setCapAmount] = useState('');
  const [capMethod, setCapMethod] = useState('Cash');
  const [capNote, setCapNote] = useState('');
  const [capBusy, setCapBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadData = async () => {
    try {
      if (mode === 'expenses') {
        const [expRes, cashRes] = await Promise.all([
          apiRequest(`/api/businesses/${slug}/expenses`),
          permissions.has('pos.use')
            ? apiRequest(`/api/businesses/${slug}/cash-sessions`)
            : Promise.resolve({ sessions: [] }),
        ]);
        setExpenses(expRes.expenses || []);
        setCashSessions(cashRes.sessions || []);
      } else {
        const qs = new URLSearchParams();
        if (fromDate) qs.set('from', fromDate);
        if (toDate) qs.set('to', toDate);
        if (branchId) qs.set('branchId', branchId);
        const repRes = await apiRequest(`/api/businesses/${slug}/reports?${qs.toString()}`);
        setReports(repRes);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, mode, fromDate, toDate, branchId]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    await apiRequest(`/api/businesses/${slug}/expenses`, {
      method: 'POST',
      body: {
        category: expCategory,
        amount: Number(expAmount),
        expenseDate: expDate,
        description: expDesc,
        paymentMethod: expMethod,
        branchId: expBranchId || null,
      },
    });
    setExpAmount('');
    setExpDesc('');
    loadData();
  };

  const handleOpenCash = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/cash-sessions/open`, {
      method: 'POST',
      body: { openingCash: Number(openCashAmount) },
    });
    loadData();
  };

  const handleCloseCash = async (sessionId: string) => {
    await apiRequest(`/api/businesses/${slug}/cash-sessions/${sessionId}/close`, {
      method: 'POST',
      body: { closingCash: Number(closeCashAmount) },
    });
    loadData();
  };

  const handleAddCapital = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setCapBusy(true);
    try {
      await apiRequest(`/api/businesses/${slug}/capital`, {
        method: 'POST',
        body: {
          entryType: capType,
          amount: Number(capAmount),
          paymentMethod: capMethod,
          note: capNote,
        },
      });
      setCapAmount('');
      setCapNote('');
      setNotice(
        language === 'rw'
          ? 'Igishoro cy’ubucuruzi cyanditswe neza.'
          : 'Capital ledger entry recorded.'
      );
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCapBusy(false);
    }
  };

  const handleExportBackup = async () => {
    const data = await apiRequest(`/api/businesses/${slug}/backup`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (mode === 'expenses') {
    const openSession = cashSessions.find((s) => s.status === 'open');
    return (
      <div className="space-y-6">
        {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleAddExpense} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_expenses')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                required
                min="1"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="Amount"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="Cash">Cash</option>
                <option value="Mobile Money">Mobile Money</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
              <select
                value={expBranchId}
                onChange={(e) => setExpBranchId(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All / Main Branch</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder={t(language, 'description')}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              {t(language, 'save')}
            </button>
          </form>

          {/* Daily Cash Closing */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">
              {language === 'rw' ? 'Gufunga Isanduku ya Buri Munsi' : 'Daily Cash Closing'}
            </h3>
            {openSession ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-600">
                  Opening Cash: <span className="font-mono font-semibold">{formatMoney(openSession.opening_cash, business.currency)}</span>
                </div>
                <input
                  type="number"
                  value={closeCashAmount}
                  onChange={(e) => setCloseCashAmount(e.target.value)}
                  placeholder="Counted Closing Cash"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
                <button
                  type="button"
                  onClick={() => handleCloseCash(openSession.id)}
                  className="w-full py-2 font-semibold bg-slate-900 text-white rounded-md cursor-pointer"
                >
                  Close Daily Register
                </button>
              </div>
            ) : (
              <form onSubmit={handleOpenCash} className="space-y-2 text-xs">
                <input
                  type="number"
                  value={openCashAmount}
                  onChange={(e) => setOpenCashAmount(e.target.value)}
                  placeholder="Opening Cash"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
                <button type="submit" className="w-full py-2 font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
                  Open Daily Cash Session
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.map((ex) => (
                <tr key={ex.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{ex.expense_date}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{ex.category}</td>
                  <td className="px-4 py-2.5 text-slate-600">{ex.description || '—'}</td>
                  <td className="px-4 py-2.5 text-slate-600">{ex.payment_method}</td>
                  <td className="px-4 py-2.5 text-slate-600">{ex.user_name}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-800">
                    {formatMoney(ex.amount, business.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Reports View
  const fs = reports?.financialSummary;
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md" />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md" />
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() =>
              downloadCsv(
                `${slug}-sales-report.csv`,
                ['Transaction', 'Date', 'Cashier', 'Subtotal', 'Discount', 'Tax', 'Total', 'COGS', 'Status'],
                (reports?.salesReport || []).map((s: any) => [
                  s.transaction_number,
                  s.created_at,
                  s.cashier_name,
                  s.subtotal,
                  s.discount,
                  s.tax,
                  s.total,
                  s.cogs_total,
                  s.status,
                ])
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {t(language, 'exportCsv')}
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
          {permissions.has('settings.manage') && (
            <button
              onClick={handleExportBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer"
            >
              Backup JSON
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      {/* Cash Balance, Owner Capital & Equity Summary (restricted to reports.financial) */}
      {reports?.hasFinancialAccess && fs && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] text-slate-500">{t(language, 'availableCashBalance')}</div>
              <div className="text-base font-bold font-mono tabular-nums text-teal-800 mt-1">
                {formatMoney(Number(fs.availableCashBalance ?? 0), business.currency)}
              </div>
              {fs.paymentBalances && (
                <div className="mt-2 pt-2 border-t border-slate-100 space-y-0.5 text-[11px] text-slate-500">
                  {Object.entries(fs.paymentBalances).map(([method, amt]) => (
                    <div key={method} className="flex justify-between">
                      <span>{method}</span>
                      <span className="font-mono tabular-nums">{formatMoney(Number(amt), business.currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] text-slate-500">{t(language, 'ownerCapital')}</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatMoney(Number(fs.ownerCapital ?? 0), business.currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {language === 'rw' ? 'Itandukanyijwe n’ibyagurishijwe' : 'Tracked separately from sales revenue'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] text-slate-500">{t(language, 'retainedEarnings')}</div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {formatMoney(Number(fs.retainedEarnings ?? 0), business.currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {language === 'rw' ? 'Inyungu yabitswe kuva bitangira' : 'Accumulated net profit'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] text-slate-500">{t(language, 'totalEquity')}</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatMoney(Number(fs.totalEquity ?? 0), business.currency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {language === 'rw' ? 'Igishoro + Inyungu Yabitswe' : 'Owner Capital + Retained Earnings'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              [t(language, 'salesRevenue'), fs.totalRevenue, 'text-slate-900'],
              [t(language, 'costOfGoodsSold'), fs.totalCogs, 'text-slate-700'],
              [t(language, 'grossProfit'), fs.grossProfit, 'text-emerald-700'],
              [t(language, 'totalExpenses'), fs.totalExpenses, 'text-amber-700'],
              [t(language, 'netProfit'), fs.netProfit, fs.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'],
              ['Payable (Suppliers)', fs.supplierBalances, 'text-slate-700'],
              ['Receivable (Customers)', fs.customerBalances, 'text-slate-700'],
            ].map(([label, val, cls]) => (
              <div key={String(label)} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className={`text-sm font-bold font-mono tabular-nums mt-1 ${cls}`}>
                  {formatMoney(Number(val), business.currency)}
                </div>
              </div>
            ))}
          </div>

          {/* Owner Capital Contribution / Withdrawal (Owner / settings.manage only) */}
          {permissions.has('settings.manage') && (
            <form onSubmit={handleAddCapital} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 no-print">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {language === 'rw' ? 'Kwandika Igishoro / Gukuraho Igishoro' : 'Record Owner Capital Entry'}
                </h3>
                <span className="text-[11px] text-slate-500">
                  {language === 'rw' ? 'Ntibibarwa nk’inyungu y’ubucuruzi' : 'Does not inflate sales revenue or profit'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                <select
                  value={capType}
                  onChange={(e) => setCapType(e.target.value as any)}
                  className="px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="CONTRIBUTION">
                    {language === 'rw' ? 'Ongera Igishoro (+)' : 'Capital Contribution (+)'}
                  </option>
                  <option value="WITHDRAWAL">
                    {language === 'rw' ? 'Kuraho Igishoro (-)' : 'Capital Withdrawal (-)'}
                  </option>
                </select>
                <input
                  type="number"
                  required
                  min="1"
                  value={capAmount}
                  onChange={(e) => setCapAmount(e.target.value)}
                  placeholder="Amount"
                  className="px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
                <select
                  value={capMethod}
                  onChange={(e) => setCapMethod(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
                <input
                  type="text"
                  value={capNote}
                  onChange={(e) => setCapNote(e.target.value)}
                  placeholder={language === 'rw' ? 'Impamvu / Ibisobanuro' : 'Note / Reference'}
                  className="px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={capBusy}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                {capBusy ? t(language, 'loading') : t(language, 'save')}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Inventory Valuation */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">
          Inventory Valuation Report (FIFO Batch Cost)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5">Product</th>
                <th className="px-4 py-2.5">SKU</th>
                <th className="px-4 py-2.5 text-right">Qty On Hand</th>
                <th className="px-4 py-2.5 text-right">Cost Value</th>
                <th className="px-4 py-2.5 text-right">Retail Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reports?.inventoryValuation || []).map((row: any) => (
                <tr key={row.sku}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{row.name}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{row.sku}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.quantity_on_hand}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatMoney(row.cost_value, business.currency)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{formatMoney(row.retail_value, business.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Employee Activity & Branch Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Employee Sales Activity</div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2">Employee</th>
                <th className="px-4 py-2">Role</th>
                <th className="px-4 py-2 text-right">Sales</th>
                <th className="px-4 py-2 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reports?.employeeActivity || []).map((e: any) => (
                <tr key={e.email}>
                  <td className="px-4 py-2 font-medium">{e.full_name}</td>
                  <td className="px-4 py-2 text-slate-500">{e.role_name}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{e.sales_count}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">{formatMoney(e.sales_total, business.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Branch Performance</div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2">Branch</th>
                <th className="px-4 py-2 text-right">Revenue</th>
                <th className="px-4 py-2 text-right">Expenses</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reports?.branchPerformance || []).map((b: any) => (
                <tr key={b.name}>
                  <td className="px-4 py-2 font-medium">{b.name}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">{formatMoney(b.revenue, business.currency)}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-700">{formatMoney(b.expenses, business.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Capital Entries & Financial Ledger (restricted to reports.financial) */}
      {reports?.hasFinancialAccess && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">
              {t(language, 'ownerCapital')}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2">Date</th>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Method</th>
                    <th className="px-4 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(reports?.capitalEntries || []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-4 text-center text-slate-500">
                        {t(language, 'noData')}
                      </td>
                    </tr>
                  ) : (
                    (reports?.capitalEntries || []).map((c: any) => (
                      <tr key={c.id}>
                        <td className="px-4 py-2 font-mono text-slate-500">{formatDateTime(c.created_at, business.timezone)}</td>
                        <td className="px-4 py-2 font-semibold">{c.entry_type}</td>
                        <td className="px-4 py-2 text-slate-600">{c.payment_method}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                          {c.entry_type === 'WITHDRAWAL' ? '-' : '+'}
                          {formatMoney(c.amount, business.currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">
              {language === 'rw' ? 'Igitabo cy’Imari (Ledger)' : 'Financial Ledger'}
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2">Account</th>
                    <th className="px-4 py-2">Ref</th>
                    <th className="px-4 py-2 text-right">Signed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(reports?.ledgerEntries || []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-4 text-center text-slate-500">
                        {t(language, 'noData')}
                      </td>
                    </tr>
                  ) : (
                    (reports?.ledgerEntries || []).slice(0, 30).map((l: any) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2">
                          <div className="font-mono font-semibold text-slate-800">{l.account_code}</div>
                          <div className="text-[11px] text-slate-500">{l.description}</div>
                        </td>
                        <td className="px-4 py-2 text-slate-500">{l.reference_type}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                          {formatMoney(l.amount_signed, business.currency)}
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
