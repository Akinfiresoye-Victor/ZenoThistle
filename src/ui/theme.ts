import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light' | 'grey' | 'abyss' | 'forest' | 'violet';
export type ThemeFxLevel = 'low' | 'medium' | 'high';
export type ThemeIntensity = 'subtle' | 'normal' | 'lively';

export const THEMES: { id: Theme; label: string; subtitle: string; badge: string }[] = [
  { id: 'dark', label: 'Dark', subtitle: 'Nightfall moon, mist & bats', badge: '🦇' },
  { id: 'light', label: 'Snow', subtitle: 'Crisp winter snow & festive glow', badge: '🎄' },
  { id: 'grey', label: 'Grey', subtitle: 'Calm balanced slate & soft rain', badge: '🌧️' },
  { id: 'abyss', label: 'Abyss', subtitle: 'Deep ocean bioluminescence', badge: '🪼' },
  { id: 'forest', label: 'Forest', subtitle: 'Woodland canopy & gentle breeze', badge: '🍃' },
  { id: 'violet', label: 'Violet', subtitle: 'Twilight stardust & constellations', badge: '✨' },
];

export const THEME_INTENSITIES: { id: ThemeIntensity; label: string; multiplier: number }[] = [
  { id: 'subtle', label: 'Subtle', multiplier: 0.55 },
  { id: 'normal', label: 'Normal', multiplier: 1.0 },
  { id: 'lively', label: 'Lively', multiplier: 1.35 },
];

const THEME_ANIMS_KEY = 'zeno-theme-anims';
const THEME_INTENSITY_KEY = 'zeno-theme-intensity';
const MASCOT_JOINS_KEY = 'zeno-theme-mascot-join';
const LEDGE_DECOR_KEY = 'zeno-theme-ledges';

export const THEME_FX_LEVELS: { id: ThemeFxLevel; label: string; description: string }[] = [
  { id: 'low', label: 'Low', description: 'No ambient theme animations. Clean, still workspace.' },
  { id: 'medium', label: 'Medium', description: 'Gentle, light ambient effects (soft snow, light breeze).' },
  { id: 'high', label: 'High', description: 'Full ambient theme animations and lively mascot reactions.' },
];

const THEME_FX_STORAGE_KEY = 'zeno-theme-fx';

export const isTheme = (value: unknown): value is Theme =>
  value === 'dark' || value === 'light' || value === 'grey' || value === 'abyss' ||
  value === 'forest' || value === 'violet';

export const isThemeFxLevel = (value: unknown): value is ThemeFxLevel =>
  value === 'low' || value === 'medium' || value === 'high';

const read = (): Theme => {
  const attr = document.documentElement.getAttribute('data-theme');
  return isTheme(attr) ? attr : 'dark';
};

const readFx = (): ThemeFxLevel => {
  const attr = document.documentElement.getAttribute('data-theme-fx');
  if (isThemeFxLevel(attr)) return attr;
  try {
    const saved = localStorage.getItem(THEME_FX_STORAGE_KEY);
    if (isThemeFxLevel(saved)) return saved;
  } catch {}
  return 'medium';
};

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
};

const subscribeFx = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-fx'] });
  return () => observer.disconnect();
};

export const previewTheme = (next: Theme) => {
  document.documentElement.setAttribute('data-theme', next);
};

export const setTheme = (next: Theme) => {
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('zeno-theme', next);
  } catch {
    /* storage unavailable: the theme still applies for this session */
  }
  try {
    const pyapi = (window as any).pywebview?.api;
    if (pyapi && typeof pyapi.set_window_theme === 'function') {
      pyapi.set_window_theme({ theme: next }).catch(() => {});
    }
  } catch {}
};

export const setThemeFxLevel = (level: ThemeFxLevel) => {
  document.documentElement.setAttribute('data-theme-fx', level);
  try {
    localStorage.setItem(THEME_FX_STORAGE_KEY, level);
  } catch {}
};

export const useTheme = () => useSyncExternalStore(subscribe, read);
export const useThemeFxLevel = () => useSyncExternalStore(subscribeFx, readFx);

