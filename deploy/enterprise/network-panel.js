const $ = (selector) => document.querySelector(selector);
const labels = { ok: '正常', error: '异常', pending: '待检查', disabled: '已停用' };
export function networkPanel({
  node,
  button,
  detail,
  request,
  locked,
  refresh,
  draw,
  message,
  edit,
  errors,
}) {
  const checks = new Map();
  const modal = $('#assignment');
  async function save(change) {
    await request('/edit', change);
    modal.close();
    $('#network-filter').value = 'all';
    await refresh();
    message(
      change.kind === 'assign'
        ? `已为 ${change.employees.length} 名员工分配 ${change.id}。请前往工作空间应用变更。`
        : '网络配置状态已更新。',
    );
  }
  function assign(n, rows) {
    $('#assign-title').textContent = `批量分配 · ${n.id}`;
    $('#assign-error').textContent = '';
    const members = $('#members');
    const options = rows.filter((r) => r.network !== n.id);
    members.replaceChildren(
      ...options.map((row) => {
        const label = node('label', '');
        const check = node('input', '');
        check.type = 'checkbox';
        check.value = row.id;
        label.append(check, node('span', row.id), node('small', `当前使用 ${row.network}`));
        return label;
      }),
    );
    if (!options.length) members.append(node('p', '没有可切换的员工。'));
    const selected = () => [...members.querySelectorAll(':checked')].map((input) => input.value);
    const submit = $('#assign-save');
    members.onchange = () => {
      submit.disabled = !selected().length;
    };
    members.onchange();
    $('#assign-close').onclick = () => modal.close();
    $('#assign-form').onsubmit = (e) => {
      e.preventDefault();
      const employees = selected();
      if (employees.length) void locked(() => save({ kind: 'assign', id: n.id, employees }));
    };
    modal.showModal();
  }
  function check(n, member, data) {
    if (!member) return message('请先分配员工并应用配置，待工作空间健康后再检查连接。', true);
    void locked(async () => {
      message(`正在通过 ${member.id} 检查 ${n.id} 的连接…`);
      checks.delete(n.id);
      draw();
      const result = await request('/check/' + member.id);
      if (result.events) data.events = result.events;
      if (result.changed) return message('该工作空间的配置尚未应用，请应用后重新检查。', true);
      const ok = result.status === 'reachable' && result.http !== 407;
      const reason = result.http ? `HTTP ${result.http}` : errors[result.stage] || '连接失败';
      checks.set(n.id, {
        state: ok ? 'ok' : 'error',
        note: `${member.id} · ${reason}`,
        version: data.version,
        at: Date.now(),
      });
      draw();
      message(
        `${n.id} · ${member.id} · ${reason}。${ok ? '端点已响应，请另行核实模型授权。' : ''}`,
        !ok,
      );
    });
  }
  function render(data, statuses, editable, match) {
    const groups = data.networks.map((n) => {
      const members = data.rows.filter((r) => r.network === n.id);
      const member = members.find(
        (r) => statuses.get(r.id)?.status === 'healthy' && !statuses.get(r.id).changed,
      );
      const last = checks.get(n.id);
      const result = last?.version === data.version && Date.now() - last.at < 300000 ? last : null;
      const state = n.disabled ? 'disabled' : result?.state || 'pending';
      return { n, members, member, state, result };
    });
    const summary = $('#summary');
    summary.replaceChildren(
      ...['all', 'ok', 'error', 'pending', 'disabled'].map((state) => {
        const tile = node('div', labels[state] || '全部配置', `stat-${state}`);
        tile.append(
          node('strong', groups.filter((g) => state === 'all' || g.state === state).length),
        );
        return tile;
      }),
    );
    const list = $('#rows');
    const filter = $('#network-filter').value;
    for (const { n, members, member, state, result } of groups) {
      const ids = members.map((m) => m.id);
      if (
        (filter !== 'all' && filter !== state) ||
        !match(n.id, n.browserProxy, n.protocol, ...ids)
      )
        continue;
      if (!list.childElementCount) {
        const header = node('div', '', 'proxy-header');
        for (const title of ['名称', '协议', '分配员工', '状态', ...(editable ? ['操作'] : [])])
          header.append(node('span', title));
        list.append(header);
      }
      const item = node('article', '', 'proxy-row');
      const name = detail(n.id, n.browserProxy ? `浏览器 · ${n.browserProxy}` : '浏览器直连');
      const people = detail(ids.slice(0, 3).join('、') || '未分配', `${ids.length} 名员工`);
      if (ids.length > 3) {
        const all = node('details', '');
        all.append(node('summary', '查看全部'), node('p', ids.join('、')));
        people.append(all);
      }
      const badge = node('div', '');
      badge.append(node('span', labels[state], `badge network-${state}`));
      if (result) badge.append(node('small', result.note));
      item.append(
        name,
        detail(n.protocol || '直连', n.proxied ? '企业代理' : '本机网络'),
        people,
        badge,
      );
      if (editable) {
        const controls = node('div', '', 'proxy-actions');
        controls.append(button('管理', () => edit(n)));
        if (!n.disabled)
          controls.append(
            button('批量分配', () => assign(n, data.rows)),
            button('检查连接', () => check(n, member, data)),
          );
        controls.append(
          button(
            n.disabled ? '启用' : '停用',
            () => {
              if (ids.length)
                return message('请先将已分配的员工切换到其他网络配置，再停用。', true);
              if (confirm(`确认${n.disabled ? '启用' : '停用'} ${n.id}？`))
                void locked(() => save({ kind: 'toggle', id: n.id, disabled: !n.disabled }));
            },
            n.disabled ? '' : 'danger',
          ),
        );
        item.append(controls);
      }
      list.append(item);
    }
  }
  return { render, clear: () => checks.clear() };
}
