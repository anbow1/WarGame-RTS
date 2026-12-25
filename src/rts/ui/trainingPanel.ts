// The card of the training mission: the current lesson, worded for the mouse or for touch
// (whichever was used last), a button to skip it, and a glow on the button it is about.

import type { Training } from '../campaign/training';

export class TrainingPanel {
  private touch = window.matchMedia('(pointer: coarse)').matches;
  private key = '';
  private lit: HTMLElement[] = [];
  private readonly step = document.createElement('small');
  private readonly title = document.createElement('div');
  private readonly text = document.createElement('p');
  private readonly bar = document.createElement('i');
  private readonly skip = document.createElement('button');

  constructor(
    private readonly box: HTMLElement,
    private readonly training: Training,
  ) {
    this.step.className = 'tr-step';
    this.title.className = 'tr-title';
    const track = document.createElement('div');
    track.className = 'tr-bar';
    track.append(this.bar);
    this.skip.type = 'button';
    this.skip.textContent = 'Pomiń krok';
    this.skip.onclick = () => training.skip();
    box.replaceChildren(this.step, this.title, this.text, track, this.skip);
    window.addEventListener('pointerdown', (e) => (this.touch = e.pointerType === 'touch'), true);
  }

  update(): void {
    const card = this.training.card();
    const key = card ? `${card.step}|${card.praise}|${this.touch}` : 'end';
    if (key === this.key) return;
    this.key = key;
    for (const el of this.lit) el.classList.remove('tr-lit');
    this.lit = [];
    this.box.style.display = card ? '' : 'none';
    if (!card) return;
    const { lesson } = card;
    this.step.textContent = `Krok ${card.step} z ${card.total}`;
    this.title.textContent = card.praise ? `✓ ${lesson.title}` : lesson.title;
    this.text.textContent = this.touch ? lesson.touch : lesson.mouse;
    this.bar.style.width = `${((card.step - (card.praise ? 0 : 1)) / card.total) * 100}%`;
    this.box.classList.toggle('praise', card.praise);
    this.skip.style.display = card.skippable && !card.praise ? '' : 'none';
    if (card.praise) return;
    for (const id of lesson.hud ?? []) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.add('tr-lit');
      this.lit.push(el);
    }
  }
}
