import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {simulatedEyes,startAndWalk,observeCarLoads,afterCarLoads,openVisualDemo} from './support.mjs';

// Lifecycle of the eye experience: a camera that ends at any point, a camera start the browser aborts,
// the last incense dissolving while the tab is hidden, a page restored from the back/forward cache,
// and a frame loop that must survive one thrown frame.
//
// Playwright has no tab-visibility API. __hidePage/__showPage override document.hidden and dispatch
// visibilitychange. Unlike a really hidden tab, requestAnimationFrame keeps running; the app's frame loop
// and the real tracker both read document.hidden every frame, so the product code sees a hidden page.
// A real back/forward-cache entry is not reproducible here either; pagehide/pageshow are synthetic
// PageTransitionEvents dispatched in the order a browser uses.

const source=file=>readFile(new URL(`../../src/${file}`,import.meta.url),'utf8');
const replaceOnce=(text,from,to)=>{if(!text.includes(from))throw new Error(`test patch target missing: ${from}`);return text.replace(from,to);};

// The same timing replacements as simulatedEyes (support.mjs). `cars` shortens the journey through the
// implemented list, so JOURNEY_ORDER becomes exactly those carriages.
async function fastModules(page,{cars=null,speed=9}={}){
 const prologue=replaceOnce(await source('prologue.js'),'handoffAt:10.4,blendSeconds:3.2,stillSeconds:1.8','handoffAt:.15,blendSeconds:.15,stillSeconds:.1');
 await page.route('**/src/prologue.js',route=>route.fulfill({contentType:'text/javascript',body:prologue}));
 let config=(await source('config.js')).replace(/speed: [\d.]+/,`speed: ${speed}`);
 config=replaceOnce(config,'settleMs: 900, captureMs: 1000, minSamples: 12','settleMs: 50, captureMs: 120, minSamples: 4');
 config=replaceOnce(config,'firstSettleMs: 1800','firstSettleMs: 80');
 config=replaceOnce(config,'alignmentSeconds: 1.5','alignmentSeconds: 0.15');
 if(cars)config=replaceOnce(config,'implemented:Number(id)<=7',`implemented:${JSON.stringify(cars)}.includes(id)`);
 await page.route('**/src/config.js',route=>route.fulfill({contentType:'text/javascript',body:config}));
}

function pageHelpers(){
 window.__hidePage=()=>{
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});
 };
 window.__showPage=()=>{delete document.hidden;delete document.visibilityState;};
 window.__visibilityChange=()=>document.dispatchEvent(new Event('visibilitychange'));
 // A back/forward-cache departure: the page is hidden, pagehide runs, then visibilitychange.
 window.__leaveForCache=()=>{window.__hidePage();window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));window.__visibilityChange();};
}

// The real src/tracker.js with a stand-in for the vision worker and a handle on the camera stream.
// The worker runs on the main thread and answers each frame like the simulated tracker in support.mjs:
// the target's position while calibrating/validating, otherwise window.__eyes. window.__holdReady keeps
// the model "loading" until window.__releaseReady() is called. window.__frames counts frames sent to it.
function fakeVisionWorker(){
 window.__frames=0;window.__terminated=0;
 window.Worker=class{
  constructor(){this.alive=true;}
  postMessage(data){
   if(!this.alive)return;
   if(data.type==='init'){
    const ready=()=>{if(this.alive)this.onmessage?.({data:{type:'ready',delegate:'CPU'}});};
    if(window.__holdReady)window.__releaseReady=ready;else setTimeout(ready,5);return;
   }
   if(data.type!=='frame')return;
   window.__frames++;data.bitmap?.close?.();
   const phase=document.body.dataset.phase,target=document.getElementById('target');
   let x=window.__eyes?.x??.5,y=window.__eyes?.y??.5;
   if(phase==='calibrating'||phase==='validating'){x=Number(target.dataset.x);y=Number(target.dataset.y);}
   const noise=Math.sin(window.__frames)*.0001,invalid=window.__eyes?.invalid;
   const sample={type:'sample',time:data.time,valid:!invalid,reason:invalid||'',features:[(x-.5)*.18+noise,(y-.5)*.08+noise],pose:[.5,.5,.3,0,0]};
   setTimeout(()=>{if(this.alive)this.onmessage?.({data:sample});},5);
  }
  terminate(){this.alive=false;window.__terminated++;}
 };
 const getUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
 navigator.mediaDevices.getUserMedia=async constraints=>{const stream=await getUserMedia(constraints);window.__stream=stream;return stream;};
 // The device disappearing: the browser fires `ended` on the live track. A synthetic event does not
 // change readyState, so readyState==='ended' afterwards means the app itself stopped the track.
 window.__endCamera=()=>window.__stream.getVideoTracks()[0].dispatchEvent(new Event('ended'));
}

