import { memoryDatabase } from '../../../deploy/enterprise/postgres.mjs';
import { test, expect } from '@playwright/test';
import { readFileSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTeam } from '../../../deploy/enterprise/team.mjs';
import { startAdmin } from '../../../deploy/enterprise/admin.mjs';
import { plan, preview } from '../../../deploy/enterprise/workspaces.mjs';

test('administrator can filter the local list and target one employee', async ({ page }) => {
  const rows = plan(JSON.parse(readFileSync('deploy/enterprise/workspaces.example.json', 'utf8')));
  const calls = [];
  const { server, url } = await startAdmin(preview(rows), async (id, op) => {
    calls.push([id, op]);
    return [{ status: 'disabled' }];
  });
  try {
    await page.goto(url);
    await expect(page.getByRole('article')).toHaveCount(2);
    expect(page.url()).not.toContain('#');
    await page.getByRole('searchbox').fill('alice');
    await expect(page.getByRole('article').filter({ visible: true })).toHaveCount(1);
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: '停用' }).click();
    await expect(page.getByRole('article').getByText('已停用')).toBeVisible();
    expect(calls).toEqual([['alice', 'stop']]);
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    server.close();
  }
});

test('demo edits, applies and restores a single employee, including its proxy', async ({
  page,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (d) => d.accept());
  const click = (name, parent = page) => parent.getByRole('button', { name }).click();
  const card = (id) => page.getByRole('article').filter({ hasText: id });
  const person = card('carol');
  const form = page.getByRole('dialog');
  const save = async () => {
    await click('保存工作空间', form);
    await expect(form).toBeHidden();
    await expect(page.locator('#message')).toContainText('清单已保存');
  };
  try {
    await page.goto(url);
    await expect(page.locator('.healthy')).toHaveCount(2);
    await expect(page.getByText('交互演示')).toBeVisible();
    await page.screenshot({ path: '.local/screenshots/enterprise-admin.png' });
    await click('交付指引', card('alice'));
    const instructions = form.getByLabel('员工连接与授权步骤');
    await expect(instructions).toHaveValue(/wss:\/\/alice.ai.example.com\/ws/);
    await expect(instructions).toHaveValue(/Office A/);
    await expect(instructions).not.toHaveValue(/proxy.example.com|PROXY_TOKEN/);
    await click('关闭', form);
    await click('交付指引', card('bob'));
    await expect(instructions).toHaveValue(/企业 API/);
    await expect(instructions).not.toHaveValue(/RoxyBrowser|alice|Office A/);
    await click('关闭', form);
    // The probe's 404 from the root of api.anthropic.com is the success, and is said so.
    await click('测试出网', card('alice'));
    await expect(page.locator('#message')).toHaveText(
      'alice · 出网正常 · api.anthropic.com 已响应。检测请求返回 HTTP 404 属正常。未验证 Claude 账号、模型或额度。',
    );
    await expect(card('alice').getByText('出网正常 · api.anthropic.com 已响应')).toHaveAttribute(
      'title',
      '检测请求返回 HTTP 404 属正常。未验证 Claude 账号、模型或额度。',
    );
    await click('新增工作空间');
    await expect(form.getByLabel('节点端口')).toHaveValue('18003');
    await form.getByLabel('工作空间编号').fill('carol');
    await expect(form.getByLabel('员工 HTTPS 端口')).toHaveValue('28001');
    await expect(form.locator('#entry-note')).toContainText('https://ai.example.com:28001/');
    await form.getByLabel('访问方式').selectOption('subdomain');
    await expect(form.locator('#entry-note')).toContainText('https://carol.ai.example.com/');
    await form.getByLabel('访问方式').selectOption('shared');
    await form.locator('[name=proxy]').fill('https://carol.example.com:3128');
    await click('保存工作空间', form);
    await expect(form).toBeVisible();
    await form.getByLabel('代理账号').fill('carol-user');
    await form.getByLabel('代理密码').fill('fake-pass');
    await save();
    await expect(person).toContainText('未开通');
    await expect(person).toContainText('ai.example.com:28001');
    await click('开通', person);
    await expect(person).toContainText('服务健康');
    await click('编辑', person);
    await expect(form.getByLabel('授权方式')).toBeDisabled();
    await form.getByLabel('CPU 核数').fill('2.5');
    await save();
    await page.getByLabel('筛选状态').selectOption('changed');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(person).toContainText('2.5 核');
    await expect(person.getByText('交付指引')).toHaveCount(0);
    await click('停用', person);
    await expect(person.getByRole('button', { name: '恢复' })).toHaveCount(0);
    await click('应用配置', person);
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.getByLabel('筛选状态').selectOption('disabled');
    await click('恢复', person);
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.getByLabel('筛选状态').selectOption('all');
    await click('编辑', person);
    await expect(form.locator('[name=route]')).toHaveValue('keep');
    await expect(form.locator('[name=proxy]')).toHaveValue('');
    await expect(form.locator('[name=proxyPassword]')).toHaveValue('');
    await form.getByLabel('RoxyBrowser').fill('Office B');
    await save();
    await page.setViewportSize({ width: 390, height: 800 });
    await click('审计日志');
    await expect(card('carol').filter({ hasText: '恢复' })).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.healthy')).toHaveCount(3);
    await expect(page.locator('.pending')).toHaveCount(1);
    await expect(person).toContainText('Office B');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('a missing local link gives recovery instructions', async ({ page }) => {
  const { server, url } = await startAdmin([]);
  try {
    await page.goto(new URL(url).origin);
    await expect(page.locator('#message')).toContainText('重新打开完整管理链接');
    await expect(page.locator('#refresh')).toBeEnabled();
  } finally {
    server.close();
  }
});

test('console invitations, personal workspace, read-only auditor and session revocation', async ({
  page,
  browser,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const colleague = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(9000);
  colleague.setDefaultTimeout(9000);
  const password = 'example-test-password';
  const errors = [];
  for (const p of [page, colleague]) p.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (d) => d.accept());
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  async function invite(name, role) {
    await button(page, '邀请成员').click();
    await page.locator('#account-name').fill(name);
    await page.locator('#role').selectOption(role);
    if (role === 'employee') await page.locator('#grants input[value=alice]').check();
    await button(page, '生成邀请').click();
    const dialog = page.getByRole('dialog', { name: '一次性邀请' });
    const link = await dialog.getByLabel('激活链接').inputValue();
    await button(dialog, '关闭').click();
    await colleague.goto(link);
    await expect(colleague.getByRole('textbox', { name: '登录名' })).toHaveValue(name);
    await colleague.getByLabel('后台密码').fill(password);
    await button(colleague, '激活账号').click();
    await expect(colleague.locator('#who')).toContainText(name);
    await expect(colleague.locator('.healthy').first()).toBeVisible();
    expect(colleague.url()).not.toContain('#');
    expect(await colleague.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  }
  try {
    await page.goto(url);
    await button(page, '用户管理').click();
    await invite('alice-user', 'employee');
    await expect(colleague.getByRole('article')).toHaveCount(1);
    await expect(colleague.locator('#capacity')).toContainText('126 次请求');
    await expect(colleague.locator('#capacity')).not.toContainText(/主机|84.65/);
    await expect(colleague.locator('main')).not.toContainText(/bob|节点端口/);
    await expect(colleague.getByRole('navigation').getByRole('button')).toHaveCount(3);
    await expect(button(colleague, '停用')).toHaveCount(0);
    await button(colleague, '客户端参数').click();
    await expect(colleague.locator('#client-dialog input').first()).toHaveValue(
      'wss://alice.ai.example.com/ws',
    );
    await expect(colleague.locator('#client-dialog a[download]')).toHaveAttribute(
      'href',
      '/client-guides/roxy.zip',
    );
    await button(colleague, '获取连接凭据').click();
    await expect(colleague.locator('#client-dialog input[type=password]')).toHaveValue('DEMO-ONLY');
    await button(colleague, '登录教程').click();
    await expect(colleague.locator('#login-guide li').first()).toBeVisible();
    await expect(colleague.locator('#rows')).not.toContainText('部署后台');
    await button(colleague, '客户端下载').click();
    await expect(colleague.getByRole('link', { name: 'RoxyBrowser 官方下载' })).toBeVisible();
    await button(colleague, '我的工作空间').click();
    await button(colleague, '交付指引').click();
    await expect(colleague.locator('#instructions')).toHaveValue(/alice.ai.example.com/);
    await button(colleague, '关闭').click();
    await colleague.screenshot({ path: '.local/screenshots/enterprise-personal.png' });
    const row = page.getByRole('article').filter({ hasText: 'alice-user' });
    await button(row, '停用账号').click();
    await expect(row).toContainText('已停用');
    // The open page must clear itself even when the employee never clicks refresh.
    await expect(colleague.locator('#login-error')).toContainText('会话已失效', { timeout: 25000 });
    await button(row, '恢复账号').click();
    await expect(row).toContainText('已激活');
    await colleague.getByRole('textbox', { name: '登录名' }).fill('alice-user');
    await colleague.getByLabel('后台密码').fill(password);
    await button(colleague, '登录').click();
    await expect(colleague.locator('main h1')).toHaveText('我的工作空间');
    await button(colleague, '退出登录').click();
    await expect(colleague.locator('#signin')).toBeVisible();
    await invite('reviewer', 'auditor');
    await expect(colleague.getByRole('article')).toHaveCount(2);
    for (const name of ['编辑', '用户管理', '新增工作空间', '停用', '测试出网'])
      await expect(button(colleague, name)).toHaveCount(0);
    await button(colleague, '用量统计').click();
    await expect(colleague.locator('#capacity')).toContainText('$84.65');
    await expect(button(colleague, '调整预算')).toHaveCount(0);
    await expect(button(colleague, '服务器管理')).toHaveCount(0);
    await expect(button(colleague, '管理')).toHaveCount(0);
    await button(colleague, '审计日志').click();
    await expect(colleague.locator('#rows')).toContainText('停用账号');
    await expect(colleague.locator('#rows')).toContainText('demo-admin');
    await button(page, '刷新清单').click();
    await expect(row).toContainText('已激活');
    await page.screenshot({ path: '.local/screenshots/enterprise-access.png' });
    expect(errors).toEqual([]);
  } finally {
    await colleague.close();
    server.close();
  }
});

test('first administrator sets a password once and signs in after a reload', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'cctun-admin-ui-'));
  const file = join(root, 'team.json');
  copyFileSync('deploy/enterprise/workspaces.example.json', file);
  const team = createTeam({ file, root, run: async () => [{ status: 'healthy' }] });
  const database = await memoryDatabase();
  const { server, url } = await startAdmin(team.list().rows, team.execute, team, { database });
  const submit = async (label) => {
    await page.getByRole('textbox', { name: '登录名' }).fill('manager');
    await page.getByLabel('后台密码').fill('example-test-password');
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator('.healthy')).toHaveCount(2);
    await expect(page.locator('#who')).toHaveText('manager · 管理员');
    expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).toEqual([0, 0]);
  };
  try {
    await page.goto(url);
    await submit('初始化管理员');
    expect(page.url()).not.toContain('#');
    await page.reload();
    await submit('登录');
    await page.getByRole('button', { name: '审计日志' }).click();
    await expect(page.locator('#rows')).toContainText('初始化管理员');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('monthly budget alerts, filters, audit and mobile capacity dashboard', async ({ page }) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const button = (name) => page.getByRole('button', { name, exact: true });
  page.on('dialog', (dialog) => dialog.accept());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(url);
    await expect(page.locator('.healthy')).toHaveCount(2);
    await button('用量统计').click();
    const capacity = page.getByRole('region', { name: '资源与费用概览' });
    await expect(capacity).toContainText('5 人');
    await expect(capacity).toContainText('$84.65');
    await expect(page.locator('#rows')).toContainText('接近预算');
    await page.screenshot({ path: '.local/screenshots/enterprise-usage.png' });
    await page.getByLabel('用量筛选').selectOption('alert');
    await expect(page.getByRole('article')).toHaveCount(1);
    await button('调整预算').click();
    await page.getByLabel('每月预算（美元）').fill('80');
    await button('保存预算').click();
    await expect(page.locator('#rows')).toContainText('已达预算');
    await page.setViewportSize({ width: 390, height: 820 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await button('调整预算').click();
    await button('取消预算').click();
    await expect(page.getByRole('article')).toHaveCount(0);
    await page.getByLabel('用量筛选').selectOption('all');
    await expect(button('设置预算')).toHaveCount(1);
    await button('审计日志').click();
    await expect(page.locator('#rows')).toContainText('取消月度预算');
    await button('工作空间管理').click();
    await expect(page.locator('.healthy')).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('register a node and bind a workspace to its proxy', async ({ page }) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  try {
    await page.goto(url);
    await click('服务器管理');
    await click('添加服务器');
    const form = page.locator('#server-form');
    await form.locator('[name=id]').fill('node-01');
    await form.locator('[name=host]').fill('node.example.org');
    await form
      .locator('[name=hostKey]')
      .fill('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43));
    await click('保存服务器');
    await click('测试 SSH');
    await expect(page.locator('#message')).toContainText('连接正常');
    await click('工作空间管理');
    await click('新增工作空间');
    await page.locator('[name=server]').selectOption('node-01');
    await page.locator('#person [name=id]').fill('east');
    await page.locator('[name=proxy]').evaluate((input) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text', 'http://east-user:a%40b%3Ac@east.example.org:8080');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
    });
    await expect(page.locator('[name=proxy]')).toHaveValue('http://east.example.org:8080');
    await expect(page.locator('[name=proxyUser]')).toHaveValue('east-user');
    await expect(page.locator('[name=proxyPassword]')).toHaveValue('a@b:c');
    await click('保存工作空间');
    await expect(page.locator('#rows')).toContainText('node-01');
    await click('服务器管理');
    await expect(page.getByRole('button', { name: '移除' })).toBeDisabled();
  } finally {
    server.close();
  }
});

test('workspace proxy counts, guarded deletion, downloads and searchable help', async ({
  page,
}) => {
  const team = createTeam({ file: 'deploy/enterprise/workspaces.example.json', demo: true });
  const { server, url } = await startAdmin(team.list().rows, team.execute, team);
  const click = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
  const card = (id) => page.getByRole('article').filter({ hasText: id });
  const form = page.locator('#editor');
  page.on('dialog', (d) => d.accept());
  try {
    await page.goto(url);
    await expect(page.locator('.healthy')).toHaveCount(2);
    await expect(page.locator('nav [data-tab=workspaces]')).toHaveCount(0);
    await expect(card('alice').getByText('删除')).toHaveCount(0);
    await click('新增工作空间');
    await form.getByLabel('工作空间编号').fill('carol');
    await form.locator('[name=proxy]').fill('https://PROXY.example.com:8443');
    await expect(form.locator('#sharing')).toContainText('保存后 2 个工作空间共用');
    await form.locator('[name=route]').selectOption('reuse');
    await form.locator('[name=reuseFrom]').selectOption('alice');
    await expect(form.getByLabel('代理密码')).toBeHidden();
    await expect(form.locator('#sharing')).toContainText(
      '当前 1 个工作空间使用，保存后 2 个工作空间共用',
    );
    await click('保存工作空间', form);
    await expect(card('carol')).toContainText('未开通');
    await expect(page.getByText('2 个工作空间共用', { exact: true })).toHaveCount(2);
    await click('编辑', card('carol'));
    await expect(form.locator('#sharing')).toContainText(
      '当前 2 个工作空间使用，保存后 2 个工作空间共用',
    );
    await click('取消', form);
    await click('停用', card('alice'));
    await expect(card('alice')).toContainText('已停用');
    await expect(card('alice')).toContainText('2 个工作空间共用');
    await click('删除', card('alice'));
    await page.getByLabel('输入工作空间编号确认').fill('carol');
    await click('确认删除');
    await expect(page.locator('#delete-error')).toContainText('编号不匹配');
    await page.getByLabel('输入工作空间编号确认').fill('alice');
    await click('确认删除');
    await expect(card('alice')).toHaveCount(0);
    await expect(card('carol')).toContainText('1 个工作空间使用');
    await click('客户端下载');
    await expect(page.locator('#rows a[href*="/download/v"]')).toHaveCount(10);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: '下载完整工具包 · ZIP' }).click();
    expect((await download).suggestedFilename()).toBe('cctun-roxy.zip');
    await expect(page.getByRole('link', { name: 'RoxyBrowser 官方下载' })).toHaveAttribute(
      'href',
      'https://roxybrowser.com/zh/download',
    );
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await click('帮助中心');
    await page.getByRole('searchbox').fill('/login');
    await expect(page.locator('#login-guide li').first()).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    server.close();
  }
});
