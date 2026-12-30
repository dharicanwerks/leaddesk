import { Component, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ApiService, readError } from '../../core/api.service';
import { ActivityKind, Deal } from '../../core/models';
import { KIND_ICON } from '../../core/format';
import { ToastService } from '../../core/toast.service';

/** Inline form on a contact page to plan a follow-up or log something that happened. */
@Component({
  selector: 'app-activity-form',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <div class="kinds" role="radiogroup" aria-label="Activity type">
        @for (k of kinds; track k) {
          <button type="button" class="kind" [class.active]="form.value.kind === k" (click)="setKind(k)">{{ icon(k) }} <span class="cap">{{ k }}</span></button>
        }
      </div>
      <div class="field">
        <input class="input" formControlName="subject" [placeholder]="placeholder()" [class.invalid]="fieldErr()['subject']" aria-label="Subject" />
        @if (fieldErr()['subject']) { <span class="error-text">{{ fieldErr()['subject'] }}</span> }
      </div>
      @if (form.value.kind !== 'note') {
        <div class="row when">
          <label class="checkbox"><input type="checkbox" formControlName="done" /> Already done</label>
          @if (!form.value.done) {
            <input class="input due" type="datetime-local" formControlName="due" aria-label="Due date and time" [class.invalid]="fieldErr()['due_at']" />
          }
          @if (deals().length) {
            <select class="input deal" formControlName="deal_id" aria-label="Related deal">
              <option [ngValue]="0">No deal</option>
              @for (d of deals(); track d.id) { <option [ngValue]="d.id">{{ d.title }}</option> }
            </select>
          }
        </div>
        @if (fieldErr()['due_at']) { <span class="error-text">{{ fieldErr()['due_at'] }}</span> }
      }
      <div class="field">
        <textarea class="input" formControlName="notes" placeholder="Notes (optional)" aria-label="Notes"></textarea>
      </div>
      @if (error()) { <div class="alert error">{{ error() }}</div> }
      <div class="row end">
        <button class="btn primary" type="submit" [disabled]="saving()">{{ saving() ? 'Saving…' : buttonText() }}</button>
      </div>
    </form>
  `,
  styles: `
    .kinds { display: flex; gap: 6px; margin-bottom: 12px; flex-wrap: wrap; }
    .kind { border: 1px solid var(--border); background: #fff; border-radius: 99px; padding: 5px 12px; cursor: pointer; font: 500 13px Inter, sans-serif; color: var(--muted); }
    .kind.active { background: var(--primary); border-color: var(--primary); color: #fff; }
    .when { margin-bottom: 12px; }
    .due { width: 210px; } .deal { width: 200px; }
    .end { justify-content: flex-end; }
  `,
})
export class ActivityFormComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);

  contactId = input.required<number>();
  deals = input<Deal[]>([]);
  saved = output<void>();

  readonly kinds: ActivityKind[] = ['call', 'meeting', 'email', 'task', 'note'];
  saving = signal(false);
  error = signal('');
  fieldErr = signal<Record<string, string>>({});

  form = inject(FormBuilder).nonNullable.group({
    kind: ['call' as ActivityKind],
    subject: ['', [Validators.required, Validators.maxLength(200)]],
    due: [tomorrowAt10()],
    done: [false],
    deal_id: [0],
    notes: [''],
  });

  icon = (k: string) => KIND_ICON[k];
  placeholder = () => ({ call: 'e.g. Follow-up call on proposal', meeting: 'e.g. Product demo at their office', email: 'e.g. Send revised quotation', task: 'e.g. Prepare contract draft', note: 'Write a note…' })[this.form.value.kind!];
  buttonText = () => (this.form.value.kind === 'note' ? 'Add note' : this.form.value.done ? 'Log activity' : 'Schedule');

  setKind(k: ActivityKind): void {
    this.form.patchValue({ kind: k });
  }

  async save(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.error.set('');
    this.fieldErr.set({});
    try {
      await this.api.post('/activities', {
        kind: v.kind, subject: v.subject, notes: v.notes, contact_id: this.contactId(), deal_id: v.deal_id,
        done: v.done, due_at: v.kind === 'note' || v.done || !v.due ? '' : new Date(v.due).toISOString(),
      });
      this.toast.show(v.kind === 'note' ? 'Note added' : v.done ? 'Activity logged' : 'Follow-up scheduled');
      this.form.reset({ kind: v.kind, subject: '', due: tomorrowAt10(), done: false, deal_id: 0, notes: '' });
      this.saved.emit();
    } catch (e) {
      const err = readError(e);
      this.error.set(err.message);
      this.fieldErr.set(err.fields);
    } finally {
      this.saving.set(false);
    }
  }
}

/** Default due time: tomorrow 10:00 local, formatted for <input type="datetime-local">. */
function tomorrowAt10(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}