// Walking needs fresh samples, and under SwiftShader the real tracker's rAF-stamped samples arrive stale
// while the 3D scene is drawn. Where the walk itself matters, this copy of the simulated tracker in
// support.mjs (same producer, same timing) is used instead, with one addition that mirrors the real
// tracker: window.__endCamera reports camera-ended whether or not the tracker is paused, until stop().
async function simulatedTrackerWithCameraEnd(page,options){
 await simulatedEyes(page);await fastModules(page,options);await page.addInitScript(pageHelpers);
 await page.route('**/src/tracker.js',route=>route.fulfill({contentType:'text/javascript',body:`
  export class EyeTracker {
   constructor(callback){this.callback=callback;}
   async start(){this.stop();this.paused=false;let frame=0,last=-Infinity;
    window.__endCamera=()=>this.callback({valid:false,reason:'camera-ended',time:performance.now()});
    this.timer=setInterval(()=>{
     if(this.paused)return;
     const now=performance.now();if(now-last<50)return;
     const phase=document.body.dataset.phase,target=document.getElementById('target');
     let x=window.__eyes?.x??.5,y=window.__eyes?.y??.5;
     if(phase==='calibrating'||phase==='validating'){x=Number(target.dataset.x);y=Number(target.dataset.y);}
     const noise=Math.sin(frame++)*.0001;last=now;
     this.callback({valid:true,reason:'',features:[(x-.5)*.18+noise,(y-.5)*.08+noise],pose:[.5,.5,.3,0,0],time:now});
    },10);
   }
   setPaused(value){this.paused=value;}
   stop(){clearInterval(this.timer);window.__endCamera=null;window.__trackerStops=(window.__trackerStops||0)+1;}
  }
 `}));
}

// A camera stream made in the page (a canvas that keeps changing, captureStream) instead of opening the fake
// device. The app's real tracker and media events are unchanged; only the stream source is. Opening the fake device
// occasionally failed under load (NotReadableError) before these lifecycle races were reached. The preview the
// browser aborts and the tracker-level tests open the fake device; the camera start the browser aborts opens no
// device at all (its getUserMedia stub rejects with an AbortError).
function canvasCamera(){
 navigator.mediaDevices.getUserMedia=async()=>{
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
  const context=canvas.getContext('2d');let frame=0;
  const draw=()=>{context.fillStyle=`hsl(${(frame++*7)%360},35%,45%)`;context.fillRect(0,0,640,480);};
  const stream=canvas.captureStream(30),track=stream.getVideoTracks()[0];
  // Stop drawing once this stream's track has ended (track.stop() fires no `ended`, so read readyState).
  draw();const timer=setInterval(()=>{if(track.readyState==='ended'){clearInterval(timer);return;}draw();},33);
  window.__stream=stream;return stream;
 };
}
async function realTracker(page,options){
 await page.addInitScript(pageHelpers);await page.addInitScript(fakeVisionWorker);await page.addInitScript(canvasCamera);await fastModules(page,options);
}
const body=page=>page.locator('body');
const trackStopped=page=>page.evaluate(()=>window.__stream.getVideoTracks()[0].readyState);
async function expectCameraEnded(page,{realStream=true}={}){
 await expect(body(page)).toHaveAttribute('data-phase','error');
 await expect(page.locator('#message-title')).toHaveText('카메라 연결이 끊겼어요');
 await expect(page.locator('#message-action')).toHaveText('다시 시작');
 if(realStream)expect(await trackStopped(page)).toBe('ended');
}
function collectErrors(page){const errors=[];page.on('pageerror',error=>errors.push(error.message));return errors;}

// ---- Problem 2: camera-ended must not be lost -------------------------------------------------------

test('tracker: a camera that ends before the model is ready is reported once; nothing after stop',async({page})=>{
 await page.addInitScript(fakeVisionWorker);await page.goto('./');
 const result=await page.evaluate(async()=>{
  window.__holdReady=true;const {EyeTracker}=await import('./src/tracker.js');
  const seen=[],tracker=new EyeTracker(sample=>seen.push(sample.reason));const started=tracker.start();
  while(!window.__releaseReady)await new Promise(resolve=>setTimeout(resolve,20));
  const ended=()=>seen.filter(reason=>reason==='camera-ended').length;
  window.__endCamera();const beforeReady=ended();
  window.__releaseReady();await started;tracker.stop();window.__endCamera();
  return {beforeReady,afterStop:ended()};
 });
 expect(result).toEqual({beforeReady:1,afterStop:1});
});

