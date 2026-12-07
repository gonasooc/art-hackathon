import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';

function replaceOnce(source, pattern, replacement) {
  let matches = 0;
  const result = source.replaceAll(pattern, () => { matches++; return replacement; });
  expect(matches, `simulatedEyes expected one source match for ${pattern}`).toBe(1);
  return result;
}

// The auto demo opened by URL (the exhibition QR) waits on its start screen: the 시작 touch starts it, and with it the
// sounds. Waits for the button to turn on (train textures and the film's opening loaded) and presses it.
export async function openVisualDemo(page, url = './?mode=visual') {
  await page.goto(url);
  const start = page.locator('#tap-start-button');
  await expect(start).toBeEnabled({timeout: 60000});
  await start.click();
}

export async function simulatedEyes(page,{wrongValidation=false,speed=9,validationOutlier='none',fullPrologue=false}={}) {
  if (!fullPrologue) await page.route('**/src/prologue.js', async route => {
    const source = await readFile(new URL('../../src/prologue.js', import.meta.url), 'utf8');
    const body = replaceOnce(source, 'handoffAt:10.4,blendSeconds:3.2,stillSeconds:1.8', 'handoffAt:.15,blendSeconds:.15,stillSeconds:.1');
    await route.fulfill({contentType:'text/javascript', body});
  });
  // Only the tracker boundary and timing are replaced. Visual inspection is a separate
  // explicit mode; it never supplies gaze samples or bypasses validation in the eye experience.
  await page.route('**/src/config.js',async route=>{
    let body = await readFile(new URL('../../src/config.js', import.meta.url), 'utf8');
    for (const [pattern, replacement] of [
      [/\bspeed: [\d.]+/g, `speed: ${speed}`],
      ['settleMs: 900, captureMs: 1000, minSamples: 12', 'settleMs: 50, captureMs: 120, minSamples: 4'],
      ['firstSettleMs: 1800', 'firstSettleMs: 80'],
      ['alignmentSeconds: 1.5', 'alignmentSeconds: 0.15'],
    ]) body = replaceOnce(body, pattern, replacement);
    await route.fulfill({contentType:'text/javascript', body});
  });
  // The only sample producer. Like the real tracker (src/tracker.js) it stamps each sample with its capture
  // time, at least 50ms after the previous one and never earlier. A blink requested with __eyes.blink is a
  // burst from this producer: open, closed, open at capture times 60ms apart, all fresh (<180ms) on arrival.
  // The real tracker takes its capture time on the main thread (requestAnimationFrame), so where consecutive
  // animation frames are more than 600ms apart (the blink window) the real product cannot accept a blink.
  // In 05 under SwiftShader a frame that draws the scene takes about 650ms (forced render with readPixels);
  // frames that skip drawing (nothing changed) are not that slow, so this is not the sample interval itself. The burst still runs the real freshness check, gaze model, pick and
  // BlinkInteraction, but it does not show that input latency on a slow renderer is acceptable; the 600ms
  // window itself is covered by tests/blink-interaction.test.mjs.
  await page.route('**/src/tracker.js',route=>route.fulfill({contentType:'text/javascript',body:`
    export class EyeTracker {
      constructor(callback){this.callback=callback;}
      async start(){this.stop();this.paused=false;let frame=0,last=-Infinity;
        this.timer=setInterval(()=>{
          if(this.paused||window.__eyes?.noUpdates)return;
          const now=performance.now(),blink=window.__eyes?.blink;
          if(now-last<(blink?170:50))return;
          const phase=document.body.dataset.phase,target=document.getElementById('target');
          let x=.5,y=.5;
          if(phase==='calibrating'||phase==='validating') {x=Number(target.dataset.x);y=Number(target.dataset.y);}
          else {x=window.__eyes?.x??.5;y=window.__eyes?.y??.5;}
          if(phase==='validating'&&${wrongValidation}){x=.5;y=.5;}
          if(phase==='validating'&&target.dataset.index==='0'&&(${validationOutlier==='always'}||(${validationOutlier==='once'}&&document.body.dataset.validationAttempt==='1'))){y+=.25;}
          const invalid=window.__eyes?.invalid;
          const noise=Math.sin(frame++)*.0001;
          const sample=time=>({valid:!invalid,reason:invalid||'',features:[(x-.5)*.18+noise,(y-.5)*.08+noise],pose:[.5,.5,.3,0,0],time});
          last=now;
          if(blink&&!invalid){
            this.callback(sample(now-120));
            this.callback({valid:false,reason:'blink',blinkClosed:true,time:now-60});
            this.callback(sample(now));
            window.__eyes={x,y};window.__simulatedBlinks=(window.__simulatedBlinks||0)+1;return;
          }
          this.callback(sample(now));
        },10);
      }
      setPaused(value){this.paused=value;}
      stop(){clearInterval(this.timer);window.__trackerStops=(window.__trackerStops||0)+1;}
    }
  `}));
}

