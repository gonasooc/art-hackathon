import {test,expect} from '@playwright/test';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {simulatedEyes} from './support.mjs';
import {watchVisualEntry} from './mobile-demo-support.mjs';

// What the first screen asks for before any button is pressed, and when the deferred files arrive instead:
// the horn alone with the first screen and the four immediately needed sounds on entry and other rooms ahead of use (eye start, demo start,
// inspection), the two 07 stills from 06/07,
// and the forest-only three.js addons with the forest GLB.

const root=new URL('../../',import.meta.url);
const AUDIO=['prologue.mp3','train-horn.mp3','carriage-door.mp3','hospital.mp3','death-hospital.mp3','home.m4a','playground.mp3','playground-second.mp3','cafe.mp3','forest.mp3','incense.mp3','footsteps.mp3'].map(file=>`assets/audio/${file}`);
const STILLS=['assets/films/incense-ending-first.png','assets/films/incense-ending-last.png'];
const ADDONS=['vendor/three/addons/loaders/GLTFLoader.js','vendor/three/addons/utils/BufferGeometryUtils.js','vendor/three/addons/utils/SkeletonUtils.js'];
const BASE='/art-hackathon/metaverse/';

// Every request the page makes, as a path under metaverse/ (query dropped). Data URIs are not requests.
function recordRequests(page){
 const paths=[];
 page.on('request',request=>{
  const url=new URL(request.url());if(!url.pathname.startsWith(BASE))return;
  paths.push(decodeURIComponent(url.pathname.slice(BASE.length))||'index.html');
 });
 return paths;
}
const requested=(paths,files)=>files.filter(file=>paths.includes(file));
const exposeWorld=async page=>{
 const source=await readFile(new URL('src/visual-inspector.js',root),'utf8');
 if(!source.includes('constructor(world){'))throw new Error('visual-inspector constructor not found');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__world=world;')}));
};
// The first screen settles: textures ready, then a quiet moment for anything requested late.
async function settleFirstScreen(page){
 await page.goto('./');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');await page.waitForTimeout(1500);
}

// Measurement, not an assertion: unique files requested by the first screen and their sizes on disk.
// FIRST_LOAD_LABEL names the output (.cache/review/fix-p5/first-load-<label>.json).
test('measure: files and bytes the first screen requests before any input',async({page})=>{
 const paths=recordRequests(page);await settleFirstScreen(page);
 const files=[...new Set(paths)].sort(),sizes={};
 for(const file of files)sizes[file]=await stat(new URL(file,root)).then(s=>s.size,()=>null);
 const bytes=Object.values(sizes).reduce((sum,size)=>sum+(size||0),0);
 const out=new URL('../.cache/review/fix-p5/',root);await mkdir(out,{recursive:true});
 await writeFile(new URL(`first-load-${process.env.FIRST_LOAD_LABEL||'current'}.json`,out),JSON.stringify({files:files.length,bytes,requests:paths.length,sizes},null,1));
 console.log(`[first-load] ${files.length} files, ${bytes} bytes on disk, ${paths.length} requests`);
});

test('the first screen requests only the horn among the journey sounds, and no 07 still or forest addon, before any input',async({page})=>{
 const paths=recordRequests(page);await settleFirstScreen(page);
 // The horn is the first sound of the walk: it is prepared on the first screen so a slow response cannot fall behind it.
 expect(requested(paths,AUDIO)).toEqual(['assets/audio/train-horn.mp3']);expect(requested(paths,STILLS)).toEqual([]);expect(requested(paths,ADDONS)).toEqual([]);
 // The prologue poster is needed at once and stays.
 expect(paths).toContain('assets/films/planet-womb.jpg');
});

test('the forest addons arrive with the forest: entering 04 prefetches them, the first page did not',async({page})=>{
 const paths=recordRequests(page);
 await page.goto('./?mode=inspect&car=01');await expect(page.locator('body')).toHaveAttribute('data-carriage','01',{timeout:60000});
 await page.waitForTimeout(500);expect(requested(paths,ADDONS)).toEqual([]);
 await page.locator('#visual-room').selectOption('04');await expect(page.locator('body')).toHaveAttribute('data-carriage','04');
 await expect.poll(()=>requested(paths,ADDONS)).toEqual(ADDONS);
 await expect.poll(()=>paths.includes('assets/models/forest.glb')).toBe(true);
});

