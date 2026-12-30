import { Routes } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './core/guards';

// Every page is lazy-loaded, so the first download stays small.
export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./features/login/login').then((m) => m.LoginComponent) },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./features/layout/shell').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', title: 'Dashboard · LeadDesk', loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.DashboardComponent) },
      { path: 'pipeline', title: 'Pipeline · LeadDesk', loadComponent: () => import('./features/pipeline/pipeline').then((m) => m.PipelineComponent) },
      { path: 'contacts', title: 'Contacts · LeadDesk', loadComponent: () => import('./features/contacts/contacts').then((m) => m.ContactsComponent) },
      { path: 'contacts/:id', title: 'Contact · LeadDesk', loadComponent: () => import('./features/contacts/contact-detail').then((m) => m.ContactDetailComponent) },
      { path: 'tasks', title: 'Tasks · LeadDesk', loadComponent: () => import('./features/tasks/tasks').then((m) => m.TasksComponent) },
      { path: 'team', title: 'Team · LeadDesk', canActivate: [adminGuard], loadComponent: () => import('./features/team/team').then((m) => m.TeamComponent) },
    ],
  },
  { path: '**', redirectTo: '' },
];
