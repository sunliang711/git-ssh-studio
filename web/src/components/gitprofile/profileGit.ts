import type {
  GitConfigEntry,
  GitConfigFileSnapshot,
  GitConfigOp,
  GitIncludeIfRule,
  GitOverview,
  GitProfileLayer,
  GitProfileSettingsPayload,
  GitProfileState,
} from '../../types/api';
import type { GitDrafts } from '../git/draftTypes';
import { savedFields } from '../git/fieldModel';
import type { PendingChanges } from '../git/pending';
import { parseSigning } from '../git/signingModel';
import { buildTargets, resolvePath, type GitTarget } from '../git/targets';
import { FILE_REF_PREFIX, findLayer } from './profileModel';

/*
 * 设置界面认识的是一组配置文件。这里把档案的两层翻译成两个虚拟文件：
 * 公共层当主配置，机器层排在它后面，优先级正好一致；保存时再翻译回各层。
 */

const HOME = '/git-profile';
const COMMON_PATH = `${HOME}/common`;
const MACHINE_PATH = `${HOME}/machine`;
const ALLOWED_SIGNERS = 'allowed_signers';

const snapshot = (path: string, entries: GitConfigEntry[], exists = true): GitConfigFileSnapshot => ({
  path,
  display_path: path,
  exists,
  entries,
});

const fileName = (path: string) => {
  const dir = resolvePath(FILE_REF_PREFIX, HOME);
  const resolved = resolvePath(path, HOME);
  return resolved.startsWith(`${dir}/`) ? resolved.slice(dir.length + 1) : null;
};

export const layerPath = (machine: string) => (machine ? MACHINE_PATH : COMMON_PATH);

/** 合并后实际生效的附属文件：机器层有同名文件时用它的。 */
const effectiveFile = (layers: GitProfileLayer[], path: string) => {
  const name = fileName(path);
  return layers
    .map((l) => l.files.find((f) => f.name === name))
    .filter(Boolean)
    .at(-1);
};

const layersOf = (state: GitProfileState, machine: string) =>
  machine ? [state.common, findLayer(state, machine)] : [state.common];

/** 把选中的档案翻译成 Git 总览。local 提供本机的公钥和 1Password 状态，只用作候选。 */
export function profileOverview(state: GitProfileState, machine: string, local: GitOverview | null): GitOverview {
  const layers = layersOf(state, machine);
  const rules: GitIncludeIfRule[] = layers.flatMap((layer) =>
    layer.entries
      .filter((e) => e.section.toLowerCase() === 'includeif' && e.key.toLowerCase() === 'path' && e.subsection)
      .map((e) => {
        const path = resolvePath(e.value, HOME);
        const file = effectiveFile(layers, e.value);
        return {
          condition: e.subsection!,
          raw_path: e.value,
          path,
          source_file: layerPath(layer.machine),
          exists: Boolean(file),
          identity: { name: '', email: '', signing_key: '' },
          config: snapshot(path, file?.entries ?? [], Boolean(file)),
        };
      }),
  );
  const fields = Object.assign({}, ...layers.map((l) => savedFields(l.entries))) as Record<string, string>;
  const signersPath = layers.map((l) => parseSigning(l.entries).allowedFile).filter(Boolean).at(-1);

  return {
    global_user: {
      name: fields['user.name'] ?? '',
      email: fields['user.email'] ?? '',
      signing_key: fields['user.signingkey'] ?? '',
    },
    core_settings: { editor: '', pull_rebase: '', push_default: '', excludes_file: '' },
    signing: {
      mode: 'disabled',
      commit_gpg_sign: false,
      tag_gpg_sign: false,
      gpg_format: '',
      ssh_program: '',
      one_password_bin_ready: false,
      one_password_sock_ready: local?.signing.one_password_sock_ready ?? true,
      local_key_ready: false,
      signing_key: parseSigning(state.common.entries).signingKey,
      allowed_signers_file: `${FILE_REF_PREFIX}${ALLOWED_SIGNERS}`,
    },
    global_config: snapshot(COMMON_PATH, state.common.entries),
    include_rules: machine
      ? [
          {
            raw_path: MACHINE_PATH,
            path: MACHINE_PATH,
            exists: true,
            after_main: true,
            config: snapshot(MACHINE_PATH, findLayer(state, machine).entries),
          },
        ]
      : [],
    include_if_rules: rules,
    allowed_signers: (signersPath && effectiveFile(layers, signersPath)?.signers) || [],
    credential_helpers: [],
    local_pub_keys: local?.local_pub_keys ?? [],
    one_password_keys: local?.one_password_keys ?? [],
  };
}

