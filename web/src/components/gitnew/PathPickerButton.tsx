import React, { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { api } from '../../api/client';
import { DirBrowserModal } from './AddConfigFileModal';

interface PathPickerButtonProps {
  mode: 'file' | 'dir';
  value: string;
  fallbackPath?: string;
  defaultFilename?: string;
  prompt?: string;
  ariaLabel?: string;
  onSelect: (displayPath: string) => void;
}

/** 为引用型配置项提供统一的「浏览文件 / 选择目录」按钮。 */
export const PathPickerButton: React.FC<PathPickerButtonProps> = ({
  mode,
  value,
  fallbackPath,
  defaultFilename = 'config',
  prompt,
  ariaLabel,
  onSelect,
}) => {
  const [browsing, setBrowsing] = useState(false);

  const seed = value.trim() || fallbackPath?.trim() || '~';
  const startDir =
    mode === 'dir'
      ? seed === '*'
        ? '~'
        : seed
      : seed.includes('/')
        ? seed.slice(0, seed.lastIndexOf('/')) || '~'
        : '~';

  const fileName =
    (value.trim() && value.trim().split('/').filter(Boolean).pop()) || defaultFilename;

  const openPicker = async () => {
    if (mode === 'dir') {
      try {
        const res = await api.pickDir(startDir, prompt || '选择目录');
        if (res.supported) {
          if (!res.canceled && res.path) {
            onSelect(res.display_path || res.path);
          }
          return;
        }
      } catch {
        // fallback to built-in browser
      }
    }
    setBrowsing(true);
  };

  const title = mode === 'dir' ? '选择目录' : '浏览或选择文件';

  return (
    <>
      <button
        type="button"
        aria-label={ariaLabel || title}
        title={title}
        onClick={() => void openPicker()}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-input)] text-[var(--gs-text-2)] transition hover:border-slate-600 hover:text-[var(--gs-text)]"
      >
        <FolderOpen className="h-3.5 w-3.5" />
      </button>

      {browsing && (
        <DirBrowserModal
          initialDir={startDir}
          includeFiles={mode === 'file'}
          fileRole="any"
          onClose={() => setBrowsing(false)}
          onSelectFile={
            mode === 'file'
              ? (fileDisplayPath) => {
                  onSelect(fileDisplayPath);
                  setBrowsing(false);
                }
              : undefined
          }
          onSelect={(dirDisplayPath) => {
            if (mode === 'dir') {
              onSelect(dirDisplayPath);
            } else {
              onSelect(`${dirDisplayPath.replace(/\/$/, '')}/${fileName}`);
            }
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
};