test('a forest addon that fails to load is not cached: the next forest load imports it again',async({page})=>{
 test.setTimeout(120000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 let loaderRequests=0;
 await page.route('**/vendor/three/addons/loaders/GLTFLoader.js',route=>++loaderRequests===1?route.abort('internetdisconnected'):route.continue());
 await exposeWorld(page);
 await page.goto('./?mode=inspect&car=01');await expect(page.locator('body')).toHaveAttribute('data-carriage','01',{timeout:60000});
 const first=await page.evaluate(()=>window.__world.ensureCar('05').then(()=>'ready',()=>'failed'));
 expect(first).toBe('failed');expect(loaderRequests).toBe(1);
 expect(await page.evaluate(()=>window.__world.isCarReady('05'))).toBe(false);
 const second=await page.evaluate(()=>window.__world.ensureCar('05').then(()=>'ready',error=>`failed: ${error?.message}`));
 expect(second).toBe('ready');expect(loaderRequests).toBe(2);
 expect(await page.evaluate(()=>window.__world.isCarReady('05'))).toBe(true);
 await page.locator('#visual-room').selectOption('05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:60000});
 expect(errors).toEqual([]);
});

test('the 07 stills are asked for from 06, and on a direct entry to 07',async({page})=>{
 const paths=recordRequests(page);
 await page.goto('./?mode=inspect&car=05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 await page.waitForTimeout(300);expect(requested(paths,STILLS)).toEqual([]);
 await page.locator('#visual-room').selectOption('06');await expect(page.locator('body')).toHaveAttribute('data-carriage','06');
 await expect.poll(()=>requested(paths,STILLS)).toEqual(STILLS);
 const direct=recordRequests(page);
 await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 await expect.poll(()=>requested(direct,STILLS)).toEqual(STILLS);
});

// With reduced motion the finale shows the last still. If that image is slow, the layer must not fade in empty.
test('a slow last still under reduced motion: no empty layer, then the decoded frame is held',async({page})=>{
 test.setTimeout(60000);await page.emulateMedia({reducedMotion:'reduce'});
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/assets/films/incense-ending-last.png',async route=>{await gate;await route.continue();});
 // The held image would delay the load event, so do not wait for it.
 await page.goto('./?mode=inspect&car=07',{waitUntil:'domcontentloaded'});await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 await page.evaluate(()=>{
  window.__emptyFrames=0;
  const layer=document.getElementById('incense-film-layer'),still=document.getElementById('incense-film-still'),video=document.getElementById('incense-film');
  const watch=()=>{
   const shown=!layer.hidden&&Number(layer.style.opacity||0)>0;
   const frame=(!still.hidden&&still.complete&&still.naturalWidth>0)||(!video.hidden&&video.readyState>=2);
   if(shown&&!frame)window.__emptyFrames++;
   requestAnimationFrame(watch);
  };requestAnimationFrame(watch);
 });
 await page.locator('#visual-dissolve').click();
 await page.waitForTimeout(2000);
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','loading');
 release();
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await expect(page.locator('#incense-film-still')).toBeVisible();
 expect(await page.locator('#incense-film-still').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
 expect(await page.evaluate(()=>window.__emptyFrames)).toBe(0);
});

// The horn is heard as the walk begins. Its response is slow (8s here) but the first screen waited longer, so
// at the first step after the button the horn is already playing, unmuted (the regression: created on the
// click, it was still loading when the walk began and the distance fade ended it unheard).
test('a slow horn prepared on the first screen is playing, unmuted, at the first step after the demo button',async({page})=>{
 test.setTimeout(90000);await page.emulateMedia({reducedMotion:'reduce'});
 await page.route('**/assets/audio/train-horn.mp3',async route=>{await new Promise(resolve=>setTimeout(resolve,8000));await route.continue().catch(()=>{});});
 await page.addInitScript(()=>{
  const Original=window.Audio;window.__horn=null;window.__firstStep=null;
  window.Audio=function(...args){const audio=new Original(...args);if(String(args[0]).endsWith('/train-horn.mp3'))window.__horn=audio;return audio;};
  const watch=()=>{
   const z=Number(document.getElementById('world')?.dataset.z);
   if(!window.__firstStep&&window.__clicked&&z>0){const h=window.__horn;window.__firstStep=h?{z,paused:h.paused,muted:h.muted,ready:h.readyState,time:h.currentTime,volume:h.volume}:{z,missing:true};}
   requestAnimationFrame(watch);
  };requestAnimationFrame(watch);
 });
 await page.goto('./',{waitUntil:'domcontentloaded'});await expect(page.locator('#world')).toHaveAttribute('data-assets','ready',{timeout:60000});
 await page.waitForTimeout(9500);
 await page.evaluate(()=>{window.__clicked=true;});await page.locator('#visual-start').click();
 await expect.poll(()=>page.evaluate(()=>window.__firstStep),{timeout:60000}).toBeTruthy();
 const step=await page.evaluate(()=>window.__firstStep);
 expect(step).toMatchObject({paused:false,muted:false,volume:1});
 expect(step.ready).toBeGreaterThanOrEqual(2);expect(step.time).toBeGreaterThan(0);
});

// The horn's first-screen request fails (HTTP 503) and the service is back before the button: the entry loads
// the failed element once more, so at the first step the horn is playing, unmuted (the regression: the failed
// element was reused as it was and the horn stayed silent).
test('a horn whose first-screen request failed is loaded once more on entry and plays at the first step',async({page})=>{
 test.setTimeout(90000);await page.emulateMedia({reducedMotion:'reduce'});
 let requests=0;
 await page.route('**/assets/audio/train-horn.mp3',route=>++requests===1?route.fulfill({status:503,body:''}):route.continue());
 await page.addInitScript(()=>{
  const Original=window.Audio;window.__horn=null;window.__firstStep=null;
  window.Audio=function(...args){const audio=new Original(...args);if(String(args[0]).endsWith('/train-horn.mp3'))window.__horn=audio;return audio;};
  const watch=()=>{
   const z=Number(document.getElementById('world')?.dataset.z);
   if(!window.__firstStep&&window.__clicked&&z>0){const h=window.__horn;window.__firstStep={z,paused:h.paused,muted:h.muted,ready:h.readyState,time:h.currentTime,volume:h.volume,error:h.error?.code??null};}
   requestAnimationFrame(watch);
  };requestAnimationFrame(watch);
 });
 await page.goto('./');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready',{timeout:60000});
 await expect.poll(()=>page.evaluate(()=>window.__horn?.error?.code??null)).not.toBeNull();
 expect(requests).toBe(1);
 await page.evaluate(()=>{window.__clicked=true;});await page.locator('#visual-start').click();
 await expect.poll(()=>page.evaluate(()=>window.__firstStep),{timeout:60000}).toBeTruthy();
 const step=await page.evaluate(()=>window.__firstStep);
 expect(step).toMatchObject({paused:false,muted:false,volume:1,error:null});
 expect(step.ready).toBeGreaterThanOrEqual(2);expect(step.time).toBeGreaterThan(0);
 // One more request, not a retry loop.
 expect(requests).toBe(2);
});

// Entry creates twelve elements. The eye start requests all twelve sounds (a later carriage must not depend on the
// connection holding); the auto demo and the inspection request the five early ones and the rest by carriage. QR
// entry requires its start gesture.
for(const [name,enter,every] of [
 ['the eye start',async page=>{await simulatedEyes(page);await settleFirstScreen(page);await page.getByRole('button',{name:'시선으로 시작'}).click();},true],
 ['the demo button',async page=>{await settleFirstScreen(page);await page.locator('#visual-start').click();}],
 ['?mode=visual',async page=>{
  const entry=await watchVisualEntry(page);await page.goto('./?mode=visual');
  const {point}=await entry.ready;await page.mouse.click(...point);
 }],
 ['?mode=inspect without input',async page=>{await page.goto('./?mode=inspect&car=02');}],
]){
 test(`the journey sounds are requested on entry: ${name}`,async({page})=>{
  const paths=recordRequests(page);
  await page.addInitScript(()=>{const Original=window.Audio;window.__clips=[];window.Audio=function(...args){const audio=new Original(...args);window.__clips.push(audio);return audio;};});
  await enter(page);
  await expect.poll(()=>page.evaluate(()=>window.__clips.length)).toBe(12);
  const early=AUDIO.filter(file=>['prologue.mp3','train-horn.mp3','carriage-door.mp3','hospital.mp3','footsteps.mp3'].includes(file.split('/').at(-1)));
  await expect.poll(()=>requested(paths,AUDIO),{timeout:20000}).toEqual(every?AUDIO:early);
 });
}

// The button click is the gesture: the muted play → pause unlock runs in it, so no clip is left muted or playing.
test('the demo button unlocks the sounds in its own click; a URL entry waits for its 시작 touch',async({page})=>{
 await page.addInitScript(()=>{
  const Original=window.Audio;window.__clips=[];window.__mutedPlays=0;
  window.Audio=function(...args){const audio=new Original(...args);const play=audio.play.bind(audio);audio.play=()=>{if(audio.muted)window.__mutedPlays++;return play();};window.__clips.push(audio);return audio;};
 });
 await settleFirstScreen(page);await page.locator('#visual-start').click();
 await expect.poll(()=>page.evaluate(()=>window.__mutedPlays)).toBeGreaterThanOrEqual(11);
 // Opened by URL: half a second of the ready, untouched start screen holds only the horn and the prologue sound,
 // nothing has played (muted or not), nothing moved and the film waits.
 const entry=await watchVisualEntry(page);await page.goto('./?mode=visual');
 const start=await entry.ready;
 expect(start).toMatchObject({muted:0,audible:0,clips:['prologue.mp3','train-horn.mp3'],z:0,filmPaused:true,stage:'idle'});
 // The touch is the gesture: it creates and unlocks the twelve clips and the prologue starts with its sound.
 await page.mouse.click(...start.point);
 await expect.poll(()=>page.evaluate(()=>window.__clips.length)).toBe(12);
 await expect.poll(()=>page.evaluate(()=>window.__mutedPlays)).toBeGreaterThanOrEqual(11);
 await expect(page.locator('body')).toHaveAttribute('data-phase','prologue');
 await expect.poll(()=>page.evaluate(()=>window.__clips.some(a=>a.src.endsWith('/prologue.mp3')&&!a.muted&&!a.paused&&a.currentTime>0)),{timeout:20000}).toBe(true);
});
