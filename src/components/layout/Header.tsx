import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Columns2, Cpu, Loader2, ShieldCheck, X } from 'lucide-react';
import { ConnectionMode, NavigationTab, OllamaInstallJobStatus, SystemTelemetry } from '../../types';
import { api } from '../../services/api';
import './header.css';

interface HeaderProps {
  activeTab: NavigationTab;
  activeModel: string;
  availableModels: string[];
  onChangeModel: (model: string) => void;
  isModelLocked?: boolean;
  connectionMode?: ConnectionMode;
  onToggleConnectionMode?: () => void;
  telemetry: SystemTelemetry | null;
  isSplitOpen?: boolean;
  onToggleSplit?: () => void;
  onOpenSafety?: () => void;
}

const TITLES: Record<NavigationTab, string> = {
  assistant: 'Chat',
  projects: 'Projects',
  study: 'Study desk',
  files: 'Workspace files',
  tools: 'Tools',
  memory: 'Memory',
  mascot: 'Mascot',
  settings: 'Settings',
  help: 'Help & Shortcuts',
};

const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  activeModel,
  availableModels,
  onChangeModel,
  isModelLocked = false,
  connectionMode = 'api',
  onToggleConnectionMode,
  telemetry,
  isSplitOpen = false,
  onToggleSplit,
  onOpenSafety,
}) => {
  // Settings carries its own title and save button.
  const [installJobs, setInstallJobs] = useState<OllamaInstallJobStatus[]>([]);
  const [dismissedKey, setDismissedKey] = useState<string>('');

  useEffect(() => {
    const onUpdate = (evt: Event) => {
      const detail = (evt as CustomEvent<any>).detail;
      const jobs: OllamaInstallJobStatus[] = Array.isArray(detail?.jobs)
        ? detail.jobs
        : detail && detail.job_id
        ? [detail]
        : [];
      setInstallJobs(jobs);
      if (jobs.some((j) => j.status === 'downloading' || j.status === 'checking' || j.status === 'verifying' || j.status === 'needs_confirm')) {
        setDismissedKey('');
      }
    };
    window.addEventListener('zeno:ollama-install-update', onUpdate);
    void api.ollama
      .listInstallJobs()
      .then((res) => {
        if (!res?.ok || !res.jobs?.length) return;
        const active = res.jobs.filter(
          (j) =>
            j.status === 'downloading' ||
            j.status === 'checking' ||
            j.status === 'verifying' ||
            j.status === 'needs_confirm'
        );
        if (active.length > 0) setInstallJobs(active);
      })
      .catch(() => {});
    return () => window.removeEventListener('zeno:ollama-install-update', onUpdate);
  }, []);

  const activeJobs = installJobs.filter(
    (j) =>
      j.status === 'downloading' ||
      j.status === 'checking' ||
      j.status === 'verifying' ||
      j.status === 'needs_confirm'
  );
  const visibleJobs = activeJobs.length > 0 ? activeJobs : installJobs.filter((j) => j.status !== 'cancelled');
  const installJob = visibleJobs[0] || null;
  const jobsKey = visibleJobs.map((j) => `${j.job_id}:${j.status}`).join('|');

  useEffect(() => {
    if (!installJob || activeJobs.length > 0) return;
    const t = window.setTimeout(() => setDismissedKey(jobsKey), 12000);
    return () => window.clearTimeout(t);
  }, [installJob, activeJobs.length, jobsKey]);

  if (activeTab === 'settings') return null;

  const showInstallPill = !!installJob && jobsKey !== dismissedKey;
  const isJobActive = activeJobs.length > 0 && !activeJobs.some((j) => j.status === 'needs_confirm');
  const isJobConfirm = activeJobs.some((j) => j.status === 'needs_confirm');
  const isJobError = !isJobActive && !isJobConfirm && visibleJobs.some((j) => j.status === 'error');
  const isJobDone = !isJobActive && !isJobConfirm && !isJobError && visibleJobs.some((j) => j.status === 'done');
  const avgPercent =
    activeJobs.length > 0
      ? Math.round(activeJobs.reduce((acc, j) => acc + (j.percent || 0), 0) / activeJobs.length)
      : installJob?.percent || 0;
  const pillLabel =
    activeJobs.length > 1 ? `${activeJobs.length} downloading` : installJob?.target || 'Ollama';
  const pillTitle = visibleJobs
    .map((j) => `${j.target}: ${j.stage} (${j.percent}%)`)
    .join('\n');

  const models = availableModels.length > 0 ? availableModels : [FALLBACK_MODEL];
  const battery = telemetry?.battery;
  const showBattery =
    !!battery && !battery.toLowerCase().includes('no') && !battery.toLowerCase().includes('unavail');

  return (
    <header className="hdr" data-mascot-floor="true" data-mascot-ceiling="true">
      <h1 className="hdr-title">{TITLES[activeTab] ?? 'ZenoThistle'}</h1>

      <div className="hdr-controls">
        {telemetry && (
          <dl className="hdr-stats">
            <div>
              <dt>CPU</dt>
              <dd>{telemetry.cpu_percent}%</dd>
            </div>
            {typeof telemetry.ram_percent === 'number' && telemetry.ram_percent > 0 && (
              <div>
                <dt>Memory used</dt>
                <dd>{telemetry.ram_percent}%</dd>
              </div>
            )}
            {showBattery && (
              <div>
                <dt>Battery</dt>
                <dd>{battery!.split(' ')[0]}</dd>
              </div>
            )}
          </dl>
        )}

        {showInstallPill && installJob && (
          <div
            style={{
              position: 'relative',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 32,
              padding: '0 10px',
              borderRadius: 6,
              border: `1px solid ${
                isJobError
                  ? 'rgba(239,68,68,0.55)'
                  : isJobConfirm
                  ? 'rgba(245,158,11,0.55)'
                  : isJobDone
                  ? 'rgba(34,197,94,0.55)'
                  : 'var(--line-strong)'
              }`,
              background: isJobError
                ? 'rgba(239,68,68,0.10)'
                : isJobConfirm
                ? 'rgba(245,158,11,0.10)'
                : isJobDone
                ? 'rgba(34,197,94,0.10)'
                : 'var(--surface-1)',
              fontSize: 12,
              fontWeight: 500,
              overflow: 'hidden',
            }}
            title={`${pillTitle} — Click to view details`}
          >
            <button
              type="button"
              onClick={() => {
                onOpenSafety?.();
                window.dispatchEvent(new CustomEvent('zeno:ollama-install-open'));
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'none',
                border: 'none',
                padding: 0,
                color: 'var(--text)',
                font: 'inherit',
                cursor: 'pointer',
              }}
            >
              {isJobActive && <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent, #84cc16)' }} />}
              {isJobDone && <CheckCircle2 size={13} style={{ color: '#22c55e' }} />}
              {(isJobError || isJobConfirm) && (
                <AlertTriangle size={13} style={{ color: isJobError ? '#ef4444' : '#f59e0b' }} />
              )}
              <span style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {pillLabel}
              </span>
              <span style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 11, color: 'var(--text-2)' }}>
                {isJobDone ? 'Ready' : isJobError ? 'Failed' : isJobConfirm ? 'Confirm' : `${avgPercent}%`}
              </span>
            </button>
            {!isJobActive && (
              <button
                type="button"
                aria-label="Dismiss Ollama download notification"
                onClick={() => setDismissedKey(jobsKey)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: 'none',
                  border: 'none',
                  padding: 2,
                  color: 'var(--text-3)',
                  cursor: 'pointer',
                }}
              >
                <X size={12} />
              </button>
            )}
            {isJobActive && (
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 0,
                  bottom: 0,
                  height: 2,
                  width: `${Math.max(4, Math.min(100, avgPercent))}%`,
                  background: 'var(--accent, #84cc16)',
                  transition: 'width 240ms ease',
                }}
              />
            )}
          </div>
        )}

        {onOpenSafety && (
          <button
            type="button"
            className="hdr-split-btn"
            onClick={onOpenSafety}
            title="Orchid Safety Kernel & Gladiolus Verification are active — click to configure or view audit logs"
          >
            <ShieldCheck size={14} className="text-acid-400" />
            <span className="hidden md:inline">Orchid · Gladiolus</span>
          </button>
        )}

        {onToggleSplit && (
          <button
            type="button"
            className="hdr-split-btn"
            aria-pressed={isSplitOpen}
            onClick={onToggleSplit}
            title={isSplitOpen ? 'Close Split View (Ctrl+\\)' : 'Open Split View (Ctrl+\\)'}
          >
            <Columns2 size={14} />
            <span className="hidden sm:inline">Split</span>
          </button>
        )}

        {onToggleConnectionMode && (
          <button
            type="button"
            className="hdr-split-btn"
            disabled={isModelLocked}
            onClick={onToggleConnectionMode}
            title={
              connectionMode === 'ollama'
                ? 'Ollama Local Mode active — click to switch to API Provider Mode'
                : 'API Provider Mode active — click to switch to Ollama Local Mode'
            }
          >
            <Cpu size={13} />
            <span>{connectionMode === 'ollama' ? 'Ollama → API' : 'API → Ollama'}</span>
          </button>
        )}

        <select
          className="hdr-model"
          aria-label="Model"
          value={activeModel}
          disabled={isModelLocked}
          title={isModelLocked ? 'Cannot switch models while generating' : 'Select active model'}
          onChange={(e) => onChangeModel(e.target.value)}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m.startsWith('ollama:') ? m.slice(7) : m}
            </option>
          ))}
        </select>
      </div>
    </header>
  );
};