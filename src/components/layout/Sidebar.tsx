import React, { useEffect, useRef, useState } from 'react';
import { mascotBus } from '../../mascot/bus';
import { NavigationTab } from '../../types';
import { previewTheme, setTheme, Theme, THEMES, useTheme } from '../../ui/theme';

const css = `
.rail {
  --rail-accent: var(--color-ember-500);
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: 56px;
  box-sizing: border-box;
  padding: 10px 0;
  border-right: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  backdrop-filter: blur(12px);
  user-select: none;
  z-index: 30;
}
:root[data-theme='light'] .rail { --rail-accent: var(--color-ember-600); }

.rail-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.rail-section {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 100%;
}
.rail-section-main {
  flex: 1;
}

.rail-divider {
  width: 24px;
  height: 1px;
  background: var(--line);
  margin: 8px auto;
  flex-shrink: 0;
}

.rail-item {
  position: relative;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
  outline: none;
  transition: background-color 140ms ease, color 140ms ease;
}

.rail-item:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-2);
}

.rail-item[aria-current='page'],
.rail-item[data-active='true'] {
  color: var(--text);
  background: var(--surface-3);
}

.rail-item[aria-current='page']::before,
.rail-item[data-active='true']::before {
  content: '';
  position: absolute;
  left: -9px;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--rail-accent);
}

.rail-item:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}

.rail-item:disabled {
  opacity: 0.32;
  cursor: not-allowed;
}

/* Crisp floating tooltip on hover (only when no popover is open) */
.rail-item[data-tooltip]:hover::after {
  content: attr(data-tooltip);
  position: fixed;
  left: 64px;
  transform: translateY(-50%);
  padding: 5px 9px;
  border-radius: 7px;
  border: 1px solid var(--line-strong);
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 8px 24px -8px rgba(0, 0, 0, 0.55);
  z-index: 100;
}

.rail-popover-wrap {
  position: relative;
  display: flex;
  justify-content: center;
  width: 100%;
}

.rail-popover {
  position: fixed;
  left: 64px;
  z-index: 90;
  width: 224px;
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  background: var(--bg);
  box-shadow: 0 18px 44px -12px rgba(0, 0, 0, 0.6);
  transform-origin: left center;
  animation: rail-pop 140ms ease both;
}

@keyframes rail-pop {
  from { opacity: 0; transform: translateX(-5px) scale(0.98); }
  to { opacity: 1; transform: none; }
}

.rail-pop-head {
  padding: 6px 9px 7px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-3);
}

.rail-pop-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-2);
  text-align: left;
  cursor: pointer;
  outline: none;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 15px;
  transition: background-color 120ms ease, color 120ms ease;
}

.rail-pop-item:hover,
.rail-pop-item:focus-visible {
  background: var(--surface-2);
  color: var(--text);
}

.rail-pop-item[aria-selected='true'],
.rail-pop-item[aria-current='page'] {
  color: var(--text);
  font-weight: 600;
  background: var(--surface-2);
}

.rail-theme-swatch {
  position: relative;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--sw-bg);
}
.rail-theme-swatch::after {
  content: '';
  position: absolute;
  right: 0;
  bottom: 0;
  width: 10px;
  height: 10px;
  border-top-left-radius: 5px;
  background: var(--sw-accent);
}
.rail-check {
  flex-shrink: 0;
  color: var(--rail-accent);
}
`;

interface SidebarProps {
  activeTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
}

type NavItem = { id: NavigationTab; label: string; hint?: string; d: string };

const Icon: React.FC<{ d: string; size?: number }> = ({ d, size = 19 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);

const ThistleIcon: React.FC<{ size?: number }> = ({ size = 19 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {/* Spiky thistle crown */}
    <path d="M6.5 7.5L5.5 4.2L8.2 6L10 3.2L11.8 6L14.5 4.2L13.5 7.5" />
    {/* Bulbous calyx / bud */}
    <path d="M6 10.5C6 8.3 7.8 7 10 7s4 1.3 4 3.5c0 2.2-1.8 3.5-4 3.5s-4-1.3-4-3.5z" />
    {/* Stem & thorns */}
    <path d="M10 14v3.5M10 15.5l-2.5 1.2M10 15.5l2.5 1.2" />
  </svg>
);

const ThemeGlyph: React.FC<{ theme: Theme; size?: number }> = ({ theme, size = 19 }) => {
  if (theme === 'light') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10 2.5v15M3.5 6.25l13 7.5M16.5 6.25l-13 7.5" />
        <path d="M8.5 4.2L10 2.5l1.5 1.7M8.5 15.8L10 17.5l1.5-1.7M4.5 8.5L3.5 6.25l2.3-.4M15.5 11.5l1 2.25-2.3.4" />
        <circle cx="10" cy="10" r="1.4" fill="currentColor" />
      </svg>
    );
  }
  return <Icon d={THEME_ICONS[theme]} size={size} />;
};

