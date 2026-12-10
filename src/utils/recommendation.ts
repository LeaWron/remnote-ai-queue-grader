import type { QueueInteractionScore } from '@remnote/plugin-sdk';
export const RECOMMEND_MESSAGE_TYPE = 'ai-queue-grader:recommend';
export function recommendationMessageScore(event: unknown): QueueInteractionScore | null | undefined {
  if (!event || typeof event !== 'object') return undefined;
  // SDK callback is untyped; support the event envelope and direct payload.
  const payload = 'message' in event ? event.message : event;
  if (!payload || typeof payload !== 'object' || !('type' in payload) || payload.type !== RECOMMEND_MESSAGE_TYPE || !('score' in payload)) return undefined;
  const score = payload.score;
  if (score === null) return null;
  return score === 0 || score === 0.5 || score === 1 || score === 1.5 ? score : undefined;
}
/** Serialize RPC writes and skip superseded writes that have not started yet. */
export function createLatestAsyncWriter<T>(write: (value: T) => Promise<void>) {
  let revision = 0, pending = Promise.resolve();
  return (value: T): Promise<void> => {
    const version = ++revision;
    const operation = pending.then(async () => { if (version === revision) await write(value); });
    // A failed RPC must not prevent future clears or updates.
    pending = operation.catch(() => {});
    return operation;
  };
}
