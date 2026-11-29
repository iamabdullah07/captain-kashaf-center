import { createContext, useContext, useState, type ReactNode } from 'react';

interface AdminShellContextValue {
  adminConsoleActive: boolean;
  setAdminConsoleActive: (active: boolean) => void;
}

const AdminShellContext = createContext<AdminShellContextValue>({
  adminConsoleActive: false,
  setAdminConsoleActive: () => {},
});

export function AdminShellProvider({ children }: { children: ReactNode }) {
  const [adminConsoleActive, setAdminConsoleActive] = useState(false);

  return (
    <AdminShellContext.Provider value={{ adminConsoleActive, setAdminConsoleActive }}>
      {children}
    </AdminShellContext.Provider>
  );
}

export function useAdminShell(): AdminShellContextValue {
  return useContext(AdminShellContext);
}
