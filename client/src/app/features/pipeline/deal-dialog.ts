import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/lookup.service';
import { Contact, Deal, DealEvent, OPEN_STAGES, Paged, STAGES, Stage } from '../../core/models';
import { STAGE_LABEL, WhenPipe } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { DialogComponent } from '../../shared/dialog';
import { BadgeComponent } from '../../shared/badge';

/** Create or edit a deal. In edit mode it also shows the stage history. */
@Component({
  selector: 'app-deal-dialog',
  imports: [ReactiveFormsModule, RouterLink, DialogComponent, BadgeComponent, WhenPipe],
  template: `
    <app-dialog [title]="deal() ? 'Edit deal' : 'New deal'" (closed)="closed.emit()">
      <form [formGroup]="form" (ngSubmit)="save()" id="dealForm">
        @if (error()) { <div class="alert error">{{ error() }}</div> }
        <div class="form-grid">
          <div class="field full">
            <label for="title">Title</label>
            <input id="title" class="input" formControlName="title" placeholder="e.g. CRM rollout – 25 seats" [class.invalid]="fieldErr()['title']" />
            @if (fieldErr()['title']) { <span class="error-text">{{ fieldErr()['title'] }}</span> }
          </div>
          @if (!deal()) {
            <div class="field full">
              <label for="contact">Contact</label>
              <select id="contact" class="input" formControlName="contact_id" [class.invalid]="fieldErr()['contact_id']">
                <option [ngValue]="0" disabled>Choose a contact…</option>
                @for (c of contacts(); track c.id) {
                  <option [ngValue]="c.id">{{ c.name }}{{ c.company ? ' · ' + c.company : '' }}</option>
                }
              </select>
              @if (fieldErr()['contact_id']) { <span class="error-text">{{ fieldErr()['contact_id'] }}</span> }
            </div>
          } @else {
            <div class="field full">
              <label>Contact</label>
              <a [routerLink]="['/contacts', deal()!.contact_id]" (click)="closed.emit()">{{ deal()!.contact_name }}{{ deal()!.company ? ' · ' + deal()!.company : '' }}</a>
            </div>
          }
          <div class="field">
            <label for="value">Value (₹)</label>
            <input id="value" class="input" type="number" min="0" step="1000" formControlName="value" [class.invalid]="fieldErr()['value']" />
            @if (fieldErr()['value']) { <span class="error-text">{{ fieldErr()['value'] }}</span> }
          </div>
          <div class="field">
            <label for="close">Expected close</label>
            <input id="close" class="input" type="date" formControlName="expected_close" />
          </div>
          @if (!deal()) {
            <div class="field">
              <label for="stage">Stage</label>
              <select id="stage" class="input" formControlName="stage">
                @for (s of openStages; track s) { <option [value]="s">{{ label(s) }}</option> }
              </select>
            </div>
          }
          @if (auth.isAdmin()) {
            <div class="field">
              <label for="owner">Owner</label>
              <select id="owner" class="input" formControlName="owner_id">
                <option [ngValue]="0">{{ deal() ? 'Keep current' : "Contact's owner" }}</option>
                @for (u of lookup.users(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }
              </select>
            </div>
          }
        </div>
      </form>

      @if (deal(); as d) {
        <div class="stage-box">
          <div class="row">
            <strong>Stage</strong> <app-badge [value]="d.stage" />
            @if (d.lost_reason) { <span class="muted small">“{{ d.lost_reason }}”</span> }
          </div>
          <div class="row moves">
            @for (s of stages; track s) {
              @if (s !== d.stage) {
                <button type="button" class="btn sm" [class.success]="s === 'won'" [class.danger]="s === 'lost'" (click)="move.emit(s)">
                  {{ s === 'won' ? '✓ Mark won' : s === 'lost' ? 'Mark lost' : 'Move to ' + label(s) }}
                </button>
              }
            }
          </div>
          @if (events().length) {
            <ol class="history">
              @for (e of events(); track $index) {
                <li><span>{{ e.from_stage ? label(e.from_stage) + ' → ' : 'Created in ' }}<b>{{ label(e.to_stage) }}</b></span>
                  <span class="muted small">{{ e.user_name }} · {{ e.at | when }}</span></li>
              }
            </ol>
          }
        </div>
      }

      <ng-container footer>
        @if (deal() && auth.isAdmin()) {
          <button type="button" class="btn danger" (click)="remove()" [disabled]="saving()">Delete</button>
          <span class="spacer"></span>
        }
        <button type="button" class="btn" (click)="closed.emit()">Cancel</button>
        <button type="submit" form="dealForm" class="btn primary" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button>
      </ng-container>
    </app-dialog>
  `,
  styles: `
    .stage-box { border-top: 1px solid var(--border); margin-top: 4px; padding-top: 14px; }
    .moves { margin: 10px 0 4px; }
    .small { font-size: 12px; }
    .history { list-style: none; margin: 12px 0 0; padding: 0; max-height: 160px; overflow-y: auto; }
    .history li { display: flex; justify-content: space-between; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--border); font-size: 13px; }
  `,
})
export class DealDialogComponent implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lookup = inject(LookupService);

  /** Deal to edit, or null to create one. */
  deal = input<Deal | null>(null);
  /** Pre-selected contact when creating from a contact page. */
  contactId = input<number | null>(null);
  saved = output<Deal>();
  deleted = output<number>();
  move = output<Stage>();
  closed = output<void>();

  readonly stages = STAGES;
  readonly openStages = OPEN_STAGES;
  contacts = signal<Contact[]>([]);
  events = signal<DealEvent[]>([]);
  saving = signal(false);
  error = signal('');
  fieldErr = signal<Record<string, string>>({});

  form = inject(FormBuilder).nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(150)]],
    contact_id: [0],
    value: [0, [Validators.required, Validators.min(0)]],
    expected_close: [''],
    stage: ['new' as Stage],
    owner_id: [0],
  });

  label = (s: string) => STAGE_LABEL[s];
  isEdit = computed(() => !!this.deal());

  ngOnInit(): void {
    if (this.auth.isAdmin()) this.lookup.loadUsers();
    const d = this.deal();
    if (d) {
      this.form.patchValue({ title: d.title, value: d.value, expected_close: d.expected_close ?? '' });
      this.api.get<{ deal: Deal; events: DealEvent[] }>(`/deals/${d.id}`).then((r) => this.events.set(r.events)).catch(() => {});
    } else {
      if (this.contactId()) this.form.patchValue({ contact_id: this.contactId()! });
      this.api.get<Paged<Contact>>('/contacts', { pageSize: 100 }).then((r) =>
        this.contacts.set([...r.data].sort((a, b) => a.name.localeCompare(b.name))));
    }
  }

  async save(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.saving.set(true);
    this.error.set('');
    this.fieldErr.set({});
    const v = this.form.getRawValue();
    try {
      const d = this.deal();
      const result = d
        ? await this.api.put<Deal>(`/deals/${d.id}`, { title: v.title, value: v.value, expected_close: v.expected_close, owner_id: v.owner_id, version: d.version })
        : await this.api.post<Deal>('/deals', v);
      this.toast.show(d ? 'Deal updated' : 'Deal created');
      this.saved.emit(result);
    } catch (e) {
      const err = readError(e);
      this.error.set(err.message);
      this.fieldErr.set(err.fields);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(): Promise<void> {
    const d = this.deal();
    if (!d || !confirm(`Delete the deal "${d.title}"? This cannot be undone.`)) return;
    try {
      await this.api.delete(`/deals/${d.id}`);
      this.toast.show('Deal deleted');
      this.deleted.emit(d.id);
    } catch (e) {
      this.error.set(readError(e).message);
    }
  }
}
