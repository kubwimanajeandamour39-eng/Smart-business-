import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function BranchesWarehousesView({
  slug,
  business,
  permissions,
  mode,
}: {
  slug: string;
  business: any;
  permissions: Set<string>;
  mode: 'branches' | 'warehouses';
}) {
  const { language } = useAuth();
  const [branches, setBranches] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [brName, setBrName] = useState('');
  const [brAddr, setBrAddr] = useState('');
  const [brMgr, setBrMgr] = useState('');
  const [brPhone, setBrPhone] = useState('');

  const [whName, setWhName] = useState('');
  const [whLoc, setWhLoc] = useState('');
  const [whBranch, setWhBranch] = useState('');

  const [trBatchId, setTrBatchId] = useState('');
  const [trDestLoc, setTrDestLoc] = useState('');
  const [trDestBranchId, setTrDestBranchId] = useState('');
  const [trDestWhId, setTrDestWhId] = useState('');
  const [trQty, setTrQty] = useState('1');

  const canManage = permissions.has('branches.manage');
  const canTransfer = permissions.has('inventory.adjust');

  const loadData = async () => {
    try {
      const [brRes, batchRes, trRes] = await Promise.all([
        apiRequest(`/api/businesses/${slug}/branches`),
        apiRequest(`/api/businesses/${slug}/batches?filter=active_stock`),
        apiRequest(`/api/businesses/${slug}/stock-transfers`),
      ]);
      setBranches(brRes.branches || []);
      setWarehouses(brRes.warehouses || []);
      setBatches(batchRes.batches || []);
      setTransfers(trRes.transfers || []);
      if (batchRes.batches?.length > 0 && !trBatchId) setTrBatchId(batchRes.batches[0].id);
      if (brRes.branches?.length > 0 && !trDestBranchId) {
        setTrDestBranchId(brRes.branches[0].id);
        setTrDestLoc(brRes.branches[0].name);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, mode]);

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/branches`, {
      method: 'POST',
      body: { name: brName, address: brAddr, managerName: brMgr, phone: brPhone },
    });
    setBrName('');
    setBrAddr('');
    setBrMgr('');
    setBrPhone('');
    loadData();
  };

  const handleAddWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/warehouses`, {
      method: 'POST',
      body: { name: whName, location: whLoc, branchId: whBranch || null },
    });
    setWhName('');
    setWhLoc('');
    loadData();
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const batch = batches.find((b) => b.id === trBatchId);
    if (!batch) return;
    try {
      await apiRequest(`/api/businesses/${slug}/stock-transfers`, {
        method: 'POST',
        body: {
          sourceLocation: batch.warehouse_name || batch.branch_name || 'Main Warehouse',
          destinationLocation: trDestLoc || 'Destination Branch',
          destinationBranchId: trDestBranchId || null,
          destinationWarehouseId: trDestWhId || null,
          batchId: batch.id,
          quantity: Number(trQty),
        },
      });
      setNotice(language === 'rw' ? 'Ububiko bwimuriwe nta nkurikizi yo kwikuba.' : 'Stock transferred accurately without duplication.');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      {mode === 'branches' ? (
        <div className="space-y-5">
          {canManage && (
            <form onSubmit={handleAddBranch} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_branches')}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <input
                  type="text"
                  required
                  value={brName}
                  onChange={(e) => setBrName(e.target.value)}
                  placeholder="Branch Name"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={brAddr}
                  onChange={(e) => setBrAddr(e.target.value)}
                  placeholder={t(language, 'address')}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={brMgr}
                  onChange={(e) => setBrMgr(e.target.value)}
                  placeholder="Manager"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <input
                  type="tel"
                  value={brPhone}
                  onChange={(e) => setBrPhone(e.target.value)}
                  placeholder={t(language, 'phone')}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
                  {t(language, 'add')}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">Address</th>
                  <th className="px-4 py-3">Manager</th>
                  <th className="px-4 py-3 text-right">Employees</th>
                  <th className="px-4 py-3 text-right">Sales</th>
                  <th className="px-4 py-3 text-right">Expenses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branches.map((br) => (
                  <tr key={br.id}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{br.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{br.address}</td>
                    <td className="px-4 py-2.5 text-slate-600">{br.manager_name || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{br.employee_count}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatMoney(br.total_sales, business.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                      {formatMoney(br.total_expenses, business.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {canManage && (
            <form onSubmit={handleAddWarehouse} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_warehouses')}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  required
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="Warehouse Name"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={whLoc}
                  onChange={(e) => setWhLoc(e.target.value)}
                  placeholder="Location"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <select
                  value={whBranch}
                  onChange={(e) => setWhBranch(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Linked Branch (Optional)</option>
                  {branches.map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
                  {t(language, 'add')}
                </button>
              </div>
            </form>
          )}

          {canTransfer && (
            <form onSubmit={handleTransfer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {language === 'rw' ? 'Kwimura Ububiko Hagati y’Amashami' : 'Stock Transfer Between Locations'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <select
                  value={trBatchId}
                  onChange={(e) => setTrBatchId(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.product_name} ({b.batch_number} · {b.remaining_quantity} avail)
                    </option>
                  ))}
                </select>
                <select
                  value={trDestBranchId}
                  onChange={(e) => {
                    setTrDestBranchId(e.target.value);
                    const br = branches.find((x) => x.id === e.target.value);
                    if (br) setTrDestLoc(br.name);
                  }}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {branches.map((br) => (
                    <option key={br.id} value={br.id}>
                      To Branch: {br.name}
                    </option>
                  ))}
                </select>
                <select
                  value={trDestWhId}
                  onChange={(e) => setTrDestWhId(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">To Warehouse</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={trQty}
                    onChange={(e) => setTrQty(e.target.value)}
                    className="w-24 px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                  <button type="submit" className="flex-1 px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer">
                    Transfer
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Recent Stock Transfers</div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Destination</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-4 py-2.5 font-mono text-slate-500">{formatDateTime(tr.transfer_date, business.timezone)}</td>
                    <td className="px-4 py-2.5">{tr.source_location}</td>
                    <td className="px-4 py-2.5 font-medium">{tr.destination_location}</td>
                    <td className="px-4 py-2.5 text-slate-600">{tr.employee_name}</td>
                    <td className="px-4 py-2.5 text-emerald-700 font-medium">{tr.status}</td>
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