test('a camera that ends while the eye model is still loading shows the camera error',async({page})=>{
 await realTracker(page);await page.goto('./');await page.evaluate(()=>{window.__holdReady=true;});
 await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect.poll(()=>page.evaluate(()=>Boolean(window.__releaseReady))).toBe(true);
 await expect(body(page)).toHaveAttribute('data-phase','loading');
 await page.evaluate(()=>window.__endCamera());
 await expectCameraEnded(page);
 // The cancelled start stays quiet, even if the model finishes loading afterwards.
 await page.evaluate(()=>window.__releaseReady());await page.waitForTimeout(300);
 await expect(body(page)).toHaveAttribute('data-phase','error');
});

test('a camera that ends while the tab is hidden is released at once and reported on return',async({page})=>{
 await realTracker(page);await page.goto('./');
 await page.getByRole('button',{name:'시선으로 시작'}).click();await expect(body(page)).toHaveAttribute('data-phase','calibrating');
 await page.evaluate(()=>{window.__hidePage();window.__visibilityChange();window.__endCamera();});
 // Still hidden: the camera and worker are already released.
 expect(await trackStopped(page)).toBe('ended');expect(await page.evaluate(()=>window.__terminated)).toBe(1);
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();});
 await expectCameraEnded(page);
});

test('a camera that ends while walking in a hidden tab is reported on return',async({page})=>{
 await realTracker(page);await page.goto('./');
 await page.getByRole('button',{name:'시선으로 시작'}).click();await expect(body(page)).toHaveAttribute('data-phase','walking',{timeout:30000});
 await page.evaluate(()=>{window.__hidePage();window.__visibilityChange();window.__endCamera();});
 expect(await trackStopped(page)).toBe('ended');
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();});
 await expectCameraEnded(page);
});

test('a camera that ends on the prologue error screen is reported',async({page})=>{
 await realTracker(page);await page.route('**/assets/films/planet-womb.mp4',route=>route.abort());await page.goto('./');
 await page.getByRole('button',{name:'시선으로 시작'}).click();await expect(body(page)).toHaveAttribute('data-phase','prologue-error',{timeout:30000});
 await page.evaluate(()=>window.__endCamera());
 await expectCameraEnded(page);
});

// The prologue video's error event has no cancellation token: after the camera-ended or recalibration
// screen has replaced the prologue, a request that fails late must not replace that screen in turn.
for(const [name,leave,expectScreen] of [
 ['the camera ends',page=>page.evaluate(()=>window.__endCamera()),page=>expectCameraEnded(page)],
 ['the window is resized',page=>page.setViewportSize({width:1280,height:800}),async page=>{
  await expect(body(page)).toHaveAttribute('data-phase','resize-required');await expect(page.locator('#message-action')).toHaveText('다시 맞추기');
 }],
]){
 test(`a prologue video that fails after ${name} leaves that screen in place`,async({page})=>{
  let fail;const gate=new Promise(resolve=>fail=resolve);
  await realTracker(page);await page.route('**/assets/films/planet-womb.mp4',async route=>{await gate;await route.abort();});
  await page.goto('./');await page.getByRole('button',{name:'시선으로 시작'}).click();
  await expect(body(page)).toHaveAttribute('data-phase','prologue',{timeout:30000});
  await page.evaluate(()=>{window.__videoErrors=0;document.getElementById('prologue-video').addEventListener('error',()=>window.__videoErrors++);});
  await leave(page);await expectScreen(page);
  fail();await expect.poll(()=>page.evaluate(()=>window.__videoErrors)).toBeGreaterThan(0);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expectScreen(page);
  await page.locator('#message-action').click();
  await expect(body(page)).toHaveAttribute('data-phase',/^(loading|calibrating)$/);
 });
}

// getUserMedia can hand over a track that has already ended (the device went away in between). No `ended`
// event will follow, so the tracker must see it at once: the camera error, no preview playback, no model.
test('a camera track that has already ended when it arrives shows the camera error without starting the preview or the model',async({page})=>{
 await realTracker(page);
 await page.addInitScript(()=>{
  window.__workers=0;const Worker=window.Worker;window.Worker=class extends Worker{constructor(...args){super(...args);window.__workers++;}};
  window.__previewPlays=0;const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){if(this.srcObject instanceof MediaStream)window.__previewPlays++;return play.call(this);};
  const getUserMedia=navigator.mediaDevices.getUserMedia;window.__cameraRequests=0;
  navigator.mediaDevices.getUserMedia=async constraints=>{window.__cameraRequests++;const stream=await getUserMedia(constraints);stream.getVideoTracks()[0].stop();return stream;};
 });
 const errors=collectErrors(page);
 await page.goto('./');await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expectCameraEnded(page);
 await page.waitForTimeout(300);
 await expect(body(page)).toHaveAttribute('data-phase','error');
 expect(await page.evaluate(()=>({workers:window.__workers,previewPlays:window.__previewPlays}))).toEqual({workers:0,previewPlays:0});
 expect(errors).toEqual([]);
 // '다시 시작' asks for the camera again and ends the same way.
 expect(await page.evaluate(()=>window.__cameraRequests)).toBe(1);
 await page.locator('#message-action').click();
 await expect.poll(()=>page.evaluate(()=>window.__cameraRequests)).toBe(2);await expectCameraEnded(page);
 expect(await page.evaluate(()=>({workers:window.__workers,previewPlays:window.__previewPlays}))).toEqual({workers:0,previewPlays:0});
});

