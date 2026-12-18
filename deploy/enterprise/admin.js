import { renderLibrary } from './help.js';
import { portal } from './portal.js';
import { renderUsage } from './usage.js';
const expired = location.search === '?expired';
const fragment = location.hash.slice(1);
const params = new URLSearchParams(fragment);
const entry = params.has('setup') ? 'setup' : params.has('activate') ? 'activate' : 'login';
let token = params.get(entry) || fragment || sessionStorage.getItem('demo');
const roles = { admin: '管理员', auditor: '审计员', employee: '员工', anonymous: '未登录' };
const canEdit = () => !data.actor || data.actor.role === 'admin';
const personal = () => data.actor?.role === 'employee';
history.replaceState(null, '', location.pathname);
if (fragment) sessionStorage.removeItem('demo');
const $ = (s) => document.querySelector(s);
const form = $('#editor-form'),
  field = (name) => form.elements.namedItem(name),
  dialog = $('#editor');
const labels = {
  remove: '删除工作空间',
  grant: '分配工作空间',
  server: '服务器管理',
  credentials: '获取连接凭据',
  budget: '设置月度预算',
  clearBudget: '取消月度预算',
  setup: '初始化管理员',
  activate: '激活账号',
  login: '登录',
  logout: '退出登录',
  invite: '邀请成员',
  reissue: '重发邀请',
  disable: '停用账号',
  restore: '恢复账号',
  permission: '权限检查',
  change: '修改清单',
  status: '检查状态',
  apply: '开通 / 重试',
  check: '测试出网',
  stop: '停用',
  enable: '恢复',
  sync: '应用配置',
  edit: '编辑工作空间',
  add: '新增工作空间',
  network: '保存网络代理',
  assign: '分配网络',
  disableNetwork: '停用网络',
  enableNetwork: '启用网络',
};
const states = {
  unconfirmed: '结果待确认',
  active: '已激活',
  invited: '待激活',
  expired: '邀请已过期',
  ok: '成功',
  denied: '已拒绝',
  healthy: '服务健康',
  'gateway-error': '入口异常',
  running: '运行中',
  starting: '启动中',
  unhealthy: '健康异常',
  failed: '操作失败',
  disabled: '已停用',
  'stop-pending': '尚未停机',
  unprovisioned: '未开通',
  absent: '无容器',
  exited: '已停止',
  saved: '已保存',
  reachable: '端点已响应',
  unknown: '待检查',
};
const errors = {
  revoke:
    '撤权未完成，账号权限未变。部分工作空间可能已停用。请核对节点连接与容器状态，必要时先关闭网关。',
  'proxy-required': '请填写网络代理地址、账号和密码。账号不能含冒号，账密不能全为空格。',
  remove: '删除未完成，请检查节点、工作目录和 Docker 状态后重试。',
  missing: '未找到工作空间，请刷新清单。',
  server: '请核对 SSH 登录信息、主机公钥和权限，确认目标机已同步镜像。',
  credentials: '登录名、密码或激活链接无效，请核对后重试。',
  limited: '请求过于频繁，请稍后再试。',
  self: '不能修改当前登录账号。',
  assigned: '该服务器仍有工作空间使用，无法移除。',
  'last-network': '至少保留一个可用的网络配置。',
  stale: '清单已被修改，请关闭表单并刷新后再试。',
  port: '该端口已分配给其他工作空间。',
  duplicate: '编号已存在或不可用。',
  immutable: '不能更改已分配的节点端口、部署服务器或授权方式。',
  invalid:
    '请核对表单。编号须以小写字母开头，使用小写字母、数字和连字符。代理地址须包含协议和端口，不能带路径。',
  busy: '其他操作正在进行，请稍后重试。',
  closing: '后台正在重启，当前操作完成后即可重试。',
  file: '请检查清单文件、管理目录及权限。',
  state: '实例状态已变化，请刷新后重试。',
  'stop first': '请先停用工作空间，确认容器已停止后重试。',
  sync: '配置未应用，请检查 Compose 配置后重试。',
  initialize: '请核对配置、目录及企业密钥。',
  gateway: '员工 HTTPS 端口监听失败，请检查占用情况并编辑工作空间更换端口。',
  'port reserved': '端口已被占用。',
  'check workspace': '请核对已部署配置。',
  apply: '启动失败，请检查 Docker。',
  enable: '恢复失败，请检查 Docker。',
  stop: '停机失败，请重试。',
  status: '请检查 Docker。',
  check: '请检查容器和出网设置。',
  'proxy-auth': '代理认证失败，请核对代理账号和密码。',
  'proxy-refused': '代理拒绝建立到 api.anthropic.com 的连接，请检查代理的访问规则或出口线路。',
  'proxy-dns': '代理地址解析失败。',
  dns: '域名解析失败。',
  connect: '连接失败。',
  timeout: '连接超时。',
  tls: 'TLS 握手失败。',
  certificate: '证书校验失败。',
};
// 「测试出网」 sends HEAD to the root of api.anthropic.com, which answers 404: that answer is the success.
// Another status still proves the network path, but the service may be refusing. No account is checked.
const egress = (http) =>
  http === 404
    ? '出网正常 · api.anthropic.com 已响应'
    : `已连到 api.anthropic.com · 返回 HTTP ${http}`;
const egressHelp = (http) =>
  (http === 404
    ? '检测请求返回 HTTP 404 属正常。'
    : '网络和代理已打通，但返回码不是常见的 404，请再确认服务的访问权限或可用性。') +
  '未验证 Claude 账号、模型或额度。';