function makeBoolSetting(attrName: string, storageKey: string, defaultVal: boolean) {
  const readVal = (): boolean => {
    const attr = document.documentElement.getAttribute(attrName);
    if (attr === 'true') return true;
    if (attr === 'false') return false;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {}
    return defaultVal;
  };
  const sub = (onChange: () => void) => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [attrName] });
    return () => observer.disconnect();
  };
  const setVal = (enabled: boolean) => {
    document.documentElement.setAttribute(attrName, enabled ? 'true' : 'false');
    try {
      localStorage.setItem(storageKey, enabled ? 'true' : 'false');
    } catch {}
  };
  return { readVal, sub, setVal };
}

const animsSetting = makeBoolSetting('data-theme-anims', THEME_ANIMS_KEY, true);
const mascotJoinsSetting = makeBoolSetting('data-theme-mascot-join', MASCOT_JOINS_KEY, true);
const ledgeDecorSetting = makeBoolSetting('data-theme-ledges', LEDGE_DECOR_KEY, true);

export const getThemeAnimationsEnabled = animsSetting.readVal;
export const setThemeAnimationsEnabled = animsSetting.setVal;
export const useThemeAnimationsEnabled = () => useSyncExternalStore(animsSetting.sub, animsSetting.readVal);

export const getMascotJoinsIn = mascotJoinsSetting.readVal;
export const setMascotJoinsIn = mascotJoinsSetting.setVal;
export const useMascotJoinsIn = () => useSyncExternalStore(mascotJoinsSetting.sub, mascotJoinsSetting.readVal);

export const getLedgeDecorations = ledgeDecorSetting.readVal;
export const setLedgeDecorations = ledgeDecorSetting.setVal;
export const useLedgeDecorations = () => useSyncExternalStore(ledgeDecorSetting.sub, ledgeDecorSetting.readVal);

export const isThemeIntensity = (value: unknown): value is ThemeIntensity =>
  value === 'subtle' || value === 'normal' || value === 'lively';

export const getThemeIntensity = (): ThemeIntensity => {
  const attr = document.documentElement.getAttribute('data-theme-intensity');
  if (isThemeIntensity(attr)) return attr;
  try {
    const saved = localStorage.getItem(THEME_INTENSITY_KEY);
    if (isThemeIntensity(saved)) return saved;
  } catch {}
  return 'normal';
};

export const setThemeIntensity = (intensity: ThemeIntensity) => {
  document.documentElement.setAttribute('data-theme-intensity', intensity);
  try {
    localStorage.setItem(THEME_INTENSITY_KEY, intensity);
  } catch {}
};

const subscribeIntensity = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-intensity'] });
  return () => observer.disconnect();
};

export const useThemeIntensity = () => useSyncExternalStore(subscribeIntensity, getThemeIntensity);

export type AccentPreset = 'theme' | 'ember' | 'acid' | 'sky' | 'violet' | 'rose';
export type FontStyle = 'default' | 'rounded' | 'mono';
export type UiDensity = 'comfortable' | 'compact';
export type CustomAppearanceColors = {
  accent: string | null;
  background: string | null;
  surface: string | null;
  text: string | null;
};

export const ACCENT_PRESETS: { id: AccentPreset; label: string; color: string }[] = [
  { id: 'theme', label: 'Theme Default', color: 'var(--text)' },
  { id: 'ember', label: 'Ember', color: '#ff5a1f' },
  { id: 'acid', label: 'Acid Lime', color: '#a3e635' },
  { id: 'sky', label: 'Sky Blue', color: '#38bdf8' },
  { id: 'violet', label: 'Violet', color: '#c084fc' },
  { id: 'rose', label: 'Rose', color: '#fb7185' },
];

export const TEXT_SCALE_PRESETS: { label: string; value: number }[] = [
  { label: 'Compact (90%)', value: 90 },
  { label: 'Default (100%)', value: 100 },
  { label: 'Large (112%)', value: 112 },
  { label: 'Extra Large (125%)', value: 125 },
];