// A frame capture (createImageBitmap) that was in flight when the tracker restarted finishes in the new
// generation: it may close its own bitmap, but must not clear the new capture's busy flag or send a sample.
test('tracker: a capture from before a restart neither frees the new capture nor reports a sample',async({page})=>{
 await page.addInitScript(fakeVisionWorker);await page.goto('./');
 const result=await page.evaluate(async()=>{
  const captures=[],closed=[],sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  window.createImageBitmap=()=>new Promise((resolve,reject)=>captures.push({resolve,reject}));
  const capturing=async count=>{while(captures.length<count)await sleep(20);};
  const {EyeTracker}=await import('./src/tracker.js');
  const seen=[],tracker=new EyeTracker(sample=>seen.push(sample.reason)),result={};
  // Success: generation 1's capture resolves while generation 2's capture is in flight.
  await tracker.start();await capturing(1);await tracker.start();await capturing(2);
  captures[0].resolve({close:()=>closed.push('old')});await sleep(200);
  result.success={busy:tracker.busy,captures:captures.length,closed:[...closed]};
  // Failure: generation 3's capture rejects while generation 4's capture is in flight.
  await tracker.start();await capturing(3);await tracker.start();await capturing(4);
  captures[2].reject(new Error('detached'));await sleep(200);
  result.failure={busy:tracker.busy,captures:captures.length,camera:seen.filter(reason=>reason==='camera').length};
  tracker.stop();return result;
 });
 expect(result).toEqual({success:{busy:true,captures:2,closed:['old']},failure:{busy:true,captures:4,camera:0}});
});

test('a camera that ends while the forest is loading is reported and the walk does not resume',async({page})=>{
 test.setTimeout(90000);let unblock;const gate=new Promise(resolve=>unblock=resolve);
 await simulatedTrackerWithCameraEnd(page,{cars:['00','05']});await observeCarLoads(page);
 await page.route('**/assets/models/forest.glb',async route=>{await gate;await route.continue();});
 await startAndWalk(page);
 await expect(body(page)).toHaveAttribute('data-phase','car-loading',{timeout:60000});
 const stops=await page.evaluate(()=>window.__trackerStops);
 await page.evaluate(()=>window.__endCamera());
 await expectCameraEnded(page,{realStream:false});
 expect(await page.evaluate(()=>window.__trackerStops)).toBe(stops+1);
 // The cancelled wait comes back once the forest is loaded and registered (a cancelled wait builds no index): wait for that.
 expect(await page.evaluate(()=>window.__carLoads)).toBe(0);
 unblock();await afterCarLoads(page);
 expect(await page.evaluate(()=>window.__world.isCarReady('05'))).toBe(true);
 await expect(body(page)).toHaveAttribute('data-phase','error');
 await expect(page.locator('#message-title')).toHaveText('카메라 연결이 끊겼어요');
});

// ---- Problem 8: an AbortError the app did not cause --------------------------------------------------
// App cancellations always bump the serial, so only a browser-side AbortError reaches the error screen.

test('a camera start the browser aborts shows the error and can start again',async({page})=>{
 await page.addInitScript(()=>{window.__cameraRequests=0;navigator.mediaDevices.getUserMedia=()=>{window.__cameraRequests++;return Promise.reject(new DOMException('Timeout starting video source','AbortError'));};});
 await page.goto('./');await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect(body(page)).toHaveAttribute('data-phase','error');
 await expect(page.locator('#message-title')).toHaveText('눈을 연결하지 못했어요');
 await expect(page.locator('#message-copy')).toHaveText('모델 또는 카메라 준비가 끝나지 않았어요. 연결을 확인하고 다시 시도해 주세요.');
 await page.locator('#message-action').click();
 await expect.poll(()=>page.evaluate(()=>window.__cameraRequests)).toBe(2);
 await expect(body(page)).toHaveAttribute('data-phase','error');
});

