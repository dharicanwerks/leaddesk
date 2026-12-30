import { Component, inject, input, signal, effect, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/lookup.service';
import { Activity, ActivityPage } from '../../core/models';
import { KIND_ICON, WhenPipe } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { BadgeComponent } from '../../shared/badge';
import { PagerComponent } from '../../shared/pager';

type View = 'overdue' | 'today' | 'upcoming' | 'done';

@Component({
  selector: 'app-tasks',
  imports: [FormsModule, RouterLink, WhenPipe, BadgeComponent, PagerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Tasks</h1>
        <p>Calls, meetings and follow-ups {{ auth.isAdmin() ? 'across the team' : 'assigned to you' }}</p>
      </div>
      @if (auth.isAdmin()) {
        <select class="input owner" [ngModel]="owner()" (ngModelChange)="owner.set($event); reload()" aria-label="Filter by owner">
          <option [ngValue]="0">Everyone</option>
          @for (u of lookup.users(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }
        </select>
      }
    </div>

    <div class="tabs" data-tour="task-tabs">
      @for (t of tabs; track t.key) {
        <button [class.active]="active() === t.key" (click)="select(t.key)">
          {{ t.label }}
          @if (t.key !== 'done' && page()?.counts) { <span class="count" [class.alert-count]="t.key === 'overdue' && page()!.counts.overdue">{{ page()!.counts[t.key] }}</span> }
        </button>
      }
    </div>

    @if (error()) { <div class="alert error">{{ error() }}</div> }

    <div class="card flush">
      @for (a of page()?.data; track a.id) {
        <div class="item" [class.done]="!!a.done_at">
          <input type="checkbox" [checked]="!!a.done_at" (change)="toggle(a)" [attr.aria-label]="'Mark ' + a.subject + ' as done'" />
          <span class="kind">{{ icon(a.kind) }}</span>
          <div class="grow">
            <div class="subject">{{ a.subject }}</div>
            <div class="muted small">
              <a [routerLink]="['/contacts', a.contact_id]">{{ a.contact_name }}</a>
              @if (a.deal_title) { · {{ a.deal_title }} }
              @if (auth.isAdmin()) { · {{ a.owner_name }} }
            </div>
          </div>
          <app-badge [value]="a.kind" />
          <span class="when" [class.overdue]="a.overdue && !a.done_at">{{ (a.done_at || a.due_at) | when }}</span>
        </div>
      } @empty {
        <div class="empty">{{ loading() ? 'Loading…' : emptyText[active()] }}</div>
      }
      @if (page(); as p) {
        @if (p.total > p.pageSize) { <app-pager [page]="p.page" [pageSize]="p.pageSize" [total]="p.total" (pageChange)="pageNo.set($event); load()" /> }
      }
    </div>
  `,
  styles: `
    .owner { width: 180px; }
    .alert-count { background: var(--danger-soft) !important; color: var(--danger) !important; }
    .item { display: flex; align-items: center; gap: 12px; padding: 12px 18px; border-top: 1px solid var(--border); }
    .item:first-child { border-top: none; }
    .item input { width: 16px; height: 16px; accent-color: var(--primary); cursor: pointer; }
    .item.done .subject { text-decoration: line-through; color: var(--muted); }
    .kind { width: 30px; height: 30px; border-radius: 8px; background: var(--primary-soft); color: var(--primary); display: grid; place-items: center; flex-shrink: 0; }
    .grow { flex: 1; min-width: 0; } .subject { font-weight: 500; } .small { font-size: 12px; }
    .when { width: 140px; text-align: right; font-size: 13px; white-space: nowrap; }
    .overdue { color: var(--danger); font-weight: 600; }
    @media (max-width: 640px) { app-badge { display: none; } .when { width: auto; } }
  `,
})
export class TasksComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  auth = inject(AuthService);
  lookup = inject(LookupService);

  /** ?view=overdue|today|upcoming|done */
  view = input<string>();

  readonly tabs: { key: View; label: string }[] = [
    { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Today' },
    { key: 'upcoming', label: 'Upcoming' }, { key: 'done', label: 'Done' },
  ];
  readonly emptyText: Record<View, string> = {
    overdue: 'Nothing overdue. 🎉', today: 'Nothing else due today.', upcoming: 'No upcoming tasks.', done: 'No completed tasks yet.',
  };
  active = signal<View>('today');
  page = signal<ActivityPage | null>(null);
  loading = signal(false);
  error = signal('');
  owner = signal(0);
  pageNo = signal(1);

  constructor() {
    if (this.auth.isAdmin()) this.lookup.loadUsers();
    effect(() => {
      const v = this.view() as View;
      untracked(() => {
        this.active.set(this.tabs.some((t) => t.key === v) ? v : 'today');
        this.reload();
      });
    });
  }

  select(v: View): void {
    this.router.navigate([], { queryParams: { view: v } });
  }

  reload(): void {
    this.pageNo.set(1);
    this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.page.set(await this.api.get<ActivityPage>('/activities', {
        view: this.active(), owner: this.owner() || null, page: this.pageNo(), pageSize: 20,
      }));
      this.error.set('');
    } catch (e) {
      this.error.set(readError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  icon = (k: string) => KIND_ICON[k];

  async toggle(a: Activity): Promise<void> {
    const done = !a.done_at;
    try {
      await this.api.patch(`/activities/${a.id}/done`, { done });
      this.toast.show(done ? 'Task completed' : 'Task moved back to open');
      this.load();
    } catch (e) {
      this.toast.show(readError(e).message, 'error');
    }
  }
}
