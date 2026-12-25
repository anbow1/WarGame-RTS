// The Windows program (desktop/): what the game may ask of its window. In a browser there is none
// of it, and the buttons that need it (class .desktop-only) stay hidden.

export interface DesktopApi {
  quit(): void;
  toggleFullscreen(): void;
}

export function desktopApi(host: object = globalThis): DesktopApi | null {
  const api = (host as { kurtynaDesktop?: Partial<DesktopApi> }).kurtynaDesktop;
  return typeof api?.quit === 'function' && typeof api.toggleFullscreen === 'function' ? (api as DesktopApi) : null;
}

/** Shows the program's own buttons and joins them to the window. */
export function bindDesktopButtons(root: ParentNode, api: DesktopApi | null = desktopApi()): void {
  if (!api) return;
  for (const el of root.querySelectorAll<HTMLElement>('.desktop-only')) el.classList.remove('desktop-only');
  for (const el of root.querySelectorAll<HTMLElement>('[data-desktop]')) {
    el.onclick = () => (el.dataset.desktop === 'quit' ? api.quit() : api.toggleFullscreen());
  }
}
