import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { PublicPortal } from './components/PublicPortal.tsx';
import { WorkspaceLayout } from './components/WorkspaceLayout.tsx';

function AppRouter() {
  const { currentPath, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        SMART BUSINESS...
      </div>
    );
  }

  const match = /^\/b\/([a-zA-Z0-9-]+)(?:\/.*)?$/.exec(currentPath);
  if (match && match[1]) {
    return <WorkspaceLayout slug={match[1].toLowerCase()} />;
  }

  return <PublicPortal />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