export const profileTargets = (git: GitOverview, drafts: GitDrafts, machine: string): GitTarget[] =>
  buildTargets(git, drafts).map((t) => {
    if (t.path === COMMON_PATH) return { ...t, layerLabel: '公共层', displayPath: '所有机器都会用到' };
    if (t.path === MACHINE_PATH) return { ...t, title: machine, layerLabel: machine, displayPath: '只用于这台机器' };
    const file = fileName(t.path);
    if (file) return { ...t, displayPath: `${FILE_REF_PREFIX}${file}` };
    return t;
  });

/** 把待保存的改动翻译成对各层和附属文件的修改。 */
export function toSettingsPayload(
  state: GitProfileState,
  machine: string,
  payload: PendingChanges['payload'],
): Omit<GitProfileSettingsPayload, 'dry_run'> {
  const layers: GitProfileSettingsPayload['layers'] = layersOf(state, machine).map((l) => ({
    machine: l.machine,
    revision: l.revision,
    ops: [],
  }));
  const files: GitProfileSettingsPayload['files'] = [];

  const fileEdit = (path: string) => {
    const name = fileName(path);
    if (!name) throw new Error(`${path.replace(`${HOME}/`, '~/')} 不在档案里，请先把规则改为使用档案里的身份文件`);
    let edit = files.find((f) => f.name === name);
    if (!edit) files.push((edit = { name }));
    return edit;
  };
  const target = (path = COMMON_PATH): { ops?: GitConfigOp[]; signing?: (typeof layers)[0]['signing'] } => {
    if (path === COMMON_PATH) return layers[0];
    return path === MACHINE_PATH ? layers[1] : fileEdit(path);
  };
  const addOps = (path: string | undefined, ops: GitConfigOp[]) => {
    const edit = target(path);
    edit.ops = [...(edit.ops ?? []), ...ops];
  };
  const ruleOp = (condition: string, value?: string): GitConfigOp => ({
    action: value === undefined ? 'delete' : 'set',
    section: 'includeIf',
    subsection: condition,
    key: 'path',
    value,
  });

  for (const r of payload.delete_include_if_rules ?? []) addOps(r.source_file, [ruleOp(r.condition)]);
  const moved = (payload.include_ifs ?? []).filter(
    (r) =>
      r.original_condition &&
      (r.original_condition !== r.condition || r.original_source_file !== r.source_file),
  );
  for (const r of moved) addOps(r.original_source_file, [ruleOp(r.original_condition!)]);
  for (const r of payload.include_ifs ?? []) addOps(r.source_file, [ruleOp(r.condition, r.raw_path)]);

  for (const c of payload.configs) addOps(c.target_file, c.ops);
  for (const s of payload.signing) target(s.target_file).signing = s;

  if (payload.allowed_signers) {
    const pointer = payload.allowed_signers.file_path ?? '';
    const name = fileName(pointer || '/') ?? ALLOWED_SIGNERS;
    if (fileName(pointer || '/') === null) {
      const op = { section: 'gpg', subsection: 'ssh', key: 'allowedSignersFile' };
      layers.at(-1)!.ops.push({ action: 'set', ...op, value: `${FILE_REF_PREFIX}${name}` });
    }
    files.push({ name, signers: payload.allowed_signers.entries });
  }
  return { layers, files };
}
