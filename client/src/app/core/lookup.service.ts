import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { UserOption } from './models';

/** Caches small lists used by dropdowns (team members). */
@Injectable({ providedIn: 'root' })
export class LookupService {
  private api = inject(ApiService);
  readonly users = signal<UserOption[]>([]);
  private loading: Promise<void> | null = null;

  loadUsers(force = false): Promise<void> {
    if (!this.loading || force) {
      this.loading = this.api.get<UserOption[]>('/users/options').then((u) => this.users.set(u)).catch(() => { this.loading = null; });
    }
    return this.loading;
  }
}
