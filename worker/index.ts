/**
 * Review Screener is a static app; this Worker only serves its files and
 * sends visitors of the bare workers.dev address to /screener/.
 * On amirrezakalantari.dev, the main site forwards /screener/* here.
 */
export interface Env { ASSETS: Fetcher }

const HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/screener') return Response.redirect(new URL('/screener/', url).toString(), 301);
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Env>;