export async function startAndWalk(page,direction=.5) {
  await page.goto('./');
  await page.evaluate(x=>{window.__eyes={x};},direction);
  await page.getByRole('button',{name:'시선으로 시작'}).click();
  await page.waitForSelector('body[data-phase="walking"]');
}

export async function gazeAt(page,position,id){
 // Project from the camera align() uses for this carriage (07 has its own lower viewpoint).
 const gaze=await page.evaluate(async ([position,car])=>{
  const T=await import('./vendor/three/three.module.js');const {TRAIN,WORLD}=await import('./src/config.js');
  const c=new T.PerspectiveCamera(48,innerWidth/innerHeight,.04,180);
  if(car==='07')c.position.set(-6.08,2.19,TRAIN.centerZ);else c.position.set(TRAIN.interiorStartX-TRAIN.interiorLength,WORLD.eyeHeight+TRAIN.floorY,TRAIN.centerZ);
  c.lookAt(new T.Vector3(-9,car==='07'?2.111:2,TRAIN.centerZ));c.updateMatrixWorld();
  const p=new T.Vector3(...position).project(c);return{x:(p.x+1)/2,y:(1-p.y)/2};
 },[position,id.slice(0,2)]);
 await page.evaluate(gaze=>window.__eyes=gaze,gaze);await page.waitForTimeout(900);
 await expect(page.locator('body')).toHaveAttribute('data-gaze-target',id);
 // Hold the target for 250ms more so the blink's closure starts well after the gaze settled on it (the real
 // detector arms only after 180ms on one target), then ask the simulated tracker for one blink.
 await page.waitForTimeout(250);
 await page.evaluate(gaze=>window.__eyes={...gaze,blink:true},gaze);
 await expect(page.locator('body')).toHaveAttribute('data-blink-activated',id);
 // Frames advance a dissolve by at most .08s, so at about 650ms a frame (05, SwiftShader) 1.3s takes roughly 11-15s.
 await expect.poll(()=>page.locator('#world').evaluate((c,id)=>JSON.parse(c.dataset.objectState).find(t=>t.id===id)?.gone,id),{timeout:30000}).toBe(true);
}

// The carriage loads the app waits for, observed from outside through the visual-inspector route (as the
// specs that expose window.__world do). window.__carLoads counts world.ensureCar() promises that have
// settled; it is incremented in a later task, so the app code awaiting the same promise has already run.
export async function observeCarLoads(page){
  const from='constructor(world){';
  const source=await readFile(new URL('../../src/visual-inspector.js', import.meta.url), 'utf8');
  const body=replaceOnce(source,from,`${from}window.__world=world;window.__carLoads=0;const ensureCar=world.ensureCar.bind(world);
    world.ensureCar=(...args)=>{const load=ensureCar(...args),done=()=>setTimeout(()=>window.__carLoads++);load.then(done,done);return load;};`);
  await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body}));
}
// After the observed loads have settled: let two frames run, so the frame loop has acted on their result too.
export async function afterCarLoads(page,count=1){
  await expect.poll(()=>page.evaluate(()=>window.__carLoads),{timeout:60000}).toBeGreaterThanOrEqual(count);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
