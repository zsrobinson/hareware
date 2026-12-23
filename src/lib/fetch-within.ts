const LIMIT_MS = 15_000;

/**
 * `fetch`, given up on after 15 seconds unless `limit` says otherwise, reading the body included. A request
 * that hangs is otherwise waited on for as long as the Worker lives, and what
 * asked for it reports nothing at all. With `stream`, only the wait for the
 * answer to begin is bounded: a long body being passed on takes what it takes.
 */
export async function fetchWithin(
  input: RequestInfo | URL,
  /* the one signal is this function's own */
  init?: Omit<RequestInit, "signal">,
  { stream = false, limit = LIMIT_MS } = {},
): Promise<Response> {
  const late = new AbortController();
  const timer = setTimeout(
    () => late.abort(new Error(`no answer in ${limit / 1000} seconds`)),
    limit,
  );
  const response = await fetch(input, { ...init, signal: late.signal }).catch(
    (error: unknown) => {
      clearTimeout(timer);
      throw error;
    },
  );
  if (stream) clearTimeout(timer);
  return response;
}
