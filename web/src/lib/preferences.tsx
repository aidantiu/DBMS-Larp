import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';

export type Theme = 'light' | 'dark' | 'night' | 'onyx';
export type SettingsSection = 'account' | 'appearance' | 'accessibility' | 'connection' | 'operator' | 'about';
export type MessageFontSize = 14 | 16 | 18;
export const TRANSITION_MS = 200;
export const PREFERENCES_KEY = 'discord-lite:preferences:v1';
export const THEMES: readonly { id: Theme; name: string; description: string }[] = [
  { id: 'light', name: 'Light', description: 'White and soft gray' },
  { id: 'dark', name: 'Dark', description: 'Familiar charcoal' },
  { id: 'night', name: 'Night', description: 'Deeper, cool-toned dark' },
  { id: 'onyx', name: 'Onyx', description: 'Near-black surfaces' },
];
interface Preferences { theme: Theme; motionEnabled: boolean; messageFontSize: MessageFontSize }
const DEFAULTS: Preferences = { theme: 'dark', motionEnabled: true, messageFontSize: 16 };
interface StoredState { value: Preferences; storageError: string | null }

function isStorageError(error: unknown): error is DOMException {
  return error instanceof DOMException && (error.name === 'SecurityError' || error.name === 'QuotaExceededError');
}

function loadPreferences(): StoredState {
  try {
    const raw = localStorage.getItem(PREFERENCES_KEY);
    if (!raw) return { value: DEFAULTS, storageError: null };
    const saved: unknown = JSON.parse(raw);
    if (saved && typeof saved === 'object' && 'theme' in saved && 'motionEnabled' in saved && 'messageFontSize' in saved
      && THEMES.some(theme => theme.id === saved.theme) && typeof saved.motionEnabled === 'boolean'
      && [14, 16, 18].includes(saved.messageFontSize as number)) {
      return { value: saved as Preferences, storageError: null };
    }
    return { value: DEFAULTS, storageError: 'Saved preferences were invalid. Defaults are in use.' };
  } catch (error) {
    if (error instanceof SyntaxError) return { value: DEFAULTS, storageError: 'Saved preferences were invalid. Defaults are in use.' };
    if (isStorageError(error)) return { value: DEFAULTS, storageError: 'Browser storage is unavailable. Changes last for this visit.' };
    throw error;
  }
}

interface PreferencesValue extends Preferences {
  animationsEnabled: boolean;
  storageError: string | null;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  setTheme: (theme: Theme) => void;
  setMotionEnabled: (enabled: boolean) => void;
  setMessageFontSize: (size: MessageFontSize) => void;
  resetPreferences: () => void;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  setSettingsSection: (section: SettingsSection) => void;
}
const PreferencesContext = createContext<PreferencesValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(loadPreferences);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('account');
  const reducedMotionQuery = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null, []);
  const subscribeToReducedMotion = useCallback((notify: () => void) => {
    reducedMotionQuery?.addEventListener('change', notify);
    return () => reducedMotionQuery?.removeEventListener('change', notify);
  }, [reducedMotionQuery]);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, () => reducedMotionQuery?.matches ?? false);
  const animationsEnabled = state.value.motionEnabled && !reducedMotion;
  const openSettings = useCallback((section: SettingsSection = 'account') => { setSettingsSection(section); setSettingsOpen(true); }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  function update(patch: Partial<Preferences>) {
    const value = { ...state.value, ...patch };
    let storageError: string | null = null;
    try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(value)); }
    catch (error) {
      if (!isStorageError(error)) throw error;
      storageError = 'Browser storage is unavailable. Changes last for this visit.';
    }
    setState({ value, storageError });
  }
  function resetPreferences() {
    let storageError: string | null = null;
    try { localStorage.removeItem(PREFERENCES_KEY); }
    catch (error) {
      if (!isStorageError(error)) throw error;
      storageError = 'Browser storage is unavailable. Saved preferences could not be cleared.';
    }
    setState({ value: DEFAULTS, storageError });
  }

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = state.value.theme;
    root.dataset.motion = animationsEnabled ? 'on' : 'off';
    root.classList.toggle('scheme-light', state.value.theme === 'light');
    root.classList.toggle('scheme-dark', state.value.theme !== 'light');
    root.dataset.messageSize = String(state.value.messageFontSize);
  }, [state.value.theme, state.value.messageFontSize, animationsEnabled]);

  return <PreferencesContext.Provider value={{ ...state.value, animationsEnabled, storageError: state.storageError,
    settingsOpen, settingsSection, openSettings, closeSettings, setSettingsSection, resetPreferences,
    setTheme: theme => update({ theme }), setMotionEnabled: motionEnabled => update({ motionEnabled }),
    setMessageFontSize: messageFontSize => update({ messageFontSize }),
  }}>
    <MotionConfig reducedMotion={animationsEnabled ? 'user' : 'always'} transition={{ type: 'tween', duration: animationsEnabled ? TRANSITION_MS / 1000 : 0 }}>
      {children}
    </MotionConfig>
  </PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesValue {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('Appearance controls require PreferencesProvider.');
  return value;
}
