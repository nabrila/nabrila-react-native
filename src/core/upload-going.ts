import type { Scheduler, TimerHandle } from './ports.ts';

const STEADY_MS = 1000;

/**
 * Tells, once, that an upload is really on its way, and not only started: the connection is open
 * (it took bytes of the report, which it does only after the server answered the handshake) and a
 * second later it still moves, or holds the whole report. Without a network, or on one that hangs
 * at the start, it never tells. An attempt that fails starts over. A port of `UploadGoing` in
 * `early_link.dart`.
 */
export class UploadGoing {
  private timer: TimerHandle | null = null;
  private steady = false;
  private tookAll = false;
  private over = false;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly onGoing: () => void
  ) {}

  /** The connection took a piece of the report; `last` when it was the last. */
  took = (last: boolean): void => {
    if (this.over) return;
    this.tookAll = last;
    if (this.steady) return this.tell();
    this.timer ??= this.scheduler.set(() => {
      this.steady = true;
      if (this.tookAll) this.tell();
    }, STEADY_MS);
  };

  /** The attempt failed; another one may follow. */
  restart(): void {
    if (this.timer !== null) this.scheduler.clear(this.timer);
    this.timer = null;
    this.steady = false;
    this.tookAll = false;
  }

  /** The upload ended: there is nothing left to tell. */
  stop(): void {
    this.restart();
    this.over = true;
  }

  private tell(): void {
    this.stop();
    this.onGoing();
  }
}
