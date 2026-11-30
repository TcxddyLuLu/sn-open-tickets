/* Flat table: every open ticket visible (grouped by site / person). */

const TYPE_LABEL = { incident: 'INC', task: 'Task' };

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
  document.getElementById('updatedLine').textContent = `更新 ${data.updated_at || '—'} CST`;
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
          list.push({ ...emp, site: site.name });
          used.add(emp.employee_name);
        }
      }
      if (list.length) blocks.push({ site: site.name, employees: list });
    }
  }
  const leftovers = employees
    .filter((e) => !used.has(e.employee_name))
    .map((e) => ({ ...e, site: '其他' }));
  if (leftovers.length) blocks.push({ site: '其他', employees: leftovers });
  if (!blocks.length) {
    return [{ site: '全部', employees: employees.map((e) => ({ ...e, site: '' })) }];
  }
  return blocks;
}

function buildFlatRows(blocks, compactSite) {
  const rows = [];
  for (const block of blocks) {
    if (!compactSite) {
      rows.push({ kind: 'site', site: block.site, search: block.site });
    }
    for (const emp of block.employees) {
      const total = emp.open_total || 0;
      const tickets = emp.tickets || [];
      const searchBase = `${block.site} ${emp.employee_name}`.toLowerCase();
      if (tickets.length === 0) {
        rows.push({
          kind: 'ticket',
          site: block.site,
          employee_name: emp.employee_name,
          total,
          ticket_number: '',
          ticket_type: '',
          state: '',
          created_at: '',
          short_description: total ? '' : '—',
          snow_url: '',
          search: searchBase,
          emptyPerson: true,
        });
        continue;
      }
      tickets.forEach((t, i) => {
        const desc = t.short_description || '';
        rows.push({
          kind: 'ticket',
          site: block.site,
          employee_name: i === 0 ? emp.employee_name : '',
          employee_name_full: emp.employee_name,
          showName: i === 0,
          total,
          ...t,
          search: `${searchBase} ${t.ticket_number || ''} ${desc}`.toLowerCase(),
          emptyPerson: false,
        });
      });
    }
  }
  return rows;
}

function renderTable(rows) {
  const body = rows
    .map((r) => {
      if (r.kind === 'site') {
        return `<tr class="site-row" data-search="${esc(r.search)}"><td colspan="7">${esc(r.site)}</td></tr>`;
      }
      const cls = [
        'ticket-row',
        r.emptyPerson ? 'zero-person' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const num = r.snow_url
        ? `<a href="${esc(r.snow_url)}" target="_blank" rel="noopener">${esc(r.ticket_number)}</a>`
        : esc(r.ticket_number || (r.emptyPerson ? '' : ''));
      const typCls = r.ticket_type === 'incident' ? 'type-inc' : r.ticket_type === 'task' ? 'type-task' : '';
      const nameCell = r.showName === false
        ? ''
        : r.employee_name
          ? `${esc(r.employee_name)}${r.total ? ` <span style="font-weight:400;color:#64748b">(${r.total})</span>` : ''}`
          : r.employee_name_full
            ? esc(r.employee_name_full)
            : '';
      return `<tr class="${cls}" data-search="${esc(r.search)}" data-total="${r.total || 0}" data-name="${esc(r.employee_name_full || r.employee_name || '')}">
        <td class="col-site">${esc(r.site)}</td>
        <td class="col-name">${nameCell}</td>
        <td class="col-num">${num}</td>
        <td class="col-type ${typCls}">${TYPE_LABEL[r.ticket_type] || esc(r.ticket_type)}</td>
        <td class="col-state">${esc(r.state)}</td>
        <td class="col-time">${esc(r.created_at)}</td>
        <td class="col-desc" title="${esc(r.short_description || '')}">${esc(r.short_description || '')}</td>
      </tr>`;
    })
    .join('');

  return `<table class="master">
    <thead>
      <tr>
        <th class="col-site">站点</th>
        <th class="col-name">姓名</th>
        <th class="col-num">单号</th>
        <th class="col-type">类型</th>
        <th class="col-state">状态</th>
        <th class="col-time">创建时间</th>
        <th class="col-desc">描述</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>`;
}

let filterBound = false;

function bindFilters(rerender) {
  const search = document.getElementById('searchBox');
  const hideEmpty = document.getElementById('hideEmpty');
  const compactSite = document.getElementById('compactSite');

  function applyRowVisibility() {
    const q = (search.value || '').trim().toLowerCase();
    const hideZero = hideEmpty.checked;
    document.querySelectorAll('tbody tr.ticket-row').forEach((tr) => {
      const total = Number(tr.dataset.total || 0);
      const matchSearch = !q || (tr.dataset.search || '').includes(q);
      const okEmpty = !hideZero || total > 0;
      tr.style.display = matchSearch && okEmpty ? '' : 'none';
    });
    document.querySelectorAll('tbody tr.site-row').forEach((tr) => {
      const matchSearch = !q || (tr.dataset.search || '').includes(q);
      let anyVisible = false;
      let el = tr.nextElementSibling;
      while (el && !el.classList.contains('site-row')) {
        if (el.classList.contains('ticket-row') && el.style.display !== 'none') anyVisible = true;
        el = el.nextElementSibling;
      }
      tr.style.display = matchSearch && (anyVisible || !hideZero) ? '' : 'none';
    });
  }

  if (!filterBound) {
    search.addEventListener('input', applyRowVisibility);
    hideEmpty.addEventListener('change', applyRowVisibility);
    compactSite.addEventListener('change', () => rerender());
    filterBound = true;
  }
  applyRowVisibility();
}

async function main() {
  try {
    const [data, roster] = await Promise.all([
      loadJson('open_tickets.json'),
      loadJson('dashboard-roster.json').catch(() => ({ sites: [] })),
    ]);
    summarize(data);
    const blocks = orderEmployees(data.employees || [], roster);
    let rowsCache = [];

    const rerender = () => {
      const compact = document.getElementById('compactSite').checked;
      rowsCache = buildFlatRows(blocks, compact);
      document.getElementById('tableWrap').innerHTML = renderTable(rowsCache);
      bindFilters(rerender);
    };

    rerender();
  } catch (e) {
    const box = document.getElementById('errorBox');
    box.style.display = 'block';
    box.textContent = `无法加载数据: ${e.message}`;
  }
}

document.addEventListener('DOMContentLoaded', main);