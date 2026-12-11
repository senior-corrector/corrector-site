// Corrector AI advisor: checks the Supabase sign-in, then asks Claude.
// Secret ANTHROPIC_API_KEY is set in Cloudflare Pages → Settings → Variables and Secrets.
const SB_URL = 'https://xfyuzlnuuingukvfssix.supabase.co';
const SB_KEY = 'sb_publishable_VYvLYF56Ss4TZcud5BAn2g_UgFIYpEp';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export async function onRequestPost({ request, env }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'not_configured' }, 503);

  // 1. Only signed-in members of a plant may use the advisor
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ') || auth.length < 20) return json({ error: 'auth' }, 401);
  const who = await fetch(`${SB_URL}/rest/v1/members?select=plant_id&limit=1`, {
    headers: { authorization: auth, apikey: SB_KEY },
  });
  if (!who.ok) return json({ error: 'auth' }, 401);
  const rows = await who.json().catch(() => []);
  if (!Array.isArray(rows) || !rows.length) return json({ error: 'no_plant' }, 403);

  // 2. Validate the request
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt || prompt.length > 60000) return json({ error: 'bad_request' }, 400);
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter(s => typeof s === 'string' && s.length < 2_000_000)
    .slice(0, 4);

  // 3. Ask Claude
  const content = [
    ...images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
    { type: 'text', text: prompt },
  ];
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: env.AI_MODEL || 'claude-sonnet-5-5',
      max_tokens: 1500,
      messages: [{ role: 'user', content }],
    }),
  });
  if (r.status === 429) return json({ error: 'rate_limited' }, 429);
  if (!r.ok) return json({ error: 'upstream', status: r.status }, 502);
  const out = await r.json();
  const text = (out.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return json({ error: 'parse' }, 502);
  try { return json(JSON.parse(m[0])); } catch { return json({ error: 'parse' }, 502); }
}
