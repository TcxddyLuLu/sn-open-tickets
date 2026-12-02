const TYPE_LABEL = { incident: 'INC', task: 'Task' };
const COLS_KEY = 'openTicketsGridCols';
const REFRESH_API_BASE = 'http://127.0.0.1:8090';
let refreshPollTimer = null;
let uiBound = false;
let lastUpdatedAt = '';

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
  const ts = (data.updated_at && String(data.updated_at).trim()) || '—';
  set('updatedAtTime', ts);
  const box = el('updatedLine');
  if (box) {
    box.title =
      ts !== '—'
        ? `未关工单在 ${ts}（CST）从 Databricks 查询完成并发布到本页`
        : '暂无发布时间（请稍后刷新或等待自动更新）';
  }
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

function isMutedState(state) {
  return MUTED_STATES.has(String(state || '').trim().toLowerCase());
}

function stateClass(state) {
  return isMutedState(state) ? '' : ' state-hot';
}

function employeesRosterView(employees) {
  return (employees || []).map((emp) => {
    const muted = (emp.tickets || []).filter((t) => isMutedState(t.state));
    const inc = muted.filter((t) => t.ticket_type === 'incident').length;
    const task = muted.filter((t) => t.ticket_type === 'task').length;
    return {
      ...emp,
      tickets: muted,
      open_incident_count: inc,
      open_task_count: task,
      open_total: muted.length,
    };
  });
}

function collectActiveTickets(employees) {
  const out = [];
  for (const emp of employees || []) {
    for (const t of emp.tickets || []) {
      if (!isMutedState(t.state)) {
        out.push({ ...t, assignee_name: emp.employee_name });
      }
    }
  }
  out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return out;
}

const TICKET_TABLE_HEAD = `<thead><tr class="col-head">
  <th class="col-type" scope="col"></th>
  <th class="col-num" scope="col">Ticket</th>
  <th class="col-state" scope="col">Status</th>
  <th class="col-created" scope="col">Created Time</th>
  <th class="col-sla" scope="col">SLA Time Left</th>
  <th class="col-desc" scope="col">Short Description</th>
</tr></thead>`;

const ACTIVE_TABLE_HEAD = `<thead><tr class="col-head">
  <th class="col-type" scope="col"></th>
  <th class="col-assignee" scope="col">Assignee</th>
  <th class="col-num" scope="col">Ticket</th>
  <th class="col-state" scope="col">Status</th>
  <th class="col-created" scope="col">Created Time</th>
  <th class="col-sla" scope="col">SLA Time Left</th>
  <th class="col-desc" scope="col">Short Description</th>
</tr></thead>`;

function ticketRows(tickets, { withAssignee = false } = {}) {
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
      const sla =
        t.ticket_type === 'task' && t.business_time_left
          ? `<td class="sla" title="Business Time Left">${esc(t.business_time_left)}</td>`
          : '<td class="sla empty"></td>';
      const assigneeCell = withAssignee
        ? `<td class="assignee" title="${esc(t.assignee_name || '')}">${esc(t.assignee_name || '')}</td>`
        : '';
      return `<tr>
        <td class="${typCls}" style="width:36px">${TYPE_LABEL[t.ticket_type] || ''}</td>
        ${assigneeCell}
        <td style="width:88px">${num}</td>
        <td class="state${stCls}" style="width:72px;white-space:nowrap">${esc(t.state)}</td>
        <td style="width:72px;white-space:nowrap">${esc(t.created_at)}</td>
        ${sla}
        <td class="desc" title="${esc(t.short_description || '')}">${esc(t.short_description || '')}</td>
      </tr>`;
    })
    .join('');
  const head = withAssignee ? ACTIVE_TABLE_HEAD : TICKET_TABLE_HEAD;
  return `<div class="ticket-list"><table>${head}<tbody>${rows}</tbody></table></div>`;
}

