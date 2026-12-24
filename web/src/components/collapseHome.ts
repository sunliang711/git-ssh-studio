/** 把主目录开头的路径显示成 ~/… */
export const collapseHome = (path: string, home: string) =>
  path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
