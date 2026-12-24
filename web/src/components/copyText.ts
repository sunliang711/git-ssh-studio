/** 复制一小段文字，并告诉用户复制了什么。 */
export async function copyText(text: string, onNotify: (tone: 'ok' | 'error', text: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    onNotify('ok', `已复制 ${text}`);
  } catch {
    onNotify('error', '浏览器不允许写入剪贴板');
  }
}
