import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { loadHomeSection, saveHomeSection, type HomeSection } from './homePrefs';

interface HomeSectionContextValue {
  homeSection: HomeSection;
  setHomeSection: (section: HomeSection) => void;
}

const HomeSectionContext = createContext<HomeSectionContextValue>({
  homeSection: 'generate',
  setHomeSection: () => {},
});

export function HomeSectionProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [homeSection, setHomeSectionState] = useState<HomeSection>(() =>
    loadHomeSection(searchParams.get('section'))
  );

  // Sync URL ?section= param whenever on '/' and url changes (e.g., back/forward navigation)
  useEffect(() => {
    if (pathname !== '/') return;
    const urlParam = searchParams.get('section');
    if (urlParam) {
      const resolved = loadHomeSection(urlParam);
      if (resolved !== homeSection) {
        setHomeSectionState(resolved);
      }
    }
  }, [pathname, searchParams, homeSection]);

  // Keep ?section= synced on '/'
  useEffect(() => {
    if (pathname !== '/') return;
    saveHomeSection(homeSection);
    const currentUrlSection = searchParams.get('section');
    if (homeSection === 'generate') {
      if (currentUrlSection !== null) {
        const next = new URLSearchParams(searchParams);
        next.delete('section');
        setSearchParams(next, { replace: true });
      }
    } else if (currentUrlSection !== homeSection) {
      const next = new URLSearchParams(searchParams);
      next.set('section', homeSection);
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeSection, pathname]);

  const setHomeSection = useCallback(
    (section: HomeSection) => {
      saveHomeSection(section);
      setHomeSectionState(section);
      if (pathname !== '/') {
        navigate(section === 'generate' ? '/' : `/?section=${section}`);
      }
    },
    [navigate, pathname]
  );

  return (
    <HomeSectionContext.Provider value={{ homeSection, setHomeSection }}>
      {children}
    </HomeSectionContext.Provider>
  );
}

export function useHomeSection(): HomeSectionContextValue {
  return useContext(HomeSectionContext);
}
