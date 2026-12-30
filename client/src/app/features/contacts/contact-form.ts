import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/lookup.service';
import { Contact, SOURCES } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { DialogComponent } from '../../shared/dialog';

@Component({
  selector: 'app-contact-form',
  imports: [ReactiveFormsModule, DialogComponent],
  template: `
    <app-dialog [title]="contact() ? 'Edit contact' : 'New contact'" (closed)="closed.emit()">
      <form [formGroup]="form" (ngSubmit)="save()" id="contactForm">
        @if (error()) { <div class="alert error">{{ error() }}</div> }
        <div class="form-grid">
          @for (f of fields; track f.key) {
            <div class="field" [class.full]="f.key === 'name'">
              <label [for]="f.key">{{ f.label }}</label>
              <input [id]="f.key" class="input" [type]="f.type" [formControlName]="f.key" [placeholder]="f.placeholder" [class.invalid]="fieldErr()[f.key]" />
              @if (fieldErr()[f.key]) { <span class="error-text">{{ fieldErr()[f.key] }}</span> }
            </div>
          }
          <div class="field">
            <label for="source">Lead source</label>
            <select id="source" class="input cap" formControlName="source">
              @for (s of sources; track s) { <option [value]="s">{{ s }}</option> }
            </select>
          </div>
          @if (auth.isAdmin()) {
            <div class="field">
              <label for="owner">Owner</label>
              <select id="owner" class="input" formControlName="owner_id">
                <option [ngValue]="0">{{ contact() ? 'Keep current' : 'Me' }}</option>
                @for (u of lookup.users(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }
              </select>
            </div>
          }
        </div>
      </form>
      <ng-container footer>
        <button type="button" class="btn" (click)="closed.emit()">Cancel</button>
        <button type="submit" form="contactForm" class="btn primary" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button>
      </ng-container>
    </app-dialog>
  `,
})
export class ContactFormComponent implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lookup = inject(LookupService);

  contact = input<Contact | null>(null);
  saved = output<Contact>();
  closed = output<void>();

  readonly sources = SOURCES;
  readonly fields = [
    { key: 'name', label: 'Name', type: 'text', placeholder: 'Full name' },
    { key: 'company', label: 'Company', type: 'text', placeholder: '' },
    { key: 'city', label: 'City', type: 'text', placeholder: '' },
    { key: 'email', label: 'Email', type: 'email', placeholder: 'name@company.com' },
    { key: 'phone', label: 'Phone', type: 'tel', placeholder: '+91 98765 43210' },
  ] as const;

  form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    company: [''],
    city: [''],
    email: ['', Validators.email],
    phone: [''],
    source: ['website'],
    owner_id: [0],
  });
  saving = signal(false);
  error = signal('');
  fieldErr = signal<Record<string, string>>({});

  ngOnInit(): void {
    if (this.auth.isAdmin()) this.lookup.loadUsers();
    const c = this.contact();
    if (c) {
      this.form.patchValue({ name: c.name, company: c.company ?? '', city: c.city ?? '', email: c.email ?? '', phone: c.phone ?? '', source: c.source });
    }
  }

  async save(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.saving.set(true);
    this.error.set('');
    this.fieldErr.set({});
    try {
      const c = this.contact();
      const body = this.form.getRawValue();
      const result = c ? await this.api.put<Contact>(`/contacts/${c.id}`, body) : await this.api.post<Contact>('/contacts', body);
      this.toast.show(c ? 'Contact updated' : 'Contact added');
      this.saved.emit(result);
    } catch (e) {
      const err = readError(e);
      this.error.set(err.message);
      this.fieldErr.set(err.fields);
    } finally {
      this.saving.set(false);
    }
  }
}
