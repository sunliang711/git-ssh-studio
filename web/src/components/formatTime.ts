const pad = (n: number) => String(n).padStart(2, '0');

/** “今天 15:37”“昨天 09:12”“12-11 10:00”；不是今年的带上年份。 */
export function formatTime(value: string): string {
  // Safari 不认识没有冒号的时区，例如 +0800。
  const date = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (Number.isNaN(date.getTime())) return value;
  const now = new Date();
  const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).toDateString();
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === daysAgo(0)) return `今天 ${time}`;
  if (date.toDateString() === daysAgo(1)) return `昨天 ${time}`;
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}-`}${day} ${time}`;
}
