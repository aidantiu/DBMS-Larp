import { createContext, useContext, type ReactNode } from 'react';
import type { RequestScope } from './http';
import type { Mode, User } from './models';

export interface WorkspaceValue {
  scope: RequestScope;
  user: User;
  configuredModes: readonly Mode[];
  isMock: boolean;
  setMode: (mode: Mode) => void;
  changeUser: () => void;
  refreshSession: () => void;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function WorkspaceProvider({ value, children }: { value: WorkspaceValue; children: ReactNode }) {
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('Workspace components must be rendered inside the connected workspace.');
  return context;
}
