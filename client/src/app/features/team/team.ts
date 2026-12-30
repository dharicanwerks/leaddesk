import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ApiService, readError } from '../../core/api.service';
import { LookupService } from '../../core/lookup.service';
import { UserStats } from '../../core/models';
import { InrPipe, WhenPipe } from '../../core/format';
import { ToastService } from '../../core/toast.service';
import { BadgeComponent } from '../../shared/badge';
import { DialogComponent } from '../../shared/dialog';

/** Admin only: team members with their numbers, and adding a new member. */
@Component({
  selector: 'app-team',
  imports: [ReactiveFormsModule, InrPipe, WhenPipe, BadgeComponent, DialogComponent],
  template: `
    <div class="page-head">
      <div><h1>Team</h1><p>Sales reps only see their own contacts, deals and tasks. Admins see everything.</p></div>
      <button class="btn primary" (click)="adding.set(true)">+ Add member</button>
    </div>
    @if (error()) { <div class="alert error">{{ error() }}</div> }
    <div class="card flush table-wrap" data-tour="team-table">
      <table class="table">
        <thead><tr><th>Name</th><th>Role</th><th class="num">Contacts</th><th class="num">Open deals</th><th class="num">Open value</th><th class="num">Won (90 days)</th><th>Joined</th></tr></thead>
        <tbody>
          @for (u of users(); track u.id) {
            <tr>
              <td><div class="name">{{ u.name }}</div><div class="muted small">{{ u.email }}</div></td>
              <td><app-badge [value]="u.role" /></td>
              <td class="num">{{ u.contacts }}</td>
              <td class="num">{{ u.open_deals }}</td>
              <td class="num">{{ u.open_value | inr }}</td>
              <td class="num">{{ u.won_value_90d | inr }}</td>
              <td class="muted small">{{ u.created_at ?? null | when }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>

    @if (adding()) {
      <app-dialog title="Add team member" (closed)="adding.set(false)">
        <form [formGroup]="form" (ngSubmit)="save()" id="userForm">
          @if (formError()) { <div class="alert error">{{ formError() }}</div> }
          <div class="field">
            <label for="name">Name</label>
            <input id="name" class="input" formControlName="name" />
            @if (fieldErr()['name']) { <span class="error-text">{{ fieldErr()['name'] }}</span> }
          </div>
          <div class="field">
            <label for="email">Email</label>
            <input id="email" class="input" type="email" formControlName="email" />
            @if (fieldErr()['email']) { <span class="error-text">{{ fieldErr()['email'] }}</span> }
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="password">Password</label>
              <input id="password" class="input" type="password" formControlName="password" autocomplete="new-password" />
              <span class="muted tiny">8+ characters with a letter and a number</span>
              @if (fieldErr()['password']) { <span class="error-text">{{ fieldErr()['password'] }}</span> }
            </div>
            <div class="field">
              <label for="role">Role</label>
              <select id="role" class="input" formControlName="role">
                <option value="sales">Sales rep</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
        </form>
        <ng-container footer>
          <button type="button" class="btn" (click)="adding.set(false)">Cancel</button>
          <button type="submit" form="userForm" class="btn primary" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Add member' }}</button>
        </ng-container>
      </app-dialog>
    }
  `,
  styles: `.name { font-weight: 600; } .small { font-size: 12px; } .tiny { font-size: 12px; }`,
})
export class TeamComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private lookup = inject(LookupService);

  users = signal<UserStats[]>([]);
  error = signal('');
  adding = signal(false);
  saving = signal(false);
  formError = signal('');
  fieldErr = signal<Record<string, string>>({});

  form = inject(FormBuilder).nonNullable.group({
    name: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
    role: ['sales'],
  });

  constructor() {
    this.load();
  }

  async load(): Promise<void> {
    try {
      this.users.set(await this.api.get<UserStats[]>('/users'));
    } catch (e) {
      this.error.set(readError(e).message);
    }
  }

  async save(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.saving.set(true);
    this.formError.set('');
    this.fieldErr.set({});
    try {
      await this.api.post('/users', this.form.getRawValue());
      this.toast.show('Team member added');
      this.adding.set(false);
      this.form.reset();
      this.lookup.loadUsers(true);
      this.load();
    } catch (e) {
      const err = readError(e);
      this.formError.set(err.message);
      this.fieldErr.set(err.fields);
    } finally {
      this.saving.set(false);
    }
  }
}
