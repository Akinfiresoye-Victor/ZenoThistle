import React, { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  Check,
  Copy,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';
import type { MermaidDiagramType, SavedDiagram } from '../../types/studyTools';
import { StudyMaterialBar } from './StudyMaterialBar';

interface MermaidToolProps {
  activeModel: string;
  apiKey: string;
}

const DIAGRAM_TYPES: { id: MermaidDiagramType; label: string }[] = [
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'mindmap', label: 'Mind Map' },
  { id: 'sequenceDiagram', label: 'Sequence Diagram' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'classDiagram', label: 'Class Diagram' },
  { id: 'stateDiagram', label: 'State Diagram' },
  { id: 'erDiagram', label: 'ER Diagram' },
];

const DEFAULT_CODE = `flowchart TD
    A["Study Material"] --> B["Key Concepts"]
    B --> C["Practice Test"]
    C --> D["Mastery"]`;

export const MermaidTool: React.FC<MermaidToolProps> = ({ activeModel, apiKey }) => {
  const { activeTool, openTool, studyMaterial, focusSession } = useStudyTools();
  const [diagramType, setDiagramType] = useState<MermaidDiagramType>('flowchart');
  const [title, setTitle] = useState('Study Diagram');
  const [code, setCode] = useState(DEFAULT_CODE);
  const [svgOutput, setSvgOutput] = useState('');
  const [renderError, setRenderError] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [savedDiagrams, setSavedDiagrams] = useState<SavedDiagram[]>([]);
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const panDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const renderCounterRef = useRef(0);

  const isOpen = activeTool === 'mermaid';

  useEffect(() => {
    if (!isOpen) return;
    api.studyTools.getDiagrams().then(setSavedDiagrams).catch(() => {});
  }, [isOpen]);

  const renderMermaid = async (source: string): Promise<{ ok: boolean; error?: string }> => {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    mermaid.initialize({
      startOnLoad: false,
      theme: isLight ? 'default' : 'dark',
      securityLevel: 'loose',
    });
    const id = `zeno-mmd-${++renderCounterRef.current}`;
    try {
      await mermaid.parse(source);
      const { svg } = await mermaid.render(id, source);
      setSvgOutput(svg);
      setRenderError('');
      return { ok: true };
    } catch (err: any) {
      const msg = err?.message || 'Invalid Mermaid syntax.';
      setRenderError(msg);
      return { ok: false, error: msg };
    }
  };

  // Debounced live preview
  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => {
      void renderMermaid(code);
    }, 300);
    return () => window.clearTimeout(t);
  }, [code, isOpen]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    const material = studyMaterial?.content || '';
    const promptText = customPrompt.trim();
    if (!material.trim() && !promptText) {
      setRenderError('Choose a file, paste notes, or enter a custom prompt to generate a diagram.');
      return;
    }
    setIsGenerating(true);
    setRenderError('');
    try {
      const res = await api.studyTools.generateMermaid({
        material,
        customPrompt: promptText,
        diagramType,
        model: activeModel,
        customApiKey: apiKey,
      });
      setCode(res.code);
      const check = await renderMermaid(res.code);
      // Auto-retry once if AI produced invalid syntax
      if (!check.ok && check.error) {
        const fixed = await api.studyTools.fixMermaid({
          code: res.code,
          errorMessage: check.error,
          model: activeModel,
          customApiKey: apiKey,
        });
        setCode(fixed.code);
        await renderMermaid(fixed.code);
      }
    } catch (err: any) {
      setRenderError(err?.message || 'Failed to generate diagram.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleExportSvg = () => {
    if (!svgOutput) return;
    const blob = new Blob([svgOutput], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/\s+/g, '_').toLowerCase() || 'diagram'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    if (!svgOutput) return;
    const img = new Image();
    const svgBlob = new Blob([svgOutput], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = 2;
      canvas.width = (img.width || 800) * scale;
      canvas.height = (img.height || 600) * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${title.replace(/\s+/g, '_').toLowerCase() || 'diagram'}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-3 sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mermaid Diagram Tool"
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-6xl h-[88vh] rounded-[14px] border flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Diagram title"
              style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
              className="px-2.5 py-1 rounded-[6px] border text-xs font-semibold w-40"
            />
            <select
              value={diagramType}
              onChange={(e) => setDiagramType(e.target.value as MermaidDiagramType)}
              aria-label="Diagram type"
              style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
              className="px-2.5 py-1 rounded-[6px] border text-xs"
            >
              {DIAGRAM_TYPES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={isGenerating || focusSession.active}
              onClick={handleGenerate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-ember-500 hover:bg-ember-600 text-white text-xs font-semibold disabled:opacity-45"
            >
              {isGenerating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              Generate Diagram
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs"
            >
              {copied ? <Check size={12} className="text-acid-400" /> : <Copy size={12} />}
              Copy
            </button>
            <button
              type="button"
              onClick={handleExportSvg}
              disabled={!svgOutput}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs disabled:opacity-40"
            >
              <Download size={12} /> SVG
            </button>
            <button
              type="button"
              onClick={handleExportPng}
              disabled={!svgOutput}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs disabled:opacity-40"
            >
              <Download size={12} /> PNG
            </button>
            <button
              type="button"
              onClick={async () => {
                const saved = await api.studyTools.saveDiagram({ title, type: diagramType, code });
                setSavedDiagrams((prev) => [saved, ...prev]);
              }}
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-[6px] border text-xs"
            >
              <Save size={12} /> Save
            </button>
            <button type="button" onClick={() => openTool(null)} aria-label="Close Mermaid Tool" className="p-1.5 rounded hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
        </div>

        <StudyMaterialBar />

        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="border-b px-4 py-2 flex items-center gap-2"
        >
          <input
            type="text"
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGenerating && !focusSession.active) void handleGenerate();
            }}
            placeholder="Custom prompt (e.g. 'Diagram how the agent architecture connects in chapter 1')..."
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
            className="flex-1 rounded-[6px] border px-2.5 py-1.5 text-xs outline-none"
          />
        </div>

        {/* Body */}
        <div className={`flex-1 min-h-0 grid ${isFullscreen ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
          {/* Code Editor */}
          {!isFullscreen && (
          <div className="flex flex-col border-b md:border-b-0 md:border-r min-h-0" style={{ borderColor: 'var(--line)' }}>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Mermaid code editor"
              style={{ background: 'var(--bg)', color: 'var(--text)' }}
              className="flex-1 p-4 font-mono text-xs resize-none outline-none leading-relaxed"
            />
            {savedDiagrams.length > 0 && (
              <div
                style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
                className="p-2.5 border-t flex items-center gap-1.5 overflow-x-auto text-xs"
              >
                <span className="text-[11px] text-[var(--text-3)] shrink-0">Saved:</span>
                {savedDiagrams.map((d) => (
                  <div
                    key={d.id}
                    style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTitle(d.title);
                        setDiagramType(d.type);
                        setCode(d.code);
                      }}
                      className="hover:text-ember-400"
                    >
                      {d.title}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${d.title}`}
                      onClick={async () => {
                        await api.studyTools.deleteDiagram(d.id);
                        setSavedDiagrams((prev) => prev.filter((item) => item.id !== d.id));
                      }}
                      className="text-[var(--text-3)] hover:text-flare-400"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          )}

          {/* Live Preview */}
          <div className={`relative flex-1 min-h-0 overflow-hidden bg-[var(--surface-1)] ${isFullscreen ? 'fixed inset-0 z-50' : ''}`}>
            <div className="absolute top-3 right-3 z-10 flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="p-1.5 rounded-[6px] border"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.2, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="p-1.5 rounded-[6px] border"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                aria-label="Reset zoom and pan"
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="p-1.5 rounded-[6px] border"
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreen((f) => !f)}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
                title={isFullscreen ? 'Exit fullscreen' : 'Immersive fullscreen'}
                style={{ borderColor: 'var(--line)', background: 'var(--bg)' }}
                className="p-1.5 rounded-[6px] border"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>

            {renderError && (
              <div className="m-4 p-3 rounded-[6px] bg-flare-500/15 border border-flare-500/40 text-xs text-flare-300 font-mono">
                {renderError}
              </div>
            )}

            <div
              onWheel={(e) => {
                e.preventDefault();
                if (e.ctrlKey || e.metaKey) {
                  const delta = -e.deltaY * 0.005;
                  setZoom((z) => Math.min(5, Math.max(0.2, Number((z + delta).toFixed(2)))));
                } else {
                  setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
                }
              }}
              onPointerDown={(e) => {
                panDragRef.current = { sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
              }}
              onPointerMove={(e) => {
                if (!panDragRef.current) return;
                setPan({
                  x: panDragRef.current.ox + (e.clientX - panDragRef.current.sx),
                  y: panDragRef.current.oy + (e.clientY - panDragRef.current.sy),
                });
              }}
              onPointerUp={() => {
                panDragRef.current = null;
              }}
              className="w-full h-full flex items-center justify-center cursor-grab active:cursor-grabbing overflow-hidden p-4"
            >
              {svgOutput && (
                <div
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'center' }}
                  dangerouslySetInnerHTML={{ __html: svgOutput }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
