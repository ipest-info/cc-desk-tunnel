import { setupSteps, stepContent } from './help.js';

export function portal({ node, button, detail, request, locked, draw, message, get }) {
  const $ = (selector) => document.querySelector(selector);
  const client = $('#client-dialog'),
    modal = $('#server-dialog');
  const copy = async (input, b) => {
    try {
      await navigator.clipboard.writeText(input.value);
      b.textContent = '已复制';
    } catch {
      input.select();
      b.textContent = '请手动复制';
    }
  };
  $('#client-close').onclick = () => client.close();
  client.onclose = () => $('#client-fields').replaceChildren();
  // Only remember the active page in this tab. Navigation is not evidence of a successful login.
  const pages = new Map();
  const collapsed = new Set();
  function guide(row, parameters) {
    const steps = setupSteps(row);
    const key = `${row.id}:${row.mode}`;
    const box = node('section', '', 'setup-steps wide');
    box.setAttribute('aria-label', `${row.id} 使用步骤`);
    const heading = node('div', '', 'steps-heading');
    const status = node('span', '');
    heading.append(node('h2', '首次使用'), status);
    const choices = node('div', '', 'steps-nav');
    const controls = steps.map((step, i) => button(`${i + 1}  ${step.title}`, () => show(i, true)));
    choices.append(...controls);
    const body = node('div', '', 'step-body');
    const title = node('h3', '');
    title.tabIndex = -1;
    const toggle = button('', () => {
      if (collapsed.has(key)) collapsed.delete(key);
      else collapsed.add(key);
      updateVisibility();
    });
    function updateVisibility() {
      const folded = collapsed.has(key);
      toggle.textContent = folded ? '展开步骤' : '收起步骤';
      toggle.setAttribute('aria-expanded', String(!folded));
      choices.hidden = body.hidden = folded;
    }
    updateVisibility();
    heading.append(toggle);
    box.append(heading, choices, body);
    function show(index, focus = false) {
      const step = steps[index];
      pages.set(key, index);
      status.textContent = `第 ${index + 1} / ${steps.length} 步`;
      controls.forEach((control, i) =>
        control.setAttribute('aria-current', i === index ? 'step' : 'false'),
      );
      title.textContent = step.heading;
      const actions = node('div', '', 'step-controls');
      if (step.action === 'parameters')
        actions.append(button('查看连接参数', () => parameters.click()));
      if (step.action === 'downloads')
        actions.append(button('去下载客户端', () => $('nav [data-tab="downloads"]').click()));
      if (index > 0) actions.append(button('上一步', () => show(index - 1, true)));
      if (index + 1 < steps.length)
        actions.append(
          button(`下一步：${steps[index + 1].title}`, () => show(index + 1, true), 'primary'),
        );
      else actions.append(button('回到第一步', () => show(0, true)));
      body.replaceChildren(title, stepContent(node, step), actions);
      if (focus) {
        title.focus({ preventScroll: true });
        box.scrollIntoView({ block: box.offsetHeight > window.innerHeight ? 'start' : 'nearest' });
      }
    }
    show(pages.get(key) ?? 0);
    return box;
  }
  function links(actions, row) {
    const web = `https://${row.host}/`;
    const demo = get().demo;
    const open = button('打开网页版', () => window.open(web, '_blank', 'noopener,noreferrer'));
    if (demo) {
      open.disabled = true;
      open.title = '演示环境没有真实网关';
    }
    const parameters = button(
      '客户端参数',
      () => {
        $('#get-help').hidden = row.mode !== 'terminal';
        const fields = $('#client-fields');
        fields.replaceChildren();
        $('#client-title').textContent = row.id + ' · 客户端参数';
        $('#secret-note').textContent = demo
          ? '演示参数不能用于真实连接。'
          : '连接凭据等同于工作空间访问权限，请勿转发。';
        function field(label, value, secret = false) {
          const line = node('div', '', 'client-param');
          const text = node('label', label);
          const input = node('input', '');
          input.readOnly = true;
          input.value = value;
          input.type = secret ? 'password' : 'text';
          text.append(input);
          line.append(
            text,
            button('复制', (e) => copy(input, e.currentTarget)),
          );
          if (secret) credential.replaceChildren(line);
          else fields.append(line);
        }
        field('桌面端 / CLI · 服务地址', `wss://${row.host}/ws`);
        const credential = node('div', '');
        fields.append(credential);
        if (row.mode === 'terminal' && row.browserProxy)
          field('RoxyBrowser 代理名称', row.browserProxy);
        if (row.mode === 'terminal') {
          const helper = node('a', '下载 RoxyBrowser 登录助手与教程 · ZIP');
          helper.href = '/client-guides/roxy.zip';
          helper.download = '';
          helper.className = 'helper-download';
          fields.append(helper);
        }
        field('网页版 · 备用地址', web);
        const reveal = button('获取连接凭据', async () => {
          reveal.disabled = true;
          try {
            const { token } = await request('/credentials/' + row.id);
            if (!reveal.isConnected) return;
            field('连接凭据 · 填入客户端的「服务凭据」', token, true);
          } catch (error) {
            if (!reveal.isConnected) return;
            reveal.disabled = false;
            $('#secret-note').textContent = error.message;
          }
        });
        credential.append(reveal);
        client.showModal();
      },
      'primary',
    );
    actions.append(parameters, open);
    return parameters;
  }
  async function manage(body) {
    const result = await request('/servers', body);
    Object.assign(get(), { servers: result.servers, events: result.events });
    draw();
    return result;
  }
  function add() {
    return locked(async () => {
      $('#server-form').reset();
      $('#server-error').textContent = '';
      $('#copy-key').textContent = '复制部署公钥';
      $('#public-key').value = (await manage({ kind: 'publicKey' })).publicKey;
      modal.showModal();
    });
  }
  $('#copy-key').onclick = (e) => copy($('#public-key'), e.currentTarget);
  $('#server-close').onclick = () => modal.close();
  $('#server-form').onsubmit = (e) => {
    e.preventDefault();
    const server = Object.fromEntries(new FormData(e.currentTarget));
    server.port = Number(server.port);
    server.hostKey = server.hostKey.trim().split(/\s+/).slice(0, 2).join(' ');
    void locked(async () => {
      await manage({ kind: 'register', server });
      modal.close();
      message('已保存，请先测试 SSH，再同步镜像。');
    });
  };
  function servers(list, match) {
    const data = get();
    for (const item of [{ id: 'local', host: '本机' }, ...data.servers]) {
      const { id, user, host, port } = item;
      if (!match(id, user, host)) continue;
      const count = data.rows.filter((row) => (row.server || 'local') === id).length;
      const block = node('article', '', 'server-row');
      block.append(
        detail(id, user ? 'SSH · 公钥认证' : '管理节点'),
        detail(user ? `${user}@${host}:${port}` : host, `${count} 个工作空间`),
      );
      const actions = node('div', '', 'buttons');
      if (user)
        for (const [kind, label, result] of [
          ['test', '测试 SSH', '连接正常，Docker 与 Compose 可用'],
          ['prepare', '同步镜像', '已同步镜像与管理程序'],
          ['remove', '移除', '已移除服务器'],
        ]) {
          const b = button(
            label,
            () => {
              if (
                kind !== 'test' &&
                !confirm(
                  kind === 'prepare'
                    ? `向 ${id} 传输企业镜像并安装管理程序？不会重启运行中的工作空间。`
                    : `移除 ${id} 的管理记录？请另行撤销远端部署公钥。`,
                )
              )
                return;
              void locked(async () => {
                message(`${id} · 正在${label}…`);
                await manage({ kind, id });
                message(`${data.demo ? '模拟 · ' : ''}${id} · ${result}`);
              });
            },
            kind === 'remove' ? 'danger' : '',
          );
          if (kind === 'remove' && count) b.disabled = true;
          actions.append(b);
        }
      block.append(actions);
      list.append(block);
    }
  }
  return { add, servers, links, guide };
}
