// Shared rules for the planner. Used by the page (demo mode) and by the server.
export const ROLES = { owner: 'Владелец', manager: 'Менеджер', member: 'Исполнитель' };

const uid = () => Math.random().toString(36).slice(2, 10);
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);

// What one person is allowed to see.
export function view(S, meId) {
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
export function apply(S, meId, action, d = {}) {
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

export function emptyState() { return { members: [], projects: [], tasks: [], pays: [] }; }
