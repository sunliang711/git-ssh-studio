import React from 'react';
import type { HostEntry } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { hostOptions } from '../ssh/hostModel';
import { PillTabs } from '../ui/primitives';

export interface TargetChoice {
  kind: 'local' | 'ssh';
  host: string;
}

/** 选好的别名，空字符串表示本机；选了 SSH 主机但还没填时为 null。 */
export const chosenAlias = (choice: TargetChoice) => (choice.kind === 'local' ? '' : choice.host.trim() || null);

interface TargetPickerProps {
  value: TargetChoice;
  sshHosts: HostEntry[];
  onChange: (value: TargetChoice) => void;
}

/** 选一台机器档案对应哪台电脑。 */
export const TargetPicker: React.FC<TargetPickerProps> = ({ value, sshHosts, onChange }) => (
  <div className="flex flex-wrap items-center gap-2">
    <PillTabs
      ariaLabel="对应哪台电脑"
      value={value.kind}
      onChange={(kind) => onChange({ ...value, kind })}
      options={[
        { id: 'local', label: '本机' },
        { id: 'ssh', label: 'SSH 主机' },
      ]}
    />
    {value.kind === 'ssh' && (
      <div className="w-56 max-w-full">
        <ComboInput
          ariaLabel="SSH 主机"
          value={value.host}
          onChange={(host) => onChange({ ...value, host })}
          options={hostOptions(sshHosts)}
          placeholder="选择或输入 SSH 别名"
          showAllOnExactMatch
        />
      </div>
    )}
  </div>
);
