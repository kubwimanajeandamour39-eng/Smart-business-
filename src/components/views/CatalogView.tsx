import React, { useEffect, useState } from 'react';
import { Package, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function CatalogView({
  slug,
  business,
  permissions,
  mode,
}: {
  slug: string;
  business: any;
  permissions: Set<string>;
  mode: 'products' | 'categories';
}) {
  const { language } = useAuth();
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [conversions, setConversions] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Product Form
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    sku: '',
    barcode: '',
    categoryId: '',
    supplierId: '',
    baseUnitId: '',
    brand: '',
    variantLabel: '',
    description: '',
    purchasePrice: '0',
    sellingPrice: '0',
    wholesalePrice: '0',
    minStockLevel: '5',
    reorderThreshold: '10',
    trackExpiration: false,
    openingQuantity: '0',
    dateReceived: new Date().toISOString().slice(0, 10),
    expirationDate: '',
    imageUrl: '',
  });

  // Category & Conversion forms
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [convFrom, setConvFrom] = useState('');
  const [convTo, setConvTo] = useState('');
  const [convMult, setConvMult] = useState('12');

  const canManage = permissions.has('products.manage');
  const canDeletePermanent = permissions.has('products.delete_permanent');

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (search) qs.set('search', search);
      if (categoryFilter) qs.set('categoryId', categoryFilter);

      const [prodRes, catRes, unitRes] = await Promise.all([
        apiRequest(`/api/businesses/${slug}/products?${qs.toString()}`),
        apiRequest(`/api/businesses/${slug}/categories`),
        apiRequest(`/api/businesses/${slug}/units`),
      ]);
      setProducts(prodRes.products || []);
      setTotal(prodRes.total || 0);
      setCategories(catRes.categories || []);
      setUnits(unitRes.units || []);
      setConversions(unitRes.conversions || []);
      if (unitRes.units?.length > 0 && !form.baseUnitId) {
        setForm((f) => ({ ...f, baseUnitId: unitRes.units[0].id }));
      }
      if (permissions.has('purchases.view')) {
        const supRes = await apiRequest(`/api/businesses/${slug}/suppliers`);
        setSuppliers(supRes.suppliers || []);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, page, search, categoryFilter]);

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((f) => ({ ...f, imageUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({
      name: '',
      sku: '',
      barcode: '',
      categoryId: categories[0]?.id || '',
      supplierId: suppliers[0]?.id || '',
      baseUnitId: units[0]?.id || '',
      brand: '',
      variantLabel: '',
      description: '',
      purchasePrice: '0',
      sellingPrice: '0',
      wholesalePrice: '0',
      minStockLevel: '5',
      reorderThreshold: '10',
      trackExpiration: false,
      openingQuantity: '0',
      dateReceived: new Date().toISOString().slice(0, 10),
      expirationDate: '',
      imageUrl: '',
    });
    setShowForm(true);
  };

  const openEdit = (p: any) => {
    setEditingId(p.id);
    setForm({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode || '',
      categoryId: p.category_id || '',
      supplierId: p.supplier_id || '',
      baseUnitId: p.base_unit_id,
      brand: p.brand || '',
      variantLabel: p.variant_label || '',
      description: p.description || '',
      purchasePrice: String(p.purchase_price),
      sellingPrice: String(p.selling_price),
      wholesalePrice: String(p.wholesale_price),
      minStockLevel: String(p.min_stock_level),
      reorderThreshold: String(p.reorder_threshold),
      trackExpiration: Boolean(p.track_expiration),
      openingQuantity: '0',
      dateReceived: new Date().toISOString().slice(0, 10),
      expirationDate: '',
      imageUrl: p.image_url || '',
    });
    setShowForm(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        ...form,
        purchasePrice: Number(form.purchasePrice),
        sellingPrice: Number(form.sellingPrice),
        wholesalePrice: Number(form.wholesalePrice),
        minStockLevel: Number(form.minStockLevel),
        reorderThreshold: Number(form.reorderThreshold),
        openingQuantity: Number(form.openingQuantity),
      };
      if (editingId) {
        await apiRequest(`/api/businesses/${slug}/products/${editingId}`, { method: 'PUT', body: payload });
      } else {
        await apiRequest(`/api/businesses/${slug}/products`, { method: 'POST', body: payload });
      }
      setShowForm(false);
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const toggleProductStatus = async (p: any) => {
    setError('');
    try {
      await apiRequest(`/api/businesses/${slug}/products/${p.id}`, {
        method: 'PUT',
        body: { status: p.status === 'active' ? 'inactive' : 'active' },
      });
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const deleteProductPermanent = async (p: any) => {
    setError('');
    try {
      await apiRequest(`/api/businesses/${slug}/products/${p.id}`, { method: 'DELETE' });
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    await apiRequest(`/api/businesses/${slug}/categories`, {
      method: 'POST',
      body: { name: newCatName, description: newCatDesc },
    });
    setNewCatName('');
    setNewCatDesc('');
    loadData();
  };

  const handleCreateConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convFrom || !convTo || Number(convMult) <= 0) return;
    await apiRequest(`/api/businesses/${slug}/unit-conversions`, {
      method: 'POST',
      body: { fromUnitId: convFrom, toUnitId: convTo, multiplier: Number(convMult) },
    });
    loadData();
  };

  if (mode === 'categories') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">{t(language, 'nav_categories')}</h2>
            {canManage && (
              <form onSubmit={handleCreateCategory} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder={language === 'rw' ? 'Izina ry’icyiciro' : 'Category name'}
                  className="flex-1 min-w-[160px] px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder={t(language, 'description')}
                  className="flex-1 min-w-[160px] px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
                >
                  {t(language, 'add')}
                </button>
              </form>
            )}
            <div className="divide-y divide-slate-100">
              {categories.map((cat) => (
                <div key={cat.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-medium text-slate-900">{cat.name}</div>
                    {cat.description && <div className="text-xs text-slate-500">{cat.description}</div>}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-500">
                    {cat.product_count} {language === 'rw' ? 'ibicuruzwa' : 'products'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              {language === 'rw' ? 'Ibipimo n’Impinduka zabyo' : 'Units & Unit Conversions'}
            </h2>
            {canManage && (
              <form onSubmit={handleCreateConversion} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <select
                  value={convFrom}
                  onChange={(e) => setConvFrom(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">From Unit</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  value={convMult}
                  onChange={(e) => setConvMult(e.target.value)}
                  placeholder="12"
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
                />
                <select
                  value={convTo}
                  onChange={(e) => setConvTo(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">To Base Unit</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="px-3 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer"
                >
                  {t(language, 'add')}
                </button>
              </form>
            )}
            <div className="divide-y divide-slate-100">
              {conversions.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between text-xs font-mono">
                  <span>
                    1 {c.from_unit_name} ({c.from_symbol})
                  </span>
                  <span className="font-semibold text-teal-800">
                    = {c.multiplier} {c.to_unit_name} ({c.to_symbol})
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder={t(language, 'searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setPage(1);
              setCategoryFilter(e.target.value);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="">{language === 'rw' ? 'Ibyiciro Byose' : 'All Categories'}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {canManage && (
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {language === 'rw' ? 'Ongeramo Igicuruzwa' : 'Add Product'}
          </button>
        )}
      </div>

      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}

      {showForm && (
        <form onSubmit={handleSaveProduct} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-slate-900">
              {editingId ? t(language, 'edit') : t(language, 'add')} — {t(language, 'nav_products')}
            </h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
              {t(language, 'cancel')}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Izina' : 'Product Name'}</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">SKU</label>
              <input
                type="text"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                placeholder="Auto if blank"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Barcode</label>
              <input
                type="text"
                value={form.barcode}
                onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'nav_categories')}</label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">—</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Igipimo' : 'Unit'}</label>
              <select
                required
                value={form.baseUnitId}
                onChange={(e) => setForm({ ...form, baseUnitId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.symbol})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Igiciro cyo kurangura' : 'Purchase Price'}</label>
              <input
                type="number"
                step="0.01"
                value={form.purchasePrice}
                onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Igiciro cyo kugurisha' : 'Selling Price'}</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.sellingPrice}
                onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Igiciro cy’ikiranguzo' : 'Wholesale Price'}</label>
              <input
                type="number"
                step="0.01"
                value={form.wholesalePrice}
                onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Ubwoko / Umwihariko' : 'Brand / Variant'}</label>
              <input
                type="text"
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Umubare muto w’ububiko' : 'Min Stock Level'}</label>
              <input
                type="number"
                value={form.minStockLevel}
                onChange={(e) => setForm({ ...form, minStockLevel: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Ifoto y’igicuruzwa' : 'Product Image'}</label>
              <label className="flex items-center gap-2 px-3 py-2 text-xs border border-slate-300 rounded-md bg-slate-50 cursor-pointer hover:bg-slate-100">
                <Upload className="w-4 h-4 text-slate-600" />
                <span className="truncate">{form.imageUrl ? 'Image selected' : 'Upload PNG/JPG'}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageFile} className="hidden" />
              </label>
            </div>
            <div className="flex items-center pt-5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.trackExpiration}
                  onChange={(e) => setForm({ ...form, trackExpiration: e.target.checked })}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>{language === 'rw' ? 'Gukurikirana itariki yo kurangira' : 'Track Expiration Date'}</span>
              </label>
            </div>

            {!editingId && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Ububiko butangira' : 'Opening Stock Qty'}</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.openingQuantity}
                    onChange={(e) => setForm({ ...form, openingQuantity: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Itariki byakiriweho' : 'Date Received'}</label>
                  <input
                    type="date"
                    value={form.dateReceived}
                    onChange={(e) => setForm({ ...form, dateReceived: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                {form.trackExpiration && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{language === 'rw' ? 'Itariki yo kurangira' : 'Expiration Date'}</label>
                    <input
                      type="date"
                      value={form.expirationDate}
                      onChange={(e) => setForm({ ...form, expirationDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                )}
              </>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs border border-slate-300 rounded-md cursor-pointer">
              {t(language, 'cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer">
              {t(language, 'save')}
            </button>
          </div>
        </form>
      )}

      {/* Products Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">{language === 'rw' ? 'Igicuruzwa' : 'Product'}</th>
                <th className="px-4 py-3 font-semibold">SKU / Barcode</th>
                <th className="px-4 py-3 font-semibold">{t(language, 'nav_categories')}</th>
                <th className="px-4 py-3 font-semibold text-right">{language === 'rw' ? 'Ububiko' : 'Stock'}</th>
                <th className="px-4 py-3 font-semibold text-right">{language === 'rw' ? 'Kurangura' : 'Cost'}</th>
                <th className="px-4 py-3 font-semibold text-right">{language === 'rw' ? 'Kugurisha' : 'Price'}</th>
                <th className="px-4 py-3 font-semibold">{language === 'rw' ? 'Imiterere' : 'Status'}</th>
                {canManage && <th className="px-4 py-3 font-semibold text-right">{language === 'rw' ? 'Ibikorwa' : 'Actions'}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {t(language, 'loading')}
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {t(language, 'noData')}
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg border border-slate-200 bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center">
                          {p.image_url ? (
                            <img
                              src={p.image_url}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Package className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                          {p.brand && <div className="text-slate-500">{p.brand}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">
                      <div>{p.sku}</div>
                      {p.barcode && <div className="text-[11px] text-slate-400">{p.barcode}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{p.category_name || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      <span className={Number(p.total_stock) <= Number(p.min_stock_level) ? 'text-amber-700' : 'text-slate-900'}>
                        {p.total_stock} {p.unit_symbol}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                      {formatMoney(p.purchase_price, business.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatMoney(p.selling_price, business.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={p.status === 'active' ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                        {p.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button onClick={() => openEdit(p)} className="text-teal-700 hover:underline font-medium cursor-pointer">
                          {t(language, 'edit')}
                        </button>
                        <button onClick={() => toggleProductStatus(p)} className="text-slate-600 hover:underline cursor-pointer">
                          {p.status === 'active' ? t(language, 'deactivate') : t(language, 'activate')}
                        </button>
                        {canDeletePermanent && (
                          <button
                            onClick={() => deleteProductPermanent(p)}
                            className="text-red-600 hover:text-red-800 inline-flex items-center cursor-pointer"
                            title={t(language, 'delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {total > 25 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {page} · {total} items
            </span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-2.5 py-1 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                disabled={page * 25 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="px-2.5 py-1 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