test('a camera preview the browser aborts releases the camera and shows the error',async({page})=>{
 await page.addInitScript(fakeVisionWorker);
 // Only the camera preview fails: the first click also unlocks the journey audio with play().
 await page.addInitScript(()=>{
  const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){return this.srcObject instanceof MediaStream?Promise.reject(new DOMException('','AbortError')):play.call(this);};
 });
 await page.goto('./');await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect(body(page)).toHaveAttribute('data-phase','error');
 await expect(page.locator('#message-title')).toHaveText('눈을 연결하지 못했어요');
 expect(await trackStopped(page)).toBe('ended');
});

test('leaving while the eye model loads stays quiet',async({page})=>{
 await realTracker(page);await page.goto('./');await page.evaluate(()=>{window.__holdReady=true;});
 await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect.poll(()=>page.evaluate(()=>Boolean(window.__releaseReady))).toBe(true);
 await page.getByRole('button',{name:'체험 종료'}).click();await expect(body(page)).toHaveAttribute('data-phase','idle');
 await page.waitForTimeout(400);
 await expect(body(page)).toHaveAttribute('data-phase','idle');await expect(page.locator('#message')).toBeHidden();
 expect(await trackStopped(page)).toBe('ended');
});

// ---- Problem 3: the last incense dissolving while the tab is hidden ---------------------------------

test('the camera stops at the blink on the last incense, even if the tab is hidden during the dissolve',async({page})=>{
 test.setTimeout(90000);
 // The simulated tracker (support.mjs) on a journey shortened to 00 → 07.
 await simulatedEyes(page);await fastModules(page,{cars:['00','07']});await page.addInitScript(pageHelpers);
 await startAndWalk(page);
 await expect(body(page)).toHaveAttribute('data-carriage','07',{timeout:60000});await expect(body(page)).toHaveAttribute('data-phase','objects',{timeout:20000});
 // The incense aim (objects.spec rooms) projected from 07's observation camera, as gazeAt in support.mjs does.
 const gaze=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),{TRAIN}=await import('./src/config.js');
  const c=new T.PerspectiveCamera(48,innerWidth/innerHeight,.04,180);c.position.set(-6.08,2.19,TRAIN.centerZ);
  c.lookAt(new T.Vector3(-9,2.111,TRAIN.centerZ));c.updateMatrixWorld();
  const p=new T.Vector3(-8.85,1.70,-7.86755).project(c);return{x:(p.x+1)/2,y:(1-p.y)/2};
 });
 await page.evaluate(gaze=>window.__eyes=gaze,gaze);
 await expect(body(page)).toHaveAttribute('data-gaze-target','07-incense');await page.waitForTimeout(250);
 const stops=await page.evaluate(()=>window.__trackerStops);
 // Hide the tab in the same task as the blink is accepted, before any frame can advance the dissolve.
 await page.evaluate(gaze=>{
  new MutationObserver((_,observer)=>{
   if(document.body.dataset.blinkActivated!=='07-incense')return;
   observer.disconnect();window.__hidePage();window.__visibilityChange();
  }).observe(document.body,{attributes:true,attributeFilter:['data-blink-activated']});
  window.__eyes={...gaze,blink:true};
 },gaze);
 await expect(body(page)).toHaveAttribute('data-blink-activated','07-incense');
 await page.waitForTimeout(500);
 expect(await page.evaluate(()=>document.hidden)).toBe(true);
 expect(await page.evaluate(()=>window.__trackerStops)).toBe(stops+1);
 // Hidden frames do not draw, so the dissolve has not finished and the finale has not begun.
 await expect(body(page)).toHaveAttribute('data-phase','objects');
 expect(await page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).find(t=>t.id==='07-incense').gone)).toBe(false);
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();});
 await expect(body(page)).toHaveAttribute('data-phase','finale',{timeout:20000});
});

// ---- Problem 5 (+N1, N2): a page restored from the back/forward cache --------------------------------

async function leaveDuringValidation(page){
 await page.evaluate(()=>{
  new MutationObserver((_,observer)=>{
   if(document.body.dataset.phase!=='validating')return;
   observer.disconnect();window.__leaveForCache();window.__leftIn=document.body.dataset.phase;
  }).observe(document.body,{attributes:true,attributeFilter:['data-phase']});
 });
 await page.getByRole('button',{name:'시선으로 시작'}).click();
 await expect.poll(()=>page.evaluate(()=>window.__leftIn)).toBe('validating');
}

test('a page shown again before pageshow arrives neither throws nor stops its frame loop',async({page})=>{
 test.setTimeout(60000);const errors=collectErrors(page);
 await simulatedEyes(page);await page.addInitScript(pageHelpers);await page.goto('./');
 await leaveDuringValidation(page);
 // visibilitychange can precede pageshow on restore; a frame can run in between.
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();});
 await page.waitForTimeout(400);
 expect(errors).toEqual([]);
 // The loop still runs: leaving and starting again calibrates through to the walk.
 await page.getByRole('button',{name:'체험 종료'}).click();await expect(body(page)).toHaveAttribute('data-phase','idle');
 await page.getByRole('button',{name:'시선으로 시작'}).click();await expect(body(page)).toHaveAttribute('data-phase','walking',{timeout:20000});
 expect(errors).toEqual([]);
});

