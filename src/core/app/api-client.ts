import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { privateReads } from "./read-lifecycle.ts";
import { resourceKey, useInitialResource } from './initial-resources';
import { receiveUndoReceipt } from '../features/issue-undo/ui/receipt';
import { isSecondaryRead, onSecondaryRefresh } from './secondary-refresh';
import { createRefreshBatch, refreshBatchSchema } from './refresh-batch';
import { onIssueSync } from './issue-sync';

const backgroundBatch = createRefreshBatch(url => fetchJson(url, refreshBatchSchema));
export async function fetchBackgroundJson<S extends z.ZodType>(url: string, schema: S, signal?: AbortSignal): Promise<z.output<S>> {
  return privateReads.read(url, async () => {
    signal?.throwIfAborted();
    const receipt = await backgroundBatch(url);
    signal?.throwIfAborted();
    if (receipt.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('vector:auth-lost'));
    if (receipt.status < 200 || receipt.status >= 300) throw new ApiError(receipt.status, receipt.body);
    return schema.parse(receipt.body);
  });
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown) {
    super(messageForBody(body));
    this.status = status;
    this.body = body;
  }
}

export async function fetchJson<S extends z.ZodType>(
  url: string,
  schema: S,
  init?: RequestInit,
): Promise<z.output<S>> {
  const load = async () => {
    const response = await fetch(url, init);
    const body: unknown = await response.json().catch(() => null);
    if(response.status===401&&typeof window!=='undefined')window.dispatchEvent(new Event('vector:auth-lost'));
    if (!response.ok) throw new ApiError(response.status, body);
    const result = schema.parse(body);
    receiveUndoReceipt(response);
    return result;
  };
  return (init?.method ?? "GET").toUpperCase() === "GET" &&
    new URL(url, "http://vector.invalid").pathname.startsWith("/api/")
    ? privateReads.read(url, load)
    : load();
}

export type ResourceState<T> = {
  data: T | null;
  error: Error | null;
  loading: boolean;
};
type ResourceSnapshot<T> = ResourceState<T> & { url: string; schema: unknown };

export function isUnavailableResourceError(error: unknown): boolean {
  return (
    error instanceof ApiError && [401, 403, 404, 410].includes(error.status)
  );
}

export function isMissingResourceError(error: unknown): boolean {
  return error instanceof ApiError && [400, 403, 404, 410].includes(error.status);
}

// Identity is checked during render, before effects run, so changing an issue
// URL cannot display the previous issue while its replacement is loading.
export function resourceStateForIdentity<T>(
  snapshot: ResourceSnapshot<T>,
  url: string,
  schema: unknown,
): ResourceState<T> {
  return snapshot.url === url && snapshot.schema === schema
    ? { data: snapshot.data, error: snapshot.error, loading: snapshot.loading }
    : { data: null, error: null, loading: true };
}

// A controller belongs to one effect/identity. Cancellation saves work; the
// sequence guard also protects against transports that ignore AbortSignal.
export function createApiResourceController<T>(
  load: (signal: AbortSignal, options: { background: boolean }) => Promise<T>,
  publish: (state: ResourceState<T>) => void,
  initial: ResourceState<T> = { data: null, error: null, loading: true },
) {
  let current = initial,
    active = true,
    sequence = 0;
  let pending: AbortController | null = null;
  const reads = new Set<Promise<void>>();
  let mutationPending = false;
  let mutationBackground = true;
  let mutationRefresh: Promise<void> | null = null;
  let cancelResume: (() => void) | null = null;
  const write = (next: ResourceState<T>) => {
    current = next;
    publish(next);
  };
  const resource = {
    async refresh({
      skipIfPending = false,
      background = false,
    }: { skipIfPending?: boolean; background?: boolean } = {}): Promise<void> {
      if (!active) return;
      if (privateReads.paused) {
        // A newly mounted non-polling resource also needs its skipped read
        // after a failed sign-out. Keep one retry and release it on disposal.
        cancelResume ??= privateReads.onResume(() => {
          cancelResume?.();
          cancelResume = null;
          void resource.refresh({ skipIfPending: true });
        });
        return;
      }
      if (skipIfPending && pending !== null) return;
      const request = ++sequence;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      let settled!: () => void;
      const finished = new Promise<void>((resolve) => { settled = resolve; });
      reads.add(finished);
      // Keep the last failure visible until a successful receipt. A retry may
      // still fail, and starting it must not briefly restore a healthy UI.
      write({ ...current, loading: current.data === null });
      try {
        const data = await load(controller.signal, { background });
        if (active && request === sequence)
          write({ data, error: null, loading: false });
      } catch (cause) {
        if (active && request === sequence) {
          const error =
            cause instanceof Error ? cause : new Error("The request failed.");
          write({
            data: isUnavailableResourceError(error) ? null : current.data,
            error,
            loading: false,
          });
        }
      } finally {
        if (pending === controller) pending = null;
        reads.delete(finished);
        settled();
      }
    },
    refreshAfterMutation({ background = false } = {}): Promise<void> {
      if (!active) return Promise.resolve();
      // A committed update invalidates an older receipt, but does not cancel
      // its admitted read. Coalesce commits while that read drains, then read
      // again; a commit during the new read queues one more current snapshot.
      ++sequence;
      mutationPending = true;
      mutationBackground &&= background;
      mutationRefresh ??= (async () => {
        try {
          while (active && mutationPending) {
            // An explicit reload may admit another read while this snapshot
            // drains. Recheck admission before taking over the next refresh.
            do { await Promise.all([...reads]); } while (active && reads.size);
            if (!active) break;
            mutationPending = false;
            const backgroundRead = mutationBackground;
            mutationBackground = true;
            await resource.refresh({ background: backgroundRead });
          }
        } finally {
          // Release ownership in the same turn as the final pending check.
          // A later commit must start a new drain, never join a settled one.
          mutationRefresh = null;
        }
      })();
      return mutationRefresh;
    },
    publishReceipt(update: (data: T | null) => T) {
      if (!active || privateReads.paused || isUnavailableResourceError(current.error)) return;
      // A committed mutation receipt supersedes every earlier list read.
      ++sequence;
      write({ data: update(current.data), error: null, loading: false });
    },
    dispose({ abortPending = true }: { abortPending?: boolean } = {}) {
      active = false;
      mutationPending = false;
      ++sequence;
      cancelResume?.();
      cancelResume = null;
      // Superseding evidence may drain an admitted transport. Retain it so a
      // later real unmount can still cancel it before settlement.
      if (abortPending) {
        pending?.abort();
        pending = null;
      }
      return Promise.all([...reads]).then(() => {});
    },
  };
  return resource;
}

