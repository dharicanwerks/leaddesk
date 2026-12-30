import { Component, computed, input } from '@angular/core';
import { STAGE_LABEL } from '../core/format';

const COLORS: Record<string, string> = {
  new: 'grey', contacted: 'blue', proposal: 'violet', negotiation: 'amber', won: 'green', lost: 'red',
  website: 'blue', referral: 'green', call: 'teal', event: 'violet', social: 'amber', other: 'grey',
  admin: 'violet', sales: 'blue', meeting: 'violet', email: 'blue', task: 'amber', note: 'grey',
};

/** Coloured pill for stages, sources, roles and activity types. */
@Component({
  selector: 'app-badge',
  template: `<span class="badge cap {{ color() }}">{{ label() }}</span>`,
})
export class BadgeComponent {
  value = input.required<string>();
  color = computed(() => COLORS[this.value()] || 'grey');
  label = computed(() => STAGE_LABEL[this.value()] || this.value());
}
