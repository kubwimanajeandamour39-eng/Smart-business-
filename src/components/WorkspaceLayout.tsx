import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  CreditCard,
  FolderTree,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Users,
  UserCheck,
  Utensils,
  Warehouse,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { t } from '../i18n/translations.ts';
import { apiRequest } from '../lib/api.ts';
import { PublicPortal } from './PublicPortal.tsx';
import { DashboardView } from './views/DashboardView.tsx';
import { CatalogView } from './views/CatalogView.tsx';
import { InventoryExpirationView } from './views/InventoryExpirationView.tsx';
import { PosSalesView } from './views/PosSalesView.tsx';
import { CommerceView } from './views/CommerceView.tsx';
import { RestaurantView } from './views/RestaurantView.tsx';
import { BranchesWarehousesView } from './views/BranchesWarehousesView.tsx';
import { FinanceReportsView } from './views/FinanceReportsView.tsx';
import { AdminSettingsView } from './views/AdminSettingsView.tsx';
import { OFFICIAL_SUPPORT, SupportView } from './views/SupportView.tsx';

type NavKey =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'expiration'
  | 'purchases'
  | 'suppliers'
  | 'customers'
  | 'restaurant'
  | 'branches'
  | 'warehouses'
  | 'expenses'
  | 'reports'
  | 'employees'
  | 'notifications'
  | 'support'
  | 'settings';