test('a page restored from the back/forward cache reloads to a fresh start',async({page})=>{
 test.setTimeout(60000);const errors=collectErrors(page);
 await simulatedEyes(page);await page.addInitScript(pageHelpers);await page.goto('./');
 await leaveDuringValidation(page);
 await page.evaluate(()=>{window.__restoredFromCache=true;});
 const loaded=page.waitForEvent('load',{timeout:15000});
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
 await loaded;
 await expect.poll(()=>page.evaluate(()=>window.__restoredFromCache)).toBeUndefined();
 await expect(body(page)).toHaveAttribute('data-phase','idle');await expect(page.locator('#intro')).toBeVisible();
 expect(errors).toEqual([]);
});

test('pageshow before visibilitychange also reloads without errors; a normal pageshow does not reload',async({page})=>{
 test.setTimeout(60000);const errors=collectErrors(page);
 await simulatedEyes(page);await page.addInitScript(pageHelpers);await page.goto('./');
 await page.evaluate(()=>{window.__marker=true;window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:false}));});
 await page.waitForTimeout(300);expect(await page.evaluate(()=>window.__marker)).toBe(true);
 await leaveDuringValidation(page);
 const loaded=page.waitForEvent('load',{timeout:15000});
 await page.evaluate(()=>{window.__showPage();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));window.__visibilityChange();});
 await loaded;
 await expect.poll(()=>page.evaluate(()=>window.__marker)).toBeUndefined();
 await expect(body(page)).toHaveAttribute('data-phase','idle');
 expect(errors).toEqual([]);
});

test('an automatic demo restored from the back/forward cache starts again from its URL',async({page})=>{
 test.setTimeout(60000);const errors=collectErrors(page);
 await fastModules(page);await page.addInitScript(pageHelpers);
 await openVisualDemo(page);await expect(body(page)).toHaveAttribute('data-phase','walking',{timeout:30000});
 await expect.poll(async()=>Number(await page.locator('#world').getAttribute('data-z'))).toBeGreaterThan(.3);
 await page.evaluate(()=>{window.__marker=true;window.__leaveForCache();});
 const loaded=page.waitForEvent('load',{timeout:15000});
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
 await loaded;await expect.poll(()=>page.evaluate(()=>window.__marker)).toBeUndefined();
 // Reloaded from its URL: back on the start screen, which waits for a new 시작 touch (the old gesture is gone).
 await expect(body(page)).toHaveAttribute('data-mode','demo');
 await expect(body(page)).toHaveAttribute('data-journey-stage','platform');
 await expect(body(page)).toHaveAttribute('data-phase','visual-start');
 await expect(page.locator('#tap-start-button')).toBeEnabled({timeout:30000});
 expect(errors).toEqual([]);
});

test('N1: one frame that throws does not stop the frame loop',async({page})=>{
 test.setTimeout(60000);const errors=collectErrors(page);
 await simulatedEyes(page);await startAndWalk(page);
 await expect.poll(async()=>Number(await page.locator('#world').getAttribute('data-z'))).toBeGreaterThan(.3);
 await page.evaluate(async()=>{
  const {GazeParticles}=await import('./src/gaze-particles.js'),render=GazeParticles.prototype.render;
  GazeParticles.prototype.render=function(){GazeParticles.prototype.render=render;throw new Error('one bad frame');};
 });
 await expect.poll(()=>errors.length).toBe(1);
 const z=Number(await page.locator('#world').getAttribute('data-z'));
 await expect.poll(async()=>Number(await page.locator('#world').getAttribute('data-z'))).toBeGreaterThan(z+.3);
 expect(errors).toEqual(['one bad frame']);
});

// ---- N5: the prologue error screen keeps the tracker paused -----------------------------------------

test('N5: returning to a hidden prologue error screen does not resume unused inference',async({page})=>{
 await realTracker(page);await page.route('**/assets/films/planet-womb.mp4',route=>route.abort());await page.goto('./');
 await page.getByRole('button',{name:'시선으로 시작'}).click();await expect(body(page)).toHaveAttribute('data-phase','prologue-error',{timeout:30000});
 const frames=await page.evaluate(()=>window.__frames);await page.waitForTimeout(300);
 expect(await page.evaluate(()=>window.__frames)).toBe(frames);
 await page.evaluate(()=>{window.__hidePage();window.__visibilityChange();});
 await page.evaluate(()=>{window.__showPage();window.__visibilityChange();});
 await page.waitForTimeout(600);
 expect(await page.evaluate(()=>window.__frames)).toBe(frames);
 // Continuing at the platform resumes the tracker.
 await page.getByRole('button',{name:'기차 앞에서 계속'}).click();await expect(body(page)).toHaveAttribute('data-phase','walking');
 await expect.poll(()=>page.evaluate(()=>window.__frames)).toBeGreaterThan(frames);
});

