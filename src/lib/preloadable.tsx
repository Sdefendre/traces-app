import { useEffect, useSyncExternalStore, type ComponentType } from 'react';
import { runInBackground } from './background-task';

interface LoadState<P> {
  Component?: ComponentType<P>;
  error?: unknown;
}

/**
 * Code-split a component that can also be loaded before it is first shown.
 *
 * React.lazy and next/dynamic suspend on first render even when the chunk is
 * already loaded, and React then holds the empty fallback for about 300ms.
 * That also delays mount effects, so a dialog cannot see which element had
 * focus when it opened. Once loaded, this renders in the same commit.
 */
export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>) {
  let state: LoadState<P> = {};
  let pending: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  const update = (next: LoadState<P>) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const getState = () => state;

  function preload(): Promise<void> {
    pending ??= load().then(
      (Component) => update({ Component }),
      (error: unknown) => update({ error })
    );
    return pending;
  }

  function Preloadable(props: P) {
    const { Component, error } = useSyncExternalStore(subscribe, getState, getState);
    useEffect(() => {
      void preload();
    }, []);
    // Let the nearest ErrorBoundary report a chunk that failed to load.
    if (error) throw error;
    return Component ? <Component {...props} /> : null;
  }

  return Object.assign(Preloadable, { preload });
}

/** Load components in the background after mount. Pass a module-level array. */
export function usePreload(components: ReadonlyArray<{ preload: () => Promise<void> }>) {
  useEffect(() => {
    // One task per chunk so evaluating them does not become one long task.
    const cancels = components.map(({ preload }) => runInBackground(() => void preload()));
    return () => cancels.forEach((cancel) => cancel());
  }, [components]);
}
