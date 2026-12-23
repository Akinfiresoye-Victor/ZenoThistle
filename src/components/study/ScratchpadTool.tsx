import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, NotebookPen, Sparkles, X } from 'lucide-react';
import { useStudyTools } from '../../context/StudyToolsContext';
import { api } from '../../services/api';

interface ScratchpadToolProps {
  workspaceDir?: string;
}

function toScratchFilePath(workspaceDir: string, sourceKey: string): string {
  const cleanDir = (workspaceDir || '~/Documents/ZenoWorkspace').replace(/[\\/]+$/, '');
  const sep = cleanDir.includes('\\') ? '\\' : '/';
  const rawName = sourceKey === 'default' ? 'scratchpad' : sourceKey.split(/[\\/]/).pop() || 'scratchpad';
  const safeBase = rawName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'scratchpad';
  return `${cleanDir}${sep}scratchfiles${sep}${safeBase}.md`;
}

export const ScratchpadTool: React.FC<ScratchpadToolProps> = ({ workspaceDir }) => {
  const { activeTool, openTool, studyMaterial, focusSession } = useStudyTools();
  const sourceKey = studyMaterial?.path || studyMaterial?.name || 'default';
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [savedState, setSavedState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [namingAi, setNamingAi] = useState(false);
  const loadedKeyRef = useRef<string>('');
  const autoNamedKeyRef = useRef<string>('');

  const isOpen = activeTool === 'scratchpad';

  useEffect(() => {
    if (!isOpen) return;
    loadedKeyRef.current = sourceKey;
    api.studyTools
      .getScratchpad(sourceKey)
      .then((note) => {
        if (loadedKeyRef.current === sourceKey) {
          setTitle(note.title || '');
          setContent(note.content || '');
          setSavedState('idle');
        }
      })
      .catch(() => {});
  }, [isOpen, sourceKey]);

  const handleAiName = async () => {
    if (!content.trim() || namingAi || focusSession.active) return;
    setNamingAi(true);
    try {
      const res = await api.studyTools.suggestScratchpadTitle(content);
      if (res?.title?.trim()) {
        setTitle(res.title.trim());
      }
    } catch {
      // User can still name the note manually
    } finally {
      setNamingAi(false);
    }
  };

  useEffect(() => {
    if (!isOpen || loadedKeyRef.current !== sourceKey) return;
    setSavedState('saving');
    const t = window.setTimeout(() => {
      const effectiveKey = title.trim() || sourceKey;
      const targetFile = workspaceDir ? toScratchFilePath(workspaceDir, effectiveKey) : null;
      Promise.all([
        api.studyTools.saveScratchpad(sourceKey, content, title).catch(() => null),
        targetFile ? api.files.saveFile(targetFile, content).catch(() => null) : Promise.resolve(null),
      ])
        .then(() => {
          setSavedState('saved');
          if (
            !title.trim() &&
            !focusSession.active &&
            content.trim().length >= 25 &&
            autoNamedKeyRef.current !== sourceKey
          ) {
            autoNamedKeyRef.current = sourceKey;
            void api.studyTools
              .suggestScratchpadTitle(content)
              .then((res) => {
                if (res?.title?.trim()) {
                  setTitle((curr) => (curr.trim() ? curr : res.title.trim()));
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => setSavedState('idle'));
    }, 500);
    return () => window.clearTimeout(t);
  }, [content, title, isOpen, sourceKey, workspaceDir, focusSession.active]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Study Scratchpad"
        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
        className="w-full max-w-2xl h-[75vh] rounded-[14px] border flex flex-col overflow-hidden shadow-2xl"
      >
        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="flex items-center justify-between px-4 py-3 border-b"
        >
          <div className="flex items-center gap-2">
            <NotebookPen size={16} className="text-ember-500" />
            <div>
              <h2 className="text-sm font-semibold">Scratchpad / Quick Notes</h2>
              <p className="text-[10px] text-[var(--text-3)]">
                Session: {studyMaterial?.name || 'General'} · Always available in Focus Mode
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-[var(--text-3)] flex items-center gap-1">
              {savedState === 'saved' && (
                <>
                  <Check size={12} className="text-acid-400" /> Saved
                </>
              )}
              {savedState === 'saving' && 'Saving...'}
            </span>
            <button type="button" onClick={() => openTool(null)} aria-label="Close Scratchpad" className="p-1.5 rounded hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          style={{ borderColor: 'var(--line)', background: 'var(--surface-1)' }}
          className="px-4 py-2 border-b flex items-center gap-2"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title (AI will suggest one, or type your own)..."
            aria-label="Note title"
            style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--text)' }}
            className="flex-1 rounded-[6px] border px-2.5 py-1 text-xs outline-none"
          />
          <button
            type="button"
            disabled={!content.trim() || namingAi || focusSession.active}
            onClick={() => void handleAiName()}
            title="Let AI name this note"
            style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
            className="inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 text-[11px] font-medium disabled:opacity-45"
          >
            {namingAi ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
            AI Name
          </button>
        </div>

        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Jot down formulas, rough ideas, or key points while studying..."
          aria-label="Scratchpad notes"
          style={{ background: 'var(--bg)', color: 'var(--text)' }}
          className="flex-1 p-4 text-sm leading-relaxed resize-none outline-none font-sans"
        />
      </div>
    </div>
  );
};
