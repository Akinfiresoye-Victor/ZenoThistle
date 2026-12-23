import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FolderOpen,
  HelpCircle,
  Palette,
  Plug,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  Zap,
} from 'lucide-react';
import { ApiKeySlot, ConnectionMode, OllamaScanResult, SystemTelemetry } from '../types';
import { api } from '../services/api';
import {
  ACCENT_PRESETS,
  CustomAppearanceColors,
  FONT_STYLES,
  getCustomAppearanceColors,
  resetAppearanceDefaults,
  setAccentPreset,
  setCustomAppearanceColors,
  setFontStyle,
  setLedgeDecorations,
  setMascotJoinsIn,
  setTextScale,
  setTheme as applyGlobalTheme,
  setThemeAnimationsEnabled,
  setThemeFxLevel,
  setThemeIntensity,
  setUiDensity,
  TEXT_SCALE_PRESETS,
  THEME_FX_LEVELS,
  THEME_INTENSITIES,
  THEMES,
  UI_DENSITIES,
  useAccentPreset,
  useFontStyle,
  useLedgeDecorations,
  useMascotJoinsIn,
  useTextScale,
  useTheme,
  useThemeAnimationsEnabled,
  useThemeFxLevel,
  useThemeIntensity,
  useUiDensity,
  Theme,
} from '../ui/theme';
import { PERFORMANCE_MODES, PerformanceMode, setPerformanceMode, usePerformanceMode } from '../ui/lite';
import { mascotBus } from '../mascot/bus';
import { OllamaSetupPanel } from '../components/settings/OllamaSetupPanel';
import './settings.css';

interface SettingsPageProps {
  apiKeySlots: ApiKeySlot[];
  onSaveApiKeySlots: (slots: ApiKeySlot[]) => Promise<void>;
  workspaceDir: string;
  onSaveWorkspaceDir: (dir: string) => Promise<void>;
  activeModel?: string;
  onSelectModel?: (model: string) => Promise<void>;
  connectionMode: ConnectionMode;
  onChangeConnectionMode: (mode: ConnectionMode) => Promise<void>;
  ollamaHost: string;
  onChangeOllamaHost: (host: string) => void;
  ollamaAutoOptimize: boolean;
  onToggleOllamaAutoOptimize: (enabled: boolean) => void;
  ollamaScan: OllamaScanResult | null;
  onOllamaScanComplete: (result: OllamaScanResult) => void;
  isModelLocked?: boolean;
  onAskZenoHelp?: (prompt: string) => void;
  onOpenHelp?: () => void;
}

interface PermissionItem {
  id: string;
  title: string;
  description: string;
  defaultAllowed: boolean;
}

const PERMISSION_DEFINITIONS: PermissionItem[] = [
  { id: 'file_read', title: 'Read project files', description: 'Inspect source code, configs and assets inside project folders only.', defaultAllowed: true },
  { id: 'file_write', title: 'Write and edit project files', description: 'Create, edit and delete files inside active project folders. The sandbox blocks writes to the system root.', defaultAllowed: true },
  { id: 'python_exec', title: 'Run Python in isolation', description: "Run scripts and pytest suites inside each project's .venv.", defaultAllowed: true },
  { id: 'web_search', title: 'Search the web and APIs', description: 'Look up package docs, API references and stack traces through DuckDuckGo.', defaultAllowed: true },
  { id: 'dev_tools', title: 'Process diagnostics', description: 'Inspect exit codes, process status and system load while debugging.', defaultAllowed: true },
  { id: 'screen_capture', title: 'Capture the screen', description: 'Take screenshots of running web apps or windows to check them visually.', defaultAllowed: false },
  { id: 'clipboard', title: 'Use the clipboard', description: 'Read copied snippets or write generated code to the clipboard.', defaultAllowed: false },
  { id: 'app_launch', title: 'Open other applications', description: 'Open tools such as VS Code, a browser preview or File Explorer.', defaultAllowed: false },
];

const PROVIDERS = ['Gemini', 'Anthropic Claude', 'OpenRouter', 'OpenAI', 'Groq'] as const;

const RECOMMENDED_ENGINE_DEFAULTS = {
  maxSteps: 30,
  maxOutputTokens: 4096,
  pythonTimeout: 30,
  maxFileReadChars: 20000,
  useV2Orchestrator: true,
  autoApproveSafe: true,
  autoSwitch: true,
};

