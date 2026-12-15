import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import {
  defaultPreferences,
  type AppPreferences,
} from '../domain/AppPreferences';
import { getAppPreferences, saveAppPreferences } from './tasksRepository';

type PreferencesContextValue = {
  preferences: AppPreferences;
  ready: boolean;
  loadError: boolean;
  reloadPreferences: () => Promise<void>;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export const useAppPreferences = () => {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error('AppPreferencesProvider is required.');
  }
  return context;
};

export const AppPreferencesProvider = ({ children }: PropsWithChildren) => {
  const [saved, setSaved] = useState<AppPreferences | null>(null);
  const [loadError, setLoadError] = useState(false);
  const latest = useRef(defaultPreferences);
  const pendingWrite = useRef(Promise.resolve());

  const reloadPreferences = useCallback(async () => {
    setLoadError(false);
    try {
      const preferences = await getAppPreferences();
      latest.current = preferences;
      setSaved(preferences);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    reloadPreferences();
  }, [reloadPreferences]);

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    const write = pendingWrite.current.then(async () => {
      const next = { ...latest.current, ...patch };
      await saveAppPreferences(next);
      latest.current = next;
      setSaved(next);
    });
    pendingWrite.current = write.catch(() => undefined);
    return write;
  }, []);

  return (
    <PreferencesContext.Provider
      value={{
        preferences: saved ?? defaultPreferences,
        ready: saved !== null,
        loadError,
        reloadPreferences,
        updatePreferences,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
};
