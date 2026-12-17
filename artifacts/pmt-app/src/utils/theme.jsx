import React, { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const STORAGE_KEY = 'ethinos-theme';

export function readStoredTheme() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme) {
  const isDark = theme === 'dark';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', isDark);
  }
  try {
    localStorage.setItem(STORAGE_KEY, isDark ? 'dark' : 'light');
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function useAppTheme({ forceLight = false } = {}) {
  const [theme, setThemeState] = useState(readStoredTheme);

  useEffect(() => {
    const effective = forceLight ? 'light' : theme;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = effective;
      document.documentElement.classList.toggle('dark', effective === 'dark');
    }
  }, [theme, forceLight]);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY) {
        setThemeState(e.newValue === 'dark' ? 'dark' : 'light');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((next) => {
    const normalized = next === 'dark' ? 'dark' : 'light';
    applyTheme(normalized);
    setThemeState(normalized);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return next;
    });
  }, []);

  return { theme, isDark: !forceLight && theme === 'dark', setTheme, toggleTheme };
}

export function ThemeToggleButton({ isDark, onToggle, compact = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      data-testid="button-toggle-black-view"
      onClick={onToggle}
      title={isDark ? 'Switch to Light View' : 'Switch to Black View (Sunrise Dark)'}
      className={`inline-flex items-center gap-1.5 rounded-full border text-[11px] font-bold tracking-normal normal-case transition-all cursor-pointer ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5'
      } ${
        isDark
          ? 'bg-[#262626] border-[#404040] text-[#F1DD55] hover:bg-[#333333]'
          : 'bg-white/80 border-slate-200 text-slate-700 hover:bg-slate-900 hover:text-[#F1DD55] hover:border-slate-900'
      }`}
    >
      {isDark ? <Sun size={13} className="text-[#F1DD55]" /> : <Moon size={13} />}
      <span>{isDark ? 'Light View' : 'Black View'}</span>
    </button>
  );
}