// Valid ranges for the numeric engine fields (also used to clamp on save)
const ENGINE_LIMITS = {
  maxSteps: { min: 1, max: 100 },
  maxOutputTokens: { min: 256, max: 65536 },
  pythonTimeout: { min: 5, max: 300 },
  maxFileReadChars: { min: 2000, max: 200000 },
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

const MONO = 'JetBrains Mono, monospace';

/**
 * Colours for the little theme preview tiles. They mirror the --bg, --text and
 * first --grad-brand colour of each theme in index.css, so the tile shows what
 * the theme looks like before you pick it. Unknown theme ids fall back to dark.
 */
const THEME_SWATCHES: Record<string, { bg: string; fg: string; accent: string }> = {
  dark: { bg: '#000000', fg: '#ffffff', accent: '#ff5a1f' },
  light: { bg: '#ffffff', fg: '#000000', accent: '#ff5a1f' },
  grey: { bg: '#2b2d31', fg: '#f2f3f5', accent: '#ff5a1f' },
  abyss: { bg: '#061830', fg: '#e2efff', accent: '#38bdf8' },
  forest: { bg: '#07120e', fg: '#e4f2e8', accent: '#34d399' },
  violet: { bg: '#100b18', fg: '#f0e9fa', accent: '#c084fc' },
};

type Toast = { message: string; isError: boolean } | null;

/* ──────────────────────────────────────────────────────────────
   Small reusable pieces (local to this page)
   ────────────────────────────────────────────────────────────── */

/** Card heading: optional icon chip, title, description and a right-aligned action. */
const CardHeader: React.FC<{
  id: string;
  title: string;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
}> = ({ id, title, icon, description, aside }) => (
  <div>
    <div className="set-card-head-row">
      <div className="set-card-head-title">
        {icon && (
          <span className="set-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <h2 id={id}>{title}</h2>
      </div>
      {aside}
    </div>
    {description && <p className="set-help set-card-desc">{description}</p>}
  </div>
);

/** One on/off row. Uses the set-perm / set-switch styles. */
const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  stateLabel?: string;
}> = ({ title, description, checked, onToggle, disabled, stateLabel }) => (
  <li className="set-row">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="set-perm"
      disabled={disabled}
      onClick={onToggle}
    >
      <span>
        <span className="set-perm-title">{title}</span>
        <span className="set-help">{description}</span>
      </span>
      <span className="set-perm-state">
        {stateLabel ?? (checked ? 'On' : 'Off')}
        <span className={`set-switch${checked ? ' is-on' : ''}`} aria-hidden="true">
          <span />
        </span>
      </span>
    </button>
  </li>
);

/** Numeric input that lets you clear/retype freely and falls back to a default on blur. */
const NumberField: React.FC<{
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  fallback: number;
  onChange: (n: number) => void;
}> = ({ label, hint, value, min, max, step, fallback, onChange }) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft((prev) => (Number(prev) === value ? prev : String(value)));
  }, [value]);

  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span className="set-label">{label}</span>
      <div className="set-field" style={{ marginTop: 0 }}>
        <input
          type="number"
          className="set-input"
          min={min}
          max={max}
          step={step}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
          }}
          onBlur={() => {
            const n = Number(draft);
            const next = draft === '' || !Number.isFinite(n) || n <= 0 ? fallback : clamp(n, min, max);
            setDraft(String(next));
            onChange(next);
          }}
        />
      </div>
      <span className="set-help" style={{ fontSize: 11 }}>
        {hint ? `${hint} ` : ''}Range {min.toLocaleString()}–{max.toLocaleString()}.
      </span>
    </label>
  );
};

const StatTile: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg)', minWidth: 0 }}>
    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{label}</div>
    <div
      style={{
        fontFamily: MONO,
        fontSize: 12,
        marginTop: 3,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
      title={typeof value === 'string' ? value : undefined}
    >
      {value}
    </div>
  </div>
);

const btnInner: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 };

/* ──────────────────────────────────────────────────────────────
   Page
   ────────────────────────────────────────────────────────────── */
