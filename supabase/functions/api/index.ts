// Server for the NDA planer mini app. The rules below are a copy of logic.js: keep them the same.
const ROLES = { owner: 'Владелец', manager: 'Менеджер', member: 'Исполнитель' };

const uid = () => Math.random().toString(36).slice(2, 10);
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);

// What one person is allowed to see.
function view(S, meId) {
  const me = S.members.find(m => m.id === meId);
  if (!me) return null;
  const owner = me.role === 'owner', boss = me.role !== 'member';
  const mine = p => owner || (me.projects || []).includes(p);
  return {
    me: meId,
    members: S.members.map(m => ({ id: m.id, name: m.name, role: m.role, username: owner ? m.username : undefined, projects: owner ? m.projects : (m.id === meId ? m.projects : []) })),
    projects: S.projects.filter(p => mine(p.id)),
    tasks: S.tasks.filter(t => t.who === meId || t.from === meId || (boss && mine(t.proj))),
    pays: S.pays.filter(p => owner || p.who === meId),
  };
}

// One change by one person. Throws if not allowed.
function apply(S, meId, action, d = {}) {
  const me = S.members.find(m => m.id === meId);
  if (!me) throw new Error('Нет доступа');
  const owner = me.role === 'owner', boss = me.role !== 'member';
  const need = ok => { if (!ok) throw new Error('Нет прав на это действие'); };
  const task = () => { const t = S.tasks.find(x => x.id === d.id); need(t); return t; };
  const pay = () => { const p = S.pays.find(x => x.id === d.id); need(p); return p; };
  const memb = () => { const m = S.members.find(x => x.id === d.id); need(m); return m; };
  switch (action) {
    case 'task.add':
      need(S.members.some(m => m.id === d.who) && str(d.title));
      S.tasks.push({ id: uid(), title: str(d.title), who: d.who, proj: str(d.proj, 40), date: str(d.date, 10), st: 'todo', from: meId });
      break;
    case 'task.status': {
      const t = task(); need(t.who === meId || t.from === meId || boss);
      need(['todo', 'work', 'done'].includes(d.st)); t.st = d.st; break;
    }
    case 'task.date': {
      const t = task(); need(t.who === meId || t.from === meId || boss);
      const v = str(d.date, 10); need(/^\d{4}-\d{2}-\d{2}$/.test(v)); t.date = v; break;
    }
    case 'task.del': { const t = task(); need(t.from === meId || boss); S.tasks = S.tasks.filter(x => x !== t); break; }
    case 'proj.add': need(boss && str(d.name)); S.projects.push({ id: uid(), name: str(d.name), note: str(d.note), status: 'В работе' }); break;
    case 'proj.status': { need(boss); const p = S.projects.find(x => x.id === d.id); need(p && ['В работе', 'Внимание', 'Готово'].includes(d.v)); p.status = d.v; break; }
    case 'pay.add':
      need(owner && S.members.some(m => m.id === d.who));
      S.pays.push({ id: uid(), who: d.who, amount: Math.max(0, Number(d.amount) || 0), proj: str(d.proj, 40), note: str(d.note), date: str(d.date, 10), repeat: !!d.repeat, paid: [], stop: null });
      break;
    case 'pay.paid': { need(owner); const p = pay(); const ym = str(d.ym, 7); p.paid = p.paid.includes(ym) ? p.paid.filter(x => x !== ym) : [...p.paid, ym]; break; }
    case 'pay.stop': { need(owner); const p = pay(); p.stop = str(d.ym, 7); break; }
    case 'pay.del': need(owner); pay(); S.pays = S.pays.filter(x => x.id !== d.id); break;
    case 'member.add':
      need(owner && str(d.name));
      S.members.push({ id: uid(), name: str(d.name, 60), username: str(d.username, 40).replace(/^@/, '').toLowerCase(), tg: null, role: d.role === 'manager' ? 'manager' : 'member', projects: [] });
      break;
    case 'member.edit': {
      need(owner); const m = memb();
      if (d.role && m.id !== meId) m.role = ['owner', 'manager', 'member'].includes(d.role) ? d.role : m.role;
      if (Array.isArray(d.projects)) m.projects = d.projects.map(x => str(x, 40));
      if (d.username !== undefined) { m.username = str(d.username, 40).replace(/^@/, '').toLowerCase(); m.tg = null; }
      break;
    }
    case 'member.del': need(owner && d.id !== meId); memb(); S.members = S.members.filter(x => x.id !== d.id); break;
    default: throw new Error('Неизвестное действие');
  }
  return S;
}

