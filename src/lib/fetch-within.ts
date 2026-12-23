/**
 * `fetch`, given up on when the server has not begun to answer in time. A
 * request that hangs is otherwise waited on for as long as the Worker lives,
 * and what asked for it reports nothing at all. Only the wait for the answer is
 * bounded, not the body, which may be a long one being streamed through.
 */
export async function fetchWithin(
  input: RequestInfo | URL,
  init?: RequestInit,
  ms = 15_000,
): Promise<Response> {
  const late = new AbortController();
  const timer = setTimeout(
    () => late.abort(new Error(`no answer in ${ms / 1000} seconds`)),
    ms,
  );
  try {
    return await fetch(input, { ...init, signal: late.signal });
  } finally {
    clearTimeout(timer);
  }
}