function activeTicketsPanel(tickets) {
  const total = tickets.length;
  const inc = tickets.filter((t) => t.ticket_type === 'incident').length;
  const task = tickets.filter((t) => t.ticket_type === 'task').length;
  const chips = `<span class="chip inc">INC-${inc}</span><span class="chip task">TASK-${task}</span>`;
  const search = tickets
    .map((t) => `${t.assignee_name} ${t.ticket_number} ${t.state}`)
    .join(' ')
    .toLowerCase();
  const body =
    total > 0
      ? ticketRows(tickets, { withAssignee: true })
      : '<div class="empty-slot">当前无进行中（非 Pending / On Hold）工单</div>';
  return `<section class="site-block active-tickets-block">
    <div class="site-title active-tickets-title">进行中 · 非 Pending / On Hold <span class="active-count">${total}</span></div>
    <article class="person-card active-tickets-card${total ? ' has-tickets' : ''}" data-total="${total}" data-search="${esc(search)}">
      <div class="head">
        <div class="name">汇总</div>
        <div class="counts">${chips}</div>
      </div>
      ${body}
    </article>
  </section>`;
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

async function fetchPageData() {
  const [data, roster, rosterIndex] = await Promise.all([
    loadJson('open_tickets.json'),
    loadJson('dashboard-roster.json').catch(() => ({ sites: [] })),
    loadJson('roster-employee-index.json').catch(() => ({ roster_name_to_id: {} })),
  ]);
  return { data, roster, rosterIndex };
}

function renderPage({ data, roster, rosterIndex }) {
  lastUpdatedAt = data.updated_at || '';
  summarize(data);
  const rosterView = employeesRosterView(data.employees || []);
  const activeTickets = collectActiveTickets(data.employees || []);
  const blocks = orderEmployees(rosterView, roster, rosterIndex);
  const cols = Number(localStorage.getItem(COLS_KEY)) === 3 ? 3 : 4;
  const content = el('content');
  if (!content) throw new Error('页面结构异常，请强刷缓存 (Ctrl+F5)');
  content.innerHTML = activeTicketsPanel(activeTickets) + renderBlocks(blocks, cols);
  setCols(cols);
  applyFilters();
  const box = el('errorBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function bindUiOnce() {
  if (uiBound) return;
  uiBound = true;
  const searchBox = el('searchBox');
  if (searchBox) searchBox.addEventListener('input', applyFilters);
  const hideEmptyEl = el('hideEmpty');
  if (hideEmptyEl) hideEmptyEl.addEventListener('change', applyFilters);
  const b3 = el('btnCols3');
  const b4 = el('btnCols4');
  if (b3) b3.addEventListener('click', () => setCols(3));
  if (b4) b4.addEventListener('click', () => setCols(4));
  const btnRefresh = el('btnRefresh');
  if (btnRefresh) btnRefresh.addEventListener('click', () => { startManualRefresh(); });
}

function setRefreshStatus(text) {
  const node = el('refreshStatus');
  if (!node) return;
  if (text) {
    node.hidden = false;
    node.textContent = text;
  } else {
    node.hidden = true;
    node.textContent = '';
  }
}

function setRefreshBusy(busy) {
  const btn = el('btnRefresh');
  if (btn) btn.disabled = busy;
}

function askRefreshPassword() {
  return window.prompt('请输入密码以更新未关工单数据：');
}

async function postOpenTicketsRefresh(password) {
  return fetch(`${REFRESH_API_BASE}/api/open-tickets/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
}

async function pollOpenTicketsRefresh() {
  try {
    const resp = await fetch(`${REFRESH_API_BASE}/api/open-tickets/refresh?${Date.now()}`);
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.running) {
      const sec = data.elapsed_sec || 0;
      const min = Math.floor(sec / 60);
      const rem = sec % 60;
      const clock = min > 0 ? `${min} 分 ${rem} 秒` : `${sec} 秒`;
      let eta =
        sec >= 1200 || data.stale
          ? '（已超过 20 分钟，可能卡住；可刷新页面或等待超时）'
          : sec >= 300
            ? '（Databricks 较慢，通常 3–15 分钟）'
            : '（预计 3–10 分钟）';
      setRefreshStatus(`正在查询并推送… ${clock}${eta}`);
      return;
    }
    clearInterval(refreshPollTimer);
    refreshPollTimer = null;
    setRefreshBusy(false);
    if (data.exit_code === 0) {
      setRefreshStatus('已推送，正在拉取最新页面数据…');
      await waitForPublishedData();
      setRefreshStatus('');
    } else if (data.exit_code != null) {
      setRefreshStatus('更新失败，请查看本机日志');
    }
  } catch {
    /* keep polling while job may still run */
  }
}

async function waitForPublishedData() {
  const prev = lastUpdatedAt;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const data = await loadJson('open_tickets.json');
      if (data.updated_at && data.updated_at !== prev) {
        const ctx = await fetchPageData();
        renderPage(ctx);
        return;
      }
    } catch {
      /* retry */
    }
  }
  const ctx = await fetchPageData();
  renderPage(ctx);
}

async function startManualRefresh() {
  const password = askRefreshPassword();
  if (password === null) return;

  setRefreshBusy(true);
  setRefreshStatus('正在连接本机 Mac…');

  try {
    const resp = await postOpenTicketsRefresh(password);
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      setRefreshStatus('密码错误');
      setRefreshBusy(false);
      return;
    }
    if (resp.status === 404) {
      setRefreshStatus('本机 8090 服务过旧，需重启 serve_dashboard');
      setRefreshBusy(false);
      return;
    }
    if (resp.status === 409) {
      setRefreshStatus('已有更新任务在跑');
    } else if (!resp.ok || !data.ok) {
      setRefreshStatus(data.error || `无法启动更新 (HTTP ${resp.status})`);
      setRefreshBusy(false);
      return;
    } else {
      setRefreshStatus('任务已启动…');
    }
    if (refreshPollTimer) clearInterval(refreshPollTimer);
    refreshPollTimer = setInterval(pollOpenTicketsRefresh, 3000);
    pollOpenTicketsRefresh();
  } catch {
    setRefreshBusy(false);
    setRefreshStatus('');
    window.alert(
      '无法连接本机更新服务。\n\n请确认：\n1. Mac 已开机且未睡眠\n2. serve_dashboard（8090）在运行\n\n若你就在本机，可先打开 http://127.0.0.1:8090/ 再试。'
    );
  }
}

async function main() {
  try {
    bindUiOnce();
    renderPage(await fetchPageData());
  } catch (e) {
    const box = el('errorBox');
    if (box) {
      box.style.display = 'block';
      box.textContent = `无法加载数据: ${e.message}`;
    }
  }
}

document.addEventListener('DOMContentLoaded', main);