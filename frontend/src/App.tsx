import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { InstallBanner } from './components/InstallBanner';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { TermsPage } from './pages/TermsPage';
import { ReportPage } from './pages/ReportPage';
import { ThemeProvider } from './lib/theme';
import { HomeSectionProvider } from './lib/homeSectionContext';
import { AdminShellProvider } from './lib/adminShellContext';

const AdminAuthPage = lazy(() =>
  import('./pages/AdminAuthPage').then((m) => ({ default: m.AdminAuthPage }))
);
const AdminResetPage = lazy(() =>
  import('./pages/AdminResetPage').then((m) => ({ default: m.AdminResetPage }))
);

/** Sets `<meta name="robots" content="noindex, nofollow">` on admin hash routes. */
function RouteMetaManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');

    if (isAdminRoute) {
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'robots';
        document.head.appendChild(meta);
      }
      meta.content = 'noindex, nofollow';
    } else if (meta) {
      meta.remove();
    }
  }, [pathname]);

  return null;
}

export function App() {
  return (
    <ThemeProvider>
      <HashRouter>
        <AdminShellProvider>
          <HomeSectionProvider>
            <RouteMetaManager />
            <div className="ck-app-shell min-h-screen flex flex-col bg-[var(--ck-canvas)] text-[var(--ck-text)] transition-colors duration-200">
              <InstallBanner />
              <Header />
              <div className="flex-1">
                <Suspense
                  fallback={
                    <div className="py-20 text-center text-sm ck-text-muted">Loading...</div>
                  }
                >
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/terms" element={<TermsPage />} />
                    <Route path="/report" element={<ReportPage />} />
                    <Route path="/admin" element={<AdminAuthPage />} />
                    <Route path="/admin/reset" element={<AdminResetPage />} />
                  </Routes>
                </Suspense>
              </div>
              <Footer />
            </div>
          </HomeSectionProvider>
        </AdminShellProvider>
      </HashRouter>
    </ThemeProvider>
  );
}

export default App;
