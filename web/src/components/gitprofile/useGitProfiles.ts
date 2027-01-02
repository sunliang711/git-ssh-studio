import { useCallback, useState } from 'react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileState } from '../../types/api';
import { useGitDrafts, type GitDraftsController } from '../git/useGitDrafts';
import { useSessionState } from '../useSessionState';
import { findLayer } from './profileModel';

export interface GitProfilesController {
  state: GitProfileState | null;
  setState: (state: GitProfileState) => void;
  loadError: string;
  reload: () => Promise<void>;
  /** 选中的机器；空为公共层。 */
  machine: string;
  /** 换一台机器；有未保存的改动时先确认，返回是否换成功。 */
  select: (machine: string) => boolean;
  drafts: GitDraftsController;
  dirty: boolean;
}

/** 档案内容、选中的机器和未保存的改动。放在 App 里，切换页面不会丢。 */
export function useGitProfiles(): GitProfilesController {
  const [state, setState] = useState<GitProfileState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useSessionState<string>('git_profiles.selected', '', { persist: true });
  const drafts = useGitDrafts(state);
  const machine = state ? findLayer(state, selected).machine : selected;
  const dirty = Object.keys(drafts.drafts.files).length > 0 || Object.keys(drafts.drafts).length > 1;

  const reload = useCallback(async () => {
    try {
      setState(await gitProfileApi.getState());
      setLoadError('');
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  const select = (next: string) => {
    if (next === machine) return true;
    if (dirty && !window.confirm('还有未保存的改动，切换后会丢掉。确定切换吗？')) return false;
    drafts.discard();
    setSelected(next);
    return true;
  };

  return { state, setState, loadError, reload, machine, select, drafts, dirty };
}
