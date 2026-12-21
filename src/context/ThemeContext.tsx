import React, { createContext, useContext, useEffect, useState } from 'react';

export type AppTheme = 'blue' | 'dark' | 'glass' | 'huawei';

export interface ThemeMeta {
  id: AppTheme;
  label: string;
  shortLabel: string;
  description: string;
  swatchBg: string;
  swatchAccent: string;
}

export const APP_THEMES: ThemeMeta[] = [
  {
    id: 'blue',
    label: 'Classic Sky Blue',
    shortLabel: 'Sky Blue',
    description: 'Оригинальный светло-голубой учебный стиль',
    swatchBg: '#e6f2ff',
    swatchAccent: '#1a84f0',
  },
  {
    id: 'dark',
    label: 'Cyber Dark NOC Pro',
    shortLabel: 'Dark NOC',
    description: 'Тёмный инженерный стиль с неоновыми линками',
    swatchBg: '#090e1a',
    swatchAccent: '#38bdf8',
  },
  {
    id: 'glass',
    label: 'Minimalist Glass Studio',
    shortLabel: 'Glass Studio',
    description: 'Светлый минимализм в стиле Figma / macOS',
    swatchBg: '#f8fafc',
    swatchAccent: '#64748b',
  },
  {
    id: 'huawei',
    label: 'Industrial Huawei Pro',
    shortLabel: 'Huawei Pro',
    description: 'Тёмно-синяя шапка Huawei + терминал SecureCRT',
    swatchBg: '#13294b',
    swatchAccent: '#e60012',
  },
];

const THEME_STORAGE_KEY = 'huawei-ensp-theme-v1';

interface ThemeContextValue {
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function loadSavedTheme(): AppTheme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as AppTheme | null;
    if (saved && APP_THEMES.some((t) => t.id === saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'blue';
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<AppTheme>(loadSavedTheme);

  const setTheme = (t: AppTheme) => {
    setThemeState(t);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, t);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