// Daily drivers — always visible on the rail
const PRIMARY_NAV: NavItem[] = [
  { id: 'assistant', label: 'Chat', d: 'M3 4.5h14v9.5H9l-3.8 3v-3H3z' },
  {
    id: 'study',
    label: 'Study',
    d: 'M3 4.5c2.4-.8 4.8-.5 7 1v11c-2.2-1.5-4.6-1.8-7-1zM17 4.5c-2.4-.8-4.8-.5-7 1v11c2.2-1.5 4.6-1.8 7-1z',
  },
  { id: 'projects', label: 'Projects', d: 'M10 3l7 4-7 4-7-4zM3 10l7 4 7-4M3 13l7 4 7-4' },
];

// Secondary modules — tucked cleanly inside the "More" popover
const MORE_NAV: NavItem[] = [
  { id: 'files', label: 'Files', hint: 'Workspace files & docs', d: 'M3 4.5h5l2 2h7v9H3z' },
  {
    id: 'tools',
    label: 'Tools',
    hint: 'Sub-agents & capabilities',
    d: 'M14.5 3.5a3.5 3.5 0 0 0-4.4 4.4L4.2 13.8a1.5 1.5 0 0 0 2.1 2.1l5.9-5.9a3.5 3.5 0 0 0 4.4-4.4l-2 2-2.1-2.1 2-2z',
  },
  { id: 'memory', label: 'Memory', hint: 'Long-term context', d: 'M5 3h10v14l-5-3.8L5 17z' },
];

const THEME_ICONS: Record<Theme, string> = {
  light: 'M10 2v16M3 6l14 8M17 6L3 14',
  dark: 'M9 3H5L3 5v10l2 2h10l2-2v-4h-6L9 9z',
  grey: 'M3 5h14v10H3zM3 9h14M8 9v6',
  abyss: 'M3 12c2-2 4-2 6 0s4 2 6 0 2-1 2-1M3 8c2-2 4-2 6 0s4 2 6 0',
  forest: 'M10 2l5 6h-3l4 5h-4v5H8v-5H4l4-5H5z',
  violet:
    'M10 2l2.2 5.2L18 10l-5.8 2.8L10 18l-2.2-5.2L2 10l5.8-2.8zM16 13l1.2 2.8L20 17l-2.8 1.2L16 21l-1.2-2.8L12 17l2.8-1.2z',
};

const THEME_SWATCH: Record<Theme, { bg: string; accent: string }> = {
  dark: { bg: '#141414', accent: '#ff5a1f' },
  light: { bg: '#eef6ff', accent: '#ff5a1f' },
  grey: { bg: '#2b2d31', accent: '#ff5a1f' },
  abyss: { bg: '#061830', accent: '#38bdf8' },
  forest: { bg: '#0a2217', accent: '#34d399' },
  violet: { bg: '#1b112c', accent: '#c084fc' },
};

