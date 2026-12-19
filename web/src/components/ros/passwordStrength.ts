export interface PasswordStrengthResult {
  level: 'empty' | 'weak' | 'medium' | 'strong';
  label: string;
  score: number; // 0-3
  issues: string[];
}

const COMMON_WEAK = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'admin123',
  'qwerty123',
  'abc12345',
  'iloveyou',
  'mikrotik',
  'routeros',
]);

/** Evaluates admin password strength (min 8 chars). Used for non-blocking warnings only. */
export function evaluatePasswordStrength(adminUser: string, pwd: string): PasswordStrengthResult {
  if (!pwd) {
    return { level: 'empty', label: '', score: 0, issues: [] };
  }
  const issues: string[] = [];
  const lower = pwd.toLowerCase();
  const len = Array.from(pwd).length;
  if (len < 8) {
    issues.push('长度少于 8 位');
  }
  if (COMMON_WEAK.has(lower)) {
    issues.push('命中常见弱口令');
  }
  const u = (adminUser || '').trim().toLowerCase();
  if (u && lower.includes(u)) {
    issues.push('包含管理员用户名');
  }

  let classes = 0;
  if (/[a-z]/.test(pwd)) classes++;
  if (/[A-Z]/.test(pwd)) classes++;
  if (/[0-9]/.test(pwd)) classes++;
  if (/[^a-zA-Z0-9]/.test(pwd)) classes++;

  if (classes < 2) {
    issues.push('字符种类单一（建议混合大小写、数字或符号）');
  }

  if (len < 8 || COMMON_WEAK.has(lower) || (u && lower.includes(u)) || classes < 2) {
    return { level: 'weak', label: '偏弱', score: 1, issues };
  }
  if (len >= 12 && classes >= 3) {
    return { level: 'strong', label: '强', score: 3, issues: [] };
  }
  return {
    level: 'medium',
    label: '中等',
    score: 2,
    issues: len < 12 ? ['建议 12 位以上且包含大小写、数字和符号'] : [],
  };
}

/** Generates a local random password safe for RouterOS scripts using Web Crypto API. */
export function generateStrongPassword(length = 16): string {
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#%^*_-+=.';
  const all = lower + upper + digits + symbols;

  const pick = (charset: string) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return charset[arr[0] % charset.length];
  };

  const chars = [pick(lower), pick(upper), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