export function WorkspaceLayout({ slug }: { slug: string }) {
  const { user, businesses, language, isOnline, setLanguage, navigate, logout } = useAuth();
  const [context, setContext] = useState<any>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<NavKey>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Global search
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any>(null);

  const loadContext = async (targetSlug = slug) => {
    setLoading(true);
    setAccessDenied(false);
    try {
      const res = await apiRequest(`/api/businesses/${encodeURIComponent(targetSlug)}/context`);
      setContext(res);
    } catch (err: any) {
      if (err.status === 401 || err.status === 403 || err.status === 404) {
        setAccessDenied(true);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setLoading(false);
      setAccessDenied(true);
      return;
    }
    loadContext(slug);
  }, [slug, user?.id]);

  useEffect(() => {
    if (!globalQuery.trim() || !context) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest(`/api/businesses/${slug}/search?q=${encodeURIComponent(globalQuery)}`)
        .then(setSearchResults)
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [globalQuery, slug, context]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        {t(language, 'loading')}
      </div>
    );
  }

  if (accessDenied || !context) {
    return <PublicPortal targetSlug={slug} />;
  }

  const business = context.business;
  const permissions = new Set<string>(context.permissions || []);

  const allNavItems: Array<{ key: NavKey; icon: any; perm?: string }> = [
    { key: 'dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
    { key: 'pos', icon: ShoppingCart, perm: 'pos.use' },
    { key: 'products', icon: Package, perm: 'products.view' },
    { key: 'categories', icon: FolderTree, perm: 'products.view' },
    { key: 'inventory', icon: Boxes, perm: 'inventory.view' },
    { key: 'expiration', icon: CalendarClock, perm: 'inventory.view' },
    { key: 'purchases', icon: ShoppingBag, perm: 'purchases.view' },
    { key: 'suppliers', icon: Truck, perm: 'purchases.view' },
    { key: 'customers', icon: UserCheck, perm: 'customers.manage' },
    { key: 'restaurant', icon: Utensils, perm: 'restaurant.use' },
    { key: 'branches', icon: Building2 },
    { key: 'warehouses', icon: Warehouse },
    { key: 'expenses', icon: CreditCard, perm: 'expenses.manage' },
    { key: 'reports', icon: BarChart3, perm: 'reports.view' },
    { key: 'employees', icon: Users, perm: 'employees.manage' },
    { key: 'notifications', icon: Bell, perm: 'notifications.view' },
    { key: 'support', icon: LifeBuoy },
    { key: 'settings', icon: Settings, perm: 'settings.manage' },
  ];
  const navItems = allNavItems.filter((item) => !item.perm || permissions.has(item.perm));

  const renderBody = () => {
    switch (activeTab) {
      case 'dashboard':
        return (
          <DashboardView
            slug={business.slug}
            business={business}
            branches={context.branches || []}
            onNavigateTab={(tab) => setActiveTab(tab as NavKey)}
          />
        );
      case 'products':
        return <CatalogView slug={business.slug} business={business} permissions={permissions} mode="products" />;
      case 'categories':
        return <CatalogView slug={business.slug} business={business} permissions={permissions} mode="categories" />;
      case 'inventory':
        return (
          <InventoryExpirationView
            slug={business.slug}
            business={business}
            branches={context.branches || []}
            warehouses={context.warehouses || []}
            permissions={permissions}
            mode="inventory"
          />
        );
      case 'expiration':
        return (
          <InventoryExpirationView
            slug={business.slug}
            business={business}
            branches={context.branches || []}
            warehouses={context.warehouses || []}
            permissions={permissions}
            mode="expiration"
          />
        );
      case 'pos':
        return (
          <PosSalesView
            slug={business.slug}
            business={business}
            settings={context.settings}
            permissions={permissions}
          />
        );
      case 'purchases':
        return <CommerceView slug={business.slug} business={business} permissions={permissions} mode="purchases" />;
      case 'suppliers':
        return <CommerceView slug={business.slug} business={business} permissions={permissions} mode="suppliers" />;
      case 'customers':
        return <CommerceView slug={business.slug} business={business} permissions={permissions} mode="customers" />;
      case 'restaurant':
        return <RestaurantView slug={business.slug} business={business} permissions={permissions} />;
      case 'branches':
        return <BranchesWarehousesView slug={business.slug} business={business} permissions={permissions} mode="branches" />;
      case 'warehouses':
        return <BranchesWarehousesView slug={business.slug} business={business} permissions={permissions} mode="warehouses" />;
      case 'expenses':
        return (
          <FinanceReportsView
            slug={business.slug}
            business={business}
            branches={context.branches || []}
            permissions={permissions}
            mode="expenses"
          />
        );
      case 'reports':
        return (
          <FinanceReportsView
            slug={business.slug}
            business={business}
            branches={context.branches || []}
            permissions={permissions}
            mode="reports"
          />
        );
      case 'employees':
        return (
          <AdminSettingsView
            slug={business.slug}
            business={business}
            settings={context.settings}
            branches={context.branches || []}
            permissions={permissions}
            mode="employees"
            onBusinessUpdated={loadContext}
          />
        );
      case 'notifications':
        return (
          <AdminSettingsView
            slug={business.slug}
            business={business}
            settings={context.settings}
            branches={context.branches || []}
            permissions={permissions}
            mode="notifications"
            onBusinessUpdated={loadContext}
          />
        );
      case 'support':
        return <SupportView businessSlug={business.slug} timezone={business.timezone} />;
      case 'settings':
        return (
          <AdminSettingsView
            slug={business.slug}
            business={business}
            settings={context.settings}
            branches={context.branches || []}
            permissions={permissions}
            mode="settings"
            onBusinessUpdated={loadContext}
          />
        );
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <button
            onClick={() => navigate('/')}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap cursor-pointer"
          >
            SMART BUSINESS
          </button>
          <button onClick={() => setMobileMenuOpen(false)} className="lg:hidden p-1 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  isActive ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{t(language, `nav_${item.key}`)}</span>
                {item.key === 'notifications' && context.unreadNotifications > 0 && (
                  <span className="ml-auto font-mono text-[11px] font-bold">
                    {context.unreadNotifications}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-semibold text-slate-800 truncate">{user?.fullName}</div>
          <div className="truncate">{context.membership?.roleName}</div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {!isOnline && (
          <div className="bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center gap-2 no-print">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>{t(language, 'offlineBanner')}</span>
          </div>
        )}

        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setMobileMenuOpen(true)} className="lg:hidden p-1.5 border border-slate-200 rounded-md">
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display font-bold text-slate-900 truncate">{business.name}</span>
              {businesses.length > 1 && (
                <select
                  value={business.slug}
                  onChange={(e) => navigate(`/b/${e.target.value}`)}
                  className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-slate-50"
                  aria-label="Switch business"
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.slug}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="relative hidden md:block flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder={t(language, 'searchPlaceholder')}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-slate-50 focus:bg-white"
            />
            {searchResults && (
              <div className="absolute left-0 right-0 top-9 bg-white border border-slate-200 rounded-lg shadow-lg p-3 z-50 text-xs space-y-2">
                {searchResults.products?.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-500 mb-1">Products</div>
                    {searchResults.products.map((p: any) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setActiveTab('products');
                          setGlobalQuery('');
                        }}
                        className="block w-full text-left py-1 hover:text-teal-700 cursor-pointer"
                      >
                        {p.name} ({p.sku})
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.sales?.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-500 mb-1">Sales</div>
                    {searchResults.sales.map((s: any) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          setActiveTab('pos');
                          setGlobalQuery('');
                        }}
                        className="block w-full text-left py-1 hover:text-teal-700 font-mono cursor-pointer"
                      >
                        {s.transaction_number}
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.products?.length === 0 && searchResults.sales?.length === 0 && (
                  <div className="text-slate-500">No results</div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {permissions.has('notifications.view') && (
              <button
                onClick={() => setActiveTab('notifications')}
                className="relative p-2 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                title={t(language, 'nav_notifications')}
              >
                <Bell className="w-4 h-4 text-slate-600" />
                {context.unreadNotifications > 0 && (
                  <span className="ml-1 text-[11px] font-mono font-bold text-red-600">
                    {context.unreadNotifications}
                  </span>
                )}
              </button>
            )}

            <button
              onClick={() => setLanguage(language === 'rw' ? 'en' : 'rw')}
              className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              {language === 'rw' ? 'RW · EN' : 'EN · RW'}
            </button>

            <button
              onClick={logout}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
              title={t(language, 'logout')}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t(language, 'logout')}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{renderBody()}</main>

        {/* Discreet Business Contact & Official Smart Business Support Footer */}
        <footer className="border-t border-slate-200 bg-white px-6 py-3 text-[11px] text-slate-500 flex flex-col md:flex-row items-center justify-between gap-2 no-print">
          <span>
            {business.name} · {business.ownerName} · {business.email} · {business.phone}
          </span>
          <div className="flex flex-wrap items-center gap-2 text-slate-500">
            <span className="font-semibold text-slate-600">{OFFICIAL_SUPPORT.title}:</span>
            <a href={`mailto:${OFFICIAL_SUPPORT.email}`} className="hover:text-teal-700 underline-offset-2 hover:underline">
              {OFFICIAL_SUPPORT.email}
            </a>
            <span aria-hidden="true">·</span>
            <a href={`tel:${OFFICIAL_SUPPORT.phone}`} className="font-mono hover:text-teal-700 underline-offset-2 hover:underline">
              {OFFICIAL_SUPPORT.phone}
            </a>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setActiveTab('support')}
              className="text-teal-700 font-semibold hover:underline cursor-pointer"
            >
              {t(language, 'contactSupport')}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
