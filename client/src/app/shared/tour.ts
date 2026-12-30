import { Component, computed, inject } from '@angular/core';
import { TourService } from '../core/tour.service';

const POPUP_W = 340;
const POPUP_H = 230; // approximate height, used to decide above/below
const GAP = 14;
const PAD = 6;

/** Overlay that dims the page, spotlights the current element and shows the step's explanation. */
@Component({
  selector: 'app-tour',
  host: {
    '(window:resize)': 'tour.measure()',
    '(window:scroll)': 'tour.measure()',
    '(document:keydown)': 'onKey($event)',
  },
  template: `
    @if (tour.active()) {
      <div class="blocker" (click)="$event.stopPropagation()"></div>
      @if (spot(); as s) {
        <div class="spot" [style.top.px]="s.top" [style.left.px]="s.left" [style.width.px]="s.width" [style.height.px]="s.height"></div>
      } @else {
        <div class="dim"></div>
      }
      @if (tour.step(); as step) {
        <div class="pop" role="dialog" aria-live="polite" [attr.aria-label]="step.title"
          [class.center]="!spot()" [style.top]="pos().top" [style.bottom]="pos().bottom" [style.left]="pos().left">
          <div class="progress"><span [style.width.%]="((tour.index() + 1) / tour.steps().length) * 100"></span></div>
          <div class="body">
            <div class="count">{{ tour.index() + 1 }} / {{ tour.steps().length }}</div>
            <h3>{{ step.title }}</h3>
            <p>{{ step.text }}</p>
          </div>
          <footer>
            @if (!tour.isLast()) { <button class="btn link skip" (click)="tour.end()">Skip tour</button> }
            <span class="spacer"></span>
            @if (!tour.isFirst()) { <button class="btn sm" (click)="tour.back()" [disabled]="tour.busy()">← Back</button> }
            <button class="btn sm primary" (click)="tour.next()" [disabled]="tour.busy()">
              {{ tour.isLast() ? 'Finish' : tour.isFirst() ? 'Start tour →' : 'Next →' }}
            </button>
          </footer>
        </div>
      }
    }
  `,
  styles: `
    .blocker { position: fixed; inset: 0; z-index: 1000; }
    .dim { position: fixed; inset: 0; background: rgba(15, 12, 35, .55); z-index: 1001; pointer-events: none; }
    .spot { position: fixed; z-index: 1001; border-radius: 12px; pointer-events: none;
      box-shadow: 0 0 0 4px rgba(91, 71, 224, .9), 0 0 0 9999px rgba(15, 12, 35, .55); transition: all .25s ease; }
    .pop { position: fixed; z-index: 1002; width: ${POPUP_W}px; max-width: calc(100vw - 24px); background: var(--surface);
      border-radius: 14px; box-shadow: 0 20px 50px rgba(0, 0, 0, .3); overflow: hidden; animation: pop .2s ease-out; }
    .pop.center { width: 420px; transform: translate(-50%, -50%); animation: none; }
    @keyframes pop { from { opacity: 0; transform: translateY(6px); } }
    .progress { height: 4px; background: var(--primary-soft); }
    .progress span { display: block; height: 100%; background: var(--primary); transition: width .25s; }
    .body { padding: 16px 18px 6px; }
    .count { font-size: 12px; font-weight: 600; color: var(--primary); margin-bottom: 4px; }
    h3 { margin: 0 0 6px; font-size: 16px; }
    p { margin: 0; color: #3b4357; line-height: 1.55; }
    footer { display: flex; align-items: center; gap: 8px; padding: 12px 18px 16px; }
    .skip { color: var(--muted); font-size: 13px; }
  `,
})
export class TourComponent {
  tour = inject(TourService);

  /** Highlight box (element rectangle plus padding, clipped to the screen). */
  spot = computed(() => {
    const r = this.tour.rect();
    if (!r) return null;
    const top = Math.max(r.top - PAD, 4);
    const left = Math.max(r.left - PAD, 4);
    const bottom = Math.min(r.bottom + PAD, window.innerHeight - 4);
    const right = Math.min(r.right + PAD, window.innerWidth - 4);
    return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  });

  /** Places the popup below the element, above it, or over its bottom edge if neither fits. */
  pos = computed(() => {
    const s = this.spot();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!s) return { top: '50%', bottom: 'auto', left: '50%' };
    const width = Math.min(POPUP_W, vw - 24);
    const left = Math.min(Math.max(s.left, 12), vw - width - 12) + 'px';
    if (s.top + s.height + GAP + POPUP_H < vh) return { top: s.top + s.height + GAP + 'px', bottom: 'auto', left };
    if (s.top - GAP - POPUP_H > 0) return { top: 'auto', bottom: vh - s.top + GAP + 'px', left };
    return { top: 'auto', bottom: '20px', left: Math.max(12, vw - width - 24) + 'px' };
  });

  onKey(e: KeyboardEvent): void {
    if (!this.tour.active()) return;
    if (e.key === 'Escape') this.tour.end();
    else if (e.key === 'ArrowRight' && !this.tour.busy()) this.tour.next();
    else if (e.key === 'ArrowLeft' && !this.tour.busy()) this.tour.back();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
