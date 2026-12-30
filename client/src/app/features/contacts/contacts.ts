import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService, readError } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/lookup.service';
import { Contact, Paged, SOURCES } from '../../core/models';
import { InrPipe, WhenPipe } from '../../core/format';
import { BadgeComponent } from '../../shared/badge';
import { PagerComponent } from '../../shared/pager';
import { ContactFormComponent } from './contact-form';
import { ImportDialogComponent } from './import-dialog';

@Component({
  selector: 'app-contacts',
  imports: [FormsModule, InrPipe, WhenPipe, BadgeComponent, PagerComponent, ContactFormComponent, ImportDialogComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Contacts</h1>
        <p>{{ auth.isAdmin() ? 'All leads and customers' : 'Your leads and customers' }}</p>
      </div>
      <div class="row" data-tour="contacts-actions">
        <button class="btn" (click)="importing.set(true)">⇪ Import CSV</button>
        <button class="btn primary" (click)="creating.set(true)">+ New contact</button>
      </div>
    </div>

    <div class="card flush" data-tour="contacts-table">
      <div class="row filters">
        <input class="input search" type="search" placeholder="Search name, company or email" [ngModel]="q()" (ngModelChange)="search($event)" />
        <select class="input cap narrow" [ngModel]="source()" (ngModelChange)="source.set($event); reload()">
          <option value="">All sources</option>
          @for (s of sources; track s) { <option [value]="s">{{ s }}</option> }
        </select>
        @if (auth.isAdmin()) {
          <select class="input narrow" [ngModel]="owner()" (ngModelChange)="owner.set($event); reload()">
            <option [ngValue]="0">All owners</option>
            @for (u of lookup.users(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }
          </select>
        }
      </div>
      @if (error()) { <div class="alert error">{{ error() }}</div> }
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Name</th><th>Company</th><th>City</th><th>Source</th><th class="num">Open deals</th>
              @if (auth.isAdmin()) { <th>Owner</th> }<th>Updated</th></tr>
          </thead>
          <tbody>
            @for (c of page()?.data; track c.id) {
              <tr class="clickable" (click)="open(c)">
                <td><div class="name">{{ c.name }}</div><div class="muted small">{{ c.email || c.phone || '—' }}</div></td>
                <td>{{ c.company || '—' }}</td>
                <td>{{ c.city || '—' }}</td>
                <td><app-badge [value]="c.source" /></td>
                <td class="num nowrap">@if (c.open_deals) { {{ c.open_deals }} · {{ c.open_value | inr: true }} } @else { <span class="muted">—</span> }</td>
                @if (auth.isAdmin()) { <td>{{ c.owner_name }}</td> }
                <td class="muted small nowrap">{{ c.updated_at | when }}</td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="empty">{{ loading() ? 'Loading…' : 'No contacts found.' }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (page(); as p) { <app-pager [page]="p.page" [pageSize]="p.pageSize" [total]="p.total" (pageChange)="pageNo.set($event); load()" /> }
    </div>

    @if (creating()) {
      <app-contact-form (saved)="creating.set(false); open($event)" (closed)="creating.set(false)" />
    }
    @if (importing()) {
      <app-import-dialog (done)="importing.set(false); reload()" (closed)="importing.set(false)" />
    }
  `,
  styles: `
    .filters { padding: 14px; border-bottom: 1px solid var(--border); }
    .search { max-width: 300px; } .narrow { width: 160px; }
    .name { font-weight: 600; } .small { font-size: 12px; } .nowrap { white-space: nowrap; }
    .filters + .alert { margin: 14px; }
  `,
})
export class ContactsComponent {
  private api = inject(ApiService);
  private router = inject(Router);
  auth = inject(AuthService);
  lookup = inject(LookupService);

  readonly sources = SOURCES;
  page = signal<Paged<Contact> | null>(null);
  loading = signal(false);
  error = signal('');
  q = signal('');
  source = signal('');
  owner = signal(0);
  pageNo = signal(1);
  creating = signal(false);
  importing = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    if (this.auth.isAdmin()) this.lookup.loadUsers();
    this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.page.set(await this.api.get<Paged<Contact>>('/contacts', {
        q: this.q(), source: this.source(), owner: this.owner() || null, page: this.pageNo(), pageSize: 15,
      }));
      this.error.set('');
    } catch (e) {
      this.error.set(readError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  reload(): void {
    this.pageNo.set(1);
    this.load();
  }

  search(v: string): void {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reload(), 300);
  }

  open(c: Contact): void {
    this.router.navigate(['/contacts', c.id]);
  }
}
