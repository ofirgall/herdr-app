/**
 * Tracker activation (design: zero cost when nobody looks). Trackers register `onActivate`;
 * they start when the first event stream opens and stop `lingerMs` (60 s) after the last one
 * closes. A stream that opens during the linger keeps them running.
 */
export const LINGER_MS = 60_000;

type Hook = () => void | Promise<void>;

export class Activation {
  private starts: Hook[] = [];
  private stops: Hook[] = [];
  private open = 0;
  private _active = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private opts: { lingerMs?: number; log?: (line: string) => void } = {}) {}

  get active(): boolean { return this._active; }
  get streams(): number { return this.open; }

  /** `fn` runs when the trackers start. If they already run, it runs now. */
  onActivate(fn: Hook): void {
    this.starts.push(fn);
    if (this._active) this.run([fn]);
  }
  /** `fn` runs when the trackers stop (after the linger) and at shutdown. */
  onDeactivate(fn: Hook): void { this.stops.push(fn); }

  streamOpened(): void {
    this.open++;
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this._active) {
      this._active = true;
      this.run(this.starts);
    }
  }

  streamClosed(): void {
    this.open = Math.max(0, this.open - 1);
    if (this.open > 0 || !this._active || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.open === 0) this.deactivate();
    }, this.opts.lingerMs ?? LINGER_MS);
    this.timer.unref?.();
  }

  /** Stops the trackers now (shutdown). */
  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this._active) this.deactivate();
  }

  private deactivate(): void {
    this._active = false;
    this.run(this.stops);
  }

  private run(hooks: Hook[]): void {
    for (const h of hooks) {
      try { Promise.resolve(h()).catch((e) => this.opts.log?.(`data: tracker hook failed: ${e}`)); } catch (e) { this.opts.log?.(`data: tracker hook failed: ${e}`); }
    }
  }
}
