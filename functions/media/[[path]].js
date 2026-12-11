// Pages static assets ignore Range requests, and iOS Safari will not play <video> without 206 responses.
// ponytail: buffers the whole file per range request (clips are <= 13 MB); move videos to R2 if they grow.
import { parseRange } from './range.mjs';

export async function onRequest({ request, env }) {
  const res = await env.ASSETS.fetch(new Request(request.url));
  const range = request.headers.get('Range');
  if (!res.ok || !range) {
    const r = new Response(res.body, res); r.headers.set('Accept-Ranges', 'bytes'); return r;
  }
  const buf = await res.arrayBuffer(), size = buf.byteLength, se = parseRange(range, size);
  if (!se) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const h = new Headers(res.headers);
  h.set('Accept-Ranges', 'bytes'); h.set('Content-Range', `bytes ${se[0]}-${se[1]}/${size}`); h.set('Content-Length', String(se[1] - se[0] + 1));
  return new Response(buf.slice(se[0], se[1] + 1), { status: 206, headers: h });
}
