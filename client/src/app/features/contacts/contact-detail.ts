import { Component, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Activity, ContactDetail, Deal, Stage } from '../../core/models';
import { InrPipe, KIND_ICON, STAGE_LABEL, WhenPipe } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { BadgeComponent } from '../../shared/badge';
import { ContactFormComponent } from './contact-form';
import { ActivityFormComponent } from './activity-form';
import { DealDialogComponent } from '../pipeline/deal-dialog';
import { LostDialogComponent } from '../pipeline/lost-dialog';

@Component({
  selector: 'app-contact-detail',
  imports: [RouterLink, InrPipe, WhenPipe, BadgeComponent, ContactFormComponent, ActivityFormComponent, DealDialogComponent, LostDialogComponent],
  template: `
    <a routerLink="/contacts" class="back">← Contacts</a>
    @if (error()) { <div class="alert error">{{ error() }}</div> }

    @if (data(); as d) {
      <div class="page-head">
        <div class="who">
          <div class="avatar">{{ initials(d.contact.name) }}</div>
          <div>
            <h1>{{ d.contact.name }}</h1>
            <p>{{ d.contact.company || 'No company' }} · <app-badge [value]="d.contact.source" /></p>
          </div>
        </div>
        <div class="row">
          <button class="btn" (click)="editing.set(true)">Edit</button>
          <button class="btn danger" (click)="remove()">Delete</button>
        </div>
      </div>

      <div class="layout">
        <div class="side">
          <div class="card">
            <h2>Details</h2>
            <dl>
              <dt>Email</dt><dd>@if (d.contact.email) { <a [href]="'mailto:' + d.contact.email">{{ d.contact.email }}</a> } @else { — }</dd>
              <dt>Phone</dt><dd>@if (d.contact.phone) { <a [href]="'tel:' + tel(d.contact.phone)">{{ d.contact.phone }}</a> } @else { — }</dd>
              <dt>City</dt><dd>{{ d.contact.city || '—' }}</dd>
              <dt>Owner</dt><dd>{{ d.contact.owner_name }}</dd>
              <dt>Added</dt><dd>{{ d.contact.created_at | when }}</dd>
            </dl>
          </div>

          <div class="card flush" data-tour="contact-deals">
            <div class="head"><h2>Deals</h2><button class="btn sm" (click)="newDeal.set(true)">+ Deal</button></div>
            @for (deal of d.deals; track deal.id) {
              <button class="deal" (click)="editDeal.set(deal)">
                <div class="grow"><div class="title">{{ deal.title }}</div><span class="mono muted">{{ deal.value | inr }}</span></div>
                <app-badge [value]="deal.stage" />
              </button>
            } @empty {
              <div class="empty small">No deals yet.</div>
            }
          </div>

          <div class="card flush">
            <div class="head"><h2>Open follow-ups</h2></div>
            @for (t of d.openActivities; track t.id) {
              <div class="task">
                <input type="checkbox" (change)="complete(t)" [attr.aria-label]="'Mark ' + t.subject + ' as done'" />
                <div class="grow"><div>{{ t.subject }}</div><span class="small" [class.overdue]="t.overdue">{{ t.due_at | when }}</span></div>
              </div>
            } @empty {
              <div class="empty small">Nothing planned. Schedule a follow-up →</div>
            }
          </div>
        </div>

        <div class="main-col">
          <div class="card" data-tour="log-activity">
            <h2>Log activity</h2>
            <app-activity-form [contactId]="d.contact.id" [deals]="openDeals()" (saved)="load()" />
          </div>
          <div class="card" data-tour="timeline">
            <h2>Timeline</h2>
            <ol class="timeline">
              @for (item of d.timeline; track $index) {
                <li [class.stage]="item.type === 'stage'">
                  <span class="dot">{{ item.type === 'stage' ? '◆' : icon(item.kind) }}</span>
                  <div class="grow">
                    @if (item.type === 'stage') {
                      <div><b>{{ item.title }}</b> {{ item.detail ? 'moved from ' + label(item.detail) + ' to' : 'created in' }} <app-badge [value]="item.kind" /></div>
                    } @else {
                      <div><b>{{ item.title }}</b></div>
                      @if (item.detail) { <p class="note">{{ item.detail }}</p> }
                      @if (item.deal_title) { <span class="muted small">Deal: {{ item.deal_title }}</span> }
                    }
                  </div>
                  <span class="muted small right">{{ item.user_name }}<br />{{ item.at | when }}</span>
                </li>
              } @empty {
                <li class="empty">No history yet.</li>
              }
            </ol>
          </div>
        </div>
      </div>

      @if (editing()) {
        <app-contact-form [contact]="d.contact" (saved)="editing.set(false); load()" (closed)="editing.set(false)" />
      }
      @if (newDeal()) {
        <app-deal-dialog [contactId]="d.contact.id" (saved)="newDeal.set(false); load()" (closed)="newDeal.set(false)" />
      }
      @if (editDeal(); as deal) {
        <app-deal-dialog [deal]="deal" (saved)="editDeal.set(null); load()" (deleted)="editDeal.set(null); load()"
          (move)="editDeal.set(null); move(deal, $event)" (closed)="editDeal.set(null)" />
      }
      @if (losing(); as deal) {
        <app-lost-dialog [dealTitle]="deal.title" (confirmed)="losing.set(null); move(deal, 'lost', $event)" (cancelled)="losing.set(null)" />
      }
    } @else if (!error()) {
      <div class="card empty">Loading…</div>
    }
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 12px; font-weight: 500; }
    .who { display: flex; gap: 14px; align-items: center; }
    .who p { display: flex; gap: 6px; align-items: center; }
    .avatar { width: 52px; height: 52px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); font-weight: 700; font-size: 18px; display: grid; place-items: center; }
    .layout { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 16px; align-items: start; }
    .side, .main-col { display: flex; flex-direction: column; gap: 16px; }
    dl { display: grid; grid-template-columns: 70px 1fr; gap: 8px 12px; margin: 0; }
    dt { color: var(--muted); font-size: 13px; } dd { margin: 0; word-break: break-word; }
    .head { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px 8px; }
    .head h2 { margin: 0; }
    .deal { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 16px; border: none; border-top: 1px solid var(--border); background: none; text-align: left; cursor: pointer; font: inherit; color: inherit; }
    .deal:hover { background: #faf9ff; }
    .grow { flex: 1; min-width: 0; } .title { font-weight: 600; }
    .task { display: flex; gap: 10px; align-items: flex-start; padding: 10px 16px; border-top: 1px solid var(--border); }
    .task input { margin-top: 3px; accent-color: var(--primary); }
    .small { font-size: 12px; } .overdue { color: var(--danger); font-weight: 600; }
    .empty.small { padding: 16px; }
    .timeline { list-style: none; margin: 0; padding: 0; }
    .timeline li { display: flex; gap: 12px; padding: 12px 0; border-top: 1px solid var(--border); align-items: flex-start; }
    .timeline li:first-child { border-top: none; }
    .timeline .dot { width: 30px; height: 30px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); display: grid; place-items: center; flex-shrink: 0; font-size: 13px; }
    .timeline li.stage .dot { background: #fdf3dc; color: var(--warning); }
    .note { margin: 4px 0; color: #3b4357; white-space: pre-line; }
    .right { text-align: right; white-space: nowrap; }
    @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } }
  `,
})
export class ContactDetailComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  auth = inject(AuthService);

  /** Route parameter (bound by withComponentInputBinding). */
  id = input.required<string>();

  data = signal<ContactDetail | null>(null);
  error = signal('');
  editing = signal(false);
  newDeal = signal(false);
  editDeal = signal<Deal | null>(null);
  losing = signal<Deal | null>(null);

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  openDeals = () => (this.data()?.deals ?? []).filter((d) => d.stage !== 'won' && d.stage !== 'lost');
  label = (s: string) => STAGE_LABEL[s];
  icon = (k: string) => KIND_ICON[k];
  tel = (p: string) => p.replace(/[^+\d]/g, '');
  initials = (n: string) => n.split(' ').map((p) => p[0]).join('').slice(0, 2);

  async load(): Promise<void> {
    try {
      this.data.set(await this.api.get<ContactDetail>(`/contacts/${this.id()}`));
      this.error.set('');
    } catch (e) {
      this.error.set(e instanceof HttpErrorResponse && e.status === 404 ? 'Contact not found.' : readError(e).message);
    }
  }

  async complete(t: Activity): Promise<void> {
    try {
      await this.api.patch(`/activities/${t.id}/done`, { done: true });
      this.toast.show('Task completed');
      this.load();
    } catch (e) {
      this.toast.show(readError(e).message, 'error');
    }
  }

  async move(d: Deal, stage: Stage, reason = ''): Promise<void> {
    if (stage === 'lost' && !reason) {
      this.losing.set(d);
      return;
    }
    try {
      await this.api.patch(`/deals/${d.id}/stage`, { stage, version: d.version, lost_reason: reason });
      this.toast.show(`Moved to ${STAGE_LABEL[stage]}`);
    } catch (e) {
      this.toast.show(readError(e).message, 'error');
    }
    this.load();
  }

  async remove(): Promise<void> {
    const c = this.data()?.contact;
    if (!c || !confirm(`Delete ${c.name}? Their activities will be deleted too.`)) return;
    try {
      await this.api.delete(`/contacts/${c.id}`);
      this.toast.show('Contact deleted');
      this.router.navigate(['/contacts']);
    } catch (e) {
      this.toast.show(readError(e).message, 'error');
    }
  }
}
