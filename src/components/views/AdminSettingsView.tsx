import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';
import { OFFICIAL_SUPPORT } from './SupportView.tsx';
export function AdminSettingsView({
  slug,
  business,
  settings,
  branches,
  permissions,
  mode,
  onBusinessUpdated,
}: {
  slug: string;
  business: any;
  settings: any;
  branches: any[];
  permissions: Set<string>;
  mode: 'employees' | 'notifications' | 'settings';
  onBusinessUpdated: (newSlug?: string) => void;
}) {
  const { user, language, navigate } = useAuth();
  const [members, setMembers] = useState<any[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [allPerms, setAllPerms] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Invite form
  const [invEmail, setInvEmail] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invRoleId, setInvRoleId] = useState('');
  const [invBranchId, setInvBranchId] = useState('');
  const [copiedToken, setCopiedToken] = useState('');

  // Custom role form
  const [newRoleName, setNewRoleName] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<string[]>(['dashboard.view', 'products.view', 'pos.use']);

  // Settings form
  const [bizForm, setBizForm] = useState({
    name: business.name,
    slug: business.slug,
    businessType: business.businessType,
    ownerName: business.ownerName,
    email: business.email,
    phone: business.phone,
    address: business.address,
    country: business.country,
    currency: business.currency,
    timezone: business.timezone,
    openingDate: business.openingDate,
    description: business.description,
    status: business.status,
    expiryWarningDays: String(settings?.expiry_warning_days ?? 30),
    taxRate: String(settings?.tax_rate ?? 18),
    receiptFooter: settings?.receipt_footer || '',
    allowNegativeStock: Boolean(settings?.allow_negative_stock),
  });
  const [slugCheckMsg, setSlugCheckMsg] = useState('');

  // Password change
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = async () => {
    try {
      if (mode === 'employees') {
        const [empRes, roleRes] = await Promise.all([
          apiRequest(`/api/businesses/${slug}/employees`),
          apiRequest(`/api/businesses/${slug}/roles`),
        ]);
        setMembers(empRes.members || []);
        setInvitations(empRes.invitations || []);
        setRoles(roleRes.roles || []);
        setAllPerms(roleRes.allPermissions || []);
        if (roleRes.roles?.length > 0 && !invRoleId) {
          const cashier = roleRes.roles.find((r: any) => r.code === 'CASHIER');
          setInvRoleId(cashier?.id || roleRes.roles[0].id);
        }
      } else if (mode === 'notifications') {
        const nRes = await apiRequest(`/api/businesses/${slug}/notifications`);
        setNotifications(nRes.notifications || []);
      } else if (mode === 'settings' && permissions.has('audit.view')) {
        const aRes = await apiRequest(`/api/businesses/${slug}/audit-logs`);
        setAuditLogs(aRes.logs || []);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, [slug, mode]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/businesses/${slug}/employees/invite`, {
        method: 'POST',
        body: { email: invEmail, phone: invPhone, roleId: invRoleId, branchId: invBranchId || null },
      });
      setInvEmail('');
      setInvPhone('');
      setNotice(language === 'rw' ? 'Ubutumire bwakozwe!' : 'Employee invitation generated.');
      loadData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleUpdateMember = async (memberId: string, patch: { roleId?: string; status?: string }) => {
    await apiRequest(`/api/businesses/${slug}/employees/${memberId}`, { method: 'PUT', body: patch });
    loadData();
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/businesses/${slug}/roles`, {
      method: 'POST',
      body: { name: newRoleName, permissions: newRolePerms },
    });
    setNewRoleName('');
    loadData();
  };

  const checkSlug = async (candidate: string) => {
    const res = await apiRequest(`/api/businesses/slug-available/${encodeURIComponent(candidate)}?excludeBusinessId=${business.id}`);
    setSlugCheckMsg(res.available ? `Available: ${res.url}` : 'Already taken');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest(`/api/businesses/${slug}/settings`, {
        method: 'PUT',
        body: {
          ...bizForm,
          expiryWarningDays: Number(bizForm.expiryWarningDays),
          taxRate: Number(bizForm.taxRate),
        },
      });
      setNotice(language === 'rw' ? 'Igenamiterere ryabitswe neza.' : 'Business settings saved.');
      if (res.business.slug !== slug) {
        onBusinessUpdated(res.business.slug);
        navigate(`/b/${res.business.slug}`);
      } else {
        onBusinessUpdated();
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: currPass, newPassword: newPass },
      });
      setCurrPass('');
      setNewPass('');
      setNotice(language === 'rw' ? 'Ijambobanga ryahinduwe.' : 'Account password updated.');
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode === 'notifications') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'nav_notifications')}</h2>
          <button
            onClick={async () => {
              await apiRequest(`/api/businesses/${slug}/notifications/mark-read`, { method: 'POST', body: {} });
              loadData();
            }}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            Mark All Read
          </button>
        </div>
        <div className="divide-y divide-slate-100">
          {notifications.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">{t(language, 'noData')}</p>
          ) : (
            notifications.map((n) => (
              <div key={n.id} className={`px-5 py-3.5 flex items-start justify-between gap-4 text-xs ${n.is_read ? 'bg-white' : 'bg-teal-50/40'}`}>
                <div>
                  <div className="font-semibold text-slate-900">{n.title}</div>
                  <div className="text-slate-600 mt-0.5">{n.message}</div>
                </div>
                <div className="font-mono text-[11px] text-slate-400 shrink-0">
                  {formatDateTime(n.created_at, business.timezone)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (mode === 'employees') {
    return (
      <div className="space-y-6">
        {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
        {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

        <form onSubmit={handleInvite} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900">
            {language === 'rw' ? 'Tumira Umukozi Mushya' : 'Invite Employee'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input
              type="email"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder={t(language, 'email')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <input
              type="tel"
              value={invPhone}
              onChange={(e) => setInvPhone(e.target.value)}
              placeholder={t(language, 'phone')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <select value={invRoleId} onChange={(e) => setInvRoleId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white">
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <select value={invBranchId} onChange={(e) => setInvBranchId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white">
              <option value="">All / Main Branch</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <button type="submit" className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
              Send Invite
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Active & Inactive Staff</div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{m.full_name}</div>
                      <div className="text-slate-500">{m.email}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        disabled={m.user_id === business.ownerId}
                        value={m.role_id}
                        onChange={(e) => handleUpdateMember(m.id, { roleId: e.target.value })}
                        className="px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                      >
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5">{m.status}</td>
                    <td className="px-4 py-2.5 text-right">
                      {m.user_id !== business.ownerId && (
                        <button
                          onClick={() => handleUpdateMember(m.id, { status: m.status === 'active' ? 'inactive' : 'active' })}
                          className="text-teal-700 hover:underline cursor-pointer"
                        >
                          {m.status === 'active' ? t(language, 'deactivate') : t(language, 'activate')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Generated Invitations</div>
            <div className="divide-y divide-slate-100 text-xs">
              {invitations.map((inv) => (
                <div key={inv.id} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-900">{inv.email || inv.phone}</div>
                    <div className="text-slate-500 font-mono">
                      {inv.role_name} · {inv.status} · Token: {inv.token}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(inv.token).catch(() => {});
                      setCopiedToken(inv.id);
                      setTimeout(() => setCopiedToken(''), 2000);
                    }}
                    className="p-1.5 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedToken === inv.id ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Custom Roles & Permissions */}
        {permissions.has('roles.manage') && (
          <form onSubmit={handleCreateRole} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-slate-900">Create Custom Role & Database Permissions</h3>
            <div className="flex gap-2 max-w-md">
              <input
                type="text"
                required
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="Custom Role Name (e.g. Supervisor)"
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer">
                Create Role
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {allPerms.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRolePerms.includes(p.key)}
                    onChange={(e) =>
                      setNewRolePerms((prev) =>
                        e.target.checked ? [...prev, p.key] : prev.filter((k) => k !== p.key)
                      )
                    }
                  />
                  <span className="font-mono text-[11px]">{p.key}</span>
                </label>
              ))}
            </div>
          </form>
        )}
      </div>
    );
  }

  // Settings + Security + Audit Logs
  return (
    <div className="space-y-6">
      {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
      {notice && <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">{notice}</div>}

      <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">{t(language, 'nav_settings')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'businessName')}</label>
            <input type="text" value={bizForm.name} onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Business URL Slug</label>
            <div className="flex gap-1">
              <input type="text" value={bizForm.slug} onChange={(e) => setBizForm({ ...bizForm, slug: e.target.value })} className="flex-1 px-3 py-2 border border-slate-300 rounded-md font-mono" />
              <button type="button" onClick={() => checkSlug(bizForm.slug)} className="px-2.5 py-2 border border-slate-300 rounded-md cursor-pointer">
                Check
              </button>
            </div>
            {slugCheckMsg && <div className="text-[11px] text-teal-700 mt-0.5 font-mono">{slugCheckMsg}</div>}
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'ownerName')}</label>
            <input type="text" value={bizForm.ownerName} onChange={(e) => setBizForm({ ...bizForm, ownerName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'email')}</label>
            <input type="email" value={bizForm.email} onChange={(e) => setBizForm({ ...bizForm, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'phone')}</label>
            <input type="tel" value={bizForm.phone} onChange={(e) => setBizForm({ ...bizForm, phone: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'address')}</label>
            <input type="text" value={bizForm.address} onChange={(e) => setBizForm({ ...bizForm, address: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'currency')}</label>
            <select value={bizForm.currency} onChange={(e) => setBizForm({ ...bizForm, currency: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white">
              <option value="RWF">RWF</option>
              <option value="USD">USD</option>
              <option value="KES">KES</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Expiry Warning (Days)</label>
            <input type="number" value={bizForm.expiryWarningDays} onChange={(e) => setBizForm({ ...bizForm, expiryWarningDays: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Tax Rate (%)</label>
            <input type="number" step="0.1" value={bizForm.taxRate} onChange={(e) => setBizForm({ ...bizForm, taxRate: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">Receipt Footer</label>
            <input type="text" value={bizForm.receiptFooter} onChange={(e) => setBizForm({ ...bizForm, receiptFooter: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Business Status</label>
            <select value={bizForm.status} onChange={(e) => setBizForm({ ...bizForm, status: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white">
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </div>
          <div className="sm:col-span-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={bizForm.allowNegativeStock}
                onChange={(e) => setBizForm({ ...bizForm, allowNegativeStock: e.target.checked })}
              />
              <span>
                {language === 'rw'
                  ? 'Emera kugurisha nubwo umubare w’ububiko utuzuye (Negative stock policy — ntibireba ibyarangiye)'
                  : 'Allow selling when stock quantity is insufficient (Negative stock policy; expired stock remains blocked)'}
              </span>
            </label>
          </div>
        </div>
        <button type="submit" className="px-5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer">
          {t(language, 'save')}
        </button>
      </form>

      {/* Account Password Change & Read-Only Official Support */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleChangePassword} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-900">Account Security ({user?.email})</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <input type="password" required value={currPass} onChange={(e) => setCurrPass(e.target.value)} placeholder="Current password" className="px-3 py-2 border border-slate-300 rounded-md" />
            <input type="password" required minLength={6} value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="New password (min 6 chars)" className="px-3 py-2 border border-slate-300 rounded-md" />
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer">
            Change Password
          </button>
        </form>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-xs">
          <h3 className="font-display text-sm font-bold text-slate-900">{OFFICIAL_SUPPORT.title}</h3>
          <p className="text-slate-600">
            {language === 'rw'
              ? 'Amakuru y’ubufasha bwa sisitemu ya SMART BUSINESS (ntiyahindurwa n’abakoresha):'
              : 'Official SMART BUSINESS platform support contact details:'}
          </p>
          <div className="pt-1 space-y-1">
            <div>
              Email:{' '}
              <a href={`mailto:${OFFICIAL_SUPPORT.email}`} className="text-teal-700 font-medium hover:underline">
                {OFFICIAL_SUPPORT.email}
              </a>
            </div>
            <div>
              Telephone:{' '}
              <a href={`tel:${OFFICIAL_SUPPORT.phone}`} className="font-mono text-teal-700 font-medium hover:underline">
                {OFFICIAL_SUPPORT.phone}
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      {auditLogs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold">Immutable Audit Logs</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2">Timestamp</th>
                  <th className="px-4 py-2">User</th>
                  <th className="px-4 py-2">Action</th>
                  <th className="px-4 py-2">Record ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.slice(0, 50).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 font-mono text-slate-500">{formatDateTime(log.created_at, business.timezone)}</td>
                    <td className="px-4 py-2">{log.user_name}</td>
                    <td className="px-4 py-2 font-mono font-semibold text-slate-800">{log.action}</td>
                    <td className="px-4 py-2 font-mono text-slate-400">{log.record_id}</td>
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
