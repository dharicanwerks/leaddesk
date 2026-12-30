import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/lookup.service';
import { Deal, STAGES, Stage } from '../../core/models';
import { InrPipe, STAGE_LABEL } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { DealDialogComponent } from './deal-dialog';
import { LostDialogComponent } from './lost-dialog';
import { HttpErrorResponse } from '@angular/common/http';

/** Kanban board: drag a deal card to another column to change its stage. */
@Component({
  selector: 'app-pipeline',
  imports: [FormsModule, InrPipe, DealDialogComponent, LostDialogComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Pipeline</h1>
        <p>{{ openCount() }} open deals worth {{ openValue() | inr }} · drag a card to change its stage</p>
      </div>
      <div class="row">
        <input class="input search" type="search" placeholder="Search deals or contacts" [ngModel]="q()" (ngModelChange)="search($event)" />
        @if (auth.isAdmin()) {
          <select class="input owner" [ngModel]="owner()" (ngModelChange)="owner.set($event); load()">
            <option [ngValue]="0">All reps</option>
            @for (u of lookup.users(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }
          </select>
        }
        <button class="btn primary" (click)="creating.set(true)">+ New deal</button>
      </div>
    </div>

    @if (error()) { <div class="alert error">{{ error() }}</div> }

    <div class="board" [class.loading]="loading()" data-tour="board">
      @for (col of columns(); track col.stage) {
        <section class="col" [class.over]="dragOver() === col.stage" [class.closed]="col.stage === 'won' || col.stage === 'lost'"
          (dragover)="onDragOver($event, col.stage)" (dragleave)="dragOver.set(null)" (drop)="onDrop($event, col.stage)">
          <header>
            <div class="row"><span class="dot {{ col.stage }}"></span><strong>{{ label(col.stage) }}</strong><span class="count">{{ col.deals.length }}</span></div>
            <span class="mono muted">{{ col.total | inr: true }}</span>
          </header>
          @if (col.stage === 'won' || col.stage === 'lost') { <p class="hint">Last 30 days</p> }
          <div class="cards">
            @for (d of col.deals; track d.id) {
              <article class="deal" draggable="true" (dragstart)="onDragStart($event, d)" (dragend)="dragOver.set(null)"
                (click)="editing.set(d)" (keydown.enter)="editing.set(d)" tabindex="0" [class.moving]="movingId() === d.id">
                <div class="title">{{ d.title }}</div>
                <div class="muted small">{{ d.contact_name }}{{ d.company ? ' · ' + d.company : '' }}</div>
                <div class="foot">
                  <strong class="mono">{{ d.value | inr }}</strong>
                  @if (d.expected_close && col.stage !== 'won' && col.stage !== 'lost') {
                    <span class="small" [class.late]="isLate(d)">{{ shortDate(d.expected_close) }}</span>
                  }
                  @if (auth.isAdmin()) { <span class="avatar" [title]="d.owner_name">{{ initials(d.owner_name) }}</span> }
                </div>
              </article>
            } @empty {
              <div class="drop-hint">Drop deals here</div>
            }
          </div>
        </section>
      }
    </div>

    @if (creating()) {
      <app-deal-dialog (saved)="creating.set(false); load()" (closed)="creating.set(false)" />
    }
    @if (editing(); as d) {
      <app-deal-dialog [deal]="d" (saved)="editing.set(null); load()" (deleted)="editing.set(null); load()"
        (move)="editing.set(null); requestMove(d, $event)" (closed)="editing.set(null)" />
    }
    @if (losing(); as d) {
      <app-lost-dialog [dealTitle]="d.title" (confirmed)="losing.set(null); move(d, 'lost', $event)" (cancelled)="losing.set(null)" />
    }
  `,
  styles: `
    .search { width: 240px; } .owner { width: 160px; }
    .board { display: grid; grid-template-columns: repeat(6, minmax(210px, 1fr)); gap: 12px; overflow-x: auto; padding-bottom: 8px; align-items: start; }
    .board.loading { opacity: .6; }
    .col { background: #eceef5; border-radius: 12px; padding: 10px; min-height: 340px; border: 2px dashed transparent; transition: background .15s, border-color .15s; }
    .col.closed { background: #f0f1f5; }
    .col.over { border-color: var(--primary); background: var(--primary-soft); }
    .col header { display: flex; justify-content: space-between; align-items: center; padding: 4px 4px 10px; gap: 6px; }
    .col header .row { gap: 6px; flex-wrap: nowrap; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #98a1b5; }
    .dot.contacted { background: #3563e9; } .dot.proposal { background: #7c3aed; } .dot.negotiation { background: #c27803; }
    .dot.won { background: var(--success); } .dot.lost { background: var(--danger); }
    .hint { margin: -6px 4px 8px; font-size: 11px; color: var(--muted); }
    .cards { display: flex; flex-direction: column; gap: 8px; }
    .deal { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 11px 12px; cursor: grab; box-shadow: var(--shadow); transition: transform .1s, box-shadow .1s; }
    .deal:hover { box-shadow: 0 4px 14px rgba(16, 24, 40, .12); }
    .deal:focus-visible { outline: 2px solid var(--primary); }
    .deal.moving { opacity: .5; }
    .title { font-weight: 600; margin-bottom: 3px; line-height: 1.3; }
    .small { font-size: 12px; }
    .foot { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
    .foot strong { flex: 1; font-size: 13px; }
    .late { color: var(--danger); font-weight: 600; }
    .avatar { width: 24px; height: 24px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); font-size: 10px; font-weight: 700; display: grid; place-items: center; }
    .drop-hint { border: 1px dashed #c9cede; border-radius: 10px; padding: 18px; text-align: center; color: var(--muted); font-size: 12px; }
  `,
})
export class PipelineComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lookup = inject(LookupService);

  deals = signal<Deal[]>([]);
  loading = signal(false);
  error = signal('');
  q = signal('');
  owner = signal(0);
  dragOver = signal<Stage | null>(null);
  movingId = signal<number | null>(null);
  creating = signal(false);
  editing = signal<Deal | null>(null);
  losing = signal<Deal | null>(null);
  private dragged: Deal | null = null;
  private searchTimer?: ReturnType<typeof setTimeout>;

  columns = computed(() =>
    STAGES.map((stage) => {
      const deals = this.deals().filter((d) => d.stage === stage);
      return { stage, deals, total: deals.reduce((s, d) => s + d.value, 0) };
    }),
  );
  private open = computed(() => this.deals().filter((d) => d.stage !== 'won' && d.stage !== 'lost'));
  openCount = computed(() => this.open().length);
  openValue = computed(() => this.open().reduce((s, d) => s + d.value, 0));

  constructor() {
    if (this.auth.isAdmin()) this.lookup.loadUsers();
    this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.deals.set(await this.api.get<Deal[]>('/deals', { q: this.q(), owner: this.owner() || null }));
      this.error.set('');
    } catch (e) {
      this.error.set(readError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  search(v: string): void {
    this.q.set(v);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 300);
  }

  onDragStart(ev: DragEvent, d: Deal): void {
    this.dragged = d;
    ev.dataTransfer?.setData('text/plain', String(d.id));
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
  }

  onDragOver(ev: DragEvent, stage: Stage): void {
    if (!this.dragged) return;
    ev.preventDefault();
    this.dragOver.set(stage);
  }

  onDrop(ev: DragEvent, stage: Stage): void {
    ev.preventDefault();
    this.dragOver.set(null);
    const d = this.dragged;
    this.dragged = null;
    if (d && d.stage !== stage) this.requestMove(d, stage);
  }

  /** "Lost" needs a reason first; every other stage moves straight away. */
  requestMove(d: Deal, stage: Stage): void {
    if (stage === 'lost') this.losing.set(d);
    else this.move(d, stage);
  }

  /** Optimistic move: update the board at once, roll back if the server says no. */
  async move(d: Deal, stage: Stage, lostReason = ''): Promise<void> {
    const before = this.deals();
    this.deals.update((list) => list.map((x) => (x.id === d.id ? { ...x, stage } : x)));
    this.movingId.set(d.id);
    try {
      const updated = await this.api.patch<Deal>(`/deals/${d.id}/stage`, { stage, version: d.version, lost_reason: lostReason });
      this.deals.update((list) => list.map((x) => (x.id === d.id ? updated : x)));
      this.toast.show(stage === 'won' ? `🎉 Won “${d.title}”` : `Moved to ${STAGE_LABEL[stage]}`);
    } catch (e) {
      this.deals.set(before);
      this.toast.show(readError(e).message, 'error');
      if (e instanceof HttpErrorResponse && e.status === 409) this.load(); // someone else changed it: refresh
    } finally {
      this.movingId.set(null);
    }
  }

  label = (s: string) => STAGE_LABEL[s];
  initials = (n: string) => n.split(' ').map((p) => p[0]).join('').slice(0, 2);
  isLate = (d: Deal) => !!d.expected_close && d.expected_close < new Date().toISOString().slice(0, 10);
  shortDate = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
