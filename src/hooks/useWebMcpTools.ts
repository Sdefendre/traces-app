import { useEffect } from 'react';
import { runInBackground } from '@/lib/background-task';
import { registerTracesAppWebMcp } from '@/lib/webmcp';

/**
 * Feature-detect WebMCP and register in-app tools at background priority so
 * initial workspace mount and paint run first.
 * No-ops when neither document.modelContext nor navigator.modelContext has registerTool.
 */
export function useWebMcpTools() {
  useEffect(() => {
    let unregister: (() => void) | undefined;
    const cancel = runInBackground(() => {
      unregister = registerTracesAppWebMcp();
    });
    return () => {
      cancel();
      unregister?.();
    };
  }, []);
}
