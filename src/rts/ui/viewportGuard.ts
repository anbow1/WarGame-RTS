// iPadOS sometimes gives a Home Screen app a portrait window on a landscape screen after a
// screenshot or a visit to another app: the game then fills only a part of the screen and the rest
// stays black. The page cannot resize its own window, so the guard asks for a new layout and, if the
// window stays wrong, shows how to bring it back (turning the iPad makes the system lay it out again).

export interface WindowShape {
  width: number;
  height: number;
}

/** The window went from landscape to portrait; whether the screen really turned, only the player can tell. */
export function turnedPortrait(before: WindowShape, now: WindowShape): boolean {
  return before.width > before.height && now.width < now.height;
}

const SETTLE_MS = 1200;

export class ViewportGuard {
  private good: WindowShape | null = null;
  private timer = 0;

  constructor(
    private readonly hint: HTMLElement,
    private readonly read: () => WindowShape,
    private readonly relayout: () => void,
  ) {
    hint.addEventListener('click', () => {
      this.hint.hidden = true;
      this.good = null;
    });
  }

  /** Call whenever the window may have changed. */
  check(): void {
    const now = this.read();
    if (now.width >= now.height) {
      this.good = { width: now.width, height: now.height };
      this.hint.hidden = true;
      clearTimeout(this.timer);
      this.timer = 0;
      return;
    }
    if (!this.good || this.timer || !turnedPortrait(this.good, now)) return;
    this.relayout();
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const later = this.read();
      if (this.good && turnedPortrait(this.good, later)) this.hint.hidden = false;
      else this.check();
    }, SETTLE_MS);
  }
}

/** Makes iOS lay the page out again by changing the viewport meta tag for a moment. */
export function nudgeViewport(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const content = meta?.getAttribute('content');
  if (!meta || !content || !content.includes('viewport-fit=cover')) return;
  meta.setAttribute('content', content.replace('viewport-fit=cover', 'viewport-fit=auto'));
  window.setTimeout(() => meta.setAttribute('content', content), 80);
}
