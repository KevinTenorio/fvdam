import { createContext, useContext, useState, useMemo, useCallback } from 'react';
import { loadUnitIds, saveUnitIds, unitSystemOf } from '/src/commons/units';

// Mensagem do console do workbench
export interface ConsoleMessage {
  id: number;
  time: number;
  level: 'info' | 'ok' | 'warn' | 'error';
  text: string;
}
let nextMessageId = 1;
const MAX_MESSAGES = 200;

const AppContext = createContext<any>(null);

// Updates the typescript Array type to include the toSpliced method.
declare global {
  interface Array<T> {
    toSpliced(index: number, deleteCount?: number): T[];
  }
}

// Provider component that must be used as parent for the App component.
export function AppProvider({ children }: any) {
  // Global application variables
  const [loadingMessages, setLoadingMessages] = useState<string[]>([]);
  const [errorMessages, setErrorMessages] = useState<any[]>([]);
  const [fvdamFile, setFvdamFile] = useState<any>();
  const [meshData, setMeshData] = useState<any>();
  // ação opcional de cancelar a tarefa que está na tela de carga
  const [cancelLoading, setCancelLoading] = useState<(() => void) | undefined>();
  // unidades de exibição (só rótulos), escolhidas por grandeza: comprimento e tensão
  const [unitIds, setUnitIdsState] = useState(loadUnitIds);
  const units = useMemo(() => unitSystemOf(unitIds), [unitIds]);
  const setUnitIds = (ids: { length: string; stress: string }) => {
    saveUnitIds(ids);
    setUnitIdsState(ids);
  };
  // console do workbench: o que aconteceu, em ordem (abrir, gerar malha, enviar, resolver, erros)
  const [messages, setMessages] = useState<ConsoleMessage[]>([]);
  const log = useCallback((level: ConsoleMessage['level'], text: string) => {
    setMessages((prev) =>
      [...prev, { id: nextMessageId++, time: Date.now(), level, text }].slice(-MAX_MESSAGES)
    );
  }, []);
  const clearMessages = useCallback(() => setMessages([]), []);

  // Function to manage the global loading state. To start loading pass the message you want to display. To finish loading pass the same message and the false status.
  const setLoading = (message: string, status = true) => {
    if (status) {
      setLoadingMessages((prev: string[]) => [...prev, message]);
    } else {
      setLoadingMessages((prev: string[]) => {
        const i = prev.findIndex((item) => item === message);
        // mensagem que não está na fila: nada a remover (antes duplicava a fila)
        return i === -1 ? prev : prev.slice(0, i).concat(prev.slice(i + 1));
      });
    }
  };

  // Function to control the global error state. To start the error pass the message you want to display. To finish the error pass the same message and the false status.
  const setError = (message: any, status = true) => {
    if (status) {
      setErrorMessages((prev: any[]) => [...prev, message]);
      log('error', message instanceof Error ? message.message : String(message));
    } else {
      setErrorMessages((prev: any[]) => {
        const i = prev.findIndex((item) => item === message);
        return i === -1 ? prev : prev.slice(0, i).concat(prev.slice(i + 1));
      });
    }
  };

  // Memoification of the global variables. Important to avoid unnecessary re-renders. Should be used in every context component.
  const value = useMemo(
    () => ({
      setError,
      errorMessages,
      loadingMessages,
      setLoading,
      fvdamFile,
      setFvdamFile,
      meshData,
      setMeshData,
      cancelLoading,
      setCancelLoading,
      units,
      unitIds,
      setUnitIds,
      messages,
      log,
      clearMessages
    }),
    [loadingMessages, errorMessages, fvdamFile, meshData, cancelLoading, unitIds, units, messages]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// Hook to use the global variables. Should be used in every component that needs to access the global variables.
export function useAppContext() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within a AppProvider');
  }
  return context;
}