const Mark: React.FC = () => (
  <img
    src="./zeno_icon.png"
    alt="ZenoThistle"
    width={32}
    height={32}
    className="h-8 w-8 rounded-lg object-contain"
  />
);

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onSelectTab }) => {
  const theme = useTheme();

  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const committedThemeRef = useRef<Theme>(theme);
  const moreWrapRef = useRef<HTMLDivElement>(null);
  const themeWrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const themeTriggerRef = useRef<HTMLButtonElement>(null);

  const isMoreActive = MORE_NAV.some((item) => item.id === activeTab);

  useEffect(() => {
    if (!menuOpen) committedThemeRef.current = theme;
  }, [theme, menuOpen]);

  // Outside click / Escape for More popover
  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (moreWrapRef.current && !moreWrapRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  // Outside click / Escape for Theme popover
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (themeWrapRef.current && !themeWrapRef.current.contains(e.target as Node)) {
        previewTheme(committedThemeRef.current);
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        previewTheme(committedThemeRef.current);
        setMenuOpen(false);
        themeTriggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      previewTheme(committedThemeRef.current);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const options = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
    const index = Math.max(0, THEMES.findIndex((t) => t.id === committedThemeRef.current));
    options?.[index]?.focus();
  }, [menuOpen]);

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    if (options.length === 0) return;
    e.preventDefault();
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (e.key === 'ArrowDown') next = (current + 1) % options.length;
    else if (e.key === 'ArrowUp') next = (current - 1 + options.length) % options.length;
    else if (e.key === 'Home') next = 0;
    else next = options.length - 1;
    options[next].focus();
  };

  const currentThemeMeta = THEMES.find((t) => t.id === theme) || THEMES[0];

  return (
    <aside className="rail" aria-label="Primary navigation">
      <style>{css}</style>

      <div className="rail-mark">
        <Mark />
      </div>

      {/* Primary Daily-Driver Tabs */}
      <nav className="rail-section rail-section-main" aria-label="Main">
        {PRIMARY_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            data-tooltip={item.label}
            aria-label={item.label}
            className="rail-item"
            aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => onSelectTab(item.id)}
          >
            <Icon d={item.d} />
          </button>
        ))}

        <div className="rail-divider" aria-hidden="true" />

        {/* Collapsed Secondary Modules Popover */}
        <div className="rail-popover-wrap" ref={moreWrapRef}>
          <button
            type="button"
            className="rail-item"
            data-active={isMoreActive}
            data-tooltip={!moreOpen ? 'Tools & Modules' : undefined}
            aria-label="More modules"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => {
              setMenuOpen(false);
              setMoreOpen((v) => !v);
            }}
          >
            <Icon d="M4 4h4.5v4.5H4zM11.5 4H16v4.5h-4.5zM4 11.5h4.5V16H4zM11.5 11.5H16V16h-4.5z" />
          </button>

          {moreOpen && (
            <div className="rail-popover" role="menu" style={{ top: '236px' }}>
              <div className="rail-pop-head">Workspace & Agents</div>
              {MORE_NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className="rail-pop-item"
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  onClick={() => {
                    onSelectTab(item.id);
                    setMoreOpen(false);
                  }}
                >
                  <Icon d={item.d} size={16} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <div>{item.label}</div>
                    {item.hint && (
                      <div
                        style={{
                          fontSize: 10,
                          color: 'var(--text-3)',
                          fontWeight: 400,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.hint}
                      </div>
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </nav>

      {/* Bottom Utility Group */}
      <div className="rail-section">
        <button
          type="button"
          className="rail-item"
          data-tooltip="Mascot (Thistle)"
          aria-label="Mascot"
          aria-current={activeTab === 'mascot' ? 'page' : undefined}
          onClick={() => onSelectTab('mascot')}
        >
          <ThistleIcon />
        </button>

        <button
          type="button"
          className="rail-item"
          data-tooltip="Settings"
          aria-label="Settings"
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => onSelectTab('settings')}
        >
          <Icon d="M3 6h8M15 6h2M11 4h4v4h-4zM3 14h2M9 14h8M5 12h4v4H5z" />
        </button>

        <button
          type="button"
          className="rail-item"
          data-tooltip="Help"
          aria-label="Help"
          aria-current={activeTab === 'help' ? 'page' : undefined}
          onClick={() => onSelectTab('help')}
        >
          <Icon d="M10 14v-.5M10 11c0-1.6 2-2 2-3.5a2 2 0 1 0-4 0M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" />
        </button>

        <div className="rail-divider" aria-hidden="true" />

        <div className="rail-popover-wrap" ref={themeWrapRef}>
          <button
            ref={themeTriggerRef}
            type="button"
            className="rail-item"
            data-tooltip={!menuOpen ? `Theme: ${currentThemeMeta.id === 'light' ? 'Snow' : currentThemeMeta.label}` : undefined}
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
            aria-label={`Current theme: ${currentThemeMeta.label}. Click to choose theme`}
            onClick={() => {
              setMoreOpen(false);
              if (menuOpen) {
                previewTheme(committedThemeRef.current);
                setMenuOpen(false);
              } else {
                committedThemeRef.current = theme;
                setMenuOpen(true);
              }
            }}
          >
            <ThemeGlyph theme={currentThemeMeta.id} />
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              className="rail-popover"
              role="listbox"
              aria-label="Choose theme"
              style={{ bottom: '10px' }}
              onKeyDown={onMenuKeyDown}
              onMouseLeave={() => previewTheme(committedThemeRef.current)}
            >
              <div className="rail-pop-head">Hover to preview · Click to apply</div>
              {THEMES.map((t) => {
                const selected = committedThemeRef.current === t.id;
                const sw = THEME_SWATCH[t.id];
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className="rail-pop-item"
                    onMouseEnter={() => previewTheme(t.id)}
                    onFocus={() => previewTheme(t.id)}
                    onClick={() => {
                      committedThemeRef.current = t.id;
                      setTheme(t.id);
                      mascotBus.emit({ type: 'theme_changed', theme: t.id });
                      setMenuOpen(false);
                      themeTriggerRef.current?.focus();
                    }}
                  >
                    <span
                      className="rail-theme-swatch"
                      aria-hidden="true"
                      style={{ '--sw-bg': sw.bg, '--sw-accent': sw.accent } as React.CSSProperties}
                    />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span>{t.id === 'light' ? '❄ Snow' : t.label}</span>
                        <span style={{ fontSize: 10 }}>{t.badge}</span>
                      </div>
                      <div
                        style={{
                          fontSize: 10,
                          color: 'var(--text-3)',
                          fontWeight: 400,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {t.subtitle}
                      </div>
                    </span>
                    {selected && (
                      <svg
                        className="rail-check"
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};