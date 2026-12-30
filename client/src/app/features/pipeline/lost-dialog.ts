import { Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogComponent } from '../../shared/dialog';

const REASONS = ['Went with a cheaper vendor', 'Budget frozen this quarter', 'No response after proposal', 'Decided to build in-house'];

/** Asks why a deal was lost before moving it to the Lost column. */
@Component({
  selector: 'app-lost-dialog',
  imports: [FormsModule, DialogComponent],
  template: `
    <app-dialog [title]="'Mark “' + dealTitle() + '” as lost'" (closed)="cancelled.emit()">
      <form id="lostForm" (ngSubmit)="reason().trim() && confirmed.emit(reason().trim())">
        <div class="field">
          <label for="reason">Why was it lost?</label>
          <input id="reason" class="input" name="reason" maxlength="300" [ngModel]="reason()" (ngModelChange)="reason.set($event)" autofocus />
        </div>
        <div class="row">
          @for (r of reasons; track r) { <button type="button" class="btn sm" (click)="reason.set(r)">{{ r }}</button> }
        </div>
      </form>
      <ng-container footer>
        <button type="button" class="btn" (click)="cancelled.emit()">Cancel</button>
        <button type="submit" form="lostForm" class="btn danger solid" [disabled]="!reason().trim()">Mark lost</button>
      </ng-container>
    </app-dialog>
  `,
})
export class LostDialogComponent {
  dealTitle = input.required<string>();
  confirmed = output<string>();
  cancelled = output<void>();
  reasons = REASONS;
  reason = signal('');
}
