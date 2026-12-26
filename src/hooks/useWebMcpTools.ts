import { useEffect } from 'react';
import { registerTracesAppWebMcp } from '@/lib/webmcp';

interface BackgroundScheduler {
  postTask<T>(
    callback: () => T,
    options?: { priority?: 'user-blocking' | 'user-visible' | 'background'; signal?: AbortSignal }
  ): Promise<T>;
}

/**
 * Feature-detect WebMCP and register in-app tools at background priority so
 * initial workspace mount and paint run first.
 * No-ops when neither document.modelContext nor navigator.modelContext has registerTool.
 */
export function useWebMcpTools() {
  useEffect(() => {
    const controller = new AbortController();
    let unregister: (() => void) | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

    const run = () => {
      if (controller.signal.aborted) return;
      unregister = registerTracesAppWebMcp();
    };

    const scheduler = (globalThis as { scheduler?: BackgroundScheduler }).scheduler;
    if (scheduler && typeof scheduler.postTask === 'function') {
      void scheduler.postTask(run, { priority: 'background', signal: controller.signal }).catch(() => {});
    } else {
      fallbackTimer = setTimeout(run, 0);
    }

    return () => {
      controller.abort();
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      unregister?.();
    };
  }, []);
}
