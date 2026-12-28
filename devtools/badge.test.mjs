// Run against a local HTML application with RWF DevTools enabled.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const baseURL=process.argv[2];
assert.match(baseURL,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch();
try {
  const page=await browser.newPage({baseURL,viewport:{width:1080,height:800},hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const badge=page.getByRole('button',{name:'RWF DevTools',exact:true});
  const panel=page.getByRole('region',{name:'RWF inspector'});
  const inside=async locator=>{
    const box=await locator.boundingBox();
    const {width,height}=page.viewportSize();
    assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height);
    return box;
  };
  await page.goto('/');
  const initial=await inside(badge);
  assert.ok(initial.x<30 && initial.y>700);
  const x=initial.x+20,y=initial.y+16;
  await page.evaluate(({x,y})=>{
    const control=document.createElement('button');
    control.textContent='Under badge';
    control.style.cssText='position:fixed;left:'+x+'px;top:'+y+'px;z-index:10000';
    control.onclick=()=>control.textContent='Clicked';
    document.body.append(control);
  },{x,y});
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(1079,1,{steps:10});
  await page.mouse.up();
  assert.ok(!await panel.isVisible());
  const moved=await inside(badge);
  assert.ok(moved.x>850 && moved.y<30);
  await page.getByText('Under badge').click();
  assert.ok(await page.getByText('Clicked').isVisible());
  await page.reload();
  const restored=await inside(badge);
  assert.ok(restored.x>850 && restored.y<30);
  // A small amount of pointer jitter should still count as a click.
  await page.mouse.move(restored.x+20,restored.y+16);
  await page.mouse.down();
  await page.mouse.move(restored.x+22,restored.y+17);
  await page.mouse.up();
  const opened=await inside(panel);
  assert.ok(opened.y>=restored.y+restored.height);
  await page.getByRole('button',{name:'Expand inspector'}).click();
  await inside(panel);
  await page.getByRole('button',{name:'Restore inspector'}).click();
  await page.setViewportSize({width:375,height:660});
  await inside(panel);
  await inside(badge);
  await badge.press('Escape');
  assert.ok(!await panel.isVisible());
  await badge.press('Home');
  const reset=await inside(badge);
  assert.ok(reset.x<20 && reset.y>590);
  await badge.press('ArrowUp');
  assert.equal((await inside(badge)).y,reset.y-24);
  await badge.press('Enter');
  await inside(panel);
  await page.keyboard.press('Escape');

  const cdp=await page.context().newCDPSession(page);
  const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const from=await inside(badge);
  await touch('touchStart',{x:from.x+15,y:from.y+18});
  await touch('touchMove',{x:158,y:178});
  await touch('touchEnd');
  const dropped=await inside(badge);
  assert.ok(Math.abs(dropped.x-143)<2 && Math.abs(dropped.y-160)<2);
  assert.ok(!await panel.isVisible());
  await badge.tap();
  await inside(panel);
  await badge.tap();
  await panel.waitFor({state:'hidden'});
  await touch('touchStart',{x:158,y:178});
  await touch('touchMove',{x:39,y:320});
  await touch('touchCancel');
  const cancelled=await inside(badge);
  assert.ok(Math.abs(cancelled.x-dropped.x)<1 && Math.abs(cancelled.y-dropped.y)<1);
  console.log('PASS badge drag, underlying controls, persistence, resize, keyboard and touch');
} finally { await browser.close(); }
