import { Component, inject, output, signal } from '@angular/core';
import { ApiService, readError } from '../../core/api.service';
import { ImportResult } from '../../core/models';
import { DialogComponent } from '../../shared/dialog';

const SAMPLE = `name,company,email,phone,city,source
Ravi Shankar,Sri Balaji Traders,ravi@balajitraders.example,+91 90000 12345,Madurai,referral
Fathima Begum,Green Leaf Organics,fathima@greenleaf.example,,Coimbatore,website
`;

/** Upload a CSV of leads. The server validates every row and reports problems by row number. */
@Component({
  selector: 'app-import-dialog',
  imports: [DialogComponent],
  template: `
    <app-dialog title="Import contacts from CSV" (closed)="closed.emit()">
      @if (!result()) {
        <p class="muted">Columns: <code>name, company, email, phone, city, source</code>. Only <b>name</b> is required.
          Contacts whose email already exists are skipped. Up to 500 rows.</p>
        <p><a [href]="sampleHref" download="leaddesk-sample.csv">Download a sample file</a></p>
        <label class="drop" [class.has]="fileName()">
          <input type="file" accept=".csv,text/csv" (change)="pick($event)" hidden />
          {{ fileName() || 'Choose a .csv file' }}
          @if (rows()) { <span class="muted"> · {{ rows() }} data rows</span> }
        </label>
        @if (error()) { <div class="alert error">{{ error() }}</div> }
      } @else {
        <div class="result">
          <div><strong class="green">{{ result()!.imported }}</strong><span>imported</span></div>
          <div><strong>{{ result()!.skipped }}</strong><span>skipped (duplicate email)</span></div>
          <div><strong [class.red]="errors().length">{{ errors().length }}</strong><span>rows with errors</span></div>
        </div>
        @if (errors().length) {
          <ul class="errs">
            @for (e of errors(); track e.row) { <li>Row {{ e.row }}: {{ e.message }}</li> }
          </ul>
        }
      }
      <ng-container footer>
        @if (!result()) {
          <button type="button" class="btn" (click)="closed.emit()">Cancel</button>
          <button type="button" class="btn primary" [disabled]="!text() || busy()" (click)="upload()">{{ busy() ? 'Importing…' : 'Import' }}</button>
        } @else {
          <button type="button" class="btn primary" (click)="done.emit()">Done</button>
        }
      </ng-container>
    </app-dialog>
  `,
  styles: `
    code { background: #f1f3f8; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
    .drop { display: block; border: 2px dashed var(--border); border-radius: 10px; padding: 26px; text-align: center; cursor: pointer; margin-bottom: 12px; }
    .drop:hover, .drop.has { border-color: var(--primary); background: var(--primary-soft); }
    .result { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; text-align: center; }
    .result div { background: #f7f8fb; border-radius: 10px; padding: 14px 8px; display: flex; flex-direction: column; gap: 4px; }
    .result strong { font-size: 24px; } .result span { font-size: 12px; color: var(--muted); }
    .green { color: var(--success); } .red { color: var(--danger); }
    .errs { margin: 14px 0 0; padding-left: 18px; max-height: 160px; overflow-y: auto; color: var(--danger); font-size: 13px; }
  `,
})
export class ImportDialogComponent {
  private api = inject(ApiService);
  closed = output<void>();
  done = output<void>();

  readonly sampleHref = 'data:text/csv;charset=utf-8,' + encodeURIComponent(SAMPLE);
  fileName = signal('');
  text = signal('');
  rows = signal(0);
  busy = signal(false);
  error = signal('');
  result = signal<ImportResult | null>(null);
  errors = () => this.result()?.errors ?? [];

  async pick(ev: Event): Promise<void> {
    const file = (ev.target as HTMLInputElement).files?.[0];
    this.error.set('');
    if (!file) return;
    if (file.size > 500 * 1024) {
      this.error.set('The file is too large (max 500 KB).');
      return;
    }
    const text = await file.text();
    this.fileName.set(file.name);
    this.text.set(text);
    this.rows.set(Math.max(0, text.trim().split(/\r?\n/).length - 1));
  }

  async upload(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      this.result.set(await this.api.postText<ImportResult>('/contacts/import', this.text()));
    } catch (e) {
      this.error.set(readError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
