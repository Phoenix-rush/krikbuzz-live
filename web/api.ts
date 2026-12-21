export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, { ...init, signal: AbortSignal.timeout(12000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new ApiError(
      data?.error ?? 'The match centre is unavailable. Please retry.',
      response.status,
    );
  return data as T;
}
export const authKey = 'kb.session';
export function problem(e: unknown) {
  return e instanceof ApiError
    ? e.message
    : 'Connection interrupted. Check your network and try again.';
}
