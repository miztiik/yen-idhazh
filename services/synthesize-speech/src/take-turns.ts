/** In what order do the service's requests use the CPU? */

// One at a time, so models never compete for cores and each request's timings are its own.
export function createTurns() {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    take<T>(work: () => Promise<T>): Promise<T> {
      const turn = queue.then(work);
      queue = turn.catch(() => {});
      return turn;
    },
    drain: () => queue,
  };
}
