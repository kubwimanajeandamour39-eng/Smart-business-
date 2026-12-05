import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setInMemoryToken } from '../lib/api.ts';
import type { Language } from '../i18n/translations.ts';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  preferredLanguage: Language;
}

export interface UserBusinessSummary {
  id: string;
  name: string;
  slug: string;
  business_url: string;
  business_type: string;
  logo_url?: string;
  currency?: string;
  status: string;
  role_code: string;
  role_name: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  businesses: UserBusinessSummary[];
  pendingInvitations: any[];
  loading: boolean;
  language: Language;
  isOnline: boolean;
  currentPath: string;
  setLanguage: (lang: Language) => void;
  navigate: (path: string) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  setAuthData: (token: string | null, user: UserProfile, businesses?: UserBusinessSummary[]) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [businesses, setBusinesses] = useState<UserBusinessSummary[]>([]);
  const [pendingInvitations, setPendingInvitations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [language, setLanguageState] = useState<Language>('rw');
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [currentPath, setCurrentPath] = useState(
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
      setCurrentPath(path);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setCurrentPath(window.location.pathname);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('popstate', onPop);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiRequest<{
        user: UserProfile;
        businesses: UserBusinessSummary[];
        pendingInvitations: any[];
      }>('/api/auth/me');
      setUser(res.user);
      setBusinesses(res.businesses || []);
      setPendingInvitations(res.pendingInvitations || []);
      if (res.user?.preferredLanguage) {
        setLanguageState(res.user.preferredLanguage);
      }
    } catch {
      setUser(null);
      setBusinesses([]);
      setPendingInvitations([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const setLanguage = useCallback(
    (lang: Language) => {
      setLanguageState(lang);
      document.documentElement.lang = lang;
      if (user) {
        apiRequest('/api/auth/profile', {
          method: 'PUT',
          body: { preferredLanguage: lang },
        }).catch(() => {});
      }
    },
    [user]
  );

  const setAuthData = useCallback(
    (token: string | null, nextUser: UserProfile, nextBusinesses?: UserBusinessSummary[]) => {
      if (token) setInMemoryToken(token);
      setUser(nextUser);
      setLanguageState(nextUser.preferredLanguage || 'rw');
      if (nextBusinesses) setBusinesses(nextBusinesses);
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setInMemoryToken(null);
    setUser(null);
    setBusinesses([]);
    setPendingInvitations([]);
    navigate('/');
  }, [navigate]);

  return (
    <AuthContext.Provider
      value={{
        user,
        businesses,
        pendingInvitations,
        loading,
        language,
        isOnline,
        currentPath,
        setLanguage,
        navigate,
        refreshSession,
        logout,
        setAuthData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
