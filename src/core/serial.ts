/** Runs jobs one at a time, in order; a failed job never blocks the next ones. */
export class SerialQueue {
  private last: Promise<void> = Promise.resolve();

  run<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work);
    this.last = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }
}
