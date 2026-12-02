export function isDesktop() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
export function desktopServer(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || url.pathname !== '/') {
    throw new Error('请输入工作区网站的 HTTPS 地址，如 https://mc.example.com。');
  }
  return url.origin;
}
export function invitationUrl(token: string, base: string) {
  const url = isDesktop() ? new URL('/', base) : new URL(window.location.pathname, window.location.origin);
  url.hash = new URLSearchParams({invite:token}).toString();
  return url.href;
}
