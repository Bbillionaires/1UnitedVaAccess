/** JSON over fetch with a timeout, and errors that name the service but never the credentials. */
export async function call(service: string, url: string, init: RequestInit & { ok?: number[] } = {}): Promise<{ status: number; body: any }> {
  const { ok = [], ...rest } = init;
  let res: Response;
  try {
    res = await fetch(url, { ...rest, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new Error(`${service} did not respond (${e instanceof Error ? e.name : "network error"})`);
  }
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok && !ok.includes(res.status)) throw new Error(`${service} answered ${res.status}: ${text.slice(0, 200)}`);
  return { status: res.status, body };
}
