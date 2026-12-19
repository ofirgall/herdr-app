/**
 * The viewer embed's `Transport` over the paired host's proxy (design D5): every path of the session API is
 * `/api/mdp/<machine>/<address>/<path>` with the device token, and events are one SSE stream over an
 * authenticated fetch (EventSource cannot send `Authorization`). Only data goes through; the host holds the
 * daemon's own token.
 */
import { SseParser } from "../host/api";

export type TransportState = "connecting" | "live" | "offline";

/** Structurally the embed's `Transport` (its module is loaded lazily, so its types are not imported here). */
export interface ConversationTransport {
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** One file to `attachments?name=…`, with upload progress (`fetch` has none). The answer is a `Response`; an abort rejects with an `AbortError`, a network failure with a `TypeError` (as `fetch` does). */
  upload?(path: string, body: Blob, o?: UploadOptions): Promise<Response>;
  events(path: string, on: (type: string, data: string, id?: string) => void, onState: (s: TransportState) => void): () => void;
}

export interface UploadOptions {
  signal?: AbortSignal;
  onProgress?(sent: number, total: number): void;
}

export interface TransportOptions {
  /** The host machine's name, as the host's snapshot keys it. */
  machine: string;
  address: string;
  /** The device token now (a re-pair changes it). */
  token: () => string | null;
  /** Where requests go (the host API's fetch; the global one by default). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** The request object for an upload (the browser's `XMLHttpRequest` by default). */
  xhr?: () => XMLHttpRequest;
  /** A fresh id per write; the host answers a repeat of one with its first answer. */
  requestId?: () => string;
  /** Sees every event of the stream before the embed does (the screen reads `ask-done` for its toast). */
  onEvent?: (type: string, data: string) => void;
}

export const REQUEST_ID_HEADER = "X-Request-Id";
const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Headers as a plain object (a stand-in fetch may read them so). */
const plain = (h: Headers): Record<string, string> => Object.fromEntries(h.entries());

export const mdpUrl = (machine: string, address: string, path: string): string =>
  `/api/mdp/${encodeURIComponent(machine)}/${encodeURIComponent(address)}/${path.replace(/^\/+/, "")}`;

export function createConversationTransport(o: TransportOptions): ConversationTransport {
  const doFetch = (input: string, init?: RequestInit) => (o.fetch ?? ((i, n) => fetch(i, n)))(input, init);
  const url = (path: string) => mdpUrl(o.machine, o.address, path);
  const headersFor = (init: RequestInit | undefined, write: boolean): Headers => {
    const h = new Headers(init?.headers);
    const token = o.token();
    if (token) h.set("authorization", `Bearer ${token}`);
    if (write && !h.has(REQUEST_ID_HEADER)) h.set(REQUEST_ID_HEADER, (o.requestId ?? newId)());
    return h;
  };
  return {
    fetch(path, init = {}) {
      const write = !["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
      return doFetch(url(path), { ...init, headers: plain(headersFor(init, write)) });
    },
    upload(path, body, { signal, onProgress } = {}) {
      return new Promise<Response>((resolve, reject) => {
        const abortError = () => new DOMException("aborted", "AbortError");
        if (signal?.aborted) return reject(abortError());
        const xhr = (o.xhr ?? (() => new XMLHttpRequest()))();
        xhr.open("POST", url(path));
        // A fresh id per try: the host keeps an answer for its id, so a retry of a failed try must not reuse one.
        const h = headersFor({ headers: body.type ? { "content-type": body.type } : {} }, true);
        h.forEach((v, k) => xhr.setRequestHeader(k, v));
        xhr.responseType = "text";
        const onAbort = () => xhr.abort();
        signal?.addEventListener("abort", onAbort, { once: true });
        const done = () => signal?.removeEventListener("abort", onAbort);
        if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
        xhr.onload = () => {
          done();
          onProgress?.(body.size, body.size);
          const type = xhr.getResponseHeader("content-type");
          // 204/205/304 cannot carry a body in a `Response`.
          const bodyless = [204, 205, 304].includes(xhr.status);
          resolve(new Response(bodyless ? null : xhr.responseText, { status: xhr.status, headers: type ? { "content-type": type } : {} }));
        };
        xhr.onerror = () => { done(); reject(new TypeError("network error")); };
        xhr.ontimeout = xhr.onerror;
        xhr.onabort = () => { done(); reject(abortError()); };
        xhr.send(body);
      });
    },
    events(path, on, onState) {
      const ctl = new AbortController();
      let done = false;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      const end = () => { if (done) return; done = true; ctl.abort(); onState("offline"); };
      void (async () => {
        try {
          const h = headersFor(undefined, false);
          h.set("accept", "text/event-stream");
          const res = await doFetch(url(path), { headers: plain(h), cache: "no-store", signal: ctl.signal });
          if (done) return;
          if (!res.ok || !res.body) return end();
          onState("live");
          // Like EventSource, a throwing listener does not break the stream.
          const parser = new SseParser((m) => { if (!done) try { o.onEvent?.(m.event, m.data); on(m.event, m.data, m.id); } catch (e) { console.error(e); } });
          reader = res.body.getReader();
          for (;;) {
            const { value, done: eof } = await reader.read();
            if (done) return;
            if (eof) break;
            parser.push(value);
          }
          end();
        } catch {
          end();
        }
      })();
      return () => { if (done) return; done = true; ctl.abort(); void reader?.cancel().catch(() => undefined); };
    },
  };
}