let data,
  report,
  tab = 'employees',
  editing,
  busy = false;
const statuses = new Map();
const node = (tag, text, cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
function detail(text, sub) {
  const n = node('div', text);
  n.append(node('small', sub));
  return n;
}
function button(text, click, cls = '') {
  const b = node('button', text, cls);
  b.onclick = click;
  return b;
}
class ConsoleError extends Error {
  constructor(text, code = '') {
    super(text);
    this.code = code;
  }
}
async function request(path, body) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (data?.version) headers['If-Match'] = data.version;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method: ['/list', '/session', '/entry', '/monitor'].includes(path) ? 'GET' : 'POST',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !['/login', '/activate', '/setup'].includes(path)) {
    leave(true);
    throw new ConsoleError('请重新登录。', 'session');
  }
  if (res.status === 403)
    throw new ConsoleError(
      data ? '当前账号无此操作权限。' : '访问凭据无效，请从终端重新打开完整管理链接。',
      'forbidden',
    );
  const result = await res.json();
  if (!res.ok)
    throw new ConsoleError(errors[result.error] || '操作未确认，请重新读取清单。', result.error);
  return result;
}
function message(text, bad = false) {
  $('#message').textContent = text;
  $('#message').classList.toggle('error', bad);
}
async function locked(task) {
  if (busy) return;
  busy = true;
  $('#rows').inert = true;
  $('#add').disabled = $('#refresh').disabled = $('#logout').disabled = true;
  form.querySelector('[type=submit]').disabled = true;
  try {
    await task();
  } catch (e) {
    const reason =
      e instanceof ConsoleError ? e.message : '无法完成请求，请确认管理服务仍在运行并刷新状态。';
    if ($('#delete-dialog').open) $('#delete-error').textContent = reason;
    else if ($('#server-dialog').open) $('#server-error').textContent = reason;
    else if ($('#budget-dialog').open) $('#budget-error').textContent = reason;
    else if ($('#account-dialog').open) $('#account-error').textContent = reason;
    else if (dialog.open) $('#error').textContent = reason;
    else message(reason, true);
    if (!data) {
      $('#mode').textContent = '未连接';
      $('#notice').textContent = '未能读取工作空间清单。';
    }
  } finally {
    busy = false;
    $('#rows').inert = false;
    $('#add').disabled = $('#refresh').disabled = $('#logout').disabled = false;
    form.querySelector('[type=submit]').disabled = false;
  }
}
const panel = portal({ node, button, detail, request, locked, draw, message, get: () => data });
const library = () => ['downloads', 'help'].includes(tab);
function overview() {
  const { rows, demo, preview, networks } = data;
  $('main').hidden = false;
  $('#signin').hidden = true;
  $('#who').textContent = data.actor ? `${data.actor.name} · ${roles[data.actor.role]}` : '';
  $('#logout').hidden = !data.actor;
  $('#logout').disabled = busy;
  if (!networks && !(personal() && library())) tab = 'employees';
  $('main').dataset.tab = tab;
  $('#workspace-label').textContent = personal() ? '我的工作空间' : '工作空间管理';
  $('main h1').textContent = data.actor
    ? $(`nav [data-tab="${tab}"]`).textContent.trim()
    : '工作空间';
  $('nav').hidden = !data.actor;
  $('#refresh').hidden = library();
  $('#summary').hidden = personal() || !['employees', 'home'].includes(tab);
  $('#usage-filter').hidden = tab !== 'monitor';
  $('input[type=search]').hidden = personal() && !library();
  $('input[type=search]').placeholder =
    tab === 'monitor'
      ? '搜索工作空间编号'
      : tab === 'accounts'
        ? '搜索登录名或工作空间'
        : tab === 'events'
          ? '搜索操作人、操作或目标'
          : '搜索工作空间或服务器';
  if (tab === 'servers') $('input[type=search]').placeholder = '搜索服务器编号、地址或用户';
  if (library())
    $('input[type=search]').placeholder =
      tab === 'help' ? '搜索教程、步骤或错误提示' : '搜索客户端、系统或架构';
  if (demo) sessionStorage.setItem('demo', token);
  $('#mode').textContent = demo ? '交互演示' : preview ? '只读预览' : '企业管理';
  $('#notice').textContent = demo
    ? '演示操作仅保留到服务关闭。所有运行状态均为模拟。'
    : preview
      ? '仅展示清单，不创建容器或读取密钥。'
      : '保存清单后，可逐个停用实例、应用配置并恢复。';
  if (personal())
    $('#notice').textContent =
      `${demo ? '模拟工作空间。' : ''}先点击「客户端参数」，再按工作空间下方的步骤连接。已完成设置可直接使用客户端或网页版。`;
  else if (!canEdit()) $('#notice').textContent = '只读访问，可查看工作空间、网络代理与操作记录。';
  const notes = {
    home: '查看工作空间的开通进度和待处理配置。',
    help: '根据任务展开教程，或搜索具体步骤。',
    downloads: '先核对系统和处理器架构，再选择安装包。',
    servers: '先安装部署公钥，验证 SSH 连接，再同步镜像。创建工作空间时可选择目标服务器。',
    employees: '每个工作空间绑定网络代理和部署服务器。开通后，在用户管理中分配工作空间。',
    browser: '查看终端用户的 RoxyBrowser 设置，浏览器环境由员工在本人设备上确认。',
    models: '查看授权方式和交付步骤，实际授权状态由员工在客户端确认。',
    events: '查看后台操作和执行结果。',
    accounts: '为员工、审计员和管理员分配后台访问权限。',
    monitor: '查看资源分配、用量与预算提醒。',
  };
  if (library() || (!personal() && networks && notes[tab])) $('#notice').textContent = notes[tab];
  const sum = (key) => Number(rows.reduce((a, r) => a + r[key], 0).toFixed(2));
  const stats = [
    ['工作空间总数', rows.length, '个'],
    ['CPU 总配额', sum('cpus'), '核'],
    ['内存总上限', sum('memoryMiB') / 1024, 'GiB'],
    ['并发总上限', sum('maxRuns'), '个'],
  ];
  $('#summary').replaceChildren(
    ...stats.map(([name, count, unit]) => {
      const block = node('div', name);
      const value = node('strong', count);
      value.append(node('span', unit));
      block.append(value);
      return block;
    }),
  );
  for (const b of document.querySelectorAll('nav button')) {
    b.hidden = ['accounts', 'servers'].includes(b.dataset.tab)
      ? !data.accounts
      : !networks && !['employees', 'downloads', 'help'].includes(b.dataset.tab);
    b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false');
  }
  $('#add').hidden = !['employees', 'servers', 'accounts'].includes(tab) || !canEdit() || !networks;
  $('#add').textContent =
    tab === 'accounts' ? '邀请成员' : tab === 'employees' ? '新增工作空间' : '添加服务器';
  $('#add').setAttribute('aria-label', $('#add').textContent);
  $('input[type=search]').setAttribute('aria-label', $('input[type=search]').placeholder);
  $('#filter').hidden = personal() || preview || tab !== 'employees';
  $('#refresh').textContent =
    tab === 'monitor' ? '刷新用量' : preview || tab !== 'employees' ? '刷新清单' : '刷新状态';
  draw();
}