function emptyState() { return { members: [], projects: [], tasks: [], pays: [] }; }
// Server for the NDA planer mini app.
// Checks that the request really comes from Telegram, finds the person, applies the change and
// returns only what this person may see. Needs the secret BOT_TOKEN.
import postgres from 'npm:postgres@3.4.5';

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

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });


// Daily reminder for the owner: payments due in 3 days or less, not paid yet. Each one is sent once.
async function remind() {
  const token = Deno.env.get('BOT_TOKEN');
  const [row] = await sql`select data, version from public.app_state where id = 1`;
  if (!row?.data?.members) return { sent: 0 };
  const S = row.data;
  const owner = S.members.find((m: any) => m.role === 'owner' && m.tg);
  if (!owner) return { sent: 0 };
  const msk = new Date(Date.now() + 3 * 3600e3);
  const today = Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate());
  const MON = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  S.reminded ??= {};
  const lines: string[] = [];
  for (const k of [0, 1]) {
    const y = msk.getUTCFullYear(), mo = msk.getUTCMonth() + k;
    const first = new Date(Date.UTC(y, mo, 1));
    const ym = first.toISOString().slice(0, 7);
    for (const p of S.pays) {
      const [by, bm, bd] = String(p.date).split('-').map(Number);
      const bym = String(p.date).slice(0, 7);
      if (p.repeat ? (bym > ym || (p.stop && ym > p.stop)) : bym !== ym) continue;
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
      const due = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(bd, last));
      const days = Math.round((due - today) / 86400e3);
      const key = p.id + ':' + ym;
      if (days < 0 || days > 3 || p.paid.includes(ym) || S.reminded[key]) continue;
      const who = S.members.find((m: any) => m.id === p.who)?.name || '—';
      const proj = S.projects.find((x: any) => x.id === p.proj)?.name;
      const d = new Date(due);
      const when = days === 0 ? 'сегодня' : days === 1 ? 'завтра' : `через ${days} дн.`;
      lines.push(`• ${who} — ${Number(p.amount).toLocaleString('ru-RU')} ₽${proj ? ', ' + proj : ''}: ${d.getUTCDate()} ${MON[d.getUTCMonth()]} (${when})`);
      S.reminded[key] = true;
    }
  }
  if (!lines.length) return { sent: 0 };
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: owner.tg, text: 'Скоро выплаты:\n' + lines.join('\n') }),
  });
  if (!r.ok) throw new Error('Telegram: ' + await r.text());
  await sql`update public.app_state set data = ${sql.json(S)}, version = version + 1 where id = 1 and version = ${row.version}`;
  return { sent: lines.length };
}

// Tell the assignee about a new task in the bot chat. Errors are ignored: the task is saved anyway.
async function notifyTask(S: any, t: any) {
  const to = S.members.find((m: any) => m.id === t.who);
  if (!to?.tg || t.who === t.from) return;
  const from = S.members.find((m: any) => m.id === t.from)?.name || 'Кто-то';
  const proj = S.projects.find((x: any) => x.id === t.proj)?.name;
  const [y, m, d] = String(t.date).split('-');
  const text = `Новая задача от ${from}:\n${t.title}${proj ? '\nПроект: ' + proj : ''}${d ? `\nСрок: ${d}.${m}.${y}` : ''}`;
  try {
    await fetch(`https://api.telegram.org/bot${Deno.env.get('BOT_TOKEN')}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: to.tg, text, reply_markup: { inline_keyboard: [[{ text: 'Открыть планер', web_app: { url: 'https://ndatrezviy-lang.github.io/nda-planner/' } }]] } }),
    });
  } catch (_) { /* ignore */ }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json();
    if (body.cron) return json(await remind());
    const { initData, action, data } = body;
    const u = await checkTelegram(String(initData || ''));
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row] = await sql`select data, version from public.app_state where id = 1`;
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
        const saved = row
          ? await sql`update public.app_state set data = ${sql.json(S)}, version = ${ver + 1} where id = 1 and version = ${ver} returning id`
          : await sql`insert into public.app_state (id, data, version) values (1, ${sql.json(S)}, 1) on conflict do nothing returning id`;
        if (!saved.length) continue; // someone saved at the same moment, try again
      }
      if (action === 'task.add') await notifyTask(S, S.tasks[S.tasks.length - 1]);
      return json(view(S, me.id));
    }
    return json({ error: 'Попробуйте ещё раз' }, 409);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 400);
  }
});