export const FONT_STYLES: { id: FontStyle; label: string }[] = [
  { id: 'default', label: 'Clean Sans' },
  { id: 'rounded', label: 'Soft Rounded' },
  { id: 'mono', label: 'Monospace' },
];

export const UI_DENSITIES: { id: UiDensity; label: string }[] = [
  { id: 'comfortable', label: 'Comfortable' },
  { id: 'compact', label: 'Compact' },
];

const TEXT_SCALE_KEY = 'zeno-text-scale';
const ACCENT_PRESET_KEY = 'zeno-accent-preset';
const FONT_STYLE_KEY = 'zeno-font-style';
const UI_DENSITY_KEY = 'zeno-ui-density';
const CUSTOM_APPEARANCE_KEY = 'zeno-custom-appearance-colors';
const EMPTY_CUSTOM_APPEARANCE: CustomAppearanceColors = {
  accent: null,
  background: null,
  surface: null,
  text: null,
};

const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);

export const getCustomAppearanceColors = (): CustomAppearanceColors => {
  try {
    const saved = localStorage.getItem(CUSTOM_APPEARANCE_KEY);
    if (!saved) return { ...EMPTY_CUSTOM_APPEARANCE };
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY_CUSTOM_APPEARANCE };
    const colors = parsed as Record<string, unknown>;
    return {
      accent: isHexColor(colors.accent) ? colors.accent : null,
      background: isHexColor(colors.background) ? colors.background : null,
      surface: isHexColor(colors.surface) ? colors.surface : null,
      text: isHexColor(colors.text) ? colors.text : null,
    };
  } catch {
    return { ...EMPTY_CUSTOM_APPEARANCE };
  }
};

export const setCustomAppearanceColors = (colors: CustomAppearanceColors) => {
  const root = document.documentElement;
  const safeColors: CustomAppearanceColors = {
    accent: isHexColor(colors.accent) ? colors.accent : null,
    background: isHexColor(colors.background) ? colors.background : null,
    surface: isHexColor(colors.surface) ? colors.surface : null,
    text: isHexColor(colors.text) ? colors.text : null,
  };
  const setOrRemove = (property: string, value: string | null) => {
    if (value) root.style.setProperty(property, value);
    else root.style.removeProperty(property);
  };

  setOrRemove('--accent-custom', safeColors.accent);
  setOrRemove('--bg', safeColors.background);
  setOrRemove('--text', safeColors.text);
  setOrRemove('--text-prose', safeColors.text ? `color-mix(in srgb, ${safeColors.text} 86%, transparent)` : null);
  setOrRemove('--text-2', safeColors.text ? `color-mix(in srgb, ${safeColors.text} 68%, transparent)` : null);
  setOrRemove('--text-3', safeColors.text ? `color-mix(in srgb, ${safeColors.text} 50%, transparent)` : null);

  if (safeColors.background || safeColors.surface) {
    const surface = safeColors.surface || 'var(--bg)';
    setOrRemove('--surface-1', safeColors.surface || 'color-mix(in srgb, var(--text) 4%, var(--bg))');
    setOrRemove('--surface-2', `color-mix(in srgb, ${surface} 90%, var(--text))`);
    setOrRemove('--surface-3', `color-mix(in srgb, ${surface} 82%, var(--text))`);
    setOrRemove('--line', 'color-mix(in srgb, var(--text) 12%, transparent)');
    setOrRemove('--line-strong', 'color-mix(in srgb, var(--text) 24%, transparent)');
  } else {
    setOrRemove('--surface-1', null);
    setOrRemove('--surface-2', null);
    setOrRemove('--surface-3', null);
    setOrRemove('--line', null);
    setOrRemove('--line-strong', null);
  }

  if (safeColors.accent) root.setAttribute('data-custom-accent', 'true');
  else root.removeAttribute('data-custom-accent');
  try {
    localStorage.setItem(CUSTOM_APPEARANCE_KEY, JSON.stringify(safeColors));
  } catch {}
};

function clampTextScale(val: number): number {
  return Math.min(135, Math.max(85, Math.round(val)));
}

