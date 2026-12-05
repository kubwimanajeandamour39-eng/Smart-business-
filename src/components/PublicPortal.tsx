import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, LifeBuoy, Lock, Mail, Phone, ShieldCheck, Store, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { t } from '../i18n/translations.ts';
import { apiRequest } from '../lib/api.ts';
import { OFFICIAL_SUPPORT, SupportView } from './views/SupportView.tsx';

const BUSINESS_TYPES = [
  'Grocery Shop',
  'Supermarket',
  'Retail Shop',
  'Wholesale Business',
  'Restaurant',
  'Cafe',
  'Mini-Market',
  'Beverage Shop',
  'General Merchandise',
];

export function PublicPortal({ targetSlug }: { targetSlug?: string }) {
  const { user, businesses, pendingInvitations, language, setLanguage, navigate, refreshSession, logout, setAuthData } =
    useAuth();

  const [mode, setMode] = useState<'register' | 'login' | 'create_biz' | 'reset' | 'invite'>(
    targetSlug ? 'login' : user ? 'create_biz' : 'register'
  );
  const [stepVerifyToken, setStepVerifyToken] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState('');
  const [slugInfo, setSlugInfo] = useState<{
    name: string;
    slug: string;
    businessType: string;
    status: string;
    email: string;
    phone: string;
  } | null>(null);
  const [slugNotFound, setSlugNotFound] = useState(false);

  // Form states
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');

  // Create business states
  const [bizName, setBizName] = useState('');
  const [bizType, setBizType] = useState('Supermarket');
  const [bizOwnerName, setBizOwnerName] = useState('');
  const [bizEmail, setBizEmail] = useState('');
  const [bizPhone, setBizPhone] = useState('');
  const [bizAddress, setBizAddress] = useState('Kigali, Rwanda');
  const [bizCurrency, setBizCurrency] = useState('RWF');
  const [bizDesc, setBizDesc] = useState('');
  const [starterCatalog, setStarterCatalog] = useState(true);

  // Reset & Invite states
  const [resetTokenPreview, setResetTokenPreview] = useState('');
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [inviteToken, setInviteToken] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState('');
  const [showPortalSupport, setShowPortalSupport] = useState(false);

  useEffect(() => {
    if (user) {
      setBizOwnerName((prev) => prev || user.fullName);
      setBizEmail((prev) => prev || user.email);
      setBizPhone((prev) => prev || user.phone || '+250788000000');
      if (!user.emailVerified && !stepVerifyToken) {
        setMode('register');
      } else if (!targetSlug && mode === 'register') {
        setMode('create_biz');
      }
    }
  }, [user, targetSlug]);

  useEffect(() => {
    if (!targetSlug) {
      setSlugInfo(null);
      setSlugNotFound(false);
      return;
    }
    apiRequest<{ business: any }>(`/api/businesses/public/slug/${encodeURIComponent(targetSlug)}`)
      .then((res) => {
        setSlugInfo(res.business);
        setSlugNotFound(false);
      })
      .catch(() => {
        setSlugInfo(null);
        setSlugNotFound(true);
      });
  }, [targetSlug]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: { fullName, email, phone, password, preferredLanguage: language },
      });
      setAuthData(res.token, res.user, []);
      setStepVerifyToken(res.verificationToken);
      setVerifyInput(res.verificationToken);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { token: verifyInput },
      });
      await refreshSession();
      setStepVerifyToken(null);
      setNotice(language === 'rw' ? 'Imeyili yawe yemejwe neza!' : 'Email verified successfully!');
      if (targetSlug) {
        navigate(`/b/${targetSlug}`);
      } else {
        setMode('create_biz');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setAuthData(res.token, res.user, res.businesses || []);
      await refreshSession();
      if (targetSlug) {
        navigate(`/b/${targetSlug}`);
      } else if (res.businesses?.length > 0) {
        navigate(`/b/${res.businesses[0].slug}`);
      } else {
        setMode('create_biz');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ business: any }>('/api/businesses', {
        method: 'POST',
        body: {
          name: bizName,
          businessType: bizType,
          ownerName: bizOwnerName,
          email: bizEmail,
          phone: bizPhone,
          address: bizAddress,
          currency: bizCurrency,
          country: 'Rwanda',
          timezone: 'Africa/Kigali',
          description: bizDesc,
          includeStarterCatalog: starterCatalog,
        },
      });
      await refreshSession();
      navigate(`/b/${res.business.slug}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/forgot-password', { method: 'POST', body: { email } });
      if (res.resetToken) {
        setResetTokenPreview(res.resetToken);
        setResetTokenInput(res.resetToken);
      }
      setNotice(
        language === 'rw'
          ? 'Kode yo guhindura ijambobanga yateguwe.'
          : 'Password reset token generated.'
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token: resetTokenInput, newPassword: newPasswordInput },
      });
      setNotice(language === 'rw' ? 'Ijambobanga ryahinduwe. Injira ubu.' : 'Password updated. You can sign in now.');
      setResetTokenPreview('');
      setMode('login');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (tokenToUse: string) => {
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ businessSlug: string }>(`/api/auth/invitations/${encodeURIComponent(tokenToUse)}/accept`, {
        method: 'POST',
      });
      await refreshSession();
      navigate(`/b/${res.businessSlug}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copyBusinessLink = (slug: string) => {
    const fullUrl = `${window.location.origin}/b/${slug}`;
    navigator.clipboard?.writeText(fullUrl).catch(() => {});
    setCopiedSlug(slug);
    setTimeout(() => setCopiedSlug(''), 2000);
  };

  // Access-Denied / Missing Workspace View when visiting /b/:slug directly
  if (targetSlug) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        <header className="border-b border-slate-200 bg-white">
          <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
            <button
              onClick={() => navigate('/')}
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              SMART BUSINESS
            </button>
            <div className="flex items-center gap-4 shrink-0">
              <button
                onClick={() => setLanguage(language === 'rw' ? 'en' : 'rw')}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {language === 'rw' ? 'English' : 'Kinyarwanda'}
              </button>
              <button
                onClick={() => navigate('/')}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 whitespace-nowrap cursor-pointer"
              >
                {t(language, 'backHome')}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
            {slugNotFound ? (
              <div className="space-y-4">
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  {language === 'rw' ? 'Urubuga rw’ubucuruzi ntirubonetse' : 'Business workspace not found'}
                </h1>
                <p className="text-sm text-slate-600">
                  {language === 'rw'
                    ? `Nta bucuruzi bufite izina "/b/${targetSlug}" bwanditswe muri sisitemu.`
                    : `No registered business exists at "/b/${targetSlug}".`}
                </p>
                <button
                  onClick={() => navigate('/')}
                  className="px-4 py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
                >
                  {t(language, 'backHome')}
                </button>
              </div>
            ) : user ? (
              <div className="space-y-5">
                <div className="flex items-center gap-3 text-red-700">
                  <Lock className="w-6 h-6 shrink-0" />
                  <h1 className="font-display text-2xl font-bold">{t(language, 'accessDeniedTitle')}</h1>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">{t(language, 'accessDeniedDesc')}</p>
                <div className="text-xs text-slate-500 border-t border-slate-100 pt-4">
                  <span>{slugInfo?.name || targetSlug}</span>
                  <span className="mx-2">·</span>
                  <span className="font-mono">/b/{targetSlug}</span>
                </div>
                {businesses.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <p className="text-xs font-semibold text-slate-700">{t(language, 'myWorkspaces')}</p>
                    {businesses.map((b) => (
                      <button
                        key={b.id}
                        onClick={() => navigate(`/b/${b.slug}`)}
                        className="w-full flex items-center justify-between px-4 py-2.5 border border-slate-200 rounded-lg text-left hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="text-sm font-semibold text-slate-900">{b.name}</span>
                        <span className="text-xs font-mono text-teal-700">/b/{b.slug}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-3 pt-2">
                  <button
                    onClick={() => navigate('/')}
                    className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                  >
                    {t(language, 'backHome')}
                  </button>
                  <button
                    onClick={logout}
                    className="px-4 py-2 text-sm font-medium border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    {t(language, 'logout')}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <p className="text-xs font-mono text-teal-700">/b/{targetSlug}</p>
                  <h1 className="font-display text-2xl font-bold text-slate-900 mt-1">
                    {slugInfo?.name || targetSlug}
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    {language === 'rw'
                      ? 'Injira kugira ngo ubone urubuga rw’aka kazi.'
                      : 'Sign in with your authorized owner or employee account to access this workspace.'}
                  </p>
                </div>
                {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'email')}</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'password')}</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? t(language, 'loading') : t(language, 'navSignIn')}
                </button>
              </form>
            )}
          </div>
        </main>
        <footer className="border-t border-slate-200 bg-white py-4 px-6 text-xs text-slate-500">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <div>
              {slugInfo ? (
                <span>
                  {slugInfo.name} · {slugInfo.email} · {slugInfo.phone}
                </span>
              ) : (
                <span>SMART BUSINESS · Rwanda</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-600">{OFFICIAL_SUPPORT.title}:</span>
              <a href={`mailto:${OFFICIAL_SUPPORT.email}`} className="hover:text-teal-700 hover:underline">
                {OFFICIAL_SUPPORT.email}
              </a>
              <span aria-hidden="true">·</span>
              <a href={`tel:${OFFICIAL_SUPPORT.phone}`} className="font-mono hover:text-teal-700 hover:underline">
                {OFFICIAL_SUPPORT.phone}
              </a>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // Main Public Website & Account Portal (/)
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Strictly 3-zone Top Bar Contract */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            SMART BUSINESS
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#capabilities" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              {t(language, 'navCapabilities')}
            </a>
            <a href="#businesses" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              {t(language, 'navBusinesses')}
            </a>
            <a href="#security" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              {t(language, 'navSecurity')}
            </a>
            <button
              onClick={() => setMode('login')}
              className="hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user ? user.fullName : t(language, 'navSignIn')}
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => {
                setMode(user ? 'create_biz' : 'register');
                document.getElementById('auth-panel')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-md hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t(language, 'createBusinessCta')}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Split Section */}
        <section className="max-w-7xl mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Kigali, Rwanda</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">RWF</span>
                  <span aria-hidden="true">·</span>
                  <span>Africa/Kigali</span>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                  <button
                    onClick={() => setLanguage('rw')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                      language === 'rw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Kinyarwanda
                  </button>
                  <button
                    onClick={() => setLanguage('en')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                      language === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    English
                  </button>
                </div>
              </div>

              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 text-balance leading-[1.12]">
                {t(language, 'heroTitle')}
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                {t(language, 'heroSubtitle')}
              </p>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-video">
              <img
                src="/src/assets/images/hero_smart_business_1796411157696.jpg"
                alt="Modern retail shop and POS terminal in Kigali"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Interactive Account & Business Workspace Panel */}
          <div id="auth-panel" className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
            <div className="space-y-5">
              {/* Segmented Workspace Mode Switcher */}
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {!user && (
                  <>
                    <button
                      onClick={() => { setMode('register'); setError(''); }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                        mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {t(language, 'registerTab')}
                    </button>
                    <button
                      onClick={() => { setMode('login'); setError(''); }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                        mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {t(language, 'loginTab')}
                    </button>
                    <button
                      onClick={() => { setMode('reset'); setError(''); }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                        mode === 'reset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {t(language, 'resetTab')}
                    </button>
                  </>
                )}
                {user && (
                  <>
                    <button
                      onClick={() => { setMode('create_biz'); setError(''); }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                        mode === 'create_biz' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {t(language, 'createBizTab')}
                    </button>
                    <button
                      onClick={() => { setMode('invite'); setError(''); }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                        mode === 'invite' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {t(language, 'inviteTab')}
                    </button>
                    <button
                      onClick={logout}
                      className="ml-auto px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      {t(language, 'logout')}
                    </button>
                  </>
                )}
              </div>

              {error && (
                <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>
              )}
              {notice && (
                <div className="p-3 text-sm bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md">
                  {notice}
                </div>
              )}

              {/* Email Verification Gate */}
              {user && (!user.emailVerified || stepVerifyToken) && (
                <form onSubmit={handleVerifyEmail} className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-3">
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    {t(language, 'verifyEmailTitle')}
                  </h3>
                  <p className="text-xs text-slate-700">{t(language, 'verifyEmailDesc')}</p>
                  {stepVerifyToken && (
                    <p className="text-xs font-mono bg-white px-2.5 py-1.5 rounded border border-amber-200 text-slate-800">
                      {language === 'rw' ? 'Kode yawe:' : 'Your code:'} {stepVerifyToken}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={verifyInput}
                      onChange={(e) => setVerifyInput(e.target.value)}
                      placeholder={t(language, 'verificationCode')}
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md bg-white font-mono"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                    >
                      {t(language, 'verifyButton')}
                    </button>
                  </div>
                </form>
              )}

              {/* Existing User Workspaces */}
              {user && businesses.length > 0 && (
                <div className="space-y-2.5 border-b border-slate-200 pb-4">
                  <h3 className="text-xs font-semibold text-slate-600">{t(language, 'myWorkspaces')}</h3>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {businesses.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg bg-slate-50"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">{b.name}</div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            /b/{b.slug} · {b.role_name}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyBusinessLink(b.slug)}
                            className="p-2 text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-md cursor-pointer"
                            title={t(language, 'copyUrl')}
                          >
                            {copiedSlug === b.slug ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/b/${b.slug}`)}
                            className="px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            {t(language, 'openWorkspace')}
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pending Invitations */}
              {user && pendingInvitations.length > 0 && (
                <div className="p-3.5 bg-teal-50 border border-teal-200 rounded-lg space-y-2">
                  <p className="text-xs font-semibold text-teal-900">
                    {language === 'rw' ? 'Ubutumire bw’akazi butegereje' : 'Pending Employee Invitations'}
                  </p>
                  {pendingInvitations.map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
                      <span>
                        {inv.business_name} · {inv.role_name}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleAcceptInvite(inv.token)}
                        className="px-3 py-1 bg-teal-700 text-white rounded font-semibold cursor-pointer"
                      >
                        {t(language, 'inviteTab')}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Register Owner Form */}
              {!user && mode === 'register' && (
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'fullName')}</label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Jean Damour"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'phone')}</label>
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+250788000000"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'email')}</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@business.rw"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'password')}</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? t(language, 'loading') : t(language, 'createBusinessCta')}
                  </button>
                </form>
              )}

              {/* Login Form */}
              {!user && mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'email')}</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'password')}</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? t(language, 'loading') : t(language, 'navSignIn')}
                  </button>
                </form>
              )}

              {/* Reset Password Form */}
              {!user && mode === 'reset' && (
                <div className="space-y-4">
                  <form onSubmit={handleRequestReset} className="space-y-3">
                    <label className="block text-xs font-semibold text-slate-700">{t(language, 'email')}</label>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md cursor-pointer"
                      >
                        {language === 'rw' ? 'Saba Kode' : 'Get Token'}
                      </button>
                    </div>
                  </form>
                  {resetTokenPreview && (
                    <form onSubmit={handleConfirmReset} className="space-y-3 border-t border-slate-200 pt-3">
                      <p className="text-xs font-mono bg-slate-100 p-2 rounded">Token: {resetTokenPreview}</p>
                      <input
                        type="text"
                        required
                        value={resetTokenInput}
                        onChange={(e) => setResetTokenInput(e.target.value)}
                        placeholder="Reset token"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                      />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPasswordInput}
                        onChange={(e) => setNewPasswordInput(e.target.value)}
                        placeholder="New password"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-2 text-sm font-semibold bg-teal-700 text-white rounded-md cursor-pointer"
                      >
                        {t(language, 'save')}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Create Business Form */}
              {user && mode === 'create_biz' && (
                <form onSubmit={handleCreateBusiness} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'businessName')}</label>
                      <input
                        type="text"
                        required
                        value={bizName}
                        onChange={(e) => setBizName(e.target.value)}
                        placeholder="Kigali Supermarket"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'businessType')}</label>
                      <select
                        value={bizType}
                        onChange={(e) => setBizType(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        {BUSINESS_TYPES.map((bt) => (
                          <option key={bt} value={bt}>
                            {bt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'ownerName')}</label>
                      <input
                        type="text"
                        required
                        value={bizOwnerName}
                        onChange={(e) => setBizOwnerName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'phone')}</label>
                      <input
                        type="tel"
                        required
                        value={bizPhone}
                        onChange={(e) => setBizPhone(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'email')}</label>
                      <input
                        type="email"
                        required
                        value={bizEmail}
                        onChange={(e) => setBizEmail(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'address')}</label>
                      <input
                        type="text"
                        value={bizAddress}
                        onChange={(e) => setBizAddress(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'currency')}</label>
                      <select
                        value={bizCurrency}
                        onChange={(e) => setBizCurrency(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        <option value="RWF">RWF (Rwandan Franc)</option>
                        <option value="USD">USD</option>
                        <option value="KES">KES</option>
                        <option value="UGX">UGX</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t(language, 'description')}</label>
                      <input
                        type="text"
                        value={bizDesc}
                        onChange={(e) => setBizDesc(e.target.value)}
                        placeholder={language === 'rw' ? 'Ibicuruzwa bya buri munsi' : 'Daily retail & groceries'}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={starterCatalog}
                      onChange={(e) => setStarterCatalog(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-teal-700"
                    />
                    <span>{t(language, 'starterCatalogLabel')}</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !user.emailVerified}
                    className="w-full py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? t(language, 'loading') : t(language, 'createBizTab')}
                  </button>
                </form>
              )}

              {/* Accept Invitation by Token */}
              {user && mode === 'invite' && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    {language === 'rw' ? 'Kode y’ubutumire' : 'Employee Invitation Token'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inviteToken}
                      onChange={(e) => setInviteToken(e.target.value)}
                      placeholder="Paste invitation token"
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                    />
                    <button
                      type="button"
                      disabled={busy || !inviteToken}
                      onClick={() => handleAcceptInvite(inviteToken)}
                      className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer"
                    >
                      {t(language, 'inviteTab')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 mt-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span className="font-mono truncate">
                {(typeof window !== 'undefined' ? window.location.origin : '') + '/b/your-slug'}
              </span>
              <span className="shrink-0">RWF · Africa/Kigali</span>
            </div>
          </div>
        </section>

        {/* Capabilities Section */}
        <section id="capabilities" className="border-t border-slate-200 bg-white py-14">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl mb-10">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
                {language === 'rw'
                  ? 'Sisitemu yubatswe ku mategeko y’ubucuruzi n’imibare yizewe'
                  : 'Inventory, Batch Expiration Control, POS & Restaurant Operations'}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              <div className="p-6 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
                <Store className="w-5 h-5 text-teal-700" />
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {language === 'rw' ? '01. Urubuga Bwite rwa Buri Bucuruzi' : '01. Private Business Workspaces'}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {language === 'rw'
                    ? 'Buri bucuruzi bubona link yabwo bwite, abakozi babwo, n’uburyo bwo kurinda amakuru adahura n’ay’abandi.'
                    : 'Every business gets a unique workspace URL with strict data isolation and role-based access enforcement.'}
                </p>
              </div>

              <div className="p-6 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
                <ShieldCheck className="w-5 h-5 text-teal-700" />
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {language === 'rw' ? '02. Gukurikirana Itariki yo Kurangira' : '02. Batch & Expiration Control'}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {language === 'rw'
                    ? 'Buri kiciro cy’ibicuruzwa byinjiye kibikwa ukwacyo n’itariki cyakiriweho n’iyo kizarangiriraho, ibyarangiye bikabuzwa kugurishwa.'
                    : 'Every shipment maintains its own received date, purchase cost, and expiration date. Earliest expiring stock sells first and expired batches are blocked.'}
                </p>
              </div>

              <div className="p-6 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
                <Globe className="w-5 h-5 text-teal-700" />
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {language === 'rw' ? '03. POS, Resitora, Amashami na Raporo' : '03. Retail POS, Kitchen Orders & Accounting'}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {language === 'rw'
                    ? 'Kwishyura mu buryo bwinshi, gukura ibirungo mu bubiko igihe ifunguro riguzwe, no kubara inyungu nyayo.'
                    : 'Multi-unit conversions, split payments, restaurant table orders with recipe ingredient deduction, and real-time profit and capital reports.'}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Supported Business Types & Security */}
        <section id="businesses" className="max-w-7xl mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="p-6 bg-white border border-slate-200 rounded-xl space-y-3">
            <h3 className="font-display text-xl font-bold text-slate-900">
              {language === 'rw' ? 'Ubucuruzi Bwose Burashoboka' : 'Supported Business Operations'}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Grocery shops · Supermarkets · Retail shops · Wholesale businesses · Restaurants · Cafes · Mini-markets · Beverage shops · General merchandise
            </p>
          </div>
          <div id="security" className="p-6 bg-white border border-slate-200 rounded-xl space-y-3">
            <h3 className="font-display text-xl font-bold text-slate-900">
              {language === 'rw' ? 'Umutekano n’Uburinzi bw’Amakuru' : 'Business Data Protection & Accountability'}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              {language === 'rw'
                ? 'Ibikorwa byose bikorwa n’imibare yizewe, amategeko asobanutse, inyandiko z’ibyakozwe n’uburinzi bw’amakuru y’ubucuruzi.'
                : 'Every sale, stock movement, and financial update is verified by role permissions, account checks, and permanent audit records.'}
            </p>
          </div>
        </section>
      </main>

      {showPortalSupport && user && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-slate-50 border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
                <LifeBuoy className="w-5 h-5 text-teal-700" />
                <span>{OFFICIAL_SUPPORT.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPortalSupport(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <SupportView />
          </div>
        </div>
      )}

      <footer className="border-t border-slate-200 bg-white py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>SMART BUSINESS · Rwanda · RWF · Africa/Kigali</span>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <span className="font-semibold text-slate-700">{OFFICIAL_SUPPORT.title}:</span>
            <a
              href={`mailto:${OFFICIAL_SUPPORT.email}`}
              className="inline-flex items-center gap-1 hover:text-teal-700 hover:underline"
            >
              <Mail className="w-3.5 h-3.5 text-teal-700" />
              <span>{OFFICIAL_SUPPORT.email}</span>
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={`tel:${OFFICIAL_SUPPORT.phone}`}
              className="inline-flex items-center gap-1 font-mono hover:text-teal-700 hover:underline"
            >
              <Phone className="w-3.5 h-3.5 text-teal-700" />
              <span>{OFFICIAL_SUPPORT.phone}</span>
            </a>
            {user && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowPortalSupport(true)}
                  className="text-teal-700 font-semibold hover:underline cursor-pointer"
                >
                  {t(language, 'contactSupport')}
                </button>
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
