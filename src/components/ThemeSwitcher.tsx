import React from 'react';
import { Palette } from 'lucide-react';
import { APP_THEMES, useTheme } from '../context/ThemeContext';

export const ThemeSwitcher: React.FC = () => {
  const { theme, setTheme } = useTheme();

  return (
    <div
      className="theme-switcher inline-flex items-center gap-1 rounded-full p-1 border shadow-xs text-[11px] font-bold"
      role="group"
      aria-label="Theme selector"
    >
      <span className="pl-2 pr-1 opacity-70 hidden sm:inline-flex items-center">
        <Palette className="w-3.5 h-3.5" />
      </span>
      {APP_THEMES.map((item) => {
        const active = theme === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setTheme(item.id)}
            title={`${item.label} — ${item.description}`}
            className={`px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 transition-all cursor-pointer ${
              active
                ? 'theme-switcher-active shadow-xs'
                : 'theme-switcher-idle'
            }`}
          >
            <span
              className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
              style={{
                background: `linear-gradient(135deg, ${item.swatchBg} 50%, ${item.swatchAccent} 50%)`,
              }}
            />
            <span className="hidden md:inline">{item.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
};
