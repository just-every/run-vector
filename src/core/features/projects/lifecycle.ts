export const projectLifecycles = ['planned', 'active', 'paused', 'completed', 'canceled'] as const;

export function projectLifecycle<T extends string>(lifecycle: T, paused: number | boolean) {
  return paused ? 'paused' : lifecycle;
}
