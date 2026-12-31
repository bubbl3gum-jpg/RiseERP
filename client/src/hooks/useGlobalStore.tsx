import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useStoreAuth } from './useStoreAuth';

interface GlobalStoreContextType {
  selectedStore: string;
  setSelectedStore: (store: string) => void;
  clearSelectedStore: () => void;
  shouldUseGlobalStore: boolean;
  effectiveStoreId: string;
  scopeType: string;
  assignedStores: string[];
  isStoreLocked: boolean;
  canSelectStore: boolean;
  allowedStoreFilter: (storeCode: string) => boolean;
  writeStoreId: string;
  canWriteToStore: (storeCode: string) => boolean;
}

const GlobalStoreContext = createContext<GlobalStoreContextType | undefined>(undefined);

interface GlobalStoreProviderProps {
  children: ReactNode;
}

export function GlobalStoreProvider({ children }: GlobalStoreProviderProps) {
  const { user } = useStoreAuth();
  const [selectedStore, setSelectedStoreState] = useState<string>('');

  const scopeType = user?.scopeType || (user?.can_access_all_stores ? 'all' : 'own');
  const assignedStores = user?.assignedStores || [];
  const userStoreId = user?.store_id || '';

  const isViewAllWriteOwn = scopeType === 'view_all_write_own';
  const shouldUseGlobalStore = scopeType === 'all' || isViewAllWriteOwn;
  const isStoreLocked = scopeType === 'own';
  const canSelectStore = scopeType === 'all' || scopeType === 'assigned' || isViewAllWriteOwn;

  useEffect(() => {
    if (scopeType === 'all' || isViewAllWriteOwn) {
      const savedStore = localStorage.getItem('global_selected_store');
      if (savedStore) {
        setSelectedStoreState(savedStore);
      } else if (isViewAllWriteOwn) {
        setSelectedStoreState(userStoreId);
      }
    } else if (scopeType === 'assigned') {
      if (assignedStores.length === 1) {
        setSelectedStoreState(assignedStores[0]);
      } else if (userStoreId && assignedStores.includes(userStoreId)) {
        setSelectedStoreState(userStoreId);
      } else if (assignedStores.length > 0) {
        setSelectedStoreState(assignedStores[0]);
      }
    } else {
      setSelectedStoreState(userStoreId);
    }
  }, [scopeType, userStoreId, assignedStores.join(',')]);

  const setSelectedStore = (store: string) => {
    if (isStoreLocked) return;

    if (scopeType === 'assigned' && store && !assignedStores.includes(store)) return;

    setSelectedStoreState(store);
    if (scopeType === 'all' || isViewAllWriteOwn) {
      localStorage.setItem('global_selected_store', store);
    }
  };

  const clearSelectedStore = () => {
    if (isStoreLocked) return;
    if (scopeType === 'all' || isViewAllWriteOwn) {
      setSelectedStoreState('');
      localStorage.removeItem('global_selected_store');
    }
  };

  const effectiveStoreId = isStoreLocked ? userStoreId : (selectedStore || (scopeType === 'assigned' ? (assignedStores[0] || '') : ''));

  const writeStoreId = isViewAllWriteOwn ? userStoreId : effectiveStoreId;

  const allowedStoreFilter = (storeCode: string): boolean => {
    if (scopeType === 'all' || isViewAllWriteOwn) return true;
    if (scopeType === 'assigned') return assignedStores.includes(storeCode);
    return storeCode === userStoreId;
  };

  const canWriteToStore = (storeCode: string): boolean => {
    if (scopeType === 'all') return true;
    if (isViewAllWriteOwn) return storeCode === userStoreId;
    if (scopeType === 'assigned') return assignedStores.includes(storeCode);
    return storeCode === userStoreId;
  };

  useEffect(() => {
    if (scopeType === 'own') {
      localStorage.removeItem('global_selected_store');
    }
  }, [scopeType]);

  return (
    <GlobalStoreContext.Provider
      value={{
        selectedStore,
        setSelectedStore,
        clearSelectedStore,
        shouldUseGlobalStore,
        effectiveStoreId,
        scopeType,
        assignedStores,
        isStoreLocked,
        canSelectStore,
        allowedStoreFilter,
        writeStoreId,
        canWriteToStore,
      }}
    >
      {children}
    </GlobalStoreContext.Provider>
  );
}

export function useGlobalStore() {
  const context = useContext(GlobalStoreContext);
  if (!context) {
    throw new Error('useGlobalStore must be used within a GlobalStoreProvider');
  }
  return context;
}
