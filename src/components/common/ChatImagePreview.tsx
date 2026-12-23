import React, { useEffect, useState } from 'react';
import { ExternalLink, Maximize2, X } from 'lucide-react';
import { api } from '../../services/api';

interface CachedImage {
  dataUrl: string;
  name: string;
  path: string;
}

const imagePreviewCache = new Map<string, CachedImage | null>();
const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

/**
 * Extract local image file paths referenced in an assistant message:
 * 1. Markdown image tags: ![alt](local_path)
 * 2. Backticked or quoted or standalone paths ending in an image extension.
 */
export function extractLocalImagePaths(markdown: string): string[] {
  if (!markdown) return [];
  const found = new Set<string>();

  const addCandidate = (raw: string) => {
    const cleaned = raw
      .trim()
      .replace(/^["'`(<[]+|[>"'`)\],.;:!?]+$/g, '')
      .replace(/^file:\/\//i, '');
    if (!cleaned) return;
    if (/^(?:https?:|data:|blob:)/i.test(cleaned)) return;
    if (!IMAGE_EXTENSIONS.test(cleaned)) return;
    // Require either a path separator or a plausible filename (avoid bare ".png")
    if (cleaned.length < 5) return;
    found.add(cleaned);
  };

  // 1. Markdown images ![alt](target)
  const mdImgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdImgRe.exec(markdown)) !== null) {
    const target = match[1].split(/\s+"[^"]*"\s*$/)[0];
    addCandidate(target);
  }

  // 2. Inline code `path/to/image.png`
  const codeRe = /`([^`\n]+)`/g;
  while ((match = codeRe.exec(markdown)) !== null) {
    addCandidate(match[1]);
  }

  // 3. Windows / Unix / relative paths in prose
  const pathRe = /(?:[A-Za-z]:[\\/][^\s"'`<>()[\]]+|~[\\/][^\s"'`<>()[\]]+|(?:[\w.-]+[\\/])+[\w.-]+)\.(?:png|jpe?g|gif|webp|bmp|svg)/gi;
  while ((match = pathRe.exec(markdown)) !== null) {
    addCandidate(match[0]);
  }

  return Array.from(found).slice(0, 6);
}

interface ChatImagePreviewProps {
  paths: string[];
}

export const ChatImagePreview: React.FC<ChatImagePreviewProps> = ({ paths }) => {
  const [loaded, setLoaded] = useState<CachedImage[]>([]);
  const [lightbox, setLightbox] = useState<CachedImage | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      const results: CachedImage[] = [];
      for (const filePath of paths) {
        if (imagePreviewCache.has(filePath)) {
          const cached = imagePreviewCache.get(filePath);
          if (cached) results.push(cached);
          continue;
        }
        try {
          const res = await api.files.readFileBase64(filePath);
          if (res && res.ok !== false && res.base64) {
            const mime = res.mime_type || 'image/png';
            const dataUrl = res.base64.startsWith('data:') ? res.base64 : `data:${mime};base64,${res.base64}`;
            const entry: CachedImage = {
              dataUrl,
              name: res.name || filePath.split(/[/\\]/).pop() || 'image',
              path: res.path || filePath,
            };
            imagePreviewCache.set(filePath, entry);
            results.push(entry);
          } else {
            imagePreviewCache.set(filePath, null);
          }
        } catch {
          imagePreviewCache.set(filePath, null);
        }
      }
      if (!cancelled) setLoaded(results);
    };
    if (paths.length > 0) void loadAll();
    else setLoaded([]);
    return () => {
      cancelled = true;
    };
  }, [paths.join('|')]);

  if (loaded.length === 0) return null;

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2.5">
        {loaded.map((img) => (
          <div
            key={img.path}
            className="group relative overflow-hidden rounded-xl border border-white/15 bg-black/40"
          >
            <button
              type="button"
              onClick={() => setLightbox(img)}
              title={`Preview ${img.name}`}
              className="block cursor-zoom-in overflow-hidden focus:outline-none"
            >
              <img
                src={img.dataUrl}
                alt={img.name}
                className="max-h-56 max-w-[320px] object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              />
            </button>
            <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-white/70">
              <span className="max-w-[190px] truncate" title={img.path}>
                {img.name}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLightbox(img)}
                  title="Expand preview"
                  className="rounded p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Maximize2 size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => api.files.revealInExplorer(img.path).catch(() => {})}
                  title="Show in Explorer"
                  className="rounded p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <ExternalLink size={11} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          <div
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-white/20 bg-black/95 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5 text-xs text-white/80">
              <span className="truncate font-medium" title={lightbox.path}>
                {lightbox.path}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => api.files.revealInExplorer(lightbox.path).catch(() => {})}
                  className="flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <ExternalLink size={12} />
                  <span>Explorer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
                  aria-label="Close image preview"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center overflow-auto p-4">
              <img
                src={lightbox.dataUrl}
                alt={lightbox.name}
                className="max-h-[78vh] max-w-[85vw] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