export const SettingsPage: React.FC<SettingsPageProps> = ({
  apiKeySlots,
  onSaveApiKeySlots,
  workspaceDir,
  onSaveWorkspaceDir,
  activeModel,
  onSelectModel,
  connectionMode,
  onChangeConnectionMode,
  ollamaHost,
  onChangeOllamaHost,
  ollamaAutoOptimize,
  onToggleOllamaAutoOptimize,
  ollamaScan,
  onOllamaScanComplete,
  isModelLocked = false,
  onAskZenoHelp,
  onOpenHelp,
}) => {
  const [slots, setSlots] = useState<ApiKeySlot[]>(apiKeySlots);
  const [workspace, setWorkspace] = useState(workspaceDir);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [pendingPermission, setPendingPermission] = useState<string | null>(null);

  // Advanced engine & execution settings (collapsed by default)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [autoApproveSafe, setAutoApproveSafe] = useState(RECOMMENDED_ENGINE_DEFAULTS.autoApproveSafe);
  const [autoSwitch, setAutoSwitch] = useState(RECOMMENDED_ENGINE_DEFAULTS.autoSwitch);
  const [useV2Orchestrator, setUseV2Orchestrator] = useState(RECOMMENDED_ENGINE_DEFAULTS.useV2Orchestrator);
  const [maxSteps, setMaxSteps] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxSteps);
  const [maxOutputTokens, setMaxOutputTokens] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens);
  const [pythonTimeout, setPythonTimeout] = useState(RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout);
  const [maxFileReadChars, setMaxFileReadChars] = useState(RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars);
  const [orchidStrictMode, setOrchidStrictMode] = useState(true);
  const [gladiolusAutoVerify, setGladiolusAutoVerify] = useState(true);
  const [autoDeleteEnabled, setAutoDeleteEnabled] = useState(false);
  const [autoDeleteFlagDays, setAutoDeleteFlagDays] = useState(3);
  const [autoDeleteGraceDays, setAutoDeleteGraceDays] = useState(1);
  const [orchidLogs, setOrchidLogs] = useState<Array<{ id: number; timestamp: string; tool_name: string; exit_code?: number | null; duration_ms?: number | null }>>([]);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);

  const theme = useTheme();
  const themeFx = useThemeFxLevel();
  const themeAnims = useThemeAnimationsEnabled();
  const themeIntensity = useThemeIntensity();
  const mascotJoins = useMascotJoinsIn();
  const ledgeDecor = useLedgeDecorations();
  const perfMode = usePerformanceMode();
  const textScale = useTextScale();
  const accentPreset = useAccentPreset();
  const fontStyle = useFontStyle();
  const uiDensity = useUiDensity();
  const [customColors, setCustomColors] = useState<CustomAppearanceColors>(() => getCustomAppearanceColors());
  const [permissions, setPermissions] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PERMISSION_DEFINITIONS.map((p) => [p.id, p.defaultAllowed]))
  );

  const updateCustomColor = (key: keyof CustomAppearanceColors, value: string | null) => {
    const updated = { ...customColors, [key]: value };
    if (key === 'accent') setAccentPreset('theme');
    setCustomColors(updated);
    setCustomAppearanceColors(updated);
  };

  const refreshTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    try {
      const [t, logs] = await Promise.all([
        api.settings.getSystemStatus().catch(() => null),
        api.delete.getOrchidLogs(10).catch(() => []),
      ]);
      if (t) setTelemetry(t);
      if (Array.isArray(logs)) setOrchidLogs(logs);
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  useEffect(() => {
    void refreshTelemetry();
    api.settings
      .loadAllSettings()
      .then((s) => {
        if (!s) return;
        if (typeof s.autoApproveSafe === 'boolean') setAutoApproveSafe(s.autoApproveSafe);
        if (typeof s.autoSwitch === 'boolean') setAutoSwitch(s.autoSwitch);
        if (typeof s.useV2Orchestrator === 'boolean') setUseV2Orchestrator(s.useV2Orchestrator);
        if (typeof s.maxSteps === 'number') setMaxSteps(s.maxSteps);
        if (typeof s.maxOutputTokens === 'number') setMaxOutputTokens(s.maxOutputTokens);
        if (typeof s.pythonTimeout === 'number') setPythonTimeout(s.pythonTimeout);
        if (typeof s.maxFileReadChars === 'number') setMaxFileReadChars(s.maxFileReadChars);
        if (typeof s.orchidStrictMode === 'boolean') setOrchidStrictMode(s.orchidStrictMode);
        if (typeof s.gladiolusAutoVerify === 'boolean') setGladiolusAutoVerify(s.gladiolusAutoVerify);
        if (typeof s.autoDeleteEnabled === 'boolean') setAutoDeleteEnabled(s.autoDeleteEnabled);
        if (typeof s.autoDeleteFlagDays === 'number') setAutoDeleteFlagDays(clamp(s.autoDeleteFlagDays, 1, 365));
        if (typeof s.autoDeleteGraceDays === 'number') setAutoDeleteGraceDays(clamp(s.autoDeleteGraceDays, 1, 90));
      })
      .catch(() => {});
  }, [refreshTelemetry]);

  useEffect(() => {
    setSlots(apiKeySlots);
  }, [apiKeySlots]);

  useEffect(() => {
    setWorkspace(workspaceDir);
  }, [workspaceDir]);

  useEffect(() => {
    let mounted = true;
    api.settings
      .getPermissions()
      .then((perms) => {
        if (!mounted) return;
        if (perms) setPermissions((prev) => ({ ...prev, ...perms }));
        setPermissionsLoaded(true);
      })
      .catch((err) => {
        if (mounted) setToast({ message: `Could not load saved permissions: ${err.message}. Reopen Settings to try again.`, isError: true });
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Keep engine limits in sync when switching between API and Ollama models/modes
  useEffect(() => {
    api.settings
      .loadAllSettings()
      .then((s) => {
        if (!s) return;
        if (typeof s.maxOutputTokens === 'number') setMaxOutputTokens(s.maxOutputTokens);
        if (typeof s.maxFileReadChars === 'number') setMaxFileReadChars(s.maxFileReadChars);
      })
      .catch(() => {});
  }, [connectionMode, activeModel]);

  // Success messages clear themselves. Errors stay until dismissed.
  useEffect(() => {
    if (!toast || toast.isError) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const updateSlot = (id: string, patch: Partial<ApiKeySlot>) => {
    setSlots((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const toggleShowKey = (id: string) => {
    setShowKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleTogglePermission = async (id: string) => {
    const previous = permissions;
    const updated = { ...permissions, [id]: !permissions[id] };
    setPermissions(updated);
    setPendingPermission(id);
    try {
      await api.settings.savePermissions(updated);
      setToast(null);
    } catch (err: any) {
      setPermissions(previous);
      setToast({ message: `Could not save that permission: ${err.message}`, isError: true });
    } finally {
      setPendingPermission(null);
    }
  };

  const handleSave = async () => {
    if (isSaving || pendingPermission) return;
    setIsSaving(true);
    try {
      // Keep numeric limits inside their valid ranges, even if a field was still being edited
      const safeSteps = clamp(maxSteps, ENGINE_LIMITS.maxSteps.min, ENGINE_LIMITS.maxSteps.max);
      const safeTokens = clamp(maxOutputTokens, ENGINE_LIMITS.maxOutputTokens.min, ENGINE_LIMITS.maxOutputTokens.max);
      const safeTimeout = clamp(pythonTimeout, ENGINE_LIMITS.pythonTimeout.min, ENGINE_LIMITS.pythonTimeout.max);
      const safeChars = clamp(maxFileReadChars, ENGINE_LIMITS.maxFileReadChars.min, ENGINE_LIMITS.maxFileReadChars.max);
      setMaxSteps(safeSteps);
      setMaxOutputTokens(safeTokens);
      setPythonTimeout(safeTimeout);
      setMaxFileReadChars(safeChars);

      const safeFlagDays = clamp(autoDeleteFlagDays, 1, 365);
      const safeGraceDays = clamp(autoDeleteGraceDays, 1, 90);
      setAutoDeleteFlagDays(safeFlagDays);
      setAutoDeleteGraceDays(safeGraceDays);

      await onSaveApiKeySlots(slots);
      await onSaveWorkspaceDir(workspace);
      await api.settings.saveSettings({
        autoApproveSafe,
        autoSwitch,
        autoDeleteEnabled,
        autoDeleteFlagDays: safeFlagDays,
        autoDeleteGraceDays: safeGraceDays,
        useV2Orchestrator,
        maxSteps: safeSteps,
        maxOutputTokens: safeTokens,
        pythonTimeout: safeTimeout,
        maxFileReadChars: safeChars,
        orchidStrictMode,
        gladiolusAutoVerify,
        connectionMode,
        ollamaHost,
        ollamaAutoOptimize,
      });
      // Never overwrite saved permissions with defaults if they failed to load.
      if (permissionsLoaded) await api.settings.savePermissions(permissions);
      setToast({ message: 'Settings saved.', isError: false });
    } catch (err: any) {
      setToast({ message: `Could not save settings: ${err.message}`, isError: true });
    } finally {
      setIsSaving(false);
    }
  };

  // Ctrl+S / Cmd+S. The ref keeps the listener on the latest state and props.
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const chooseTheme = (next: Theme) => {
    applyGlobalTheme(next);
    mascotBus.emit({ type: 'theme_changed', theme: next });
  };

  const keysAdded = slots.filter((s) => s.key.trim().length > 0).length;

  return (
    <div className="set">
      <div className="set-inner">
        <header className="set-header">
          <div>
            <h1 className="set-title">Settings</h1>
            <p className="set-subtitle">Configure API providers, engine limits, sandbox permissions, workspace paths, and diagnostics.</p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {onOpenHelp && (
              <button type="button" className="set-btn set-btn-ghost" style={btnInner} onClick={onOpenHelp}>
                <HelpCircle size={14} />
                Help &amp; Shortcuts
              </button>
            )}
            <button
              type="button"
              className="set-btn set-btn-primary"
              onClick={handleSave}
              disabled={isSaving || !!pendingPermission}
              title="Ctrl+S / Cmd+S"
            >
              {isSaving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </header>

        <div className="set-grid">
          {/* ═════════ Left column ═════════ */}
          <div className="set-col">
            <section className="set-card" aria-labelledby="set-keys">
              <CardHeader
                id="set-keys"
                title="AI Connection Mode"
                icon={<Plug size={15} />}
                description={
                  connectionMode === 'api'
                    ? `API mode: each cloud provider with a key unlocks its models. ${keysAdded} of ${slots.length} keys added.`
                    : 'Ollama mode: run local models privately with hardware-calibrated optimization.'
                }
              />

              {/* Mode switcher */}
              <div className="set-segmented set-segmented-full" role="tablist" aria-label="AI Connection Mode">
                <button
                  type="button"
                  role="tab"
                  disabled={isModelLocked}
                  aria-selected={connectionMode === 'api'}
                  onClick={() => void onChangeConnectionMode('api')}
                >
                  Connect a Provider (API)
                </button>
                <button
                  type="button"
                  role="tab"
                  disabled={isModelLocked}
                  aria-selected={connectionMode === 'ollama'}
                  onClick={() => void onChangeConnectionMode('ollama')}
                >
                  Connect to Ollama (Local)
                </button>
              </div>
              {isModelLocked && (
                <p className="set-help" style={{ fontSize: 12, marginTop: 8 }}>
                  The connection mode is locked while a response is running.
                </p>
              )}

              {connectionMode === 'api' ? (
                <ul className="set-list">
                  {slots.map((slot, idx) => {
                    const hasKey = slot.key.trim().length > 0;
                    const visible = !!showKeys[slot.id];
                    return (
                      <li key={slot.id} className="set-row set-provider">
                        <div className="set-provider-head">
                          <div className="set-select-wrap">
                            <select
                              className="set-select"
                              aria-label={`Provider for key ${idx + 1}`}
                              value={slot.provider}
                              onChange={(e) => updateSlot(slot.id, { provider: e.target.value as ApiKeySlot['provider'] })}
                            >
                              {PROVIDERS.map((p) => (
                                <option key={p} value={p}>{p}</option>
                              ))}
                            </select>
                            <ChevronDown size={14} className="set-select-icon" aria-hidden="true" />
                          </div>
                          <span className={`set-badge${hasKey ? ' is-ok' : ''}`}>
                            <span className="set-dot" />
                            {hasKey ? 'Key added' : 'Needs a key'}
                          </span>
                        </div>
                        <div className="set-field">
                          <input
                            type={visible ? 'text' : 'password'}
                            className="set-input"
                            aria-label={`${slot.provider} API key`}
                            placeholder={`Paste your ${slot.provider} key`}
                            autoComplete="off"
                            spellCheck={false}
                            value={slot.key}
                            onChange={(e) => updateSlot(slot.id, { key: e.target.value })}
                          />
                          <button
                            type="button"
                            className="set-icon-btn"
                            aria-label={visible ? 'Hide key' : 'Show key'}
                            title={visible ? 'Hide key' : 'Show key'}
                            aria-pressed={visible}
                            onClick={() => toggleShowKey(slot.id)}
                          >
                            {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <OllamaSetupPanel
                  activeModel={activeModel || ''}
                  ollamaHost={ollamaHost}
                  autoOptimize={ollamaAutoOptimize}
                  scanResult={ollamaScan}
                  onScanComplete={onOllamaScanComplete}
                  onSelectModel={async (m) => {
                    if (onSelectModel) await onSelectModel(m);
                  }}
                  onChangeHost={onChangeOllamaHost}
                  onToggleAutoOptimize={onToggleOllamaAutoOptimize}
                  isModelLocked={isModelLocked}
                  onAskZenoHelp={onAskZenoHelp}
                />
              )}
            </section>

            <section className="set-card" aria-labelledby="set-workspace">
              <CardHeader
                id="set-workspace"
                title="Workspace & Scratchpad Paths"
                icon={<FolderOpen size={15} />}
                description={
                  <>
                    Thistle creates project files inside this folder and auto-saves Scratchpad notes in <code>scratchfiles/</code>.
                  </>
                }
              />
              <div className="set-field">
                <input
                  type="text"
                  className="set-input"
                  aria-labelledby="set-workspace"
                  spellCheck={false}
                  value={workspace}
                  onChange={(e) => setWorkspace(e.target.value)}
                />
                <button
                  type="button"
                  className="set-btn set-btn-ghost"
                  style={btnInner}
                  onClick={() => void api.files.revealInExplorer(workspace)}
                  title="Open workspace folder in File Explorer"
                >
                  <FolderOpen size={14} />
                  Open
                </button>
              </div>
              <p className="set-help" style={{ marginTop: 10, fontSize: 12, wordBreak: 'break-all' }}>
                Scratchpad folder: <code>{workspace.replace(/[\\/]+$/, '')}/scratchfiles</code>
              </p>
            </section>

            <section className="set-card" aria-labelledby="set-engine">
              <button
                type="button"
                className="set-collapse"
                aria-expanded={showAdvanced}
                aria-controls="set-engine-body"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span className="set-card-head-title">
                  <span className="set-icon" aria-hidden="true">
                    <Sliders size={15} />
                  </span>
                  <h2 id="set-engine">Advanced: Engine &amp; Execution Tuning</h2>
                </span>
                {showAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
              <p className="set-help set-card-desc">
                {showAdvanced
                  ? 'Fine-tune orchestrator routing, step caps, output token limits, and Python sandbox timeouts.'
                  : `Currently ${maxSteps} steps, ${maxOutputTokens.toLocaleString()} output tokens, ${pythonTimeout}s sandbox, V2 Orchestrator ${useV2Orchestrator ? 'on' : 'off'}. Click to expand.`}
              </p>

              {showAdvanced && (
                <div id="set-engine-body" style={{ marginTop: 16 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
                    <NumberField
                      label="Max agent steps / turn"
                      hint="How many tool steps the agent may take in one reply."
                      value={maxSteps}
                      {...ENGINE_LIMITS.maxSteps}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxSteps}
                      onChange={setMaxSteps}
                    />
                    <NumberField
                      label="Max output tokens"
                      hint="Upper limit on the length of a single model reply."
                      value={maxOutputTokens}
                      {...ENGINE_LIMITS.maxOutputTokens}
                      step={256}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens}
                      onChange={setMaxOutputTokens}
                    />
                    <NumberField
                      label="Python sandbox timeout (sec)"
                      hint="Scripts running longer than this are stopped."
                      value={pythonTimeout}
                      {...ENGINE_LIMITS.pythonTimeout}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout}
                      onChange={setPythonTimeout}
                    />
                    <NumberField
                      label="Max file read chars"
                      hint="Longer files are truncated when read."
                      value={maxFileReadChars}
                      {...ENGINE_LIMITS.maxFileReadChars}
                      step={1000}
                      fallback={RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars}
                      onChange={setMaxFileReadChars}
                    />
                  </div>

                  <ul className="set-list">
                    <SwitchRow
                      title="V2 Multi-Step Orchestrator"
                      description="Use planner + verifier pipeline for complex coding and research tasks."
                      checked={useV2Orchestrator}
                      onToggle={() => setUseV2Orchestrator((v) => !v)}
                    />
                    <SwitchRow
                      title="Auto-approve safe read & Python checks"
                      description="Skip confirmation prompts for non-destructive workspace reads and isolated scripts."
                      checked={autoApproveSafe}
                      onToggle={() => setAutoApproveSafe((v) => !v)}
                    />
                    <SwitchRow
                      title="Auto-switch fallback model"
                      description="Automatically fall back to a faster model if rate limits or quota errors occur."
                      checked={autoSwitch}
                      onToggle={() => setAutoSwitch((v) => !v)}
                    />
                  </ul>

                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      onClick={() => {
                        setMaxSteps(RECOMMENDED_ENGINE_DEFAULTS.maxSteps);
                        setMaxOutputTokens(RECOMMENDED_ENGINE_DEFAULTS.maxOutputTokens);
                        setPythonTimeout(RECOMMENDED_ENGINE_DEFAULTS.pythonTimeout);
                        setMaxFileReadChars(RECOMMENDED_ENGINE_DEFAULTS.maxFileReadChars);
                        setUseV2Orchestrator(RECOMMENDED_ENGINE_DEFAULTS.useV2Orchestrator);
                        setAutoApproveSafe(RECOMMENDED_ENGINE_DEFAULTS.autoApproveSafe);
                        setAutoSwitch(RECOMMENDED_ENGINE_DEFAULTS.autoSwitch);
                      }}
                    >
                      Reset to recommended defaults
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section data-mascot-floor="true" className="set-card" aria-labelledby="set-look">
              <CardHeader
                id="set-look"
                title="Appearance"
                icon={<Palette size={15} />}
                description="Choose between Dark, Snow, Grey, Abyss, Forest, and Violet across the interface."
              />

              {/* Theme picker: each tile previews its own theme */}
              <div className="set-themes" role="group" aria-labelledby="set-look">
                {THEMES.map((t) => {
                  const sw = THEME_SWATCHES[t.id] ?? THEME_SWATCHES.dark;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className="set-theme"
                      aria-pressed={theme === t.id}
                      onClick={() => chooseTheme(t.id)}
                      style={
                        {
                          '--sw-bg': sw.bg,
                          '--sw-fg': sw.fg,
                          '--sw-accent': sw.accent,
                        } as React.CSSProperties
                      }
                    >
                      <span className="set-theme-swatch" aria-hidden="true">
                        <i />
                        <i />
                        <b />
                      </span>
                      <span className="set-theme-name">{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <ul className="set-list">
                <SwitchRow
                  title="Theme animations"
                  description="Ambient motion that comes with each theme."
                  checked={themeAnims}
                  onToggle={() => setThemeAnimationsEnabled(!themeAnims)}
                />
                <SwitchRow
                  title="Mascot joins in"
                  description="Let the mascot take part in theme scenes."
                  checked={mascotJoins}
                  onToggle={() => setMascotJoinsIn(!mascotJoins)}
                />
                <SwitchRow
                  title="Ledge decorations"
                  description="Decorations along ledges and screen edges."
                  checked={ledgeDecor}
                  onToggle={() => setLedgeDecorations(!ledgeDecor)}
                />
              </ul>

              <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className="set-group">
                  <span className="set-label" id="set-theme-intensity">Intensity</span>
                  <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-theme-intensity">
                    {THEME_INTENSITIES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={themeIntensity === item.id}
                        onClick={() => {
                          setThemeIntensity(item.id);
                          setThemeFxLevel(item.id === 'subtle' ? 'low' : item.id === 'normal' ? 'medium' : 'high');
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="set-group">
                  <span className="set-label" id="set-theme-fx">Ambient detail</span>
                  <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-theme-fx">
                    {THEME_FX_LEVELS.map((fx) => (
                      <button
                        key={fx.id}
                        type="button"
                        aria-pressed={themeFx === fx.id}
                        onClick={() => setThemeFxLevel(fx.id)}
                      >
                        {fx.label}
                      </button>
                    ))}
                  </div>
                  <p className="set-help">
                    {THEME_FX_LEVELS.find((fx) => fx.id === themeFx)?.description}
                  </p>
                </div>

                <div className="set-group">
                  <span className="set-label" id="set-perf">Performance mode</span>
                  <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-perf">
                    {PERFORMANCE_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={perfMode === m.id}
                        onClick={() => {
                          setPerformanceMode(m.id);
                          mascotBus.emit({ type: 'lite_toggled', enabled: m.id === 'low' || m.id === 'medium' });
                          if (connectionMode === 'ollama') {
                            void api.ollama.applyOptimization(m.id).catch(() => {});
                          }
                        }}
                      >
                        {m.id === 'ultra' && <Zap size={13} aria-hidden="true" />}
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <p className="set-help">
                    {PERFORMANCE_MODES.find((m) => m.id === perfMode)?.description}
                    {connectionMode === 'ollama' && ' Also tunes local Ollama context size, warm-up, compaction, and continuations.'}
                  </p>
                </div>
              </div>

              <div className="set-safety-note" aria-labelledby="set-safety">
                <h3 id="set-safety">Orchid safety checks</h3>
                <p className="set-help">
                  Destructive commands such as <code>rm -rf</code> and <code>format</code>, and writes to system folders such
                  as <code>C:\Windows</code>, are blocked automatically.
                </p>
              </div>
            </section>
          </div>

          {/* ═════════ Right column ═════════ */}
          <div className="set-col">
            <section className="set-card" aria-labelledby="set-custom">
              <CardHeader
                id="set-custom"
                title="Text & App Customization"
                icon={<Sliders size={15} />}
                description="Tune text, typography, spacing, and custom accent, background, panel, and text colors with a live preview."
                aside={
                  <button
                    type="button"
                    className="set-link"
                    onClick={() => {
                      setCustomColors({ accent: null, background: null, surface: null, text: null });
                      resetAppearanceDefaults();
                    }}
                  >
                    Reset defaults
                  </button>
                }
              />

              {/* Live Preview Box */}
              <div
                aria-label="Live appearance preview"
                style={{
                  border: '1px solid var(--line-strong)',
                  borderRadius: 12,
                  background: 'var(--bg)',
                  padding: uiDensity === 'compact' ? '12px 14px' : '16px 18px',
                  marginBottom: 18,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: uiDensity === 'compact' ? 8 : 12,
                  fontFamily:
                    fontStyle === 'mono'
                      ? 'var(--font-mono)'
                      : fontStyle === 'rounded'
                      ? 'ui-rounded, "Segoe UI Variable Text", "Hanken Grotesk", system-ui, sans-serif'
                      : 'var(--font-sans)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-3)' }}>
                  <span>Live Preview · {textScale}% · {uiDensity}</span>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'var(--accent-custom, #ff5a1f)',
                      color: '#000',
                      fontWeight: 600,
                      fontSize: 11,
                    }}
                  >
                    Accent
                  </span>
                </div>
                <div style={{ alignSelf: 'flex-end', maxWidth: '82%', borderRadius: 12, border: '1px solid var(--line-strong)', background: 'var(--surface-2)', padding: uiDensity === 'compact' ? '6px 10px' : '8px 12px', fontSize: `${(14 * textScale) / 100}px`, lineHeight: 1.45, color: 'var(--text)' }}>
                  How does this text size look?
                </div>
                <div style={{ alignSelf: 'flex-start', maxWidth: '88%', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-1)', padding: uiDensity === 'compact' ? '6px 10px' : '9px 12px', fontSize: `${(14 * textScale) / 100}px`, lineHeight: 1.5, color: 'var(--text-prose)' }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-custom, var(--text))', marginBottom: 2 }}>Thistle</div>
                  Everything updates live as you customize your text size, font, accent, and spacing.
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="set-group">
                  <span className="set-label" id="set-text-scale">Text size ({textScale}%)</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                    <input
                      type="range"
                      min={85}
                      max={135}
                      step={1}
                      aria-labelledby="set-text-scale"
                      value={textScale}
                      onChange={(e) => setTextScale(Number(e.target.value))}
                      style={{ flex: 1, accentColor: 'var(--accent-custom, #ff5a1f)' }}
                    />
                  </div>
                  <div className="set-segmented set-perf-segmented" role="group" aria-label="Text size presets">
                    {TEXT_SCALE_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        aria-pressed={textScale === preset.value}
                        onClick={() => setTextScale(preset.value)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="set-group">
                  <span className="set-label" id="set-accent-preset">Accent color</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-labelledby="set-accent-preset">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={!customColors.accent && accentPreset === preset.id}
                        onClick={() => {
                          updateCustomColor('accent', null);
                          setAccentPreset(preset.id);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 10px',
                          borderRadius: 6,
                          border: !customColors.accent && accentPreset === preset.id ? '1px solid var(--text)' : '1px solid var(--line-strong)',
                          background: !customColors.accent && accentPreset === preset.id ? 'var(--surface-2)' : 'transparent',
                          color: 'var(--text)',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            background: preset.color,
                            border: '1px solid rgba(255,255,255,0.25)',
                          }}
                        />
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="set-group">
                  <span className="set-label" id="set-custom-colors">Custom colors</span>
                  <p className="set-help">Choose your own accent, background, panel, and text colors. Clear any color to return it to the active theme.</p>
                  <div className="set-custom-colors" role="group" aria-labelledby="set-custom-colors">
                    {([
                      { key: 'accent', label: 'Accent', property: '--color-ember-500', fallback: '#ff5a1f' },
                      { key: 'background', label: 'Background', property: '--bg', fallback: '#000000' },
                      { key: 'surface', label: 'Panels & cards', property: '--bg', fallback: '#171717' },
                      { key: 'text', label: 'Text', property: '--text', fallback: '#ffffff' },
                    ] as const).map(({ key, label, property, fallback }) => {
                      const themeColor = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
                      const value = customColors[key] || (/^#[\da-f]{6}$/i.test(themeColor) ? themeColor : fallback);
                      return (
                        <label className="set-custom-color" key={key}>
                          <span>{label}</span>
                          <span className="set-custom-color-control">
                            <input
                              type="color"
                              aria-label={`${label} color`}
                              value={value}
                              onChange={(event) => updateCustomColor(key, event.target.value)}
                            />
                            <button
                              type="button"
                              className="set-link"
                              disabled={!customColors[key]}
                              onClick={() => updateCustomColor(key, null)}
                            >
                              Theme
                            </button>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="set-grid-2">
                  <div className="set-group">
                    <span className="set-label" id="set-font-style">Font style</span>
                    <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-font-style">
                      {FONT_STYLES.map((fs) => (
                        <button
                          key={fs.id}
                          type="button"
                          aria-pressed={fontStyle === fs.id}
                          onClick={() => setFontStyle(fs.id)}
                        >
                          {fs.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="set-group">
                    <span className="set-label" id="set-ui-density">Layout density</span>
                    <div className="set-segmented set-perf-segmented" role="group" aria-labelledby="set-ui-density">
                      {UI_DENSITIES.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          aria-pressed={uiDensity === d.id}
                          onClick={() => setUiDensity(d.id)}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="set-card" aria-labelledby="set-retention">
              <CardHeader
                id="set-retention"
                title="Chat Retention & Auto-Delete"
                icon={<Trash2 size={15} />}
                description="Automatically flag inactive conversations for deletion, then purge them after a grace period."
              />
              <ul className="set-list">
                <SwitchRow
                  title="Auto-delete inactive conversations"
                  description="Flag inactive chats after the configured days, then permanently delete them after the grace period unless kept."
                  checked={autoDeleteEnabled}
                  onToggle={() => setAutoDeleteEnabled((v) => !v)}
                />
              </ul>
              {autoDeleteEnabled && (
                <div className="set-grid-2" style={{ marginTop: 14 }}>
                  <div className="set-group">
                    <label className="set-label" htmlFor="set-flag-days">Flag after (days)</label>
                    <input
                      id="set-flag-days"
                      type="number"
                      min={1}
                      max={365}
                      className="set-input set-input-mono"
                      value={autoDeleteFlagDays}
                      onChange={(e) => setAutoDeleteFlagDays(Number(e.target.value) || 1)}
                    />
                    <p className="set-help">Days of inactivity before flagging.</p>
                  </div>
                  <div className="set-group">
                    <label className="set-label" htmlFor="set-grace-days">Grace period (days)</label>
                    <input
                      id="set-grace-days"
                      type="number"
                      min={1}
                      max={90}
                      className="set-input set-input-mono"
                      value={autoDeleteGraceDays}
                      onChange={(e) => setAutoDeleteGraceDays(Number(e.target.value) || 1)}
                    />
                    <p className="set-help">Days after flagging before permanent deletion.</p>
                  </div>
                </div>
              )}
            </section>

            <section className="set-card" aria-labelledby="set-perms">
              <CardHeader
                id="set-perms"
                title="Permissions"
                icon={<Shield size={15} />}
                description="What Thistle tools are allowed to do. Changes apply immediately."
              />
              <ul className="set-list">
                {PERMISSION_DEFINITIONS.map((perm) => {
                  const on = permissions[perm.id] ?? perm.defaultAllowed;
                  return (
                    <SwitchRow
                      key={perm.id}
                      title={perm.title}
                      description={perm.description}
                      checked={permissionsLoaded && on}
                      stateLabel={!permissionsLoaded ? 'Unknown' : on ? 'Allowed' : 'Off'}
                      disabled={!permissionsLoaded || !!pendingPermission || isSaving}
                      onToggle={() => void handleTogglePermission(perm.id)}
                    />
                  );
                })}
              </ul>
            </section>

            <section className="set-card" aria-labelledby="set-orchid-gladiolus">
              <CardHeader
                id="set-orchid-gladiolus"
                title="Orchid & Gladiolus Protection"
                icon={<ShieldCheck size={15} style={{ color: 'var(--set-good)' }} />}
                description="Orchid audits every tool call and file write; Gladiolus verifies code quality and runs automated tests."
                aside={
                  orchidLogs.length > 0 ? (
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      style={btnInner}
                      onClick={async () => {
                        try {
                          await api.delete.orchidLogs();
                          setOrchidLogs([]);
                        } catch (err: any) {
                          setToast({ message: `Could not clear audit logs: ${err?.message || 'unknown error'}`, isError: true });
                        }
                      }}
                      title="Clear Orchid audit logs"
                    >
                      <Trash2 size={12} />
                      Clear logs
                    </button>
                  ) : undefined
                }
              />
              <ul className="set-list">
                <SwitchRow
                  title="Orchid Strict Guardrails"
                  description="Enforce path sandboxing, destructive command blocking, and safety kernel checks across Chat and agentic tasks."
                  checked={orchidStrictMode}
                  onToggle={() => setOrchidStrictMode((v) => !v)}
                />
                <SwitchRow
                  title="Gladiolus Auto-Verification"
                  description="Automatically run syntax, stub, and test verification on AI-generated code and file edits."
                  checked={gladiolusAutoVerify}
                  onToggle={() => setGladiolusAutoVerify((v) => !v)}
                />
              </ul>
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 6 }}>
                  Recent audit log ({orchidLogs.length})
                </div>
                {orchidLogs.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-3)', padding: '10px 12px', borderRadius: 10, border: '1px dashed var(--line-strong)', background: 'var(--bg)' }}>
                    No audited tool actions yet. They appear here as Thistle uses tools.
                  </div>
                ) : (
                  <div style={{ maxHeight: 170, overflowY: 'auto', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg)' }}>
                    {orchidLogs.map((log, i) => (
                      <div
                        key={log.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '7px 12px',
                          borderBottom: i === orchidLogs.length - 1 ? 'none' : '1px solid var(--line)',
                          fontSize: 11,
                          fontFamily: MONO,
                        }}
                      >
                        <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {log.tool_name}
                        </span>
                        <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                          {typeof log.duration_ms === 'number' ? `${log.duration_ms}ms` : ''}
                          {typeof log.exit_code === 'number' ? ` · exit ${log.exit_code}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="set-card" aria-labelledby="set-diag">
              <CardHeader
                id="set-diag"
                title="Runtime Diagnostics & Telemetry"
                icon={<Cpu size={15} />}
                description="Live environment metrics reported by the local Zeno runtime."
                aside={
                  <button
                    type="button"
                    className="set-btn set-btn-ghost"
                    style={btnInner}
                    disabled={loadingTelemetry}
                    onClick={() => void refreshTelemetry()}
                  >
                    <RefreshCw size={13} className={loadingTelemetry ? 'animate-spin' : undefined} />
                    {loadingTelemetry ? 'Checking...' : 'Refresh'}
                  </button>
                }
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 14 }}>
                <StatTile label="Active model" value={activeModel || '—'} />
                <StatTile label="Operating system" value={telemetry?.os_name || 'Unknown'} />
                <StatTile
                  label="CPU / Memory"
                  value={
                    telemetry
                      ? `${telemetry.cpu_percent?.toFixed(0) ?? 0}% CPU · ${telemetry.ram_used_gb?.toFixed(1) ?? '?'} / ${telemetry.ram_total_gb?.toFixed(1) ?? '?'} GB`
                      : 'Loading...'
                  }
                />
                <StatTile
                  label="API bridge"
                  value={(window as any).pywebview?.api ? 'PyWebView Native' : 'HTTP / Vite Server'}
                />
              </div>
            </section>
          </div>
        </div>
      </div>

      {toast && (
        <div className={`set-toast${toast.isError ? ' is-error' : ''}`} role={toast.isError ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          <button type="button" className="set-btn set-btn-ghost" onClick={() => setToast(null)}>Dismiss</button>
        </div>
      )}
    </div>
  );
};