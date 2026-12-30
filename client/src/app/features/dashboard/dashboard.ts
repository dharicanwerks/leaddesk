import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Activity, Dashboard } from '../../core/models';
import { InrPipe, KIND_ICON, STAGE_LABEL, WhenPipe } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { BarChartComponent, BarPoint } from '../../shared/bar-chart';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, InrPipe, WhenPipe, BarChartComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>{{ greeting() }}, {{ firstName() }}</h1>
        <p>{{ auth.isAdmin() ? 'Sales performance for the whole team' : 'Your pipeline and follow-ups' }}</p>
      </div>
      <a class="btn primary" routerLink="/pipeline">Open pipeline</a>
    </div>

    @if (error()) { <div class="alert error">{{ error() }}</div> }

    @if (data(); as d) {
      <div class="grid kpis" data-tour="kpis">
        <div class="card kpi">
          <span class="label">Open pipeline</span>
          <strong>{{ d.totals.open_value | inr: true }}</strong>
          <span class="muted">{{ d.totals.open_deals }} open deals</span>
        </div>
        <div class="card kpi">
          <span class="label">Won this month</span>
          <strong class="green">{{ d.totals.won_this_month | inr: true }}</strong>
          <span class="muted">{{ d.totals.won_deals_this_month }} deals closed</span>
        </div>
        <div class="card kpi">
          <span class="label">Win rate</span>
          <strong>{{ d.totals.win_rate }}%</strong>
          <span class="muted">Won vs lost, last 90 days</span>
        </div>
        <a class="card kpi link" routerLink="/tasks" [queryParams]="{ view: 'overdue' }">
          <span class="label">Overdue tasks</span>
          <strong [class.red]="d.totals.overdue_tasks > 0">{{ d.totals.overdue_tasks }}</strong>
          <span class="muted">{{ d.totals.contacts }} contacts in total</span>
        </a>
      </div>

      <div class="grid two">
        <div class="card" data-tour="stages">
          <h2>Pipeline by stage</h2>
          @for (s of d.byStage; track s.stage) {
            <div class="stage-row">
              <span class="stage-name">{{ label(s.stage) }}</span>
              <div class="track"><div class="fill" [style.width.%]="stageWidth(s.value)"></div></div>
              <span class="mono val">{{ s.value | inr: true }}</span>
              <span class="muted cnt">{{ s.count }}</span>
            </div>
          }
        </div>
        <div class="card">
          <h2>Won per month</h2>
          <app-bar-chart [points]="monthPoints()" />
        </div>
      </div>

      <div class="grid two">
        <div class="card flush">
          <div class="head"><h2>{{ auth.isAdmin() ? 'Team tasks due next' : 'My next tasks' }}</h2><a routerLink="/tasks">View all</a></div>
          @for (t of d.myTasks ?? []; track t.id) {
            <div class="task" [class.done]="!!t.done_at">
              <input type="checkbox" [checked]="!!t.done_at" (change)="toggle(t)" [attr.aria-label]="'Mark ' + t.subject + ' as done'" />
              <span class="kind">{{ icon(t.kind) }}</span>
              <div class="grow">
                <div class="subject">{{ t.subject }}</div>
                <a class="muted small" [routerLink]="['/contacts', t.contact_id]">{{ t.contact_name }}</a>@if (auth.isAdmin()) { <span class="muted small"> · {{ t.owner_name }}</span> }
              </div>
              <span class="small" [class.overdue]="t.overdue && !t.done_at">{{ t.due_at | when }}</span>
            </div>
          } @empty {
            <div class="empty">You're all caught up.</div>
          }
        </div>

        @if (auth.isAdmin() && d.reps) {
          <div class="card flush">
            <div class="head"><h2>Team leaderboard</h2><span class="muted small">Last 90 days</span></div>
            <table class="table">
              <thead><tr><th>Rep</th><th class="num">Won</th><th class="num">Deals</th><th class="num">Open</th></tr></thead>
              <tbody>
                @for (r of d.reps; track r.id; let i = $index) {
                  <tr>
                    <td class="nowrap"><span class="rank">{{ i + 1 }}</span>{{ r.name }}</td>
                    <td class="num">{{ r.won | inr: true }}</td>
                    <td class="num">{{ r.won_deals }}</td>
                    <td class="num">{{ r.open | inr: true }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="card tips">
            <h2>Tips</h2>
            <ul>
              <li>Drag deals between columns on the <a routerLink="/pipeline">Pipeline</a> board.</li>
              <li>Import leads from a CSV file on the <a routerLink="/contacts">Contacts</a> page.</li>
              <li>Log calls and meetings from a contact's page to build its timeline.</li>
            </ul>
          </div>
        }
      </div>
    } @else if (!error()) {
      <div class="card empty">Loading dashboard…</div>
    }
  `,
  styles: `
    .grid { margin-bottom: 16px; }
    .kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .kpi { display: flex; flex-direction: column; gap: 4px; color: inherit; }
    .kpi.link:hover { border-color: var(--primary); }
    .kpi .label { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
    .kpi strong { font-size: 26px; letter-spacing: -.02em; white-space: nowrap; }
    .kpi .muted { font-size: 13px; }
    .green { color: var(--success); } .red { color: var(--danger); }
    .two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .stage-row { display: grid; grid-template-columns: 96px 1fr 70px 26px; gap: 12px; align-items: center; padding: 9px 0; }
    .stage-name { font-weight: 500; }
    .track { height: 10px; border-radius: 99px; background: #f0eefb; overflow: hidden; }
    .fill { height: 100%; border-radius: 99px; background: var(--primary); min-width: 4px; transition: width .4s; }
    .val { text-align: right; font-weight: 600; } .cnt { text-align: right; font-size: 13px; }
    .head { display: flex; justify-content: space-between; align-items: center; padding: 16px 18px 6px; }
    .head h2 { margin: 0; }
    .task { display: flex; align-items: center; gap: 12px; padding: 11px 18px; border-top: 1px solid var(--border); }
    .task:first-of-type { border-top: none; }
    .task input { width: 16px; height: 16px; accent-color: var(--primary); cursor: pointer; }
    .task.done .subject { text-decoration: line-through; color: var(--muted); }
    .kind { width: 28px; height: 28px; border-radius: 8px; background: var(--primary-soft); color: var(--primary); display: grid; place-items: center; flex-shrink: 0; }
    .grow { flex: 1; min-width: 0; } .subject { font-weight: 500; }
    .small { font-size: 12px; white-space: nowrap; } .overdue { color: var(--danger); font-weight: 600; }
    .rank { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); font-size: 12px; font-weight: 700; margin-right: 10px; }
    .nowrap { white-space: nowrap; }
    .tips ul { margin: 0; padding-left: 18px; line-height: 1.9; }
    @media (max-width: 1100px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 860px) { .two { grid-template-columns: 1fr; } }
  `,
})
export class DashboardComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);

  data = signal<Dashboard | null>(null);
  error = signal('');

  firstName = computed(() => this.auth.user()?.name.split(' ')[0] ?? '');
  greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  });
  private maxStage = computed(() => Math.max(1, ...(this.data()?.byStage.map((s) => s.value) ?? [1])));
  monthPoints = computed<BarPoint[]>(() =>
    (this.data()?.wonByMonth ?? []).map((m) => ({
      label: new Date(m.month + '-01').toLocaleDateString('en-IN', { month: 'short' }),
      value: m.won,
      hint: `${m.deals} deal${m.deals === 1 ? '' : 's'}`,
    })),
  );

  constructor() {
    this.load();
  }

  async load(): Promise<void> {
    try {
      this.data.set(await this.api.get<Dashboard>('/dashboard'));
    } catch (e) {
      this.error.set(readError(e).message);
    }
  }

  label = (s: string) => STAGE_LABEL[s];
  icon = (k: string) => KIND_ICON[k];
  stageWidth(v: number): number {
    return (v / this.maxStage()) * 100;
  }

  async toggle(t: Activity): Promise<void> {
    const done = !t.done_at;
    try {
      await this.api.patch(`/activities/${t.id}/done`, { done });
      t.done_at = done ? new Date().toISOString() : null;
      this.data.update((d) => (d ? { ...d } : d));
      this.toast.show(done ? 'Task completed' : 'Task reopened');
    } catch (e) {
      this.toast.show(readError(e).message, 'error');
    }
  }
}
