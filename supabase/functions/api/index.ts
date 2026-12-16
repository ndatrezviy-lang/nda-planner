// Server for the NDA planer mini app.
// Checks that the request really comes from Telegram, finds the person, applies the change and
// returns only what this person may see. Needs the secret BOT_TOKEN.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { apply, view, emptyState } from './logic.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'content-type': 'application/json' } });

const enc = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

async function checkTelegram(initData: string) {
  const token = Deno.env.get('BOT_TOKEN');
  if (!token) throw new Error('На сервере не задан BOT_TOKEN');
  const p = new URLSearchParams(initData);
  const hash = p.get('hash'); p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = await hmac(enc.encode('WebAppData'), token);
  if (!hash || hex(await hmac(secret, dcs)) !== hash) throw new Error('Откройте приложение из Telegram');
  if (Date.now() / 1000 - Number(p.get('auth_date')) > 86400 * 7) throw new Error('Сессия устарела, откройте приложение заново');
  return JSON.parse(p.get('user') || '{}');
}

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { initData, action, data } = await req.json();
    const u = await checkTelegram(String(initData || ''));
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: row, error } = await db.from('app_state').select('data, version').eq('id', 1).maybeSingle();
      if (error) throw error;
      const S = row?.data?.members ? row.data : emptyState();
      const ver = row?.version ?? 0;
      const uname = String(u.username || '').toLowerCase();
      let me = S.members.find((m: any) => m.tg === u.id) || S.members.find((m: any) => !m.tg && uname && m.username === uname);
      let changed = false;
      if (!me && S.members.length === 0) {
        me = { id: 'owner', name: u.first_name || 'Владелец', username: uname, tg: u.id, role: 'owner', projects: [] };
        S.members.push(me); changed = true;
      }
      if (!me) return json({ error: 'not_member', name: u.first_name, username: uname }, 403);
      if (me.tg !== u.id) { me.tg = u.id; changed = true; }
      if (action) { apply(S, me.id, action, data || {}); changed = true; }
      if (changed) {
        const next = { id: 1, data: S, version: ver + 1 };
        const q = row
          ? db.from('app_state').update(next).eq('id', 1).eq('version', ver).select('id')
          : db.from('app_state').insert(next).select('id');
        const { data: saved, error: e2 } = await q;
        if (e2 || !saved?.length) continue; // someone saved at the same moment, try again
      }
      return json(view(S, me.id));
    }
    return json({ error: 'Попробуйте ещё раз' }, 409);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 400);
  }
});
