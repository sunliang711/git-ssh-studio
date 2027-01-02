import React from 'react';
import { SmallButton } from '../controls';
import type { ProfileCardOptions } from './UnifiedFieldList';

interface ProfileFileButtonProps {
  value: string;
  fallbackName: string;
  profile: ProfileCardOptions;
  onSelect: (path: string) => void;
}

/** 档案里引用文件的设置：让文件跟着档案走，或去编辑已经跟着走的文件。 */
export const ProfileFileButton: React.FC<ProfileFileButtonProps> = ({ value, fallbackName, profile, onSelect }) => {
  if (value.startsWith(profile.fileDir)) {
    return (
      <SmallButton className="shrink-0 whitespace-nowrap" onClick={profile.onOpenFiles}>
        改内容
      </SmallButton>
    );
  }
  const base = value.trim().split('/').filter(Boolean).pop() || fallbackName;
  const name = base.replace(/^\.+/, '').replace(/[^A-Za-z0-9._-]+/g, '-') || 'file';
  return (
    <SmallButton
      className="shrink-0 whitespace-nowrap"
      title="改用档案里的附属文件，应用时一起装到目标机器；内容在「附属文件」里填写"
      onClick={() => onSelect(`${profile.fileDir}${name}`)}
    >
      随档案带上
    </SmallButton>
  );
};
