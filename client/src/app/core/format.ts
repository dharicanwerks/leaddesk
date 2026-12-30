import { Pipe, PipeTransform } from '@angular/core';

const inrFull = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

/** ₹12,50,000 (Indian digit grouping). */
export function inr(v: number): string {
  return inrFull.format(v || 0);
}

/** Short Indian format for cards and charts: ₹45k, ₹12.5L, ₹1.2Cr. */
export function inrShort(v: number): string {
  v = v || 0;
  if (v >= 1e7) return '₹' + trim(v / 1e7) + 'Cr';
  if (v >= 1e5) return '₹' + trim(v / 1e5) + 'L';
  if (v >= 1e3) return '₹' + Math.round(v / 1e3) + 'k';
  return '₹' + v;
}
const trim = (n: number) => n.toFixed(n >= 100 ? 0 : 1).replace(/\.0$/, '');

@Pipe({ name: 'inr' })
export class InrPipe implements PipeTransform {
  transform(v: number, short = false): string {
    return short ? inrShort(v) : inr(v);
  }
}

/** "in 3 days", "2 hours ago", "today 4:30 pm". */
@Pipe({ name: 'when' })
export class WhenPipe implements PipeTransform {
  transform(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    const now = new Date();
    const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    const day = (x: Date) => Math.floor(new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() / 864e5);
    const diff = day(d) - day(now);
    if (diff === 0) return 'Today ' + time;
    if (diff === 1) return 'Tomorrow ' + time;
    if (diff === -1) return 'Yesterday ' + time;
    if (Math.abs(diff) < 7) return (diff > 0 ? 'In ' : '') + Math.abs(diff) + ' days' + (diff < 0 ? ' ago' : '');
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }
}

export const STAGE_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', proposal: 'Proposal', negotiation: 'Negotiation', won: 'Won', lost: 'Lost',
};

export const KIND_ICON: Record<string, string> = {
  call: '☎', meeting: '◷', email: '✉', task: '✓', note: '✎',
};
