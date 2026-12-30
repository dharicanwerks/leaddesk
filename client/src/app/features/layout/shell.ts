import { Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { TourService } from '../../core/tour.service';
import { TourComponent } from '../../shared/tour';

/** App frame: sidebar navigation + top bar + routed page. */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TourComponent],
  template: `
    <div class="shell" [class.open]="menuOpen()">
      <aside>
        <div class="brand"><span class="logo">LD</span> LeadDesk</div>
        <nav (click)="menuOpen.set(false)">
          @for (item of nav; track item.path) {
            @if (!item.admin || auth.isAdmin()) {
              <a [routerLink]="item.path" routerLinkActive="active"><span class="ic">{{ item.icon }}</span>{{ item.label }}</a>
            }
          }
        </nav>
      </aside>
      <div class="main">
        <header>
          <button class="icon-btn menu" (click)="menuOpen.set(!menuOpen())" aria-label="Menu">☰</button>
          <span class="spacer"></span>
          <button class="btn sm tour-btn" (click)="tour.start()" title="Guided tour of the sales flow">▶ Tour</button>
          <div class="user" data-tour="user-menu">
            <div class="avatar">{{ auth.user()?.name?.charAt(0) }}</div>
            <div>
              <div class="name">{{ auth.user()?.name }}</div>
              <div class="role">{{ auth.user()?.role === 'sales' ? 'Sales rep' : 'Admin' }}</div>
            </div>
          </div>
          <button class="btn sm" (click)="auth.logout()">Log out</button>
        </header>
        <main><router-outlet /></main>
      </div>
    </div>
    <app-tour />
  `,
  styles: `
    .shell { display: flex; min-height: 100vh; }
    aside { width: 232px; background: var(--sidebar); color: #c9d1e4; padding: 18px 12px; flex-shrink: 0; position: sticky; top: 0; height: 100vh; }
    .brand { display: flex; align-items: center; gap: 10px; color: #fff; font-weight: 700; font-size: 17px; padding: 4px 10px 22px; }
    .logo { width: 30px; height: 30px; border-radius: 8px; background: var(--primary); display: grid; place-items: center; font-size: 12px; }
    nav a { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 8px; color: #c9d1e4; margin-bottom: 2px; font-weight: 500; }
    nav a:hover { background: rgba(255,255,255,.06); color: #fff; }
    nav a.active { background: var(--primary); color: #fff; }
    .ic { width: 18px; text-align: center; }
    .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    header { height: 60px; background: var(--surface); border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 14px; padding: 0 24px; position: sticky; top: 0; z-index: 10; }
    .user { display: flex; align-items: center; gap: 10px; }
    .avatar { width: 32px; height: 32px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); display: grid; place-items: center; font-weight: 700; }
    .name { font-weight: 600; font-size: 13px; } .role { font-size: 12px; color: var(--muted); text-transform: capitalize; }
    main { padding: 24px; max-width: 1400px; width: 100%; }
    .menu { display: none; }
    .tour-btn { color: var(--primary); border-color: var(--primary-soft); background: var(--primary-soft); }
    @media (max-width: 900px) {
      aside { position: fixed; left: -240px; z-index: 40; transition: left .2s; }
      .shell.open aside { left: 0; box-shadow: 0 0 40px rgba(0,0,0,.3); }
      .menu { display: block; }
      main { padding: 16px; }
    }
  `,
})
export class ShellComponent {
  auth = inject(AuthService);
  tour = inject(TourService);
  menuOpen = signal(false);

  constructor() {
    // First visit on this browser: start the guided tour automatically.
    if (!this.tour.seen) setTimeout(() => this.tour.start(), 600);
  }

  nav = [
    { path: '/dashboard', label: 'Dashboard', icon: '▦' },
    { path: '/pipeline', label: 'Pipeline', icon: '▥' },
    { path: '/contacts', label: 'Contacts', icon: '☺' },
    { path: '/tasks', label: 'Tasks', icon: '✓' },
    { path: '/team', label: 'Team', icon: '⚙', admin: true },
  ];
}
