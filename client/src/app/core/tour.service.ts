import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { Contact, Paged } from './models';

export interface TourStep {
  /** Page to show; a function can look up the URL (e.g. a real contact id). */
  route?: string | (() => Promise<string>);
  /** CSS selector of the element to highlight. No target = centred message. */
  target?: string;
  title: string;
  text: string;
  role?: 'admin' | 'sales';
}

const SEEN_KEY = 'leaddesk.tourSeen';

/** Guided walkthrough of the sales flow: contact → deal → follow-ups → pipeline → won. */
@Injectable({ providedIn: 'root' })
export class TourService {
  private router = inject(Router);
  private api = inject(ApiService);
  private auth = inject(AuthService);

  readonly active = signal(false);
  readonly index = signal(0);
  /** Viewport rectangle of the highlighted element (null = centred message). */
  readonly rect = signal<DOMRect | null>(null);
  readonly busy = signal(false);

  private element: Element | null = null;
  /** Re-measures when the highlighted element grows (e.g. a table finishes loading). */
  private resizer = new ResizeObserver(() => this.measure());
  private run = 0; // cancels stale navigation when the user clicks quickly
  private contactUrl: string | null = null;

  private readonly all: TourStep[] = [
    {
      route: '/dashboard',
      title: 'Welcome to LeadDesk 👋',
      text: 'LeadDesk is a small sales CRM. This 2-minute tour follows one sale from the first contact to a won deal. Use the buttons below or the ← → arrow keys.',
    },
    {
      route: '/dashboard', target: '[data-tour="kpis"]',
      title: 'Your numbers at a glance',
      text: '"Open pipeline" is the value of deals still in progress. "Won this month" and "Win rate" show results. "Overdue tasks" are follow-ups that were missed.',
    },
    {
      route: '/dashboard', target: '[data-tour="stages"]',
      title: 'Where the money is',
      text: 'Pipeline by stage shows how many deals, and how much value, sit at each step of the sales process.',
    },
    {
      route: '/contacts', target: '[data-tour="contacts-table"]',
      title: 'Step 1 · Contacts (leads)',
      text: 'Every sale starts with a contact. Each one has a lead source (website, referral, call…) and an owner: the sales rep responsible for them.',
    },
    {
      route: '/contacts', target: '[data-tour="contacts-actions"]',
      title: 'Add or import leads',
      text: 'Add a single contact, or import many at once from a CSV file. The server checks every row and skips emails that already exist.',
    },
    {
      route: () => this.sampleContactUrl(), target: '[data-tour="contact-deals"]',
      title: 'Step 2 · Create a deal',
      text: 'When a lead shows real interest, open a deal for them with its value and expected close date. One contact can have several deals.',
    },
    {
      route: () => this.sampleContactUrl(), target: '[data-tour="log-activity"]',
      title: 'Step 3 · Log calls and plan follow-ups',
      text: 'Record a call, meeting, email or note, or schedule a follow-up with a due date. Scheduled items appear on the Tasks page.',
    },
    {
      route: () => this.sampleContactUrl(), target: '[data-tour="timeline"]',
      title: 'The full history in one place',
      text: 'The timeline shows every activity and stage change for this contact, so anyone on the team can pick up where a colleague left off.',
    },
    {
      route: '/pipeline', target: '[data-tour="board"]',
      title: 'Step 4 · Move deals through the pipeline',
      text: 'Each column is a stage: New → Contacted → Proposal → Negotiation → Won or Lost. Drag a card to the next column as the deal progresses.',
    },
    {
      route: '/pipeline', target: '.board article.deal',
      title: 'Deal cards',
      text: 'Click a card to edit it, see its stage history, or mark it Won or Lost. Marking a deal Lost asks for a reason, so the team can learn why deals are lost.',
    },
    {
      route: '/tasks', target: '[data-tour="task-tabs"]',
      title: 'Step 5 · Never miss a follow-up',
      text: 'Overdue, Today and Upcoming list what to do next. Tick a task when it is done and it moves to Done.',
    },
    {
      route: '/team', target: '[data-tour="team-table"]', role: 'admin',
      title: 'Team and roles',
      text: "Admins see everyone's data, reassign owners and add members. Sales reps only see their own contacts, deals and tasks; the server enforces this.",
    },
    {
      target: '[data-tour="user-menu"]', role: 'sales',
      title: 'Your role',
      text: 'You are signed in as a sales rep, so you only see your own contacts, deals and tasks. An admin sees the whole team.',
    },
    {
      route: '/dashboard',
      title: "That's the whole flow ✅",
      text: 'Contact → deal → follow-ups → pipeline → won. Try dragging a deal or logging a call; the demo data resets every few days. You can replay this tour from the "Tour" button at the top.',
    },
  ];

