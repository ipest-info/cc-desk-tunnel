const $ = (selector) => document.querySelector(selector);
const number = (value) =>
  value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const money = (amount) =>
  amount === null ? '—' : amount > 0 && amount < 0.01 ? '< $0.01' : `$${amount.toFixed(2)}`;
const gib = (value) => `${number(value / 1024)} GiB`;
const reasons = {
  disabled: '已停用',
  marked: '已标记停用，请核实状态',
  unprovisioned: '未开通',
  absent: '未采集到运行中的容器',
  unavailable: '容器采样失败',
  unknown: '无法确定部署状态',
};
const incomplete = (item) => !item.updated || item.stale || item.partial;
export function renderUsage(report, { node, detail, button, edit, match, filter }) {
  const target = $('#capacity');
  target.replaceChildren();
  const { items, host } = report;
  const meter = (name, value, limit) => {
    const box = node('div', '', 'meter');
    const bar = node('progress');
    bar.setAttribute('aria-label', name);
    bar.max = limit;
    bar.value = Math.min(value, limit);
    if (value >= limit) bar.className = 'above';
    else if (value >= 0.8 * limit) bar.className = 'near';
    box.append(bar);
    return box;
  };
  if (host) {
    const cards = node('div', '', 'capacity-grid');
    function card(title, value, note) {
      const item = node('div', title);
      item.append(node('strong', value), node('small', note));
      cards.append(item);
      return item;
    }
    card(
      'CPU 分配',
      `${number(host.allocatedCpu)} / ${host.cores} 核`,
      '已分配 / 主机逻辑核',
    ).append(meter('CPU 分配', host.allocatedCpu, host.cores));
    card(
      '内存分配',
      `${number(host.allocatedMiB / 1024)} / ${gib(host.totalMiB)}`,
      `主机空闲 ${gib(host.freeMiB)}`,
    ).append(meter('内存分配', host.allocatedMiB, host.totalMiB));
    card('可再分配', `${host.seats} 人`, '每人 1 核、2 GiB，未留系统余量');
    const api = items.filter((r) => r.mode === 'api-key');
    const priced = api.filter((r) => r.cost !== null);
    card(
      '本月 API 估算',
      priced.length ? money(priced.reduce((sum, r) => sum + r.cost, 0)) : '—',
      `有费用记录 ${priced.length} / ${api.length} 人`,
    );
    target.append(cards);
    const notes = [];
    if (host.over) notes.push('清单配额超过主机容量');
    if (report.unavailable) notes.push('容器采样不可用');
    const warnings = items.filter((r) => r.alert).length;
    if (warnings) notes.push(`${warnings} 人达到预算预警线`);
    const missing = items.filter(incomplete).length;
    if (missing) notes.push(`${missing} 人用量数据待核实`);
    if (notes.length) target.append(node('p', notes.join(' · '), 'usage-warning'));
  }
  for (const row of items) {
    if (
      host &&
      (!match(row.id) ||
        (filter === 'alert' && !row.alert) ||
        (filter === 'missing' && !incomplete(row)))
    )
      continue;
    const block = node(host ? 'article' : 'div', '', 'usage-row');
    const api = row.mode === 'api-key';
    const info = detail(
      host ? row.id : `${row.id} · ${report.month} 用量`,
      api ? '企业 API' : 'Claude Code 终端',
    );
    block.append(info);
    if (host) {
      const live = row.live;
      const load = live
        ? detail(
            `CPU ${number(live.cpuPct / 100)} 核`,
            `${number(live.usedMiB)} / ${number(live.limitMiB)} MiB`,
          )
        : detail('暂无采样', reasons[row.state] || '容器采样失败');
      if (row.state === 'stop-pending')
        load.append(node('small', '已标记停用，仍有运行采样', 'error'));
      if (live) load.append(meter(`${row.id} 内存`, live.usedMiB, live.limitMiB));
      block.append(load);
    }
    const volume = detail(`${number(row.requests)} 次请求`, `${number(row.tokens)} Token`);
    if (!row.updated) volume.append(node('small', '暂无月度数据', 'error'));
    else if (row.stale)
      volume.append(
        node('small', `数据过期 · ${new Date(row.updated).toLocaleString('zh-CN')}`, 'error'),
      );
    block.append(volume);
    if (api) {
      const limit = row.budget.cents === null ? null : row.budget.cents / 100;
      const text = row.alert === 'over' ? '已达预算' : row.alert === 'near' ? '接近预算' : null;
      const cost = detail(
        row.cost === null ? '费用未知' : `${money(row.cost)} 估算`,
        limit
          ? `月预算 ${money(limit)}${row.cost !== null ? ' · ' + number((100 * row.cost) / limit) + '%' : ''}`
          : '未设置预算',
      );
      if (limit && row.cost !== null) cost.append(meter(`${row.id} 预算`, row.cost, limit));
      if (row.partial) cost.append(node('small', '部分请求缺少费用', 'error'));
      if (text)
        cost.append(node('span', text, 'badge ' + (row.alert === 'over' ? 'failed' : 'pending')));
      block.append(cost);
      if (edit) block.append(button(limit ? '调整预算' : '设置预算', () => edit(row)));
    } else block.append(detail('订阅模式', '不计入 API 预算'));
    (host ? $('#rows') : target).append(block);
  }
}
