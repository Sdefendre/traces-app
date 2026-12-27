interface BackgroundScheduler {
  postTask<T>(
    callback: () => T,
    options?: { priority?: 'user-blocking' | 'user-visible' | 'background'; signal?: AbortSignal }
  ): Promise<T>;
}

/**
 * Run a task after input and rendering work. Falls back to a timer where
 * scheduler.postTask is unavailable. Returns a function that cancels it.
 */
export function runInBackground(task: () => void): () => void {
  const scheduler = (globalThis as { scheduler?: BackgroundScheduler }).scheduler;
  if (scheduler && typeof scheduler.postTask === 'function') {
    const controller = new AbortController();
    void scheduler
      .postTask(task, { priority: 'background', signal: controller.signal })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) console.error('Background task failed:', err);
      });
    return () => controller.abort();
  }
  const timer = setTimeout(task, 0);
  return () => clearTimeout(timer);
}