// ---- After the camera stops for the finale (blink accepted while still walking into 07) ------------------

test('a blink on the incense while walking into 07 stops the camera without the pause notice and enters the finale',async({page})=>{
 test.setTimeout(120000);
 // Slow walking leaves time to look at the incense once it is under 6m and blink before arriving.
 await simulatedEyes(page);await fastModules(page,{cars:['00','07'],speed:1.2});
 const inspector=await source('visual-inspector.js');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:replaceOnce(inspector,'constructor(world){','constructor(world){window.__world=world;')}));
 await startAndWalk(page);
 await expect(body(page)).toHaveAttribute('data-carriage','07',{timeout:90000});
 // Look at the incense aim from the live walking camera every 30ms (projection like gazeAt in support.mjs).
 await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),aim=new T.Vector3(-8.85,1.70,-7.86755);
  window.__aimTimer=setInterval(()=>{
   if(document.body.dataset.phase!=='walking'||window.__eyes?.blink)return;
   const c=window.__world.camera;c.updateMatrixWorld();const p=aim.clone().project(c);
   window.__eyes={x:(p.x+1)/2,y:(1-p.y)/2};
  },30);
 });
 await expect(body(page)).toHaveAttribute('data-gaze-target','07-incense',{timeout:20000});
 expect(await body(page).getAttribute('data-phase')).toBe('walking');
 await page.waitForTimeout(250);
 const stops=await page.evaluate(()=>window.__trackerStops);
 await page.evaluate(()=>{
  window.__noticeShown=false;window.__phaseAtBlink=null;window.__zAtBlink=null;
  new MutationObserver(()=>{if(!document.getElementById('pause-notice').hidden)window.__noticeShown=true;})
   .observe(document.getElementById('pause-notice'),{attributes:true,attributeFilter:['hidden']});
  new MutationObserver((_,observer)=>{if(document.body.dataset.blinkActivated==='07-incense'){window.__phaseAtBlink=document.body.dataset.phase;window.__zAtBlink=document.getElementById('world').dataset.z;observer.disconnect();}})
   .observe(document.body,{attributes:true,attributeFilter:['data-blink-activated']});
  window.__eyes={...window.__eyes,blink:true};
 });
 await expect(body(page)).toHaveAttribute('data-blink-activated','07-incense');
 expect(await page.evaluate(()=>window.__phaseAtBlink)).toBe('walking');
 expect(await page.evaluate(()=>window.__trackerStops)).toBe(stops+1);
 // The viewer stops where the blink was accepted: no walking on the last sample's 250ms grace.
 await page.waitForTimeout(400);
 const after=await page.evaluate(()=>({phase:document.body.dataset.phase,z:document.getElementById('world').dataset.z}));
 expect(after.phase).toBe('walking');expect(after.z).toBe(await page.evaluate(()=>window.__zAtBlink));
 await expect(body(page)).toHaveAttribute('data-phase','finale',{timeout:20000});
 expect(await page.evaluate(()=>window.__noticeShown)).toBe(false);
});

