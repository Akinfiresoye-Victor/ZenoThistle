/**
 * Shared Design Tokens & 6-Theme System for ZenoThistle Desktop and Mobile.
 * Each palette takes its colours from its animated scene.
 *
 * Desktop note: keep src/index.css and src/ui/theme.ts in step with these values.
 */

export type ThemeId = 'dark' | 'light' | 'grey' | 'abyss' | 'forest' | 'violet';

export interface ThemePalette {
  id: ThemeId;
  label: string;
  subtitle: string;
  isDark: boolean;
  bg: string;
  surface1: string;
  surface2: string;
  surface3: string;
  card: string;
  input: string;
  text: string;
  text2: string;
  text3: string;
  textProse: string;
  line: string;
  lineStrong: string;
  accent: string;
  accentText: string;
  accentSubtle: string;
  danger: string;
  dangerBg: string;
  warning: string;
  warningBg: string;
  success: string;
  successBg: string;
  glassFill: string;
  glassBorder: string;
  scrim: string;
  shadow: string;
}

export const ACCENTS = {
  ember: '#FF5A1F',
  emberDeep: '#E8470E',
  flare: '#FF2E7E',
  solar: '#FFC233',
  acid: '#A9E619',
  indigo: '#6366F1',
} as const;

export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  /* Moonlit indigo sky */
  dark: {
    id: 'dark',
    label: 'Dark',
    subtitle: 'Nightfall moon, mist & bats',
    isDark: true,
    bg: '#05070F',
    surface1: 'rgba(165, 180, 252, 0.06)',
    surface2: 'rgba(165, 180, 252, 0.10)',
    surface3: 'rgba(165, 180, 252, 0.16)',
    card: '#0E1222',
    input: '#090C18',
    text: '#F4F5FF',
    text2: '#BCC3DE',
    text3: '#8D95B5',
    textProse: '#E1E4F5',
    line: 'rgba(165, 180, 252, 0.16)',
    lineStrong: 'rgba(165, 180, 252, 0.32)',
    accent: '#8B93FF',
    accentText: '#0A0C1C',
    accentSubtle: 'rgba(139, 147, 255, 0.17)',
    danger: '#FF6B9D',
    dangerBg: 'rgba(255, 107, 157, 0.15)',
    warning: '#FFC857',
    warningBg: 'rgba(255, 200, 87, 0.15)',
    success: '#5EEAD4',
    successBg: 'rgba(94, 234, 212, 0.14)',
    glassFill: 'rgba(14, 18, 34, 0.88)', glassBorder: 'rgba(255,255,255,0.18)', scrim: 'rgba(5,7,15,0.28)', shadow: '#000000',
  },
  /* Winter evening: snow white and ice blue */
  light: {
    id: 'light',
    label: 'Light',
    subtitle: 'Crisp winter snow & festive glow',
    isDark: false,
    bg: '#F2F7FF',
    surface1: 'rgba(30, 64, 175, 0.04)',
    surface2: 'rgba(30, 64, 175, 0.07)',
    surface3: 'rgba(30, 64, 175, 0.11)',
    card: '#FFFFFF',
    input: '#F7FAFF',
    text: '#0F1B33',
    text2: '#3D4C68',
    text3: '#5A6883',
    textProse: '#1C2942',
    line: 'rgba(30, 64, 175, 0.13)',
    lineStrong: 'rgba(30, 64, 175, 0.27)',
    accent: '#2559D6',
    accentText: '#FFFFFF',
    accentSubtle: 'rgba(37, 89, 214, 0.10)',
    danger: '#B4123F',
    dangerBg: 'rgba(180, 18, 63, 0.09)',
    warning: '#8A5300',
    warningBg: 'rgba(217, 140, 0, 0.14)',
    success: '#11703A',
    successBg: 'rgba(17, 112, 58, 0.10)',
    glassFill: 'rgba(255,255,255,0.88)', glassBorder: 'rgba(255,255,255,0.72)', scrim: 'rgba(242,247,255,0.16)', shadow: '#273754',
  },
  /* Quiet rain: slate with the warm street lamp */
  grey: {
    id: 'grey',
    label: 'Grey',
    subtitle: 'Calm balanced slate & soft rain',
    isDark: true,
    bg: '#232832',
    surface1: 'rgba(203, 213, 225, 0.07)',
    surface2: 'rgba(203, 213, 225, 0.11)',
    surface3: 'rgba(203, 213, 225, 0.17)',
    card: '#2D3340',
    input: '#1F242E',
    text: '#F3F5F9',
    text2: '#CBD2DE',
    text3: '#A3ADBE',
    textProse: '#E6E9F0',
    line: 'rgba(203, 213, 225, 0.17)',
    lineStrong: 'rgba(203, 213, 225, 0.32)',
    accent: '#F7C55A',
    accentText: '#231A05',
    accentSubtle: 'rgba(247, 197, 90, 0.16)',
    danger: '#FF86AE',
    dangerBg: 'rgba(255, 134, 174, 0.16)',
    warning: '#FFA45C',
    warningBg: 'rgba(255, 164, 92, 0.16)',
    success: '#86E3A8',
    successBg: 'rgba(134, 227, 168, 0.15)',
    glassFill: 'rgba(45,51,64,0.9)', glassBorder: 'rgba(255,255,255,0.16)', scrim: 'rgba(35,40,50,0.3)', shadow: '#000000',
  },
  /* Bioluminescent trench */
  abyss: {
    id: 'abyss',
    label: 'Abyss',
    subtitle: 'Deep ocean bioluminescence',
    isDark: true,
    bg: '#031424',
    surface1: 'rgba(103, 232, 249, 0.07)',
    surface2: 'rgba(103, 232, 249, 0.11)',
    surface3: 'rgba(103, 232, 249, 0.18)',
    card: '#072238',
    input: '#04192B',
    text: '#E6FAFF',
    text2: '#B4D8E6',
    text3: '#83AEC2',
    textProse: '#D8F0F8',
    line: 'rgba(103, 232, 249, 0.17)',
    lineStrong: 'rgba(103, 232, 249, 0.33)',
    accent: '#2EDCEB',
    accentText: '#03202A',
    accentSubtle: 'rgba(46, 220, 235, 0.15)',
    danger: '#FF7AA8',
    dangerBg: 'rgba(255, 122, 168, 0.15)',
    warning: '#FFC857',
    warningBg: 'rgba(255, 200, 87, 0.15)',
    success: '#4ADE9C',
    successBg: 'rgba(74, 222, 156, 0.15)',
    glassFill: 'rgba(7,34,56,0.9)', glassBorder: 'rgba(255,255,255,0.16)', scrim: 'rgba(3,20,36,0.32)', shadow: '#000000',
  },
  /* Misty dawn grove */
  forest: {
    id: 'forest',
    label: 'Forest',
    subtitle: 'Woodland canopy & gentle breeze',
    isDark: true,
    bg: '#07140E',
    surface1: 'rgba(167, 243, 160, 0.06)',
    surface2: 'rgba(167, 243, 160, 0.10)',
    surface3: 'rgba(167, 243, 160, 0.16)',
    card: '#0F2218',
    input: '#0A1A12',
    text: '#EDF8EA',
    text2: '#C0D9C2',
    text3: '#8FAE95',
    textProse: '#DEEEDC',
    line: 'rgba(167, 243, 160, 0.15)',
    lineStrong: 'rgba(167, 243, 160, 0.30)',
    accent: '#8FDB6A',
    accentText: '#0C1F08',
    accentSubtle: 'rgba(143, 219, 106, 0.15)',
    danger: '#FF7FA5',
    dangerBg: 'rgba(255, 127, 165, 0.15)',
    warning: '#F5B942',
    warningBg: 'rgba(245, 185, 66, 0.15)',
    success: '#4FE0B0',
    successBg: 'rgba(79, 224, 176, 0.14)',
    glassFill: 'rgba(15,34,24,0.9)', glassBorder: 'rgba(255,255,255,0.16)', scrim: 'rgba(7,20,14,0.32)', shadow: '#000000',
  },
  /* Starlit shallows */
  violet: {
    id: 'violet',
    label: 'Violet',
    subtitle: 'Twilight stardust & constellations',
    isDark: true,
    bg: '#110A22',
    surface1: 'rgba(216, 180, 254, 0.07)',
    surface2: 'rgba(216, 180, 254, 0.11)',
    surface3: 'rgba(216, 180, 254, 0.18)',
    card: '#1C1233',
    input: '#150D28',
    text: '#F6EFFF',
    text2: '#D3C3EC',
    text3: '#A693C6',
    textProse: '#E9DEF8',
    line: 'rgba(216, 180, 254, 0.17)',
    lineStrong: 'rgba(216, 180, 254, 0.33)',
    accent: '#D08CFF',
    accentText: '#1D0833',
    accentSubtle: 'rgba(208, 140, 255, 0.17)',
    danger: '#FF7AB0',
    dangerBg: 'rgba(255, 122, 176, 0.15)',
    warning: '#FBC65A',
    warningBg: 'rgba(251, 198, 90, 0.15)',
    success: '#5EE6B8',
    successBg: 'rgba(94, 230, 184, 0.14)',
    glassFill: 'rgba(28,18,51,0.9)', glassBorder: 'rgba(255,255,255,0.16)', scrim: 'rgba(17,10,34,0.32)', shadow: '#000000',
  },
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/* Rounder corners, matching the redesigned screens. */
export const RADIUS = {
  xs: 6,
  sm: 8,
  md: 11,
  lg: 14,
  xl: 18,
  full: 9999,
} as const;

export const TYPOGRAPHY = {
  sizeXs: 11,
  sizeSm: 12.5,
  sizeBase: 14,
  sizeMd: 15.5,
  sizeLg: 18,
  sizeXl: 22,
} as const;