function draw() {
  if (!data) return;
  const list = $('#rows');
  list.replaceChildren();
  const q = $('input[type=search]').value.trim().toLowerCase(),
    filter = $('#filter').value;
  const match = (...values) => values.join(' ').toLowerCase().includes(q);
  if (library()) {
    $('#capacity').hidden = true;
    renderLibrary({ tab, list, node, match, query: q, employee: personal() });
    $('footer').textContent =
      tab === 'help'
        ? '提交故障时只提供工作空间编号、时间和脱敏错误信息。'
        : '下载前请遵循公司的软件安装和版本管理要求。';
    return;
  }
  const monitoring = tab === 'monitor';
  // Keep the employee’s first-use instructions ahead of usage statistics.
  if (personal() && list.nextElementSibling !== $('#capacity')) list.after($('#capacity'));
  $('#capacity').hidden = !(monitoring || personal()) || !report;
  if (!$('#capacity').hidden)
    renderUsage(report, {
      node,
      detail,
      button,
      edit: canEdit() ? editBudget : null,
      match,
      filter: $('#usage-filter').value,
    });
  if (monitoring) {
    if (!list.childElementCount)
      list.append(node('p', report ? '没有匹配的工作空间。' : '正在采集用量…', 'empty'));
    $('footer').textContent =
      '每分钟更新。Token 包含缓存读写。费用为工作空间上报的估算值，实际扣费以供应商账单为准。';
    return;
  }
  if (tab === 'home') {
    for (const [label, predicate] of [
      ['服务健康', (info) => info.status === 'healthy'],
      ['未开通', (info) => info.status === 'unprovisioned'],
      ['待应用', (info) => info.changed],
      ['已停用', (info) => info.status === 'disabled'],
      [
        '需关注',
        (info) =>
          ['gateway-error', 'failed', 'unhealthy', 'exited', 'stop-pending', 'absent'].includes(
            info.status,
          ),
      ],
    ]) {
      const ids = data.rows
        .filter((row) => predicate(statuses.get(row.id) || {}) && match(row.id, label))
        .map((row) => row.id);
      const block = node('article', '', 'dashboard-row');
      block.append(
        node('b', label),
        node('span', ids.length + ' 个'),
        node('span', ids.join('、') || '—'),
      );
      list.append(block);
    }
  }
  if (['browser', 'models'].includes(tab))
    for (const row of data.rows) {
      const terminal = row.mode === 'terminal';
      if (
        (tab === 'browser' && !terminal) ||
        !match(row.id, row.browserProxy, row.network, row.host)
      )
        continue;
      const block = node('article', '', 'setup-row');
      block.append(
        detail(row.id, row.host),
        tab === 'browser'
          ? detail(row.browserProxy || '请配置代理', 'RoxyBrowser 代理名称')
          : detail(
              terminal ? 'Claude Code 终端' : '企业 API',
              terminal ? '员工本人授权' : '管理员预配密钥',
            ),
        detail(row.network, row.proxied ? '企业代理' : '请配置代理'),
      );
      const status = statuses.get(row.id);
      if (canEdit() && status?.status === 'healthy' && !status.changed)
        block.append(button('交付指引', () => handoff(row)));
      else
        block.append(
          node('small', status?.changed ? '待应用' : states[status?.status] || '待检查'),
        );
      list.append(block);
    }
  if (tab === 'employees')
    for (const row of data.rows) {
      const { id, host, mode, port, network, browserProxy } = row;
      const info = statuses.get(id) || { status: 'unknown' };
      const { status, changed } = info;
      if (!match(id, network, host, browserProxy, row.server)) continue;
      if (
        filter !== 'all' &&
        !(filter === 'changed'
          ? changed
          : filter === 'problem'
            ? ['gateway-error', 'failed', 'stop-pending', 'exited', 'unhealthy', 'absent'].includes(
                status,
              )
            : filter === status)
      )
        continue;
      const item = node('article', '', 'employee');
      const person = detail(id, host);
      person.className = 'identity';
      person.prepend(node('b', id.slice(0, 2).toUpperCase()));
      item.append(
        person,
        detail(
          mode === 'terminal' ? 'Claude Code 终端' : '企业 API',
          mode === 'terminal' ? `浏览器 · ${browserProxy || '请配置代理'}` : '管理员预配密钥',
        ),
        personal()
          ? detail('运行端网络', row.proxied ? '企业代理' : '请配置代理')
          : detail(
              row.blocked ? '待补齐网络代理及账密' : '网络代理 · 账密认证',
              `${row.server || '本机'} · ${port}`,
            ),
        detail(`${row.cpus} 核 · ${row.memoryMiB / 1024} GiB`, `并发 ${row.maxRuns}`),
      );
      if (!personal() && row.proxyCount) {
        const count = node(
          'small',
          row.proxyCount > 1 ? `${row.proxyCount} 个工作空间共用` : '1 个工作空间使用',
          row.proxyCount > 1 ? 'shared' : '',
        );
        count.title = '按已保存的代理协议、主机和端口统计，包含未开通及已停用的工作空间。';
        item.children[2].append(count);
      }
      if (!data.preview) {
        const state = node('div', '', 'state');
        state.append(node('span', states[status] || status, 'badge ' + status));
        if (changed) state.append(node('span', '待应用', 'badge pending'));
        if (info.stage) state.append(node('small', errors[info.stage] || '检查失败'));
        if (info.http) {
          const egressed = node('small', egress(info.http));
          egressed.title = egressHelp(info.http);
          state.append(egressed);
        }
        const actions = node('div', '', 'actions');
        if (canEdit() && data.networks) actions.append(button('编辑', () => edit(row)));
        let setup;
        if (
          (personal() || (canEdit() && data.networks)) &&
          status === 'healthy' &&
          !changed &&
          !row.blocked
        ) {
          const parameters = panel.links(actions, row);
          if (personal()) setup = panel.guide(row, parameters);
          else actions.append(button('交付指引', () => handoff(row)));
        } else if (personal()) {
          state.append(
            node(
              'small',
              status === 'unknown' && !changed && !row.blocked
                ? '请刷新状态，确认服务健康后再连接。'
                : '暂时无法连接。请联系管理员处理此工作空间，再点击「刷新状态」。',
            ),
          );
        }
        const ops = ['status'];
        if (status === 'disabled') ops.push(changed ? 'sync' : 'enable');
        else if (status === 'unprovisioned' || (status === 'absent' && !changed)) ops.push('apply');
        else {
          if (['unknown', 'failed', 'exited', 'unhealthy'].includes(status) && !changed)
            ops.push('apply');
          ops.push('check', 'stop');
        }
        for (const op of canEdit()
          ? ops.filter((op) => !row.blocked || ['status', 'stop'].includes(op))
          : [])
          actions.append(
            button(
              labels[op],
              () => act(id, op),
              op === 'stop' ? 'danger' : ['enable', 'apply', 'sync'].includes(op) ? 'primary' : '',
            ),
          );
        if (canEdit() && data.networks && ['disabled', 'unprovisioned'].includes(status))
          actions.append(button('删除', () => removeWorkspace(row), 'danger'));
        item.append(state, actions);
        if (setup) item.append(setup);
      }
      list.append(item);
    }
  if (tab === 'servers') panel.servers(list, match);
  if (tab === 'accounts') {
    for (const account of data.accounts) {
      const { name, role, status } = account;
      const workspace =
        role === 'employee' ? account.workspaces.join('、') || '未分配' : '团队范围';
      if (!match(name, workspace, roles[role])) continue;
      const item = node('article', '', 'account');
      item.append(
        detail(name, roles[role]),
        detail(workspace, '工作空间权限'),
        node(
          'span',
          states[status],
          'badge ' +
            (status === 'active' ? 'running' : status === 'disabled' ? 'disabled' : 'pending'),
        ),
      );
      if (name === data.actor.name) item.append(node('small', '当前账号'));
      else {
        const actions = node('div', '', 'buttons');
        if (role === 'employee') actions.append(button('分配工作空间', () => invite(account)));
        if (['invited', 'expired'].includes(status))
          actions.append(button('重发邀请', () => changeAccount('reissue', name)));
        actions.append(
          status === 'disabled'
            ? button('恢复账号', () => changeAccount('restore', name))
            : button('停用账号', () => changeAccount('disable', name), 'danger'),
        );
        item.append(actions);
      }
      list.append(item);
    }
  }
  if (tab === 'events')
    for (const e of data.events) {
      if (!match(e.actor, roles[e.role], e.id, labels[e.action])) continue;
      const item = node('article', '', 'event');
      item.append(
        detail(e.actor, roles[e.role]),
        node('span', labels[e.action]),
        node('b', e.id),
        node('span', states[e.status] || e.status),
        node('small', new Date(e.time).toLocaleString('zh-CN')),
      );
      list.append(item);
    }
  if (!list.childElementCount)
    list.append(
      node(
        'p',
        personal() && !data.rows.length
          ? '暂未分配工作空间，请联系管理员授权。'
          : tab === 'events' && !q
            ? '尚无操作记录。'
            : tab === 'employees' && !data.rows.length && data.networks
              ? '还没有工作空间。点击「新增工作空间」分配第一个工作空间。'
              : '没有匹配的结果。',
        'empty',
      ),
    );
  $('footer').textContent =
    tab === 'events'
      ? `按时间倒序展示最近 100 条记录。${data.demo ? '演示结束后清空。' : '审计记录保存在本机数据库。'}`
      : tab === 'accounts'
        ? '停用员工账号会停止对应工作空间并轮换凭据。离职时还需撤销网关和企业授权。'
        : tab === 'servers'
          ? '同步镜像通过 SSH 传输，可能需要几分钟。移除记录不会删除远端数据。'
          : '服务健康仅代表 CCTUN 实例运行正常。请在员工端验证账号与模型可用性。';
}
function handoff({ id, host, mode, browserProxy }) {
  const steps = [
    `${data.demo ? '【演示示例，无法实际连接】\n' : ''}CCTUN 工作空间 · ${id}`,
    `wss://${host}/ws`,
    `https://${host}/`,
    '',
    '1. 在 CCTUN 桌面端使用上方地址和单独收到的连接凭据，进入「设置 → 账号与额度」。',
  ];
  if (mode === 'terminal') {
    steps.push(
      `2. 在「客户端下载」获取 RoxyBrowser 登录助手，或手动配置本人窗口，${browserProxy ? `选择代理「${browserProxy}」` : '选择工作空间对应的网络代理'}并测试网络。`,
      '3. 从向导打开官方 Claude Code 终端，按提示或输入 /login，在本人窗口完成授权。验证码只填入发起授权的原终端。',
      '4. 回到向导点击「重新检查」，核对登录账号或组织。',
    );
  } else {
    steps.push(
      '2. 点击「重新检查」，确认企业 API 已配置。无需登录个人 Claude 账号，首次模型请求可能计费。',
    );
  }
  $('#instructions').value = steps.join('\n');
  $('#copied').textContent = '';
  $('#handoff').showModal();
}
$('#dismiss').onclick = () => $('#handoff').close();
$('#copy').onclick = async () => {
  const instructions = $('#instructions');
  try {
    await navigator.clipboard.writeText(instructions.value);
    $('#copied').textContent = '已复制，不含连接凭据。';
  } catch {
    instructions.select();
    $('#copied').textContent = '已选中文字，请手动复制。';
  }
};
async function refreshUsage() {
  const result = await request('/monitor');
  if (result.version && result.version !== data.version) throw new ConsoleError(errors.stale);
  report = result;
  // Usage polling must not replace the focused guide or its controls mid-step.
  if (personal() && tab === 'employees') {
    $('#capacity').hidden = false;
    renderUsage(report, { node, detail, button, edit: null });
  } else draw();
  if (tab === 'monitor')
    message(
      `${result.month} · UTC 自然月 · 更新于 ${new Date(result.at).toLocaleTimeString('zh-CN')}`,
    );
}
async function refresh() {
  data = await request('/list');

  report = undefined;
  statuses.clear();
  overview();
  if (library()) return message('');
  if (tab === 'monitor') return refreshUsage();
  if (tab === 'servers') return message('');
  if (tab === 'events' || tab === 'accounts') {
    message('已更新' + (tab === 'events' ? '操作记录' : '用户管理'));
    return;
  }
  if (data.preview || (!data.networks && !personal())) {
    message('');
    return;
  }
  let failed = 0;
  for (const row of data.rows) {
    message(`正在检查 ${row.id}（${statuses.size + 1}/${data.rows.length}）…`);
    try {
      statuses.set(row.id, await request('/status/' + row.id));
    } catch (error) {
      // One offline node or Docker error must not stop the round. Stop only when the session
      // ended or the manifest changed underneath.
      if (
        !(error instanceof ConsoleError) ||
        ['session', 'forbidden', 'stale'].includes(error.code)
      )
        throw error;
      statuses.set(row.id, { status: 'failed', stage: 'status' });
      failed++;
    }
    if (statuses.size % 10 === 0 && tab === 'employees') draw();
  }
  if (personal() || tab === 'monitor') await refreshUsage();
  if (tab === 'monitor') return;
  draw();
  const time = new Date().toLocaleTimeString('zh-CN');
  if (failed) message(`状态更新于 ${time}，${failed} 个工作空间检查失败，可稍后单独检查。`, true);
  else message(`状态更新于 ${time}`);
}
function act(id, op) {
  if (
    op !== 'status' &&
    !confirm(
      `确认对 ${id} 执行「${labels[op]}」？${op === 'stop' ? '当前任务会被中断。' : op === 'sync' ? '仅更新停用实例，之后需要手动恢复。' : ''}`,
    )
  )
    return;
  void locked(async () => {
    message(`正在为 ${id} ${labels[op]}…`);
    const result = await request(`/${op}/${id}`);
    if (result.events) data.events = result.events;
    if (['failed', 'gateway-error'].includes(result.status)) {
      if (['status', 'apply'].includes(op) || result.status === 'gateway-error')
        statuses.set(id, result);
      message(`${id} · ${errors[result.stage] || '操作失败'}`, true);
    } else {
      if (op === 'check') statuses.set(id, { ...statuses.get(id), http: result.http });
      else statuses.set(id, result);
      message(
        op === 'check' && result.http
          ? `${id} · ${egress(result.http)}。${egressHelp(result.http)}`
          : `${id} · ${labels[op]}完成`,
      );
    }
    draw();
  });
}
function removeWorkspace(row) {
  const modal = $('#delete-dialog'),
    form = $('#delete-form');
  const input = form.elements.confirmId;
  input.value = '';
  $('#delete-error').textContent = '';
  $('#delete-note').textContent =
    `将删除 ${row.id}，解除用户授权、预算和代理绑定，不影响其他工作空间。${data.demo ? '演示操作不影响真实数据。' : '容器将被移除，工作目录与预置密钥留在部署节点的私有归档中。后台不能直接撤销，请先备份。'}`;
  $('#delete-cancel').onclick = () => modal.close();
  modal.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (input.value !== row.id) {
      $('#delete-error').textContent = '编号不匹配，未删除。';
      return;
    }
    void locked(async () => {
      const buttons = form.querySelectorAll('button');
      for (const button of buttons) button.disabled = true;
      try {
        data = await request('/remove', { id: row.id, confirm: input.value });
      } finally {
        for (const button of buttons) button.disabled = false;
      }
      modal.close();
      await refresh();
      message(`已删除工作空间 ${row.id}。`);
    });
  };
  modal.showModal();
}
let countSequence = 0,
  countTimer;
