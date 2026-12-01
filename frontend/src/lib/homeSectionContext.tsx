import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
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
  const lastUrlSectionRef = useRef<string | null>(searchParams.get('section'));

  // Sync URL ?section= param on '/' when navigation changes searchParams (e.g. browser back/forward)
  useEffect(() => {
    if (pathname !== '/') return;
    const urlParam = searchParams.get('section');
    if (urlParam === lastUrlSectionRef.current) return;
    lastUrlSectionRef.current = urlParam;
    const resolved = urlParam ? loadHomeSection(urlParam) : 'generate';
    saveHomeSection(resolved);
    setHomeSectionState(resolved);
  }, [pathname, searchParams]);

  // Keep ?section= synced on '/'
  useEffect(() => {
    if (pathname !== '/') return;
    saveHomeSection(homeSection);
    const currentUrlSection = searchParams.get('section');
    if (homeSection === 'generate') {
      if (currentUrlSection !== null) {
        const next = new URLSearchParams(searchParams);
        next.delete('section');
        lastUrlSectionRef.current = null;
        setSearchParams(next, { replace: true });
      }
    } else if (currentUrlSection !== homeSection) {
      const next = new URLSearchParams(searchParams);
      next.set('section', homeSection);
      lastUrlSectionRef.current = homeSection;
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeSection, pathname]);

  const setHomeSection = useCallback(
    (section: HomeSection) => {
      saveHomeSection(section);
      setHomeSectionState(section);
      if (pathname !== '/') {
        lastUrlSectionRef.current = section === 'generate' ? null : section;
        navigate(section === 'generate' ? '/' : `/?section=${section}`);
      } else {
        const next = new URLSearchParams(searchParams);
        if (section === 'generate') {
          next.delete('section');
          lastUrlSectionRef.current = null;
        } else {
          next.set('section', section);
          lastUrlSectionRef.current = section;
        }
        setSearchParams(next, { replace: true });
      }
    },
    [navigate, pathname, searchParams, setSearchParams]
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
