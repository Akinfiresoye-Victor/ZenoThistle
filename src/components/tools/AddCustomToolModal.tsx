import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Code2,
  FileCode2,
  Loader2,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { CustomToolVerifyResult } from '../../types';
import { api } from '../../services/api';

const CATEGORIES = [
  'Auto',
  'Utility',
  'Web & Research',
  'Files & Docs',
  'Desktop Control',
  'Image & Charts',
  'System & Git',
  'Database',
  'Messaging',
  'Memory & Tasks',
  'Custom',
];

const PERMISSIONS: { id: string; label: string }[] = [
  { id: 'Auto', label: 'Auto-detect (recommended)' },
  { id: 'system_read', label: 'System Read' },
  { id: 'file_read', label: 'File Read' },
  { id: 'file_write', label: 'File Write' },
  { id: 'web_search', label: 'Web Search' },
  { id: 'python_exec', label: 'Python Execution' },
  { id: 'app_launch', label: 'App Launch' },
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'dev_tools', label: 'Dev Tools' },
];

const TOOL_PLACEHOLDER = `def word_frequency(text: str, top_n: int = 5) -> dict:
    """Count the most frequent words in a block of text."""
    words = [w.strip(".,!?;:\\"'").lower() for w in text.split() if w.strip()]
    counts = {}
    for w in words:
        counts[w] = counts.get(w, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:top_n]
    return {"top_words": ranked, "total_words": len(words)}`;

const FILE_PLACEHOLDER = `"""Custom Python module with one or more ZenoThistle tools."""
import math


def circle_metrics(radius: float) -> dict:
    """Compute area and circumference for a circle of given radius."""
    return {
        "area": round(math.pi * radius * radius, 4),
        "circumference": round(2 * math.pi * radius, 4),
    }


def celsius_to_fahrenheit(celsius: float) -> float:
    """Convert Celsius temperature to Fahrenheit."""
    return round((celsius * 9.0 / 5.0) + 32.0, 2)`;

interface AddCustomToolModalProps {
  isOpen: boolean;
  initialMode?: 'tool' | 'file';
  initialCode?: string;
  initialCategory?: string;
  initialPermission?: string;
  onClose: () => void;
  onToolsAdded: (addedNames: string[]) => void;
}

