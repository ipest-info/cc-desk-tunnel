const $ = (id) => document.getElementById(id);
const actions = {
  create: '建立档案',
  edit: '修改授权或档案',
  register: '登记节点',
  revoke: '撤销节点',
};
const errors = {
  stale: '档案已更新，请取消并刷新后再编辑。',
  duplicate: '客户代号、节点代号或公钥已登记，请核对。',
  missing: '找不到对应客户，请刷新档案。',
  'invalid-key': '请填写初始化时生成的 43 位节点公钥。',
  invalid: '请核对填写内容。名称和称呼仅支持文字、数字、空格及常用名称符号。',
  'No active registration': '节点已撤销，请刷新页面。',
};
export function customerPanel({ element, token, refresh, applySnapshot, showNodes }) {
  let data,
    editing,
    saving = false;
  const modal = $('editor'),
    form = $('edit-form');
  const input = (name) => form.elements.namedItem(name);
  function button(text, action) {
    const b = element('button', text);
    b.onclick = action;
    return b;
  }
  function open(kind, customer) {
    editing = { kind, customer };
    const profile = kind === 'customer',
      register = kind === 'registration';
    form.reset();
    $('profile-fields').hidden = $('profile-fields').disabled = !profile;
    $('node-fields').hidden = $('node-fields').disabled = profile;
    $('public-key').hidden = input('key').disabled = data.demo || !register;
    $('form-error').textContent = '';
    input('tenant').readOnly = !!customer;
    $('submit').className = kind === 'revoke' ? 'danger' : 'primary';
    if (profile) {
      $('form-title').textContent = customer ? '编辑客户与授权' : '新增客户';
      for (const field of ['tenant', 'name', 'contact', 'seats', 'expires'])
        input(field).value = customer?.[field] ?? '';
      $('hint').textContent =
        '客户代号以小写字母开头，长度 2–32 位，可含数字和连字符，末尾不能用连字符。保存后代号固定。授权变更只影响本机提醒。';
      $('submit').textContent = '保存档案';
    } else {
      $('form-title').textContent = `${register ? '登记节点' : '撤销节点'} · ${customer.tenant}`;
      $('submit').textContent = register ? '确认登记' : '确认撤销';
      $('hint').textContent = register
        ? data.demo
          ? '演示将自动生成模拟公钥。请勿输入真实客户信息。'
          : '请与客户核对代号和公钥。登记后绑定不可更改。仅填写 init-node 输出的公钥。'
        : `请输入节点代号 ${customer.node} 确认。撤销会清除资源摘要并停止接收上报，原代号无法重新登记。客户主机将继续运行。`;
    }
    modal.showModal();
  }
  $('add').onclick = () => open('customer');
  $('cancel').onclick = () => modal.close();
  modal.oncancel = (event) => {
    if (saving) event.preventDefault();
  };
  modal.onclose = () => {
    form.reset();
    editing = null;
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const { kind, customer } = editing;
    const body = Object.fromEntries(new FormData(form));
    if (kind === 'customer') {
      body.seats = Number(body.seats);
      body.revision = customer?.revision ?? null;
    } else {
      body.tenant = customer.tenant;
      if (kind === 'revoke' && body.node !== customer.node) {
        $('form-error').textContent = '节点代号与待撤销节点不一致。';
        return;
      }
    }
    saving = $('submit').disabled = $('cancel').disabled = true;
    try {
      const res = await fetch('/' + kind, {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        $('form-error').textContent = errors[error.error] ?? '未确认保存结果，请刷新后核实。';
        return;
      }
      const snapshot = await res.json();
      modal.close();
      if (kind === 'customer') {
        $('keyword').value = '';
        $('license').value = '';
      }
      applySnapshot(snapshot);
      if (kind === 'registration') showNodes(body.tenant);
    } catch {
      $('form-error').textContent = '连接失败，请刷新后核实保存结果。';
    } finally {
      saving = $('submit').disabled = $('cancel').disabled = false;
    }
  };
  function render() {
    if (!data) return;
    const { customers, events } = data;
    const filter = $('license').value,
      query = $('keyword').value.trim().toLowerCase();
    const alerts = { due: '即将到期', expired: '已到期', active: '有效', unset: '待设置' };
    const conditions = { over: (c) => c.over, incomplete: (c) => c.missing > 0 };
    const cards = [
      ['客户总数', customers.length],
      ['14 天内到期', customers.filter((c) => c.status === 'due').length],
      ['已到期', customers.filter((c) => c.status === 'expired').length],
      ['席位超额', customers.filter((c) => c.over).length],
    ];
    $('customer-totals').replaceChildren(
      ...cards.map(([label, value]) => {
        const item = element('div', label);
        item.append(element('strong', value));
        return item;
      }),
    );
    const list = $('clients');
    list.replaceChildren();
    for (const c of customers) {
      if (filter && !(conditions[filter]?.(c) ?? c.status === filter)) continue;
      if (!`${c.name} ${c.tenant}`.toLowerCase().includes(query)) continue;
      const row = element('article', '');
      const identity = element('div', c.name, 'identity');
      identity.append(element('b', c.tenant.slice(0, 2).toUpperCase()), element('small', c.tenant));
      const contact = element('div', c.contact || '未指定管理员');
      contact.append(element('small', `已登记 ${c.nodes} 个节点`));
      const seats = element('div', `${c.missing ? '至少 ' : ''}${c.used} / ${c.seats ?? '—'} 席`);
      if (c.seats) {
        const box = element('div', '', 'meter');
        const bar = element('progress', '', c.over ? 'above' : '');
        bar.setAttribute('aria-label', c.tenant + ' 席位');
        bar.max = c.seats;
        bar.value = Math.min(c.used, c.seats);
        box.append(bar);
        seats.append(box);
      }
      if (c.over)
        seats.append(
          element('small', `${c.missing ? '至少' : ''}超出 ${c.used - c.seats} 席`, 'error'),
        );
      if (c.missing) seats.append(element('small', `${c.missing} 个节点数据待核实`));
      const license = element('div', '');
      const label =
        c.status === 'due' ? (c.days === 0 ? '今天到期' : `${c.days} 天后到期`) : alerts[c.status];
      license.append(
        element(
          'span',
          label,
          'badge ' + ({ active: 'healthy', due: 'pending', expired: 'failed' }[c.status] ?? ''),
        ),
        element('small', c.expires ?? '未设置授权'),
      );
      const controls = element('div', '', 'buttons');
      controls.append(
        button('编辑授权', () => open('customer', c)),
        button('登记节点', () => open('registration', c)),
        button('查看节点', () => showNodes(c.tenant)),
      );
      row.append(identity, contact, seats, license, controls);
      list.append(row);
    }
    if (!list.childElementCount) list.append(element('p', '暂无符合条件的客户', 'empty'));
    $('changes').replaceChildren(
      ...events.map((e) => {
        const row = element('article', '');
        for (const text of [
          new Date(e.at).toLocaleString('zh-CN'),
          e.tenant,
          actions[e.action],
          e.node ?? `${e.seats} 席 · ${e.expires}`,
          e.source === 'cli' ? '命令行' : '控制台',
        ])
          row.append(element('div', text));
        return row;
      }),
    );
    if (!events.length) $('changes').append(element('p', '暂无变更记录', 'empty'));
  }
  $('keyword').oninput = $('license').onchange = render;
  $('reload-customers').onclick = () => refresh();
  return {
    update(report) {
      data = report;
      render();
    },
    revoke: (row) => open('revoke', row),
    clear() {
      data = null;
      for (const id of ['clients', 'customer-totals', 'changes']) $(id).replaceChildren();
      if (modal.open) modal.close();
    },
  };
}
