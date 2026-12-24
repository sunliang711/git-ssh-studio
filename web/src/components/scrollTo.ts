/** 平滑滚动到指定元素；系统开启“减弱动态效果”时直接跳转。 */
export function scrollToElement(el: HTMLElement | null, block: ScrollLogicalPosition = 'start') {
  if (!el) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block });
}
