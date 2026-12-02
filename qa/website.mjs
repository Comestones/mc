// Run only against a disposable release fixture with its own empty database.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.MC_QA_URL || 'http://127.0.0.1:3084').origin;
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) throw new Error('Use a disposable loopback deployment for this test');
const setupKey = process.env.MC_QA_SETUP_TOKEN;
if (!setupKey) throw new Error('Set MC_QA_SETUP_TOKEN for the empty fixture');
const response = await fetch(origin + '/api/setup');
assert.deepEqual(await response.json(), { setupRequired: true, setupEnabled: true }, 'The fixture must be unclaimed');
const browser = await chromium.launch({ executablePath: process.env.MC_QA_BROWSER || undefined, headless: true, args: ['--disable-dev-shm-usage'] });
const suffix = randomBytes(5).toString('hex');
const password = randomBytes(18).toString('hex');
const ownerEmail = 'owner-' + suffix + '@example.test', memberEmail = 'member-' + suffix + '@example.test';
const owner = await (await browser.newContext()).newPage();
const member = await (await browser.newContext()).newPage();
for (const page of [owner, member]) {
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => console.error('Browser error:', error.message));
}
const label = (page, name) => page.getByLabel(name, { exact: true });
const button = (page, name) => page.getByRole('button', {name,exact:true});
async function login(page, email) {
  await label(page, '邮箱').fill(email);
  await label(page, '密码').fill(password);
  await button(page, '登录').click();
  await button(page, '进入工作区').waitFor();
}
const log = step => console.log('PASS', step);
try {
  await owner.goto(origin);
  await label(owner, '管理员名称').fill('验收所有者');
  await label(owner, '工作区名称').fill('浏览器验收');
  await label(owner, '邮箱').fill(ownerEmail);
  await label(owner, '密码').fill(password);
  await label(owner, '确认密码').fill(password);
  await label(owner, '部署初始化密钥').fill(setupKey);
  await button(owner, '创建管理员与工作区').click();
  await button(owner, '登录').waitFor();
  await login(owner, ownerEmail);
  log('管理员初始化、登录');
  await button(owner, '邀请设置').click();
  await button(owner, '生成邀请链接').click();
  await member.goto(await label(owner, '新邀请链接').inputValue());
  await button(member, '检查邀请码').click();
  await label(member, '你的名称').fill('受邀成员');
  await label(member, '邮箱').fill(memberEmail);
  await label(member, '密码').fill(password);
  await label(member, '确认密码').fill(password);
  await button(member, '注册并加入').click();
  await button(member, '登录').waitFor();
  await login(member, memberEmail);
  log('邀请注册、成员登录');
  await button(owner, '进入工作区').click();
  await button(owner, '新建顶级页面').click();
  await owner.getByText(/协同编辑已连接/).first().waitFor();
  const title = '协同验收-' + suffix;
  const titleInput = label(owner, '页面标题');
  await titleInput.fill(title);
  const body = owner.locator('[contenteditable=true][data-block-id]').first();
  await body.fill('所有者创建的正文');
  await button(member, '进入工作区').click();
  await member.getByText(/协同编辑已连接/).first().waitFor();
  await member.waitForFunction(title => document.querySelector('[aria-label="页面标题"]')?.value === title, title);
  await member.getByText('所有者创建的正文', {exact:true}).first().waitFor();
  await member.locator('[contenteditable=true][data-block-id]').first().fill('成员编辑已同步');
  await owner.getByText('成员编辑已同步', {exact:true}).first().waitFor();
  await member.getByText(/2 成员协作空间/).waitFor();
  log('两账户页面发现、成员数和双向实时协同');
  await owner.keyboard.press('Control+k');
  await owner.getByPlaceholder('搜索页面标题或正文…').fill('成同');
  await owner.getByRole('option').filter({hasText:title}).waitFor();
  await owner.getByPlaceholder('搜索页面标题或正文…').press('Enter');
  await owner.getByRole('dialog',{name:'搜索文档'}).waitFor({state:'hidden'});
  await titleInput.waitFor();
  log('正文模糊搜索及键盘跳转');
  const { verifyWorkspaceFiles } = await import('./workspaceFiles.mjs');
  await verifyWorkspaceFiles(owner, member, suffix);
  if (process.env.MC_QA_ARTIFACTS) {
    await mkdir(process.env.MC_QA_ARTIFACTS, {recursive:true});
    await member.screenshot({path:join(process.env.MC_QA_ARTIFACTS,'day34-workspace.jpg'),type:'jpeg',quality:82});
  }
  const navigation = await owner.evaluate(() => performance.getEntriesByType('navigation')[0]?.toJSON());
  console.log(JSON.stringify({ initialResponseMs: navigation?.responseEnd, domContentLoadedMs: navigation?.domContentLoadedEventEnd }));
} finally {
  await browser.close();
}
