import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function CommerceView({
  slug,
  business,
  permissions,
  mode,
}: {
  slug: string;
  business: any;
  permissions: Set<string>;
  mode: 'purchases' | 'suppliers' | 'customers';
}) {
  const { language } = useAuth();
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerTxns, setCustomerTxns] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Forms
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddr, setSupAddr] = useState('');

  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poCost, setPoCost] = useState('1000');
  const [poExp, setPoExp] = useState('');
  const [poPaid, setPoPaid] = useState('0');

  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddr, setCustAddr] = useState('');

  const loadData = async () => {
    try {
      if (mode === 'purchases' || mode === 'suppliers') {
        const [supRes, purRes, prodRes] = await Promise.all([
          apiRequest(`/api/businesses/${slug}/suppliers`),
          apiRequest(`/api/businesses/${slug}/purchases`),
          apiRequest(`/api/businesses/${slug}/products?pageSize=200`),
        ]);
        setSuppliers(supRes.suppliers || []);
        setPurchases(purRes.purchases || []);
        setProducts(prodRes.products || []);
        if (supRes.suppliers?.length > 0 && !poSupplierId) setPoSupplierId(supRes.suppliers[0].id);
        if (prodRes.products?.length > 0 && !poProductId) {
          setPoProductId(prodRes.products[0].id);
          setPoCost(String(prodRes.products[0].purchase_price));
        }
      } else {
        const custRes = await apiRequest(`/api/businesses/${slug}/customers`);
        setCustomers(custRes.customers || []);
        setCustomerTxns(custRes.transactions || []);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, mode]);

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/suppliers`, {
      method: 'POST',
      body: { name: supName, phone: supPhone, email: supEmail, address: supAddr },
    });
    setSupName('');
    setSupPhone('');
    setSupEmail('');
    setSupAddr('');
    loadData();
  };

  const handlePaySupplier = async (supplierId: string) => {
    const amtStr = window.prompt('Enter payment amount:');
    if (!amtStr) return;
    const amount = Number(amtStr);
    if (amount <= 0) return;
    await apiRequest(`/api/businesses/${slug}/suppliers/${supplierId}/payments`, {
      method: 'POST',
      body: { amount, method: 'Bank Transfer' },
    });
    loadData();
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    await apiRequest(`/api/businesses/${slug}/purchases`, {
      method: 'POST',
      body: {
        supplierId: poSupplierId,
        paidAmount: Number(poPaid || 0),
        items: [{ productId: poProductId, quantity: Number(poQty), unitCost: Number(poCost), expirationDate: poExp || null }],
      },
    });
    setNotice(language === 'rw' ? 'Komande y’ibigurwa yoherejwe.' : 'Purchase order created. Confirm receipt to add stock.');
    loadData();
  };

  const handleReceivePurchase = async (purchaseId: string) => {
    await apiRequest(`/api/businesses/${slug}/purchases/${purchaseId}/receive`, { method: 'POST', body: {} });
    setNotice(language === 'rw' ? 'Ibicuruzwa byakiriwe mu bubiko!' : 'Goods confirmed received into stock batches.');
    loadData();
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/customers`, {
      method: 'POST',
      body: { name: custName, phone: custPhone, email: custEmail, address: custAddr },
    });
    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustAddr('');
    loadData();
  };

  const handleCustomerPayment = async (customerId: string) => {
    const amtStr = window.prompt('Enter debt repayment amount:');
    if (!amtStr) return;
    const amount = Number(amtStr);
    if (amount <= 0) return;
    await apiRequest(`/api/businesses/${slug}/customers/${customerId}/payments`, {
      method: 'POST',
      body: { amount },
    });
    loadData();
  };

  if (mode === 'customers') {
    return (
      <div className="space-y-6">
        <form onSubmit={handleCreateCustomer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_customers')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input
              type="text"
              required
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              placeholder={t(language, 'fullName')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <input
              type="tel"
              value={custPhone}
              onChange={(e) => setCustPhone(e.target.value)}
              placeholder={t(language, 'phone')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <input
              type="email"
              value={custEmail}
              onChange={(e) => setCustEmail(e.target.value)}
              placeholder={t(language, 'email')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <input
              type="text"
              value={custAddr}
              onChange={(e) => setCustAddr(e.target.value)}
              placeholder={t(language, 'address')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              {t(language, 'add')}
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">
              {language === 'rw' ? 'Urutonde rw’Abakiriya' : 'Customer Directory'}
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Phone</th>
                  <th className="px-4 py-2.5 text-right">Balance Owed</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{c.phone || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatMoney(c.balance, business.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {Number(c.balance) > 0 && (
                        <button
                          onClick={() => handleCustomerPayment(c.id)}
                          className="text-teal-700 hover:underline font-medium cursor-pointer"
                        >
                          Record Payment
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">
              {language === 'rw' ? 'Ibikorwa by’Abakiriya' : 'Customer Transactions'}
            </div>
            <div className="divide-y divide-slate-100">
              {customerTxns.map((ct) => (
                <div key={ct.id} className="px-4 py-2.5 flex justify-between text-xs">
                  <div>
                    <div className="font-medium text-slate-900">{ct.customer_name}</div>
                    <div className="text-slate-500">
                      {ct.transaction_type} · {ct.reference}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold">{formatMoney(ct.amount, business.currency)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'suppliers') {
    return (
      <div className="space-y-6">
        {permissions.has('purchases.manage') && (
          <form onSubmit={handleCreateSupplier} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_suppliers')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                type="text"
                required
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Supplier Name"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="tel"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                placeholder={t(language, 'phone')}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder={t(language, 'email')}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={supAddr}
                onChange={(e) => setSupAddr(e.target.value)}
                placeholder={t(language, 'address')}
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
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{s.name}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{s.phone}</td>
                  <td className="px-4 py-2.5 text-slate-600">{s.address}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {formatMoney(s.balance, business.currency)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {Number(s.balance) > 0 && permissions.has('purchases.manage') && (
                      <button onClick={() => handlePaySupplier(s.id)} className="text-teal-700 hover:underline font-medium cursor-pointer">
                        Record Payment
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      {permissions.has('purchases.manage') && (
        <form onSubmit={handleCreatePurchase} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900">
            {language === 'rw' ? 'Komande nshya yo Kurangura' : 'Create Purchase Order'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
            <select
              value={poSupplierId}
              onChange={(e) => setPoSupplierId(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={poProductId}
              onChange={(e) => setPoProductId(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              required
              value={poQty}
              onChange={(e) => setPoQty(e.target.value)}
              placeholder="Qty"
              className="px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              type="number"
              step="0.01"
              required
              value={poCost}
              onChange={(e) => setPoCost(e.target.value)}
              placeholder="Unit Cost"
              className="px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              type="date"
              value={poExp}
              onChange={(e) => setPoExp(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 rounded-md"
              title="Expiration date (optional)"
            />
            <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              Create PO
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-600">Paid Now:</span>
            <input
              type="number"
              min="0"
              value={poPaid}
              onChange={(e) => setPoPaid(e.target.value)}
              className="w-32 px-2.5 py-1 border border-slate-300 rounded font-mono"
            />
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Invoice #</th>
              <th className="px-4 py-3">Supplier</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {purchases.map((pu) => (
              <tr key={pu.id}>
                <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{pu.invoice_number}</td>
                <td className="px-4 py-2.5 text-slate-700">{pu.supplier_name}</td>
                <td className="px-4 py-2.5 font-mono text-slate-500">{formatDateTime(pu.created_at, business.timezone)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                  {formatMoney(pu.total_amount, business.currency)}
                </td>
                <td className="px-4 py-2.5 font-medium">{pu.status}</td>
                <td className="px-4 py-2.5 text-right">
                  {pu.status === 'ordered' && permissions.has('purchases.manage') && (
                    <button
                      onClick={() => handleReceivePurchase(pu.id)}
                      className="px-3 py-1 text-xs font-semibold bg-teal-700 text-white rounded cursor-pointer"
                    >
                      {t(language, 'receiveGoods')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