// The same walk and blink, with the film failing about 1s into the 2.2s turn towards the film framing, while the
// phase is still `walking` (world.walk() rewrites the camera before every render). The fallback turn starts from
// the pose last drawn, not from the walking camera: the frame after the failure moves no more than the frames
// before it (before the fix: 0.957m back to the walking camera, against about 0.05m).
test('a film failure early in the finale turn, while still walking, continues from the drawn camera',async({page})=>{
 test.setTimeout(120000);
 await simulatedEyes(page);await fastModules(page,{cars:['00','07'],speed:1.2});
 const inspector=await source('visual-inspector.js');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:replaceOnce(inspector,'constructor(world){','constructor(world){window.__world=world;')}));
 await startAndWalk(page);
 await expect(body(page)).toHaveAttribute('data-carriage','07',{timeout:90000});
 await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),aim=new T.Vector3(-8.85,1.70,-7.86755);
  window.__aimTimer=setInterval(()=>{
   if(document.body.dataset.phase!=='walking'||window.__eyes?.blink)return;
   const c=window.__world.camera;c.updateMatrixWorld();const p=aim.clone().project(c);
   window.__eyes={x:(p.x+1)/2,y:(1-p.y)/2};
  },30);
  // Each render while the finale is active: the pose drawn, and whether the film failed in this render.
  const w=window.__world,f=w.finale,c=w.camera,render=w.render;window.__renders=[];
  w.render=function(dt){
   const failNow=!window.__injected&&f.active&&f.elapsed>=1&&document.body.dataset.phase==='walking';
   if(failNow){window.__injected=true;f.video.dispatchEvent(new Event('error'));}
   const result=render.apply(this,arguments);
   if(f.active)window.__renders.push({dt,failNow,failed:f.failed,phase:document.body.dataset.phase,position:c.position.toArray()});
   return result;
  };
 });
 await expect(body(page)).toHaveAttribute('data-gaze-target','07-incense',{timeout:20000});
 await page.waitForTimeout(250);
 await page.evaluate(()=>{window.__eyes={...window.__eyes,blink:true};});
 await expect(body(page)).toHaveAttribute('data-blink-activated','07-incense');
 await expect(body(page)).toHaveAttribute('data-phase','finale',{timeout:20000});
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:30000});
 const renders=await page.evaluate(()=>window.__renders);
 const at=renders.findIndex(r=>r.failNow);expect(at).toBeGreaterThan(2);
 expect(renders[at].phase).toBe('walking');expect(renders[at].failed).toBe(true);
 const move=i=>Math.hypot(...renders[i].position.map((v,k)=>v-renders[i-1].position[k]));
 const preceding=Math.max(...renders.slice(1,at).map((_,i)=>move(i+1))),next=move(at);
 const later=Math.max(...renders.slice(at+1).map((_,i)=>move(at+1+i)));
 console.log(JSON.stringify({at,phase:renders[at].phase,preceding,next,later,frames:renders.length}));
 expect(next).toBeLessThan(Math.max(preceding*1.5,.02));
 // The rest of the turn has no jump either (a 2.2s turn of a few metres; the old jump was 0.96m).
 expect(later).toBeLessThan(.3);
 const final=await page.evaluate(()=>{const w=window.__world;return w.camera.position.distanceTo(w.fallbackView().position);});
 expect(final).toBeLessThan(1e-3);
});

// Reduced motion, and the last still fails while the viewer is still walking into 07 (the 0.35s dissolve): the
// fallback framing is applied at once and kept, although world.walk() rewrites the camera before each render
// until the phase becomes `finale`. Before the fix the camera went back to the walking pose (2.26m away) and stayed.
test('with reduced motion, a last-still failure during the walking dissolve keeps the fallback framing',async({page})=>{
 test.setTimeout(120000);
 await page.emulateMedia({reducedMotion:'reduce'});await page.route('**/assets/films/incense-ending-last.png',route=>route.abort());
 await simulatedEyes(page);await fastModules(page,{cars:['00','07'],speed:1.2});
 const inspector=await source('visual-inspector.js');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:replaceOnce(inspector,'constructor(world){','constructor(world){window.__world=world;')}));
 await startAndWalk(page);
 await expect(body(page)).toHaveAttribute('data-carriage','07',{timeout:90000});
 await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),aim=new T.Vector3(-8.85,1.70,-7.86755);
  window.__aimTimer=setInterval(()=>{
   if(document.body.dataset.phase!=='walking'||window.__eyes?.blink)return;
   const c=window.__world.camera;c.updateMatrixWorld();const p=aim.clone().project(c);
   window.__eyes={x:(p.x+1)/2,y:(1-p.y)/2};
  },30);
  // Each render after the failure: the phase, and how far the drawn camera is from the fallback framing.
  const w=window.__world,f=w.finale,c=w.camera,render=w.render;window.__renders=[];
  w.render=function(){const result=render.apply(this,arguments);if(f.active&&f.failed)window.__renders.push({phase:document.body.dataset.phase,distance:c.position.distanceTo(w.fallbackView().position)});return result;};
 });
 await expect(body(page)).toHaveAttribute('data-gaze-target','07-incense',{timeout:20000});
 await page.waitForTimeout(250);
 await page.evaluate(()=>{window.__eyes={...window.__eyes,blink:true};});
 await expect(body(page)).toHaveAttribute('data-blink-activated','07-incense');
 await expect(body(page)).toHaveAttribute('data-phase','finale',{timeout:20000});
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:30000});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const renders=await page.evaluate(()=>window.__renders);
 console.log(JSON.stringify({renders:renders.length,walking:renders.filter(r=>r.phase==='walking').length,largest:Math.max(...renders.map(r=>r.distance))}));
 expect(renders.filter(r=>r.phase==='walking').length).toBeGreaterThan(0);
 for(const r of renders)expect(r.distance).toBeLessThan(1e-3);
});