export const getTextScale = (): number => {
  const attr = document.documentElement.getAttribute('data-text-scale');
  if (attr) {
    const n = Number(attr);
    if (Number.isFinite(n)) return clampTextScale(n);
  }
  try {
    const saved = Number(localStorage.getItem(TEXT_SCALE_KEY));
    if (Number.isFinite(saved) && saved > 0) return clampTextScale(saved);
  } catch {}
  return 100;
};

export const setTextScale = (scale: number) => {
  const clamped = clampTextScale(scale);
  document.documentElement.setAttribute('data-text-scale', String(clamped));
  document.documentElement.style.setProperty('--ui-font-scale', String(clamped / 100));
  document.documentElement.style.fontSize = `${(16 * clamped) / 100}px`;
  try {
    localStorage.setItem(TEXT_SCALE_KEY, String(clamped));
  } catch {}
};

export const useTextScale = () =>
  useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-text-scale'] });
      return () => observer.disconnect();
    },
    getTextScale,
  );

export const getAccentPreset = (): AccentPreset => {
  const attr = document.documentElement.getAttribute('data-accent') as AccentPreset | null;
  if (attr && ACCENT_PRESETS.some((p) => p.id === attr)) return attr;
  try {
    const saved = localStorage.getItem(ACCENT_PRESET_KEY) as AccentPreset | null;
    if (saved && ACCENT_PRESETS.some((p) => p.id === saved)) return saved;
  } catch {}
  return 'theme';
};

export const setAccentPreset = (preset: AccentPreset) => {
  document.documentElement.setAttribute('data-accent', preset);
  const found = ACCENT_PRESETS.find((p) => p.id === preset);
  if (preset === 'theme' || !found) {
    document.documentElement.style.removeProperty('--accent-custom');
  } else {
    document.documentElement.style.setProperty('--accent-custom', found.color);
  }
  try {
    localStorage.setItem(ACCENT_PRESET_KEY, preset);
  } catch {}
};

export const useAccentPreset = () =>
  useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent'] });
      return () => observer.disconnect();
    },
    getAccentPreset,
  );

export const getFontStyle = (): FontStyle => {
  const attr = document.documentElement.getAttribute('data-font-style') as FontStyle | null;
  if (attr === 'default' || attr === 'rounded' || attr === 'mono') return attr;
  try {
    const saved = localStorage.getItem(FONT_STYLE_KEY) as FontStyle | null;
    if (saved === 'default' || saved === 'rounded' || saved === 'mono') return saved;
  } catch {}
  return 'default';
};

export const setFontStyle = (style: FontStyle) => {
  document.documentElement.setAttribute('data-font-style', style);
  try {
    localStorage.setItem(FONT_STYLE_KEY, style);
  } catch {}
};

export const useFontStyle = () =>
  useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-font-style'] });
      return () => observer.disconnect();
    },
    getFontStyle,
  );

export const getUiDensity = (): UiDensity => {
  const attr = document.documentElement.getAttribute('data-density') as UiDensity | null;
  if (attr === 'comfortable' || attr === 'compact') return attr;
  try {
    const saved = localStorage.getItem(UI_DENSITY_KEY) as UiDensity | null;
    if (saved === 'comfortable' || saved === 'compact') return saved;
  } catch {}
  return 'comfortable';
};

export const setUiDensity = (density: UiDensity) => {
  document.documentElement.setAttribute('data-density', density);
  try {
    localStorage.setItem(UI_DENSITY_KEY, density);
  } catch {}
};

export const useUiDensity = () =>
  useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-density'] });
      return () => observer.disconnect();
    },
    getUiDensity,
  );

export const applySavedAppearance = () => {
  setTextScale(getTextScale());
  setAccentPreset(getAccentPreset());
  setFontStyle(getFontStyle());
  setUiDensity(getUiDensity());
  setCustomAppearanceColors(getCustomAppearanceColors());
};

export const resetAppearanceDefaults = () => {
  setTextScale(100);
  setAccentPreset('theme');
  setFontStyle('default');
  setUiDensity('comfortable');
  setCustomAppearanceColors({ ...EMPTY_CUSTOM_APPEARANCE });
};
