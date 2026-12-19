import { customerPanel } from './customers.js';
const $ = (id) => document.getElementById(id);
const token = location.hash.slice(1);
if (token) history.replaceState(null, '', location.pathname);
const element = (tag, text, style) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (style) el.className = style;
  return el;
};
const fmt = (n) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
let report;
let page = location.pathname === '/customers' ? 'customers' : 'nodes';
const panel = customerPanel({
  element,
  token,
  refresh,
  applySnapshot,
  showNodes(tenant) {
    $('tenant').value = tenant;
    $('delivery').value = $('state').value = '';
    selectPage('nodes');
  },
});
function selectPage(next) {
  page = report?.manage ? next : 'nodes';
  $('pages').hidden = !report?.manage;
  $('nodes').hidden = page !== 'nodes';
  $('portfolio').hidden = $('add').hidden = page !== 'customers';
  $('history').hidden = page !== 'history';
  for (const button of $('pages').children)
    button.setAttribute('aria-current', button.dataset.page === page ? 'page' : 'false');
  document.querySelector('h1').textContent = {
    customers: '客户与授权',
    nodes: '客户节点',
    history: '变更记录',
  }[page];
  $('notice').textContent =
    page === 'nodes'
      ? '仅显示节点资源摘要。员工资料、会话与模型凭据保留在客户侧。'
      : report.demo
        ? '演示数据仅在本次服务运行期间保留。请勿填写真实客户信息。'
        : '本机管理客户档案、授权期限和节点登记。';
  render();
}
for (const button of $('pages').children) button.onclick = () => selectPage(button.dataset.page);

function delivery(row) {
  if (row.revoked) return ['revoked', '已停止接收', ''];
  if (row.lastPushAt === null)
    return row.metrics ? ['manual', '仅手工导入', ''] : ['waiting', '尚无摘要', ''];
  return report.now - row.lastPushAt >= 180000
    ? ['lost', '上报中断', 'failed']
    : ['online', '上报正常', 'healthy'];
}
function attention(row) {
  return delivery(row)[0] === 'lost' || status(row)[0] === 'attention';
}
function elapsed(at) {
  const minutes = Math.floor((report.now - at) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  return new Date(at).toLocaleString('zh-CN');
}
function status({ metrics: m, revoked }) {
  if (revoked) return ['revoked', '已撤销', ''];
  if (!m) return ['attention', '等待首份摘要', 'pending'];
  if (report.now - m.at > 900000) return ['attention', '摘要过期', 'pending'];
  if (m.allocatedCpu > m.cores || m.allocatedMiB > m.totalMiB)
    return ['attention', '配额超出容量', 'failed'];
  if (m.sampled === null) return ['attention', '采样不可用', 'failed'];
  if (m.sampled < m.workspaces) return ['attention', '部分未采样', 'pending'];
  return ['ok', '采样完整', 'healthy'];
}
function render() {
  if (!report) return;
  const rows = report.rows.filter((r) => !$('tenant').value || r.tenant === $('tenant').value);
  const cards = [
    ['客户数', new Set(rows.map((r) => r.tenant)).size],
    ['登记节点', rows.length],
    ['上报正常', rows.filter((r) => delivery(r)[0] === 'online').length],
    ['需关注', rows.filter(attention).length],
  ];
  $('summary').replaceChildren(
    ...cards.map(([label, value]) => {
      const card = element('div', label);
      card.append(element('strong', value));
      return card;
    }),
  );
  const list = $('rows');
  list.replaceChildren();
  for (const row of rows) {
    const [state, label, style] = status(row);
    const [channel, name, color] = delivery(row);
    const filter = $('state').value;
    if (filter === 'attention' ? !attention(row) : filter && filter !== state) continue;
    if ($('delivery').value && $('delivery').value !== channel) continue;
    const block = element('article', '');
    const info = element('div', row.tenant, 'identity');
    info.append(element('b', row.tenant.slice(0, 2).toUpperCase()), element('small', row.node));
    const m = row.metrics;
    const volume = element('div', m ? `${m.sampled ?? '—'} / ${m.workspaces} 个工作空间` : '—');
    volume.append(element('small', '已采样 / 清单总数'));
    const resource = element(
      'div',
      m ? `CPU ${fmt(m.allocatedCpu)} / ${m.cores} 核` : '暂无资源摘要',
    );
    if (m)
      resource.append(
        element('small', `内存 ${fmt(m.allocatedMiB / 1024)} / ${fmt(m.totalMiB / 1024)} GiB`),
      );
    const note = element('div', '');
    note.append(element('span', label, 'badge ' + style));
    if (m) {
      const source = m.format === 'cctun-node-v1' ? '文件采样' : '采样';
      const time = element('small', `${source} · ${elapsed(m.at)}`);
      time.title = new Date(m.at).toLocaleString('zh-CN');
      note.append(time);
    }
    const connection = element('div', '');
    connection.append(element('span', name, 'badge ' + color));
    if (row.lastPushAt !== null) {
      const receipt = element('small', `接收 · ${elapsed(row.lastPushAt)}`);
      receipt.title = new Date(row.lastPushAt).toLocaleString('zh-CN');
      connection.append(receipt);
    }
    if (report.manage && !row.revoked) {
      const remove = element('button', '撤销节点', 'danger remove-node');
      remove.onclick = () => panel.revoke(row);
      note.append(remove);
    }
    block.append(info, connection, volume, resource, note);
    list.append(block);
  }
  if (!list.childElementCount) list.append(element('p', '没有符合条件的节点', 'empty'));
  $('message').textContent =
    `更新于 ${new Date(report.now).toLocaleTimeString('zh-CN')} · CPU 和内存显示清单配额与主机容量`;
}
function applySnapshot(data) {
  report = data;
  $('mode').textContent = report.demo
    ? '交互演示'
    : report.manage
      ? '本机管理'
      : '本机只读 · 节点监控';
  $('feedback').textContent = '';
  const chosen = $('tenant').value;
  const ids = report.manage
    ? report.customers.map((c) => c.tenant)
    : [...new Set(report.rows.map((row) => row.tenant))];
  $('tenant').replaceChildren(new Option('全部客户', ''), ...ids.map((id) => new Option(id, id)));
  if (ids.includes(chosen)) $('tenant').value = chosen;
  if (report.manage) panel.update(report);
  selectPage(page);
}
async function refresh() {
  const previous = report;
  if ($('refresh').disabled || $('editor').open) return;
  $('refresh').disabled = true;
  try {
    const res = await fetch('/nodes', {
      signal: AbortSignal.timeout(10000),
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (previous === report && !$('editor').open) applySnapshot(data);
  } catch {
    if (previous !== report || $('editor').open) return;
    report = null;
    $('summary').replaceChildren();
    $('rows').replaceChildren();
    $('tenant').replaceChildren(new Option('全部客户', ''));
    panel.clear();
    selectPage('nodes');
    $('message').textContent = '';
    $('feedback').className = 'error';
    $('feedback').textContent = '无法读取摘要，请检查本机服务并重新打开终端中的完整链接。';
  } finally {
    $('refresh').disabled = false;
  }
}
$('refresh').onclick = refresh;
$('tenant').onchange = $('state').onchange = $('delivery').onchange = render;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 30000);
