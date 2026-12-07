import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {simulatedEyes,startAndWalk,observeCarLoads,afterCarLoads} from './support.mjs';

// Screens that must lead somewhere: demo car buttons after switching during observation, a window resize
// on the forest-loading and prologue-error screens, and the train textures after a failed download.

const body=page=>page.locator('body');
const replaceOnce=(text,from,to)=>{if(!text.includes(from))throw new Error(`test patch target missing: ${from}`);return text.replace(from,to);};
// simulatedEyes' config timing, with the journey shortened to `cars` through the implemented list.
async function shortJourney(page,cars){
 let config=(await readFile(new URL('../../src/config.js',import.meta.url),'utf8')).replace(/speed: [\d.]+/,'speed: 9');
 config=replaceOnce(config,'settleMs: 900, captureMs: 1000, minSamples: 12','settleMs: 50, captureMs: 120, minSamples: 4');
 config=replaceOnce(config,'firstSettleMs: 1800','firstSettleMs: 80');
 config=replaceOnce(config,'alignmentSeconds: 1.5','alignmentSeconds: 0.15');
 config=replaceOnce(config,'implemented:Number(id)<=7',`implemented:${JSON.stringify(cars)}.includes(id)`);
 await page.route('**/src/config.js',route=>route.fulfill({contentType:'text/javascript',body:config}));
}

// ---- Problem 7 ---------------------------------------------------------------------------------------

test('switching to the demo during observation enables the car buttons as soon as it is ready',async({page})=>{
 test.setTimeout(90000);await simulatedEyes(page);await startAndWalk(page,.5);
 await expect(body(page)).toHaveAttribute('data-carriage','01',{timeout:30000});await expect(body(page)).toHaveAttribute('data-phase','objects');
 await page.locator('#demo-switch').click();await page.locator('#demo-pause').click();
 await expect(body(page)).toHaveAttribute('data-demo-paused','true');
 await expect(page.locator('#demo-next')).toBeEnabled();await expect(page.locator('#demo-prev')).toBeEnabled();
 // Still observing 01: no later phase change refreshed the buttons.
 await expect(body(page)).toHaveAttribute('data-phase','objects');
 await page.locator('#demo-next').click();await expect(body(page)).toHaveAttribute('data-carriage','02');
});

// ---- Problem 1 ---------------------------------------------------------------------------------------

test('a resize on the prologue error screen asks to calibrate again instead of walking on the old calibration',async({page})=>{
 test.setTimeout(60000);await simulatedEyes(page);await page.route('**/assets/films/planet-womb.mp4',route=>route.abort());
 await page.goto('./');await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect(body(page)).toHaveAttribute('data-phase','prologue-error',{timeout:30000});
 await page.setViewportSize({width:1280,height:800});
 await expect(body(page)).toHaveAttribute('data-phase','resize-required');
 await expect(page.locator('#message-action')).toHaveText('다시 맞추기');
 await page.locator('#message-action').click();
 await expect(body(page)).toHaveAttribute('data-phase',/^(loading|calibrating)$/);
});

test('a resize while the forest loads asks to calibrate again and the walk does not resume',async({page})=>{
 test.setTimeout(90000);let unblock;const gate=new Promise(resolve=>unblock=resolve);
 await simulatedEyes(page);await shortJourney(page,['00','05']);await observeCarLoads(page);
 await page.route('**/assets/models/forest.glb',async route=>{await gate;await route.continue();});
 await startAndWalk(page);await expect(body(page)).toHaveAttribute('data-phase','car-loading',{timeout:60000});
 await page.setViewportSize({width:1280,height:800});
 await expect(body(page)).toHaveAttribute('data-phase','resize-required');
 // The cancelled wait comes back once the forest is loaded and registered (a cancelled wait builds no index): wait for that.
 expect(await page.evaluate(()=>window.__carLoads)).toBe(0);
 unblock();await afterCarLoads(page);
 expect(await page.evaluate(()=>window.__world.isCarReady('05'))).toBe(true);
 await expect(body(page)).toHaveAttribute('data-phase','resize-required');
});

// ---- Problem 6 ---------------------------------------------------------------------------------------

async function failFirstMembrane(page,failures=1){
 const state={requests:0};
 await page.route('**/assets/train/membrane.webp',route=>++state.requests<=failures?route.abort('internetdisconnected'):route.continue());
 return state;
}

test('the demo reopens after the train texture failed once',async({page})=>{
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const membrane=await failFirstMembrane(page);await page.goto('./?mode=visual');
 await expect(body(page)).toHaveAttribute('data-phase','error');
 await expect(page.locator('#message-title')).toHaveText('공간을 준비하지 못했어요');
 await expect(page.locator('#world')).toHaveAttribute('data-assets','error');
 await page.locator('#message-action').click();
 await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 // Back on the start screen, now ready: its touch starts the prologue.
 await expect(body(page)).toHaveAttribute('data-phase','visual-start');
 await page.locator('#tap-start-button').click();
 await expect(body(page)).toHaveAttribute('data-phase','prologue');
 expect(membrane.requests).toBe(2);expect(errors).toEqual([]);
});

test('the eye experience starts again after the train texture failed',async({page})=>{
 // The page load and the first start both fail to download it; '다시 시작' requests it a third time.
 await simulatedEyes(page);const membrane=await failFirstMembrane(page,2);await page.goto('./');
 await expect(page.locator('#world')).toHaveAttribute('data-assets','error');
 await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect(body(page)).toHaveAttribute('data-phase','error');await expect(page.locator('#message-action')).toHaveText('다시 시작');
 expect(membrane.requests).toBe(2);
 await page.locator('#message-action').click();
 await expect(body(page)).toHaveAttribute('data-phase','calibrating');
 await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');expect(membrane.requests).toBe(3);
});

// A texture still downloading when another one fails is awaited by the retry, not loaded a second time.
// The browser may merge two requests for one URL, so image loads are counted where they start (img.src).
test('a retry after one texture failed waits for the texture still downloading instead of loading it again',async({page})=>{
 await page.addInitScript(()=>{
  window.__groundLoads=0;const src=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
  Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(value){if(String(value).endsWith('/assets/train/ground.webp'))window.__groundLoads++;src.set.call(this,value);}});
 });
 let releaseGround;const gate=new Promise(resolve=>releaseGround=resolve);
 const membrane=await failFirstMembrane(page);
 await page.route('**/assets/train/ground.webp',async route=>{await gate;await route.continue();});
 await page.goto('./?mode=inspect&car=02',{waitUntil:'domcontentloaded'});
 await expect(body(page)).toHaveAttribute('data-phase','error');await expect(page.locator('#message-action')).toHaveText('다시 열기');
 await page.locator('#message-action').click();
 await expect.poll(()=>membrane.requests).toBe(2);
 expect(await page.evaluate(()=>window.__groundLoads)).toBe(1);
 releaseGround();
 await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 await expect(body(page)).toHaveAttribute('data-phase','visual');await expect(body(page)).toHaveAttribute('data-carriage','02');
 expect(await page.evaluate(()=>window.__groundLoads)).toBe(1);
});

test('inspection reopens its carriage after the train texture failed once',async({page})=>{
 const membrane=await failFirstMembrane(page);await page.goto('./?mode=inspect&car=02');
 await expect(body(page)).toHaveAttribute('data-phase','error');await expect(page.locator('#message-action')).toHaveText('다시 열기');
 await page.locator('#message-action').click();
 await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 await expect(body(page)).toHaveAttribute('data-phase','visual');await expect(body(page)).toHaveAttribute('data-carriage','02');
 expect(membrane.requests).toBe(2);
});
