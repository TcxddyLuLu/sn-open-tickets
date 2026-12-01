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

function summarize(data) {
  let inc = 0;
  let task = 0;
  let people = 0;
  for (const e of data.employees || []) {
    inc += e.open_incident_count || 0;
    task += e.open_task_count || 0;
    if ((e.open_total || 0) > 0) people += 1;
  }
  document.getElementById('sumAll').textContent = data.total_open ?? inc + task;
  document.getElementById('sumInc').textContent = inc;
  document.getElementById('sumTask').textContent = task;
  document.getElementById('sumPeople').textContent = people;
  const ts = (data.updated_at && String(data.updated_at).trim()) || '—';
  const timeEl = document.getElementById('updatedAtTime');
  if (timeEl) timeEl.textContent = ts;
  const box = document.getElementById('updatedLine');
  if (box) {
    box.title =
      ts !== '—'
        ? `未关工单在 ${ts}（CST）从 Databricks 查询完成并发布到本页`
        : '暂无发布时间（请稍后刷新或等待自动更新）';
  }
}

function orderEmployees(employees, roster) {
  const byName = new Map(employees.map((e) => [e.employee_name, e]));
  const used = new Set();
  const blocks = [];
  if (roster?.sites?.length) {
    for (const site of roster.sites) {
      const list = [];
      for (const raw of site.members || []) {
        const name = String(raw || '').trim();
        const emp = byName.get(name);
        if (emp) {
          list.push(emp);
          used.add(emp.employee_name);
        }
      }
      if (list.length) blocks.push({ site: site.name, employees: list });
    }
  }
  const leftovers = employees.filter((e) => !used.has(e.employee_name));
  if (leftovers.length) blocks.push({ site: '其他', employees: leftovers });
  if (!blocks.length) blocks.push({ site: '全部', employees });
  return blocks;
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
      return `<tr>
        <td class="${typCls}" style="width:36px">${TYPE_LABEL[t.ticket_type] || ''}</td>
        <td style="width:92px">${num}</td>
        <td style="width:72px;white-space:nowrap">${esc(t.state)}</td>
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
  const chips =
    total === 0
      ? '<span class="chip zero">0</span>'
      : `<span class="chip inc">${inc}I</span><span class="chip task">${task}T</span>`;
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
  const q = (document.getElementById('searchBox').value || '').trim().toLowerCase();
  const hideEmpty = document.getElementById('hideEmpty').checked;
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
  document.getElementById('btnCols3').classList.toggle('active', n === 3);
  document.getElementById('btnCols4').classList.toggle('active', n === 4);
}

async function main() {
  try {
    const [data, roster] = await Promise.all([
      loadJson('open_tickets.json'),
      loadJson('dashboard-roster.json').catch(() => ({ sites: [] })),
    ]);
    summarize(data);
    const blocks = orderEmployees(data.employees || [], roster);
  const cols = Number(localStorage.getItem(COLS_KEY)) === 3 ? 3 : 4;
    document.getElementById('content').innerHTML = renderBlocks(blocks, cols);
    setCols(cols);

    document.getElementById('searchBox').addEventListener('input', applyFilters);
    document.getElementById('hideEmpty').addEventListener('change', applyFilters);
    document.getElementById('btnCols3').addEventListener('click', () => setCols(3));
    document.getElementById('btnCols4').addEventListener('click', () => setCols(4));
    applyFilters();
  } catch (e) {
    const box = document.getElementById('errorBox');
    box.style.display = 'block';
    box.textContent = `无法加载数据: ${e.message}`;
  }
}

document.addEventListener('DOMContentLoaded', main);