import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PROTOCOL_VERSION } from '@cc-desk-tunnel/protocol';
import type { AccountState } from '@cc-desk-tunnel/protocol';
import { screenshots } from './helpers.ts';

test('setup token can be configured before any session, stays masked, and ordinary browser login still works after logout', async ({
  page,
}) => {
  let account: AccountState = { loggedIn: false, authMethod: 'none', login: null };
  const received: { type: string; token?: string; code?: string; method?: string }[] = [];
  let failSave = true;
  await page.routeWebSocket('ws://127.0.0.1:18921/ws', (route) => {
    const reply = (value: unknown) => route.send(JSON.stringify(value));
    route.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      if (message.type === 'device') return;
      if (message.type === 'auth') {
        reply({
          type: 'ready',
          protocolVersion: PROTOCOL_VERSION,
          serverDeviceId: '00000000-0000-4000-8000-000000000001',
          version: '0.3.14',
          connectionId: randomUUID(),
          adapter: 'claude-code',
          projects: [],
          sessions: [],
        });
        return;
      }
      if (message.type.startsWith('account.')) received.push(message);
      if (message.type === 'account.token') {
        if (failSave) {
          reply({
            type: 'response',
            requestId: message.requestId,
            ok: false,
            message: '测试保存失败',
          });
          return;
        }
        account = { loggedIn: true, authMethod: 'oauth_token', login: null };
      }
      if (message.type === 'account.logout')
        account = { loggedIn: false, authMethod: 'none', login: null };
      if (message.type === 'account.login')
        account = {
          ...account,
          login: { url: 'https://claude.ai/oauth/authorize?test=fixture', method: message.method },
        };
      if (message.type === 'account.code') {
        if (account.login?.method === 'setup-token')
          reply({ type: 'account.token.created', token: 'generated-token-fixture', saved: true });
        account =
          account.login?.method === 'setup-token'
            ? { loggedIn: true, authMethod: 'oauth_token', login: null }
            : {
                loggedIn: true,
                authMethod: 'claude.ai',
                email: 'fixture@example.invalid',
                login: null,
              };
      }
      if (message.type.startsWith('account.')) reply({ type: 'account.state', ...account });
      reply({ type: 'response', requestId: message.requestId, ok: true });
    });
  });
  await page.goto('/');
  await page.getByLabel('服务地址', { exact: true }).fill('ws://127.0.0.1:18921/ws');
  await page.getByLabel('服务凭据', { exact: true }).fill('test-only-account-connection-token');
  await page.getByRole('button', { name: '连接', exact: true }).click();
  await page.getByRole('button', { name: '设置与账号', exact: true }).click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  await page
    .getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '账号与额度', exact: true })
    .click();
  await expect(page.getByRole('button', { name: '普通登录', exact: true })).toBeVisible();
  await page.screenshot({ path: resolve(screenshots, 'account-login-options.png') });
  await page.getByRole('button', { name: 'Setup token 登录', exact: true }).click();
  const form = page.getByRole('form', { name: '使用 setup token', exact: true });
  const token = form.getByLabel('Setup token', { exact: true });
  await expect(token).toHaveAttribute('type', 'password');
  await token.fill('cancelled-token');
  await form.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: 'Setup token 登录', exact: true }).click();
  await expect(token).toHaveValue('');
  const save = form.getByRole('button', { name: '保存并使用', exact: true });
  // The authorization page's code pasted here instead of in step 2 is told at once and cannot be saved.
  await token.fill('aBcD1234efGh#5678state');
  await expect(form.getByRole('alert')).toContainText('这是授权页的代码，不是令牌');
  await expect(save).toBeDisabled();
  await page.screenshot({ path: resolve(screenshots, 'setup-token-code-pasted.png') });
  await token.fill('not-a-token');
  await expect(form.getByRole('alert')).toContainText('令牌以 sk-ant-oat 开头');
  await expect(save).toBeDisabled();
  await token.fill('sk-ant-o');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await token.fill('sk-ant-oat01-fixture');
  await page.screenshot({ path: resolve(screenshots, 'setup-token-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: resolve(screenshots, 'setup-token-narrow.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await form.getByRole('button', { name: '保存并使用', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('测试保存失败');
  await expect(token).toHaveValue('sk-ant-oat01-fixture');
  failSave = false;
  await form.getByRole('button', { name: '保存并使用', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Setup token 已配置', exact: true }),
  ).toBeVisible();
  await expect(form).toHaveCount(0);
  expect(
    received.filter((item) => item.type === 'account.token').map((item) => item.token),
  ).toEqual(['sk-ant-oat01-fixture', 'sk-ant-oat01-fixture']);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    'sk-ant-oat01-fixture',
  );
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  const confirm = page.getByRole('group', { name: '确认退出登录', exact: true });
  await expect(confirm).toContainText('移除服务端保存的 setup token');
  await confirm.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('button', { name: 'Setup token 登录', exact: true }).click();
  await page.getByRole('button', { name: '生成 setup token', exact: true }).click();
  const generated = page.getByRole('form', { name: '登录 Claude 账号', exact: true });
  await expect(generated).toContainText('正在通过服务端生成 setup token');
  await generated.getByLabel('授权码', { exact: true }).fill('generated#fixture-state');
  await generated.getByRole('button', { name: '完成登录', exact: true }).click();
  const tokenDialog = page.getByRole('dialog');
  await expect(
    tokenDialog.getByRole('heading', { name: 'Setup token 已生成', exact: true }),
  ).toBeVisible();
  await expect(tokenDialog.getByLabel('生成的 setup token')).toHaveValue('generated-token-fixture');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await tokenDialog.getByRole('button', { name: '复制 token', exact: true }).click();
  await expect(tokenDialog.getByRole('button', { name: '已复制', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('generated-token-fixture');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    'generated-token-fixture',
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: resolve(screenshots, 'setup-token-created.png') });
  await tokenDialog.getByRole('button', { name: '关闭', exact: true }).last().click();
  await expect(tokenDialog).toHaveCount(0);
  await page
    .getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: 'CLI 设置', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '账号与额度', exact: true })
    .click();
  await expect(page.getByLabel('生成的 setup token')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Setup token 已配置', exact: true }),
  ).toBeVisible();
  expect(
    received.some((item) => item.type === 'account.login' && item.method === 'setup-token'),
  ).toBe(true);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await confirm.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('button', { name: '普通登录', exact: true }).click();
  const login = page.getByRole('form', { name: '登录 Claude 账号', exact: true });
  await expect(login.getByRole('button', { name: '打开授权页', exact: true })).toBeVisible();
  await login.getByLabel('授权码', { exact: true }).fill('code#fixture-state');
  await login.getByRole('button', { name: '完成登录', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'fixture@example.invalid', exact: true }),
  ).toBeVisible();
  expect(received.filter((item) => item.type === 'account.code').map((item) => item.code)).toEqual([
    'generated#fixture-state',
    'code#fixture-state',
  ]);
});

for (const mode of ['terminal', 'api-key'] as const) {
  test(`managed ${mode} setup separates browser instructions and authorization`, async ({
    page,
  }) => {
    const requests: string[] = [];
    let signedIn = false;
    await page.routeWebSocket('ws://127.0.0.1:18921/ws', (route) => {
      const reply = (value: unknown) => route.send(JSON.stringify(value));
      route.onMessage((raw) => {
        const message = JSON.parse(String(raw));
        requests.push(message.type);
        if (message.type === 'device') return;
        if (message.type === 'auth')
          return reply({
            type: 'ready',
            protocolVersion: PROTOCOL_VERSION,
            serverDeviceId: randomUUID(),
            version: '0.3.30',
            connectionId: randomUUID(),
            adapter: 'claude-code',
            projects: [],
            sessions: [],
            workspaceCheck: mode === 'terminal' ? true : undefined,
            workspace: { id: 'alice', mode, network: 'proxy', browserProxy: 'Office A' },
          });
        if (message.type === 'workspace.check') {
          const first = requests.filter((name) => name === 'workspace.check').length === 1;
          reply({
            type: 'workspace.network',
            requestId: message.requestId,
            result: first
              ? { status: 'failed', stage: 'certificate', checkedAt: Date.now() }
              : { status: 'reachable', http: 404, checkedAt: Date.now() },
          });
        }
        if (message.type === 'account.status')
          reply({
            type: 'account.state',
            loggedIn: signedIn,
            authMethod: signedIn ? 'claude.ai' : 'none',
            organization: 'Example',
            login: null,
            use: mode === 'api-key' ? 'api-key' : 'subscription',
          });
        reply({ type: 'response', requestId: message.requestId, ok: true });
      });
    });
    await page.goto('/');
    await page.getByLabel('服务地址', { exact: true }).fill('ws://127.0.0.1:18921/ws');
    await page.getByLabel('服务凭据', { exact: true }).fill('test-only-account-connection-token');
    await page.getByRole('button', { name: '连接', exact: true }).click();
    await page.getByRole('button', { name: '设置与账号', exact: true }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page
      .getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '账号与额度', exact: true })
      .click();
    const setup = page.getByRole('region', { name: '工作空间设置' });
    await expect(setup).toContainText('工作空间 · alice');
    await expect(page.getByRole('button', { name: '普通登录' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Setup token 登录' })).toHaveCount(0);
    if (mode === 'terminal') {
      await expect(setup).toContainText('Office A');
      expect(requests).not.toContain('workspace.check');
      await setup.getByRole('button', { name: '测试出网' }).click();
      await expect(setup).toContainText('证书验证失败');
      await setup.getByRole('button', { name: '测试出网' }).click();
      await expect(setup).toContainText('HTTP 404');
      await expect(setup.getByRole('checkbox')).not.toBeChecked();
      await setup.getByRole('checkbox').check();
      await expect(setup).toContainText('等待本人登录');
      signedIn = true;
      await setup.getByRole('button', { name: '重新检查' }).click();
      await expect(setup).toContainText('终端已登录 · Example');
    } else {
      await expect(setup).not.toContainText('RoxyBrowser');
      await expect(setup).toContainText('当前服务未提供自检');
      await expect(setup).toContainText('企业 API 已配置，未验证额度');
    }
    expect(
      requests.filter((name) => name.startsWith('account.') && name !== 'account.status'),
    ).toEqual([]);
    expect(requests).not.toContain('session.status');
    await page.setViewportSize({ width: 760, height: 780 });
    await expect(setup).toBeVisible();
    expect(await setup.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  });
}

test('employee preview separates network, profile and authorization without real credentials', async ({
  page,
}) => {
  await page.goto('/workspace-demo.html');
  const setup = page.getByRole('region', { name: '工作空间设置' });
  await expect(setup).toContainText('Office A');
  await page.screenshot({ path: resolve(screenshots, 'workspace-onboarding.png'), fullPage: true });
  const button = (name: string) => setup.getByRole('button', { name, exact: true });
  await page.getByLabel('模拟网络场景').selectOption('auth');
  await button('测试出网').click();
  await expect(setup).toContainText('代理要求认证');
  await expect(button('打开官方终端')).toBeDisabled();
  await page.getByLabel('模拟网络场景').selectOption('ok');
  await button('测试出网').click();
  await expect(setup).toContainText('HTTP 200');
  await setup.locator('.workspace-local summary').click();
  await expect(setup.locator('input[type=password]')).toHaveCount(0);
  await button('检查本机接口').click();
  await expect(setup).toContainText('本机接口已响应');
  await setup.getByLabel('Roxy 工作空间 ID').fill('104');
  await setup.getByLabel('窗口 ID', { exact: true }).fill('example');
  await button('打开指定窗口').click();
  await expect(setup).toContainText('已请求打开窗口');
  await expect(button('打开官方终端')).toBeDisabled();
  await setup.getByRole('checkbox').check();
  await button('打开官方终端').click();
  await expect(setup).toContainText('等待本人登录');
  await button('重新检查').click();
  await expect(setup).toContainText('终端已登录 · 示例团队');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('员工与授权方式').selectOption('api');
  await expect(setup).not.toContainText('RoxyBrowser');
  await expect(setup).not.toContainText('示例团队');
  await expect(setup).toContainText('企业 API 已配置，未验证额度');
});
