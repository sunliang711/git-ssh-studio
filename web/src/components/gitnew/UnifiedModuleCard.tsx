import React from 'react';
import type { GitOverview } from '../../types/api';
import { getModuleDef, type GitModuleId } from '../git/catalog';
import { UnifiedAllowedSignersCard } from './UnifiedAllowedSignersCard';
import { type UnifiedCardContext } from './UnifiedFieldList';
import { UnifiedFieldsCard } from './UnifiedFieldList';
import {
  UnifiedAliasCard,
  UnifiedCredentialCard,
  UnifiedCustomEntriesCard,
  UnifiedNetworkCard,
  UnifiedSafeDirCard,
  UnifiedUrlRewriteCard,
} from './UnifiedListCards';
import { UnifiedSigningCard } from './UnifiedSigningCard';

interface UnifiedModuleCardProps {
  id: GitModuleId;
  git: GitOverview;
  ctx: UnifiedCardContext;
  onlyFields?: string[];
}

export const UnifiedModuleCard: React.FC<UnifiedModuleCardProps> = ({
  id,
  git,
  ctx,
  onlyFields,
}) => {
  const module = getModuleDef(id);
  const { drafts } = ctx;

  switch (id) {
    case 'identity':
    case 'core':
    case 'workflow':
    case 'diffmerge':
      return <UnifiedFieldsCard module={module} ctx={ctx} onlyFields={onlyFields} />;
    case 'network':
      return <UnifiedNetworkCard module={module} ctx={ctx} onlyFields={onlyFields} />;
    case 'alias':
      return <UnifiedAliasCard module={module} ctx={ctx} />;
    case 'url_rewrite':
      return <UnifiedUrlRewriteCard module={module} ctx={ctx} />;
    case 'credential':
      return <UnifiedCredentialCard module={module} git={git} ctx={ctx} />;
    case 'safe_dir':
      return <UnifiedSafeDirCard module={module} ctx={ctx} />;
    case 'custom':
      return <UnifiedCustomEntriesCard module={module} ctx={ctx} />;
    case 'signing':
      return (
        <UnifiedSigningCard
          module={module}
          git={git}
          ctx={ctx}
          signersEdited={Boolean(drafts.signers)}
        />
      );
    case 'allowed_signers':
      return <UnifiedAllowedSignersCard module={module} git={git} ctx={ctx} />;
    case 'includes':
      return null;
  }
};