  readonly steps = computed(() => {
    const role = this.auth.user()?.role;
    return this.all.filter((s) => !s.role || s.role === role);
  });
  readonly step = computed(() => this.steps()[this.index()]);
  readonly isFirst = computed(() => this.index() === 0);
  readonly isLast = computed(() => this.index() === this.steps().length - 1);

  get seen(): boolean {
    return localStorage.getItem(SEEN_KEY) === '1';
  }

  start(): void {
    this.contactUrl = null;
    this.index.set(0);
    this.active.set(true);
    this.show();
  }

  next(): void {
    if (this.isLast()) return this.end();
    this.index.update((i) => i + 1);
    this.show();
  }

  back(): void {
    if (this.isFirst()) return;
    this.index.update((i) => i - 1);
    this.show();
  }

  end(): void {
    this.run++;
    this.active.set(false);
    this.rect.set(null);
    this.resizer.disconnect();
    this.element = null;
    localStorage.setItem(SEEN_KEY, '1');
  }

  /** Re-reads the highlighted element's position (after scroll or resize). */
  measure(): void {
    if (this.active() && this.element?.isConnected) this.rect.set(this.element.getBoundingClientRect());
  }

  private async show(): Promise<void> {
    const run = ++this.run;
    const step = this.step();
    this.busy.set(true);
    this.rect.set(null);
    this.resizer.disconnect();
    this.element = null;
    try {
      if (step.route) {
        const url = typeof step.route === 'string' ? step.route : await step.route();
        if (run !== this.run) return;
        if (this.router.url.split('?')[0] !== url) await this.router.navigateByUrl(url);
      }
      if (step.target) {
        const el = await waitFor(step.target, 6000);
        if (run !== this.run || !el) return;
        this.element = el;
        this.resizer.observe(el);
        scrollToElement(el);
        await nextFrame();
        if (run === this.run) this.measure();
      } else {
        window.scrollTo({ top: 0 });
      }
    } finally {
      if (run === this.run) this.busy.set(false);
    }
  }

  /** A real contact (preferably one with an open deal) to demonstrate the contact page. */
  private async sampleContactUrl(): Promise<string> {
    if (this.contactUrl) return this.contactUrl;
    try {
      const page = await this.api.get<Paged<Contact>>('/contacts', { pageSize: 20 });
      const c = page.data.find((x) => x.open_deals > 0) ?? page.data[0];
      this.contactUrl = c ? `/contacts/${c.id}` : '/contacts';
    } catch {
      this.contactUrl = '/contacts';
    }
    return this.contactUrl;
  }
}

/** Waits until an element exists and has a size (pages load their data asynchronously). */
function waitFor(selector: string, timeout: number): Promise<Element | null> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const check = () => {
      const el = document.querySelector(selector);
      if (el && el.getBoundingClientRect().height > 0) return resolve(el);
      if (Date.now() - startedAt > timeout) return resolve(null);
      setTimeout(check, 100);
    };
    check();
  });
}

function scrollToElement(el: Element): void {
  const r = el.getBoundingClientRect();
  const header = 72;
  const tall = r.height > window.innerHeight - header - 260;
  // Tall elements: show their top; small ones: centre them, leaving room for the popup.
  const top = tall ? r.top + window.scrollY - header - 12 : r.top + window.scrollY - (window.innerHeight - r.height) / 2 + 80;
  window.scrollTo({ top: Math.max(0, top) });
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