export const AddCustomToolModal: React.FC<AddCustomToolModalProps> = ({
  isOpen,
  initialMode = 'tool',
  initialCode = '',
  initialCategory = 'Auto',
  initialPermission = 'Auto',
  onClose,
  onToolsAdded,
}) => {
  const [mode, setMode] = useState<'tool' | 'file'>(initialMode);
  const [code, setCode] = useState<string>(initialCode);
  const [category, setCategory] = useState<string>(initialCategory);
  const [permission, setPermission] = useState<string>(initialPermission);
  const [testArgsRaw, setTestArgsRaw] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [verifying, setVerifying] = useState<boolean>(false);
  const [adding, setAdding] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [verifyResult, setVerifyResult] = useState<CustomToolVerifyResult | null>(null);
  const [selectedToolNames, setSelectedToolNames] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCode(reader.result);
        setErrorMsg('');
      }
    };
    reader.readAsText(file);
  };

  const handleVerifyWithOrchid = async () => {
    setErrorMsg('');
    if (!code.trim()) {
      setErrorMsg('Please paste your Python tool code or Python file first.');
      return;
    }

    let parsedArgs: Record<string, any> | undefined;
    if (testArgsRaw.trim()) {
      try {
        const parsed = JSON.parse(testArgsRaw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          setErrorMsg('Sample Test Args must be a JSON object, e.g. {"text": "hello world"}.');
          return;
        }
        parsedArgs = parsed;
      } catch {
        setErrorMsg('Sample Test Args is not valid JSON.');
        return;
      }
    }

    setVerifying(true);
    try {
      const res = await api.tools.verifyCustomTool({
        code,
        mode,
        category,
        permission,
        testArgs: parsedArgs,
      });
      if (!res || res.ok === false) {
        setErrorMsg(res?.error || 'ZenoOrchid verification failed.');
        return;
      }
      setVerifyResult(res);
      setSelectedToolNames((res.detectedTools || []).map((t) => t.name));
      setStep('review');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not reach ZenoOrchid verifier.');
    } finally {
      setVerifying(false);
    }
  };

  const handleAddTools = async (allowSkipTest: boolean = false, useRefined: boolean = true) => {
    if (!verifyResult) return;
    if (!verifyResult.readyToAdd && !(allowSkipTest && verifyResult.canSkipTest)) return;
    if (selectedToolNames.length === 0) {
      setErrorMsg('Select at least one tool function to add.');
      return;
    }
    const codeToSave = useRefined
      ? (verifyResult.refinedCode || verifyResult.correctedCode)
      : verifyResult.correctedCode;
    const namesToSave = useRefined && verifyResult.refinedTools?.length
      ? verifyResult.refinedTools
          .filter((_, idx) => selectedToolNames.includes(verifyResult.detectedTools[idx]?.name || ''))
          .map((t) => t.name)
      : selectedToolNames;

    setAdding(true);
    setErrorMsg('');
    try {
      const res = await api.tools.addCustomTool({
        code: codeToSave,
        mode,
        toolNames: namesToSave.length > 0 ? namesToSave : selectedToolNames,
        category: verifyResult.category || category,
        permission: verifyResult.permission || permission,
      });
      if (!res?.ok || !Array.isArray(res.added) || res.added.length === 0) {
        setErrorMsg(res?.error || 'Tool could not be added to ZenoThistle.');
        return;
      }
      onToolsAdded(res.added);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to add custom tool.');
    } finally {
      setAdding(false);
    }
  };

  const handleGoBack = () => {
    setStep('edit');
    setErrorMsg('');
  };

  const toggleToolSelection = (name: string) => {
    setSelectedToolNames((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  const activeTestDetails =
    verifyResult?.fixedTestResult || verifyResult?.testResult || null;

  return (
    <div
      className="custom-tool-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-tool-modal-title"
    >
      <div className="custom-tool-dialog flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-sheet border border-white/15 bg-[#121216] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h3 id="custom-tool-modal-title" className="text-[15px] font-semibold text-white">
              Add Custom Tool to ZenoThistle
            </h3>
            <p className="mt-0.5 text-[12px] text-white/50">
              ZenoOrchid checks safety, auto-fixes imports &amp; checks for existing tools first; then ZenoGladiolus runs an isolated test.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-control p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {step === 'edit' ? (
            <div className="space-y-4">
              {/* 2 Options: Paste Tool or Paste Python File */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMode('tool')}
                  className={`flex items-center gap-2.5 rounded-control border px-3.5 py-2.5 text-left transition-colors ${
                    mode === 'tool'
                      ? 'border-acid-400/60 bg-acid-400/10 text-white'
                      : 'border-white/10 bg-white/[0.03] text-white/65 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <Code2 size={16} className={mode === 'tool' ? 'text-acid-400' : 'text-white/45'} />
                  <div>
                    <div className="text-[13px] font-medium">Paste Tool</div>
                    <div className="text-[11px] text-white/45">
                      Paste a Python function or tool snippet
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('file')}
                  className={`flex items-center gap-2.5 rounded-control border px-3.5 py-2.5 text-left transition-colors ${
                    mode === 'file'
                      ? 'border-acid-400/60 bg-acid-400/10 text-white'
                      : 'border-white/10 bg-white/[0.03] text-white/65 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <FileCode2 size={16} className={mode === 'file' ? 'text-acid-400' : 'text-white/45'} />
                  <div>
                    <div className="text-[13px] font-medium">Paste Python File</div>
                    <div className="text-[11px] text-white/45">
                      Paste or load a full .py module (1 or more tools)
                    </div>
                  </div>
                </button>
              </div>

              {/* Code editor header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="custom-tool-code" className="text-[12px] font-medium text-white/75">
                  {mode === 'tool' ? 'Tool Python Code' : 'Python File Contents'}
                </label>
                <div className="flex items-center gap-2">
                  {mode === 'file' && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".py,text/x-python"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileUpload(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-1.5 rounded-control border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/75 hover:border-white/30 hover:text-white"
                      >
                        <Upload size={12} />
                        Load .py File
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setCode(mode === 'tool' ? TOOL_PLACEHOLDER : FILE_PLACEHOLDER)}
                    className="rounded-control border border-white/10 px-2.5 py-1 text-[11px] text-white/55 hover:border-white/25 hover:text-white"
                  >
                    Insert Example
                  </button>
                </div>
              </div>

              <textarea
                id="custom-tool-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                spellCheck={false}
                placeholder={mode === 'tool' ? TOOL_PLACEHOLDER : FILE_PLACEHOLDER}
                rows={12}
                className="w-full rounded-control border border-white/15 bg-black/50 p-3 font-mono text-[12.5px] leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-acid-400/60"
              />

              {/* Flexible metadata & test options */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="text-[12px] text-white/55 underline-offset-2 hover:text-white hover:underline"
                >
                  {showAdvanced ? 'Hide' : 'Show'} category, permission & sample test options
                </button>
                {showAdvanced && (
                  <div className="mt-3 grid grid-cols-1 gap-3 rounded-control border border-white/10 bg-white/[0.02] p-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] text-white/55">Category</label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full rounded-control border border-white/15 bg-[#19191f] px-2.5 py-1.5 text-[12px] text-white outline-none"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/55">Permission</label>
                      <select
                        value={permission}
                        onChange={(e) => setPermission(e.target.value)}
                        className="w-full rounded-control border border-white/15 bg-[#19191f] px-2.5 py-1.5 text-[12px] text-white outline-none"
                      >
                        {PERMISSIONS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-white/55">
                        Sample Test Args (optional JSON)
                      </label>
                      <input
                        type="text"
                        value={testArgsRaw}
                        onChange={(e) => setTestArgsRaw(e.target.value)}
                        placeholder='{"text": "hello world"}'
                        className="w-full rounded-control border border-white/15 bg-black/40 px-2.5 py-1.5 font-mono text-[12px] text-white outline-none placeholder:text-white/25"
                      />
                    </div>
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-control border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                  {errorMsg}
                </div>
              )}
            </div>
          ) : verifyResult ? (
            <div className="space-y-4">
              {/* Two-stage status pills */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[12px] font-medium ${
                    verifyResult.safe
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-red-500/15 text-red-300'
                  }`}
                >
                  {verifyResult.safe ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
                  ZenoOrchid Safety: {verifyResult.safe ? 'Passed' : 'Blocked'}
                </span>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[12px] font-medium ${
                    !verifyResult.ranTest
                      ? 'bg-white/10 text-white/60'
                      : verifyResult.readyToAdd
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {!verifyResult.ranTest ? (
                    <>
                      <AlertTriangle size={14} />
                      ZenoGladiolus Test: Skipped (unsafe code not executed)
                    </>
                  ) : verifyResult.readyToAdd ? (
                    <>
                      <CheckCircle2 size={14} />
                      ZenoGladiolus Test: Passed
                    </>
                  ) : (
                    <>
                      <AlertTriangle size={14} />
                      ZenoGladiolus Test: Needs Review / Skippable if Trusted
                    </>
                  )}
                </span>
              </div>

              {/* Existing similar tool notice */}
              {verifyResult.similarTools && verifyResult.similarTools.length > 0 && (
                <div className="rounded-control border border-amber-400/35 bg-amber-400/10 p-3">
                  <div className="mb-1 text-[12px] font-semibold text-amber-300">
                    ZenoThistle Tool Comparison
                  </div>
                  <ul className="space-y-1 text-[12px] text-amber-100/85">
                    {verifyResult.similarTools.map((s) => (
                      <li key={`${s.submitted}-${s.existing}`}>
                        <code className="font-mono font-semibold text-amber-200">{s.existing}</code>{' '}
                        <span className="text-white/55">({s.source})</span> —{' '}
                        {s.differentCapability ? (
                          <span className="text-emerald-300">
                            Different capability (your tool handles multiple/batch items).
                          </span>
                        ) : (
                          s.description
                        )}
                        {s.suggestedName && (
                          <span className="ml-1 text-amber-200/90">
                            Suggested distinct name: <code className="font-mono">{s.suggestedName}</code>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Auto-classified area & tag preview */}
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-white/70">
                <span>Area:</span>
                <span className="rounded bg-white/10 px-2 py-0.5 font-medium text-white">
                  {verifyResult.category}
                </span>
                <span>Tag:</span>
                <span className="rounded bg-blue-500/20 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-blue-300">
                  Custom
                </span>
                {verifyResult.refactored && (
                  <span className="rounded bg-acid-400/15 px-2 py-0.5 text-[11px] text-acid-400">
                    Refactored for ZenoThistle
                  </span>
                )}
              </div>

              {/* ZenoOrchid Reply */}
              <div className="rounded-control border border-white/12 bg-white/[0.03] p-3.5">
                <div className="mb-1.5 flex items-center gap-2 text-[12px] font-semibold text-acid-400">
                  <ShieldCheck size={14} />
                  ZenoOrchid Review
                </div>
                <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-white/85">
                  {verifyResult.orchidMessage}
                </p>

                {verifyResult.orchidChanges && verifyResult.orchidChanges.length > 0 && (
                  <ul className="mt-2.5 list-disc space-y-1 pl-5 text-[12px] text-white/65">
                    {verifyResult.orchidChanges.map((ch, idx) => (
                      <li key={idx}>{ch}</li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Test output preview (only if test ran) */}
              {activeTestDetails && (
                <div className="rounded-control border border-white/10 bg-black/40 p-3">
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-white/45">
                    ZenoGladiolus Isolated Test Output
                  </div>
                  {activeTestDetails.error && (
                    <div className="mb-1.5 font-mono text-[12px] text-red-300">
                      {activeTestDetails.error}
                    </div>
                  )}
                  {activeTestDetails.results && activeTestDetails.results.length > 0 && (
                    <div className="space-y-1.5">
                      {activeTestDetails.results.map((r) => (
                        <div key={r.name} className="font-mono text-[12px]">
                          <span className={r.ok ? 'text-emerald-300' : 'text-red-300'}>
                            {r.ok ? 'PASS' : 'FAIL'} {r.name}
                          </span>
                          {r.ok && r.return_preview !== undefined && (
                            <span className="text-white/60"> → {r.return_preview}</span>
                          )}
                          {!r.ok && r.error && (
                            <span className="text-red-300/90"> — {r.error}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Orchid's Safer & Corrected Code */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-white/75">
                    {verifyResult.hasIssues
                      ? 'Orchid Safer & Corrected Code for ZenoThistle'
                      : 'Verified ZenoThistle Tool Code'}
                  </span>
                  {verifyResult.readyToAdd && (
                    <span className="text-[11px] text-emerald-300">Verified & ready to add</span>
                  )}
                </div>
                <pre className="max-h-60 overflow-auto rounded-control border border-white/12 bg-black/60 p-3 font-mono text-[12px] leading-relaxed text-white/90">
                  {verifyResult.correctedCode}
                </pre>
              </div>

              {/* Selectable tools when Python file has 1+ functions */}
              {(verifyResult.readyToAdd || verifyResult.canSkipTest) && verifyResult.detectedTools.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[12px] font-medium text-white/75">
                    Tools to save in ZenoThistle ({selectedToolNames.length} selected)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {verifyResult.detectedTools.map((t) => {
                      const checked = selectedToolNames.includes(t.name);
                      return (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() => toggleToolSelection(t.name)}
                          className={`rounded-control border px-2.5 py-1 font-mono text-[12px] transition-colors ${
                            checked
                              ? 'border-acid-400/60 bg-acid-400/15 text-acid-400'
                              : 'border-white/15 bg-white/[0.03] text-white/55 hover:text-white'
                          }`}
                        >
                          {checked ? '✓ ' : ''}
                          {t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-control border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                  {errorMsg}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3.5">
          {step === 'edit' ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-control border border-white/15 px-3.5 py-1.5 text-[13px] text-white/70 hover:bg-white/[0.06] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={verifying}
                onClick={handleVerifyWithOrchid}
                className="inline-flex items-center gap-2 rounded-control bg-acid-400 px-4 py-1.5 text-[13px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {verifying ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    ZenoOrchid Checking & Testing...
                  </>
                ) : (
                  <>
                    <Play size={14} />
                    Verify & Test with ZenoOrchid
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleGoBack}
                className="inline-flex items-center gap-1.5 rounded-control border border-white/15 px-3.5 py-1.5 text-[13px] text-white/80 hover:bg-white/[0.06] hover:text-white"
              >
                <ArrowLeft size={14} />
                Go Back
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {!verifyResult?.readyToAdd && verifyResult?.canSkipTest && (
                  verifyResult?.hasSuggestion ? (
                    <>
                      <button
                        type="button"
                        disabled={adding || selectedToolNames.length === 0}
                        onClick={() => void handleAddTools(true, false)}
                        className="inline-flex items-center gap-1.5 rounded-control border border-amber-400/50 bg-amber-400/10 px-3 py-1.5 text-[12.5px] font-medium text-amber-200 transition-colors hover:bg-amber-400/20 disabled:opacity-50"
                      >
                        <Plus size={13} />
                        Skip Test (Add as it is)
                      </button>
                      <button
                        type="button"
                        disabled={adding || selectedToolNames.length === 0}
                        onClick={() => void handleAddTools(true, true)}
                        className="inline-flex items-center gap-1.5 rounded-control border border-amber-400/50 bg-amber-400/20 px-3 py-1.5 text-[12.5px] font-semibold text-amber-100 transition-colors hover:bg-amber-400/30 disabled:opacity-50"
                      >
                        <Plus size={13} />
                        Skip Test (Refine with Orchid)
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={adding || selectedToolNames.length === 0}
                      onClick={() => void handleAddTools(true, false)}
                      className="inline-flex items-center gap-1.5 rounded-control border border-amber-400/50 bg-amber-400/15 px-3.5 py-1.5 text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/25 disabled:opacity-50"
                    >
                      {adding ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Plus size={14} />
                          {selectedToolNames.length > 1 ? 'Skip Test & Add Tools' : 'Skip Test & Add Tool'}
                        </>
                      )}
                    </button>
                  )
                )}
                {verifyResult?.readyToAdd && (
                  verifyResult?.hasSuggestion ? (
                    <>
                      <button
                        type="button"
                        disabled={adding || selectedToolNames.length === 0}
                        onClick={() => void handleAddTools(false, false)}
                        className="inline-flex items-center gap-1.5 rounded-control border border-white/20 bg-white/[0.06] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-white/[0.12] disabled:opacity-50"
                      >
                        <Plus size={14} />
                        Add Tool (Add as it is)
                      </button>
                      <button
                        type="button"
                        disabled={adding || selectedToolNames.length === 0}
                        onClick={() => void handleAddTools(false, true)}
                        className="inline-flex items-center gap-1.5 rounded-control bg-acid-400 px-3.5 py-1.5 text-[12.5px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {adding ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            Saving...
                          </>
                        ) : (
                          <>
                            <Plus size={14} />
                            Add Tool (Refine with Orchid)
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={adding || selectedToolNames.length === 0}
                      onClick={() => void handleAddTools(false, false)}
                      className="inline-flex items-center gap-1.5 rounded-control bg-acid-400 px-4 py-1.5 text-[13px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {adding ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Plus size={14} />
                          {selectedToolNames.length > 1 ? 'Add Tools' : 'Add Tool'}
                        </>
                      )}
                    </button>
                  )
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
