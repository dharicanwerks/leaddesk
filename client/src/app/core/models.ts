export type Role = 'admin' | 'sales';
export interface User { id: number; name: string; email: string; role: Role; created_at?: string }
export interface UserOption { id: number; name: string; role: Role }
export interface UserStats extends User { contacts: number; open_deals: number; open_value: number; won_value_90d: number }

export type Source = 'website' | 'referral' | 'call' | 'event' | 'social' | 'other';
export const SOURCES: Source[] = ['website', 'referral', 'call', 'event', 'social', 'other'];

export interface Contact {
  id: number; name: string; company: string | null; email: string | null; phone: string | null; city: string | null;
  source: Source; owner_id: number; owner_name: string; open_deals: number; open_value: number;
  created_at: string; updated_at: string;
}

export type Stage = 'new' | 'contacted' | 'proposal' | 'negotiation' | 'won' | 'lost';
export const STAGES: Stage[] = ['new', 'contacted', 'proposal', 'negotiation', 'won', 'lost'];
export const OPEN_STAGES: Stage[] = ['new', 'contacted', 'proposal', 'negotiation'];

export interface Deal {
  id: number; title: string; contact_id: number; contact_name: string; company: string | null;
  owner_id: number; owner_name: string; stage: Stage; value: number; expected_close: string | null;
  lost_reason: string | null; closed_at: string | null; version: number; created_at: string; updated_at: string;
}
export interface DealEvent { from_stage: Stage | null; to_stage: Stage; user_name: string | null; at: string }

export type ActivityKind = 'call' | 'meeting' | 'email' | 'task' | 'note';
export interface Activity {
  id: number; kind: ActivityKind; subject: string; notes: string | null; due_at: string | null; done_at: string | null;
  contact_id: number; contact_name: string; deal_id: number | null; deal_title: string | null;
  owner_id: number; owner_name: string; overdue: boolean; created_at: string;
}

export interface TimelineItem {
  type: 'activity' | 'stage'; kind: string; title: string; detail: string | null; user_name: string | null;
  at: string; done: boolean; deal_title: string | null;
}

export interface ContactDetail { contact: Contact; deals: Deal[]; timeline: TimelineItem[]; openActivities: Activity[] }

export interface Paged<T> { data: T[]; page: number; pageSize: number; total: number }
export interface ActivityPage extends Paged<Activity> { counts: { overdue: number; today: number; upcoming: number } }

export interface Dashboard {
  totals: {
    open_value: number; open_deals: number; won_this_month: number; won_deals_this_month: number;
    win_rate: number; overdue_tasks: number; contacts: number;
  };
  byStage: { stage: Stage; count: number; value: number }[];
  wonByMonth: { month: string; won: number; deals: number }[];
  reps: { id: number; name: string; won: number; won_deals: number; open: number }[] | null;
  myTasks: Activity[] | null;
}

export interface ImportResult { imported: number; skipped: number; errors: { row: number; message: string }[] | null }

/** Error body returned by the API. */
export interface ApiError { error: string; message: string; details?: { field: string; message: string }[] }
