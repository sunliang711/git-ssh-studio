import React from 'react';
import type { GitOverview } from '../../types/api';
import { AliasCard } from './AliasCard';
import { AllowedSignersCard } from './AllowedSignersCard';
import type { FileCardProps } from './cardTypes';
import { getModuleDef, type GitModuleId } from './catalog';
import { SmallButton } from '../controls';
import { CredentialCard } from './CredentialCard';
import { CustomEntriesCard } from './CustomEntriesCard';
import { savedFields } from './fieldModel';
import { FieldsCard } from './FieldsCard';
import { includeModel, safeDirModel } from './listModels';
import type { MoveContext } from './moveOps';
import { MoveTargetMenu } from './MoveTargetMenu';
import { NetworkCard } from './NetworkCard';
import { PathListCard } from './PathListCard';
import type { PendingChange } from './pending';
import { SigningCard } from './SigningCard';
import type { GitTarget } from './targets';
import { UrlRewriteCard } from './UrlRewriteCard';
import type { GitDraftsController } from './useGitDrafts';

interface ModuleCardProps {
  id: Exclude<GitModuleId, 'identity'> | 'identity';
  git: GitOverview;
  target: GitTarget;
  changes: PendingChange[];
  controller: GitDraftsController;
  onlyFields?: string[];
  moveCtx?: MoveContext;
}

/** 按模块选择对应的设置卡片，并接上当前文件的草稿。 */
export const ModuleCard: React.FC<ModuleCardProps> = ({
  id,
  git,
  target,
  changes,
  controller,
  onlyFields,
  moveCtx,
}) => {
  const { drafts, updateFile, updateShared } = controller;
  const module = getModuleDef(id);
  const pending = changes.find((c) => c.module === id && c.targetPath === target.path);
  const props: FileCardProps = {
    module,
    git,
    target,
    pending,
    draft: drafts.files[target.path] || {},
    globalFields: savedFields(git.global_config.entries),
    onChange: (patch) => updateFile(target.path, patch),
    moveCtx,
  };

  switch (id) {
    case 'identity':
    case 'core':
    case 'workflow':
    case 'diffmerge':
      return <FieldsCard {...props} onlyFields={onlyFields} />;
    case 'network':
      return <NetworkCard {...props} onlyFields={onlyFields} />;
    case 'alias':
      return <AliasCard {...props} />;
    case 'url_rewrite':
      return <UrlRewriteCard {...props} />;
    case 'credential':
      return <CredentialCard {...props} />;
    case 'custom':
      return <CustomEntriesCard {...props} />;
    case 'signing':
      return <SigningCard {...props} signersEdited={Boolean(drafts.signers)} />;
    case 'allowed_signers':
      return (
        <AllowedSignersCard
          module={module}
          git={git}
          pending={pending}
          draft={drafts.signers}
          onChange={(signers) => updateShared({ signers })}
        />
      );
    case 'safe_dir':
      return (
        <PathListCard
          module={module}
          pending={pending}
          draft={props.draft.safeDirs}
          parseSaved={() => safeDirModel.parse(target.entries)}
          source={target.entries}
          addLabel="新增目录"
          emptyHint="没有额外信任的目录"
          placeholder="/path/to/repo"
          extraActions={(add, rows) =>
            !rows.some((r) => r.path === '*') && (
              <SmallButton title="只建议在自己一个人用的电脑上这样做" onClick={() => add('*')}>
                信任所有目录
              </SmallButton>
            )
          }
          onChange={(safeDirs) => updateFile(target.path, { safeDirs })}
          renderRowAction={
            moveCtx
              ? (row) =>
                  row.path.trim() ? (
                    <MoveTargetMenu
                      ariaLabel={`移动信任目录 ${row.path}`}
                      destinations={moveCtx.destinations(target.path)}
                      onMove={(destPath) =>
                        moveCtx.moveListRow(
                          'safeDirs',
                          safeDirModel,
                          target,
                          row,
                          destPath,
                          (a, b) => a.path.trim() === b.path.trim(),
                        )
                      }
                    />
                  ) : null
              : undefined
          }
        />
      );
    case 'includes':
      return (
        <PathListCard
          module={module}
          pending={pending}
          draft={drafts.includes}
          parseSaved={() => includeModel.parse(git.global_config.entries)}
          source={git.global_config.entries}
          addLabel="新增文件"
          emptyHint="没有公共配置文件"
          placeholder="~/.gitconfig-common"
          onChange={(includes) => updateShared({ includes })}
        />
      );
  }
};