function showSharing() {
  const seq = ++countSequence;
  clearTimeout(countTimer);
  const note = $('#sharing'),
    route = field('route').value;
  const id = editing ? field('id').value : undefined;
  const reuseFrom = route === 'reuse' ? field('reuseFrom').value : id;
  const proxy = field('proxy').value.trim();
  const save = form.querySelector('[type=submit]');
  save.disabled = busy;
  note.classList.remove('shared');
  note.textContent = '按代理协议、主机和端口统计，包含未开通和已停用的工作空间。';
  if (route === 'proxy' ? !/^https?:\/\/[a-zA-Z0-9.-]+:\d{1,5}$/.test(proxy) : !reuseFrom) return;
  save.disabled = true;
  note.textContent = '正在核对代理绑定数量…';
  countTimer = setTimeout(
    async () => {
      try {
        const result = await request(
          '/proxy-count',
          route === 'proxy' ? { id, proxy } : { id, reuseFrom },
        );
        if (seq !== countSequence) return;
        note.classList.toggle('shared', result.after > 1);
        note.textContent = `当前 ${result.current} 个工作空间使用，保存后 ${result.after} 个工作空间${result.after > 1 ? '共用' : '使用'}。包含未开通和已停用的工作空间。`;
      } catch (error) {
        if (seq === countSequence) note.textContent = error.message;
      } finally {
        if (seq === countSequence) save.disabled = busy;
      }
    },
    route === 'proxy' ? 180 : 0,
  );
}
const routeChange = () => {
  const route = field('route').value;
  for (const name of ['proxy', 'proxyUser', 'proxyPassword']) {
    const hide = route === 'reuse' || route === 'keep' || (route === 'rotate' && name === 'proxy');
    field(name).closest('label').hidden = hide;
    field(name).disabled = hide;
    if (hide) field(name).value = '';
  }
  field('reuseFrom').disabled = field('reuseFrom').closest('label').hidden = route !== 'reuse';
  showSharing();
};
// Split before inserting clipboard text so the password never appears in the visible URL.
function splitProxy(text) {
  const match = /^(https?:\/\/)([^:/?#@]+):([^/?#]*)@([a-z0-9.-]+:\d{1,5})\/?$/i.exec(text.trim());
  if (!match) return false;
  try {
    const username = decodeURIComponent(match[2]);
    const password = decodeURIComponent(match[3]);
    if (/[\r\n]/.test(username + password)) return false;
    field('proxy').value = match[1].toLowerCase() + match[4];
    field('proxyUser').value = username;
    field('proxyPassword').value = password;
    showSharing();
    $('#error').textContent = '';
    return true;
  } catch {
    return false;
  }
}
field('proxy').onpaste = (event) => {
  const text = event.clipboardData.getData('text');
  if (!text.includes('@')) return;
  event.preventDefault();
  if (!splitProxy(text)) {
    for (const name of ['proxy', 'proxyUser', 'proxyPassword']) field(name).value = '';
    showSharing();
    $('#error').textContent = '无法解析代理链接，请分别填写代理地址、账号和密码。';
  }
};
field('proxy').oninput = field('reuseFrom').onchange = showSharing;
field('proxy').onchange = () => splitProxy(field('proxy').value);
dialog.addEventListener('close', () => {
  countSequence++;
  clearTimeout(countTimer);
  form.reset();
});
const modeChange = () => {
  $('#mode-note').textContent =
    field('mode').value === 'api-key'
      ? '开通前请在节点预配该员工的企业密钥。'
      : '员工在本人终端完成授权。';
};
function entryChange() {
  const shared = field('entryMode').value === 'shared';
  const port = field('httpsPort');
  port.disabled = port.closest('label').hidden = !shared;
  $('#entry-note').textContent = shared
    ? `https://${data.domain}:${port.value || '端口'}/ · 在管理服务器防火墙放行该 TCP 端口。`
    : `https://${field('id').value || '工作空间编号'}.${data.domain}/ · 后台证书可能不覆盖此子域名，请单独配置 DNS、证书和反向代理。`;
}
field('entryMode').onchange = field('httpsPort').oninput = field('id').oninput = entryChange;
function edit(row) {
  editing = !!row;
  form.reset();
  $('#error').textContent = '';
  $('#dialog-title').textContent = row ? '编辑工作空间' : '新增工作空间';
  field('server').replaceChildren(
    new Option('本机', ''),
    ...data.servers.map((s) => new Option(`${s.id} · ${s.host}`, s.id)),
  );
  const used = new Set(data.rows.flatMap((r) => [r.port, r.httpsPort]));
  let port = 18001,
    publicPort = 28001;
  while (used.has(port)) port++;
  while (used.has(publicPort) || publicPort === port) publicPort++;
  field('entryMode').value = row && !row.httpsPort ? 'subdomain' : 'shared';
  field('httpsPort').value = row?.httpsPort ?? publicPort;
  const values = row ?? { port, mode: 'terminal', cpus: 1, memoryMiB: 2048, maxRuns: 1 };
  for (const key of [
    'id',
    'port',
    'cpus',
    'memoryMiB',
    'maxRuns',
    'mode',
    'server',
    'browserProxy',
  ])
    field(key).value = values[key] ?? '';
  entryChange();
  field('port').readOnly =
    field('id').readOnly =
    field('mode').disabled =
    field('server').disabled =
      !!row;
  const sources = data.rows.filter((r) => r.id !== row?.id && r.proxied && !r.blocked);
  field('reuseFrom').replaceChildren(
    new Option('请选择来源工作空间', ''),
    ...sources.map(
      (r) =>
        new Option(
          `${r.id} · ${r.proxyCount} 个工作空间使用${r.browserProxy ? ' · ' + r.browserProxy : ''}`,
          r.id,
        ),
    ),
  );
  field('route').options[3].disabled = !sources.length;
  field('route').options[1].disabled = !row?.proxied || row.blocked;
  field('route').options[2].disabled = !row?.proxied;
  field('route').value = !row?.proxied ? 'proxy' : row.blocked ? 'rotate' : 'keep';
  routeChange();
  modeChange();
  $('#hint').textContent = row
    ? '修改后请停用、应用配置并恢复。'
    : '必须绑定带账密的代理，可复用已有代理。保存后点击开通。';
  dialog.showModal();
}
form.onsubmit = (e) => {
  e.preventDefault();
  const value = (name) => field(name).value.trim();
  const change = {
    kind: editing ? 'edit' : 'add',
    employee: {
      id: value('id'),
      port: Number(value('port')),
      httpsPort: value('entryMode') === 'shared' ? Number(value('httpsPort')) : undefined,
      cpus: Number(value('cpus')),
      memoryMiB: Number(value('memoryMiB')),
      maxRuns: Number(value('maxRuns')),
      mode: value('mode'),
      server: value('server') || undefined,
    },
    network: {
      browserProxy: value('browserProxy') || undefined,
      keepProxy: ['keep', 'rotate'].includes(value('route')),
      reuseFrom: value('route') === 'reuse' ? value('reuseFrom') : undefined,
      proxy: value('route') === 'proxy' ? value('proxy') : undefined,
      auth: ['proxy', 'rotate'].includes(value('route'))
        ? { username: field('proxyUser').value, password: field('proxyPassword').value }
        : undefined,
    },
  };
  void locked(async () => {
    data = await request('/edit', change);
    field('proxy').value = '';
    dialog.close();
    $('#filter').value = 'all';
    $('input[type=search]').value = '';
    await refresh();
    message('清单已保存。现有实例的变更请从「待应用」筛选查看。');
  });
};
$('#close').onclick = $('#cancel').onclick = () => dialog.close();
field('route').onchange = routeChange;
field('mode').onchange = modeChange;
$('#add').onclick = () =>
  tab === 'servers' ? panel.add() : tab === 'accounts' ? invite() : edit();
$('#refresh').onclick = () => locked(refresh);

$('#usage-filter').onchange = $('input[type=search]').oninput = $('#filter').onchange = draw;
for (const b of document.querySelectorAll('nav button'))
  b.onclick = () => {
    if (!data) return;
    tab = b.dataset.tab;

    $('#usage-filter').value = 'all';
    $('#filter').value = 'all';
    $('input[type=search]').value = '';
    if (!busy) message('');
    overview();
    if (tab === 'monitor' && !busy) void locked(refresh);
    if (
      !library() &&
      !['monitor', 'events', 'accounts', 'servers'].includes(tab) &&
      !busy &&
      !statuses.size &&
      (data.networks || personal())
    )
      void locked(refresh);
  };
for (const [id, target] of [
  ['get-client', 'downloads'],
  ['get-help', 'help'],
]) {
  $('#' + id).onclick = () => {
    $('#client-dialog').close();
    $(`nav [data-tab="${target}"]`).click();
    if (target === 'help') {
      const login = $('#login-guide');
      login.open = true;
      login.scrollIntoView({ block: 'start' });
    }
  };
}
let granting = false;
function invite(account) {
  granting = !!account;
  $('#account-form').reset();
  $('#account-error').textContent = '';
  $('#account-title').textContent = granting ? '分配工作空间' : '邀请成员';
  $('#account-form [type=submit]').textContent = granting ? '保存权限' : '生成邀请';
  $('#account-name').readOnly = $('#role').disabled = granting;
  $('#account-name').value = account?.name || '';
  const available = data.rows.filter(
    (r) => !data.accounts.some((a) => a.name !== account?.name && a.workspaces.includes(r.id)),
  );
  $('#grants').replaceChildren(
    ...available.map((row) => {
      const label = node('label', row.id + (row.blocked ? '（待修复）' : ''));
      const box = node('input', '');
      box.type = 'checkbox';
      box.value = row.id;
      box.checked = !!account?.workspaces.includes(row.id);
      box.disabled = !!row.blocked && !box.checked;
      label.prepend(box);
      return label;
    }),
  );
  $('#role').onchange();
  $('#account-dialog').showModal();
}
$('#role').onchange = () => {
  const employee = $('#role').value === 'employee';
  $('#workspace-choice').hidden = !employee;
  $('#role-note').textContent = employee
    ? '可先开通账号，之后再授权。每个工作空间只分配给一位员工。'
    : $('#role').value === 'admin'
      ? '管理员可以管理所有工作空间、服务器与用户。'
      : '审计员只读，无法获取连接凭据。';
};
$('#account-cancel').onclick = () => $('#account-dialog').close();
$('#account-form').onsubmit = (e) => {
  e.preventDefault();
  const role = $('#role').value;
  changeAccount(granting ? 'grant' : 'invite', $('#account-name').value, {
    role: granting ? undefined : role,
    workspaces:
      role === 'employee'
        ? [...document.querySelectorAll('#grants input:checked')].map((x) => x.value)
        : undefined,
  });
};
function changeAccount(kind, name, details = {}) {
  if (
    kind !== 'invite' &&
    !confirm(
      `确认对 ${name} 执行「${labels[kind]}」？${['disable', 'grant'].includes(kind) ? '后台会话将失效。停用账号或移除授权会停止相应工作空间、中断任务并轮换连接凭据。请在核对数据后手动恢复工作空间。' : kind === 'reissue' ? '原邀请将失效。' : ''}`,
    )
  )
    return;
  void locked(async () => {
    const result = await request('/accounts', { kind, name, ...details });
    data.accounts = result.accounts;
    data.events = result.events;
    $('#account-dialog').close();
    draw();
    message(`${name} · ${labels[kind]}完成`);
    if (result.code) {
      const account = data.accounts.find((a) => a.name === name);
      $('#invite-note').textContent =
        `${name} · ${roles[account.role]} · ${account.role === 'employee' ? account.workspaces.join('、') || '未分配' : '团队范围'}`;
      $('#invite-link').value = `${location.origin}/#activate=${result.code}&name=${name}`;
      $('#invite-copy').textContent = '复制邀请链接';
      $('#invitation').showModal();
    }
  });
}
$('#invitation').onclose = () => {
  $('#invite-link').value = '';
};
$('#invite-close').onclick = () => $('#invitation').close();
$('#invite-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('#invite-link').value);
    $('#invite-copy').textContent = '已复制';
  } catch {
    $('#invite-link').select();
    $('#invite-copy').textContent = '请手动复制';
  }
};
function leave(expired = false) {
  sessionStorage.removeItem('demo');
  token = null;
  location.replace(expired ? '/?expired' : '/');
}
$('#logout').onclick = () =>
  locked(async () => {
    await request('/logout');
    leave();
  });
function signIn() {
  $('#mode').textContent = '身份验证';
  $('#signin').hidden = false;
  const activating = entry === 'activate';
  $('#login-title').textContent = entry === 'login' ? '登录工作空间' : labels[entry];
  $('#login-note').textContent =
    entry === 'login'
      ? '使用你的 CCTUN 后台账号。请勿输入 Claude 账号密码。'
      : '设置独立的 CCTUN 后台密码，至少 12 个字符。';
  $('#username').readOnly = activating;
  $('#username').value = activating ? params.get('name') || '' : '';
  $('#password').autocomplete = entry === 'login' ? 'current-password' : 'new-password';
  const submit = $('#login button');
  submit.textContent = labels[entry];
  if (expired) $('#login-error').textContent = '会话已失效，请重新登录。';
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    $('#login-error').textContent = '';
    try {
      const auth = await request('/' + entry, {
        name: $('#username').value,
        password: $('#password').value,
      });
      token = auth.token;
      $('#signin').hidden = true;
      $('main').hidden = false;
      await locked(refresh);
    } catch (error) {
      $('#login-error').textContent =
        error instanceof ConsoleError ? error.message : '无法连接后台，请稍后重试。';
    } finally {
      $('#password').value = '';
      submit.disabled = false;
    }
  };
}
async function start() {
  if (entry !== 'login' || (!token && (await request('/entry')).console)) return signIn();
  $('main').hidden = false;
  await refresh();
}
window.addEventListener('hashchange', () => {
  if (location.hash) location.reload();
});
void locked(start);
setInterval(() => {
  if (data?.actor && !busy) void request('/session').catch(() => {});
}, 10000);
function editBudget(row) {
  const modal = $('#budget-dialog');
  const amount = $('#budget-amount');
  $('#budget-title').textContent = `${row.id} · 月度预算`;
  $('#budget-error').textContent = '';
  amount.value = row.budget.cents === null ? '' : (row.budget.cents / 100).toFixed(2);
  $('#budget-clear').hidden = row.budget.cents === null;
  const save = (cents) =>
    locked(async () => {
      const result = await request('/budget', { id: row.id, cents, revision: row.budget.revision });
      data.events = result.events;
      modal.close();
      await refreshUsage();
      message(`${row.id} · ${cents === null ? '已取消月度预算' : '月度预算已保存'}`);
    });
  $('#budget-form').onsubmit = (e) => {
    e.preventDefault();
    void save(Math.round(amount.valueAsNumber * 100));
  };
  $('#budget-clear').onclick = () => {
    if (confirm(`取消 ${row.id} 的预算提醒？`)) void save(null);
  };
  $('#budget-cancel').onclick = () => modal.close();
  modal.showModal();
}
setInterval(() => {
  if (
    !busy &&
    data?.actor &&
    (tab === 'monitor' || (personal() && !library())) &&
    !document.hidden &&
    !$('#budget-dialog').open
  )
    void locked(tab === 'monitor' ? refresh : refreshUsage);
}, 60000);
