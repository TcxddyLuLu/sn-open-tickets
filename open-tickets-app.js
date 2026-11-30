const TYPE_LABEL = { incident: 'INC', task: 'Task' };
const COLS_KEY = 'openTicketsGridCols';

async function loadJson(name) {
  const r = await fetch(`${name}?` + Date.now());
  if (!r.ok) throw new Error(`${name} HTTP ${r.status}`);
  return r.json();
}

function esc(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

function el(id) {
  return document.getElementById(id);
}

function summarize(data) {
  let inc = 0;
  let task = 0;
  let people = 0;
  for (const e of data.employees || []) {
    inc += e.open_incident_count || 0;
    task += e.open_task_count || 0;
    if ((e.open_total || 0) > 0) people += 1;
  }
  const set = (id, v) => {
    const node = el(id);
    if (node) node.textContent = v;
  };
  set('sumAll', data.total_open ?? inc + task);
  set('sumInc', inc);
  set('sumTask', task);
  set('sumPeople', people);
  set('updatedLine', `更新 ${data.updated_at || '—'} CST`);
}

function emptyEmployee(rosterName, employeeId) {
  return {
    employee_id: employeeId || rosterName,
    employee_name: rosterName,
    open_incident_count: 0,
    open_task_count: 0,
    open_total: 0,
    tickets: [],
  };
}

function sortByOpenFirst(list) {
  const withOpen = [];
  const noOpen = [];
  for (const emp of list) {
    if ((emp.open_total || 0) > 0) withOpen.push(emp);
    else noOpen.push(emp);
  }
  return withOpen.concat(noOpen);
}

function orderEmployees(employees, roster, rosterIndex) {
  const byId = new Map(employees.map((e) => [e.employee_id, e]));
  const nameToId = rosterIndex?.roster_name_to_id || {};
  const blocks = [];

  const sites = roster?.sites?.length ? roster.sites : [];
  for (const site of sites) {
    const list = [];
    for (const raw of site.members || []) {
      const rosterName = String(raw || '').trim();
      if (!rosterName) continue;
      const eid = nameToId[rosterName];
      const rawEmp = (eid && byId.get(eid)) || byId.get(rosterName);
      const emp = rawEmp
        ? { ...rawEmp, employee_name: rosterName }
        : emptyEmployee(rosterName, eid);
      list.push(emp);
    }
    blocks.push({ site: site.name, employees: sortByOpenFirst(list) });
  }

  if (!blocks.length) {
    blocks.push({ site: '全部', employees: sortByOpenFirst(employees) });
  }
  return blocks;
}

const MUTED_STATES = new Set(['on hold', 'pending']);

function stateClass(state) {
  const s = String(state || '').trim().toLowerCase();
  return MUTED_STATES.has(s) ? '' : ' state-hot';
}

function ticketRows(tickets) {
  if (!tickets.length) {
    return '<div class="empty-slot">无未关单</div>';
  }
  const rows = tickets
    .map((t) => {
      const typCls = t.ticket_type === 'incident' ? 't-inc' : 't-task';
      const num = t.snow_url
        ? `<a href="${esc(t.snow_url)}" target="_blank" rel="noopener">${esc(t.ticket_number)}</a>`
        : esc(t.ticket_number);
      const stCls = stateClass(t.state);
      return `<tr>
        <td class="${typCls}" style="width:40px">${TYPE_LABEL[t.ticket_type] || ''}</td>
        <td style="width:96px">${num}</td>
        <td class="state${stCls}" style="width:80px;white-space:nowrap">${esc(t.state)}</td>
        <td style="width:76px;white-space:nowrap">${esc(t.created_at)}</td>
        <td class="desc" title="${esc(t.short_description || '')}">${esc(t.short_description || '')}</td>
      </tr>`;
    })
    .join('');
  return `<div class="ticket-list"><table><tbody>${rows}</tbody></table></div>`;
}

function personCard(emp) {
  const inc = emp.open_incident_count || 0;
  const task = emp.open_task_count || 0;
  const total = emp.open_total || 0;
  const chips = `<span class="chip inc">INC-${inc}</span><span class="chip task">TASK-${task}</span>`;
  const search = `${emp.employee_name} ${(emp.tickets || []).map((t) => t.ticket_number).join(' ')}`.toLowerCase();
  return `<article class="person-card${total ? ' has-tickets' : ''}" data-total="${total}" data-search="${esc(search)}">
    <div class="head">
      <div class="name" title="${esc(emp.employee_name)}">${esc(emp.employee_name)}</div>
      <div class="counts">${chips}</div>
    </div>
    ${ticketRows(emp.tickets || [])}
  </article>`;
}

function renderBlocks(blocks, cols) {
  return blocks
    .map((b) => {
      const cards = b.employees.map((e) => personCard(e)).join('');
      return `<section class="site-block">
        <div class="site-title">${esc(b.site)}</div>
        <div class="person-grid cols-${cols}">${cards}</div>
      </section>`;
    })
    .join('');
}

function applyFilters() {
  const searchBox = el('searchBox');
  const hideEmptyEl = el('hideEmpty');
  const q = (searchBox?.value || '').trim().toLowerCase();
  const hideEmpty = hideEmptyEl ? hideEmptyEl.checked : true;
  document.querySelectorAll('.person-card').forEach((card) => {
    const total = Number(card.dataset.total || 0);
    const match = !q || (card.dataset.search || '').includes(q);
    const show = match && (!hideEmpty || total > 0);
    card.style.display = show ? '' : 'none';
  });
  document.querySelectorAll('.site-block').forEach((block) => {
    const visible = [...block.querySelectorAll('.person-card')].some((c) => c.style.display !== 'none');
    block.style.display = visible ? '' : 'none';
  });
}

function setCols(n) {
  localStorage.setItem(COLS_KEY, String(n));
  document.querySelectorAll('.person-grid').forEach((g) => {
    g.classList.remove('cols-3', 'cols-4');
    g.classList.add(n === 3 ? 'cols-3' : 'cols-4');
  });
  const b3 = el('btnCols3');
  const b4 = el('btnCols4');
  if (b3) b3.classList.toggle('active', n === 3);
  if (b4) b4.classList.toggle('active', n === 4);
}

async function main() {
  try {
    const [data, roster, rosterIndex] = await Promise.all([
      loadJson('open_tickets.json'),
      loadJson('dashboard-roster.json').catch(() => ({ sites: [] })),
      loadJson('roster-employee-index.json').catch(() => ({ roster_name_to_id: {} })),
    ]);
    summarize(data);
    const blocks = orderEmployees(data.employees || [], roster, rosterIndex);
    const cols = Number(localStorage.getItem(COLS_KEY)) === 3 ? 3 : 4;
    const content = el('content');
    if (!content) throw new Error('页面结构异常，请强刷缓存 (Ctrl+F5)');
    content.innerHTML = renderBlocks(blocks, cols);
    setCols(cols);

    const searchBox = el('searchBox');
    if (searchBox) searchBox.addEventListener('input', applyFilters);
    const hideEmptyEl = el('hideEmpty');
    if (hideEmptyEl) hideEmptyEl.addEventListener('change', applyFilters);
    const b3 = el('btnCols3');
    const b4 = el('btnCols4');
    if (b3) b3.addEventListener('click', () => setCols(3));
    if (b4) b4.addEventListener('click', () => setCols(4));
    applyFilters();
  } catch (e) {
    const box = el('errorBox');
    if (box) {
      box.style.display = 'block';
      box.textContent = `无法加载数据: ${e.message}`;
    }
  }
}

document.addEventListener('DOMContentLoaded', main);