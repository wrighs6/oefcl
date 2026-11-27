/**
 * Run `fn` over `items` with at most `limit` calls in flight. Results are
 * delivered to `onResult` in completion order. Stops starting new items once
 * `shouldStop()` returns true (e.g. the client disconnected).
 */
export async function forEachWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
  onResult: (result: R, item: T) => void | Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !shouldStop()) {
      const item = items[next++]!;
      await onResult(await fn(item), item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}
