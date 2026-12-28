// Run against a local Journal preview. No account or writes required.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {rwfTest} from './playwright.mjs';

const baseURL=process.argv[2];
assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch();
try {
  const page=await browser.newPage({baseURL});
  page.setDefaultTimeout(10000);
  if (process.env.RWF_NO_SHARED_WORKER) await page.addInitScript(()=>{delete window.SharedWorker});
  const rwf=rwfTest(page);
  const feed=page.locator('a[href^="/article/"]').first();
  const login=page.locator('a[href="/login"]').first();
  const unavailable=page.getByText('Not available offline.',{exact:true});
  await page.goto('/');
  await rwf.offline();
  await page.evaluate(()=>{
    const link=document.createElement('a');
    link.href='/article/not-downloaded';
    link.textContent='Unavailable article';
    link.setAttribute('hx-boost','true');
    document.body.append(link);
    window.htmx.process(link);
  });
  await page.getByText('Unavailable article').click();
  await unavailable.waitFor();
  assert.equal(page.url(),baseURL+'/');
  await page.getByRole('button',{name:'Dismiss'}).click();
  await unavailable.waitFor({state:'hidden'});
  await page.getByText('Unavailable article').evaluate(link=>link.remove());
  await feed.click();
  await page.waitForURL('**/article/**');
  const article=page.url();
  const length=await page.evaluate(()=>history.length);
  await login.click();
  await unavailable.waitFor();
  assert.equal(page.url(),article,'a failed link must not push an unavailable page');
  assert.equal(await page.evaluate(()=>history.length),length);
  assert.ok(await login.isVisible());
  await page.goBack();
  await feed.waitFor();
  assert.equal(page.url(),baseURL+'/');
  await page.goForward();
  await page.waitForURL(article);
  await feed.waitFor({state:'hidden'});
  await page.reload();
  await rwf.ready();
  await login.waitFor();
  assert.equal(page.url(),article);
  await page.goto('/login');
  await unavailable.waitFor();
  await Promise.all([
    page.waitForEvent('domcontentloaded'),
    page.getByRole('button',{name:'Try again'}).click()
  ]);
  await unavailable.waitFor();
  await page.getByRole('button',{name:'Go back'}).click();
  await page.waitForURL(article);
  await login.waitFor();
  await rwf.ready();
  await page.goto('/login');
  await unavailable.waitFor();
  await page.getByText(/Network simulation is active/).waitFor();
  await rwf.ready();
  await page.getByRole('button',{name:'RWF DevTools',exact:true}).click();
  await page.getByRole('button',{name:'Network',exact:true}).click();
  await page.locator('button[data-mode="online"]').click();
  await page.locator('form[action="/login"]').waitFor();
  await rwf.ready();
  await page.locator('a[href="/"]').first().click();
  await feed.waitFor();
  await rwf.offline();
  await page.evaluate(()=>history.back());
  await unavailable.waitFor();
  assert.equal(page.url(),baseURL+'/login');
  await rwf.online();
  await page.locator('form[action="/login"]').waitFor();
  console.log('PASS offline link, back, forward, reload, direct entry and reconnect');
} finally { await browser.close(); }