export function useApiResource<S extends z.ZodType>(
  url: string,
  schema: S,
  pollMs?: number,
  { abortPendingOnDispose = true, liveIssueSync = false }: { abortPendingOnDispose?: boolean; liveIssueSync?: boolean } = {},
) {
  url = resourceKey(url);
  const initial = useInitialResource(url, schema);
  const latestInitial = useRef(initial);
  latestInitial.current = initial;
  const [snapshot, setSnapshot] = useState<ResourceSnapshot<z.output<S>>>({
    url,
    schema,
    data: initial,
    error: null,
    loading: initial === null,
  });
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const currentController = useRef<ReturnType<typeof createApiResourceController<z.output<S>>> | null>(null);
  const publishReceipt = useCallback((update: (data: z.output<S> | null) => z.output<S>) => { currentController.current?.publishReceipt(update); }, []);
  // Explicit reloads invalidate old receipts without canceling admitted reads.
  const reload = useCallback(() => { void currentController.current?.refreshAfterMutation(); }, []);
  const refreshAfterMutation = useCallback(() => { void currentController.current?.refreshAfterMutation(); }, []);

  useEffect(() => {
    const controller = createApiResourceController(
      (signal, { background }) => background && isSecondaryRead(url)
        ? fetchBackgroundJson(url, schema, signal) : fetchJson(url, schema, { signal }),
      (state) => {
        const next = { ...state, url, schema };
        latestSnapshot.current = next;
        setSnapshot(next);
      },
      resourceStateForIdentity(latestSnapshot.current, url, schema),
    );
    currentController.current = controller;
    const secondary = isSecondaryRead(url);
    let lastSync = -Infinity;
    let pollTimer: number | undefined;
    const poll = () => {
      if (document.visibilityState === 'visible') void controller.refresh({ skipIfPending: true });
    };
    const startPolling = () => {
      window.clearInterval(pollTimer);
      pollTimer = window.setInterval(poll, pollMs);
    };
    const stopSync = liveIssueSync ? onIssueSync(() => {
      lastSync = performance.now();
      // Start the fallback interval from the real-time update so a scheduled
      // poll does not duplicate it. The clock still runs during a disconnect.
      if (pollTimer !== undefined) startPolling();
      void controller.refreshAfterMutation({ background: secondary });
    }) : undefined;
    const dispose = () => {
      if (currentController.current === controller) currentController.current = null;
      controller.dispose({ abortPending: abortPendingOnDispose });
      stopSync?.();
    };
    // Let an immediately discarded mount dispose before starting network work.
    // Draining disposal retires the controller without canceling its admitted
    // transport; fetchJson keeps that read in the private-read lifecycle.
    if (latestInitial.current === null)
      queueMicrotask(() => { if (latestInitial.current === null) void controller.refresh(); });
    if (secondary) {
      const stop = onSecondaryRefresh(() => {
        if (performance.now() - lastSync >= 500 && !isMissingResourceError(latestSnapshot.current.error))
          void controller.refresh({ skipIfPending: true, background: true });
      });
      return () => { dispose(); stop(); };
    }
    if (!pollMs) return dispose;
    startPolling();
    document.addEventListener("visibilitychange", poll);
    return () => {
      dispose();
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [url, schema, pollMs, abortPendingOnDispose, liveIssueSync]);

  useEffect(() => {
    if (initial !== null) currentController.current?.publishReceipt(() => initial);
  }, [url, schema, pollMs, initial]);

  return { ...resourceStateForIdentity(snapshot, url, schema), reload, refreshAfterMutation, publishReceipt };
}

function messageForBody(body: unknown) {
  if (
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
  )
    return body.message;
  return 'The request could not be completed.';
}
