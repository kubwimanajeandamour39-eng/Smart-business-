import React, { useEffect, useState } from 'react';
import { Utensils } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatMoney, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export function RestaurantView({
  slug,
  business,
  permissions,
}: {
  slug: string;
  business: any;
  permissions: Set<string>;
}) {
  const { language } = useAuth();
  const [tables, setTables] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [ingredients, setIngredients] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderItems, setOrderItems] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Order builder
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway'>('dine_in');
  const [selectedTableId, setSelectedTableId] = useState('');
  const [splitCount, setSplitCount] = useState('1');
  const [orderCart, setOrderCart] = useState<Array<{ menuItemId: string; name: string; price: number; quantity: number }>>([]);

  // Table & Menu item creation
  const [newTableNum, setNewTableNum] = useState('');
  const [newMenuName, setNewMenuName] = useState('');
  const [newMenuType, setNewMenuType] = useState<'food' | 'drink'>('food');
  const [newMenuPrice, setNewMenuPrice] = useState('3500');
  const [ingProductId, setIngProductId] = useState('');
  const [ingQty, setIngQty] = useState('0.25');

  const canManage = permissions.has('restaurant.manage');

  const loadData = async () => {
    try {
      const [restRes, prodRes] = await Promise.all([
        apiRequest(`/api/businesses/${slug}/restaurant/overview`),
        apiRequest(`/api/businesses/${slug}/products?pageSize=200`),
      ]);
      setTables(restRes.tables || []);
      setMenuItems(restRes.menuItems || []);
      setIngredients(restRes.ingredients || []);
      setOrders(restRes.orders || []);
      setOrderItems(restRes.orderItems || []);
      setProducts(prodRes.products || []);
      if (restRes.tables?.length > 0 && !selectedTableId) {
        setSelectedTableId(restRes.tables[0].id);
      }
      if (prodRes.products?.length > 0 && !ingProductId) {
        setIngProductId(prodRes.products[0].id);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug]);

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableNum.trim()) return;
    await apiRequest(`/api/businesses/${slug}/restaurant/tables`, {
      method: 'POST',
      body: { tableNumber: newTableNum, capacity: 4 },
    });
    setNewTableNum('');
    loadData();
  };

  const handleAddMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/restaurant/menu`, {
      method: 'POST',
      body: {
        name: newMenuName,
        categoryType: newMenuType,
        price: Number(newMenuPrice),
        ingredients: ingProductId && Number(ingQty) > 0 ? [{ productId: ingProductId, quantity: Number(ingQty) }] : [],
      },
    });
    setNewMenuName('');
    loadData();
  };

  const addMenuToOrder = (mi: any) => {
    setOrderCart((prev) => {
      const ex = prev.find((c) => c.menuItemId === mi.id);
      if (ex) return prev.map((c) => (c.menuItemId === mi.id ? { ...c, quantity: c.quantity + 1 } : c));
      return [...prev, { menuItemId: mi.id, name: mi.name, price: Number(mi.price), quantity: 1 }];
    });
  };

  const placeOrder = async () => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/businesses/${slug}/restaurant/orders`, {
        method: 'POST',
        body: {
          orderType,
          tableId: orderType === 'dine_in' ? selectedTableId : null,
          splitCount: Number(splitCount || 1),
          items: orderCart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity })),
        },
      });
      setOrderCart([]);
      setNotice(language === 'rw' ? 'Komande yoherejwe mu gikoni kandi ibirungo byavuye mu bubiko!' : 'Kitchen ticket created and recipe ingredients deducted!');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const updateOrderStatus = async (orderId: string, status: string) => {
    await apiRequest(`/api/businesses/${slug}/restaurant/orders/${orderId}/status`, {
      method: 'PUT',
      body: { status, paymentMethod: 'Cash' },
    });
    loadData();
  };

  const orderTotal = orderCart.reduce((s, c) => s + c.price * c.quantity, 0);
  const perSplit = orderTotal / Math.max(1, Number(splitCount || 1));

  return (
    <div className="space-y-6">
      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Tables & Menu */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900">
                {language === 'rw' ? 'Ameza ya Resitora' : 'Restaurant Tables'}
              </h2>
              {canManage && (
                <form onSubmit={handleAddTable} className="flex gap-2">
                  <input
                    type="text"
                    value={newTableNum}
                    onChange={(e) => setNewTableNum(e.target.value)}
                    placeholder="Table 5"
                    className="w-28 px-2.5 py-1 text-xs border border-slate-300 rounded-md"
                  />
                  <button type="submit" className="px-3 py-1 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer">
                    + Table
                  </button>
                </form>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {tables.map((tbl) => (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => {
                    setOrderType('dine_in');
                    setSelectedTableId(tbl.id);
                  }}
                  className={`p-3 rounded-lg border text-left cursor-pointer ${
                    selectedTableId === tbl.id && orderType === 'dine_in'
                      ? 'border-teal-700 bg-teal-50'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900">{tbl.table_number}</div>
                  <div className={`text-[11px] font-medium ${tbl.status === 'occupied' ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {tbl.status}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              {language === 'rw' ? 'Menu y’Ibiryo n’Ibinyobwa' : 'Food & Drinks Menu'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {menuItems.map((mi) => {
                const rec = ingredients.filter((i) => i.menu_item_id === mi.id);
                return (
                  <button
                    key={mi.id}
                    type="button"
                    onClick={() => addMenuToOrder(mi)}
                    className="p-3.5 border border-slate-200 rounded-lg text-left hover:border-teal-600 cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900">{mi.name}</span>
                      <span className="font-mono text-xs font-bold text-teal-800">
                        {formatMoney(mi.price, business.currency)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {mi.category_type === 'drink' ? 'Drink' : 'Food'}
                      {rec.length > 0 && ` · Recipe: ${rec.map((r) => `${r.quantity} ${r.unit_symbol} ${r.product_name}`).join(', ')}`}
                    </div>
                  </button>
                );
              })}
            </div>

            {canManage && (
              <form onSubmit={handleAddMenu} className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-5 gap-2">
                <input
                  type="text"
                  required
                  value={newMenuName}
                  onChange={(e) => setNewMenuName(e.target.value)}
                  placeholder="Menu item name"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <select
                  value={newMenuType}
                  onChange={(e) => setNewMenuType(e.target.value as any)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="food">Food</option>
                  <option value="drink">Drink</option>
                </select>
                <input
                  type="number"
                  required
                  value={newMenuPrice}
                  onChange={(e) => setNewMenuPrice(e.target.value)}
                  placeholder="Price"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                />
                <select
                  value={ingProductId}
                  onChange={(e) => setIngProductId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  title="Linked inventory ingredient"
                >
                  <option value="">No ingredient</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      Ing: {p.name}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.01"
                    value={ingQty}
                    onChange={(e) => setIngQty(e.target.value)}
                    className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                    title="Ingredient qty per serving"
                  />
                  <button type="submit" className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
                    + Menu
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Order Builder + Kitchen Order Tickets */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
              <Utensils className="w-4 h-4 text-teal-700" />
              <span>{language === 'rw' ? 'Komande Nshya' : 'New Kitchen Order'}</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as any)}
                className="px-2.5 py-2 border border-slate-300 rounded-md bg-white"
              >
                <option value="dine_in">Dine-in</option>
                <option value="takeaway">Takeaway</option>
              </select>
              <input
                type="number"
                min="1"
                value={splitCount}
                onChange={(e) => setSplitCount(e.target.value)}
                placeholder="Split bill ways"
                className="px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                title="Bill split count"
              />
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {orderCart.map((c, idx) => (
                <div key={idx} className="py-2 flex items-center justify-between">
                  <span>
                    {c.quantity}× {c.name}
                  </span>
                  <span className="font-mono font-semibold">{formatMoney(c.price * c.quantity, business.currency)}</span>
                </div>
              ))}
            </div>

            <div className="bg-slate-50 p-3 rounded-lg text-xs space-y-1">
              <div className="flex justify-between font-bold text-slate-900">
                <span>Total</span>
                <span className="font-mono">{formatMoney(orderTotal, business.currency)}</span>
              </div>
              {Number(splitCount) > 1 && (
                <div className="flex justify-between text-slate-600">
                  <span>Split ({splitCount} ways)</span>
                  <span className="font-mono">{formatMoney(perSplit, business.currency)} / person</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={orderCart.length === 0}
              onClick={placeOrder}
              className="w-full py-2.5 text-xs font-semibold bg-teal-700 text-white rounded-md disabled:opacity-50 cursor-pointer"
            >
              Send Kitchen Order Ticket
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">Kitchen Order Tickets (KOT)</h3>
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {orders.map((ord) => {
                const items = orderItems.filter((i) => i.order_id === ord.id);
                const nextMap: Record<string, string> = {
                  pending: 'preparing',
                  preparing: 'ready',
                  ready: 'served',
                  served: 'paid',
                };
                const nextStatus = nextMap[ord.status];
                return (
                  <div key={ord.id} className="p-3 border border-slate-200 rounded-lg text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">
                        {ord.order_number} · {ord.table_number || 'Takeaway'}
                      </span>
                      <span className="font-semibold text-teal-800">{ord.status}</span>
                    </div>
                    <div className="text-slate-600">
                      {items.map((i) => `${i.quantity}× ${i.menu_item_name}`).join(', ')}
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono font-semibold">
                        {formatMoney(ord.total_amount, business.currency)}
                        {ord.split_count > 1 ? ` (÷${ord.split_count})` : ''}
                      </span>
                      {nextStatus && (
                        <button
                          onClick={() => updateOrderStatus(ord.id, nextStatus)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-slate-900 text-white rounded cursor-pointer"
                        >
                          Mark {nextStatus}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
