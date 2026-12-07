import {test,expect} from '@playwright/test';
import {shortenJourneyTiming,watchVisualEntry,waitForMobileSignal} from './mobile-demo-support.mjs';
import {AUDIO_FILES} from '../../src/journey-audio.js';

// Unique deployed files, including both films. Range retries and HTTP headers are measured separately.
// The gated release measured 21.41 MB; allow approximately 5% for normal growth.
const uniqueByteBudget=22_500_000;
// Trace snapshots can set Chromium's userActivation during navigation, before a real touch.
test.use({
 trace:'off',
 viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,
 userAgent:'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36',
});

test('mobile QR completes all carriages within budget and unlocks only current audio',async({page,baseURL})=>{
 test.setTimeout(480000);
 const files=new Set(),sizes=new Map(),outside=[],workers=[],errors=[];
 const relative=url=>url.slice(baseURL.length).split('?')[0]||'index.html';
 page.on('request',request=>{
  const url=request.url();
  if(url.startsWith(baseURL))files.add(relative(url));
  else if(/^https?:/.test(url))outside.push(url);
 });
 page.on('response',response=>{
  if(!response.ok()||!response.url().startsWith(baseURL))return;
  const headers=response.headers();
  // A 206 contains only one range; the denominator is the full deployed file.
  const range=headers['content-range'];
  const bytes=Number(range?range.split('/').at(-1):headers['content-length']);
  if(Number.isSafeInteger(bytes)&&bytes>0)sizes.set(relative(response.url()),bytes);
 });
 page.on('worker',worker=>workers.push(worker.url()));
 page.on('pageerror',error=>errors.push(error.message));
 // Observe readiness from the page. Playwright evaluate calls before the first tap
 // can grant transient user activation and hide a mobile autoplay regression.
 const entry=await watchVisualEntry(page);
 await shortenJourneyTiming(page);
 await page.addInitScript(()=>{
  const trace=window.mobileTrace={cars:[],tapped:false,introSound:false,roomSound:false,earlyAudible:0};
  const sounds=[];
  const Original=window.Audio;
  window.Audio=function(...args){const clip=new Original(...args);sounds.push(clip);return clip;};
  const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(...args){
   if(this instanceof HTMLAudioElement&&!this.muted&&!trace.tapped)trace.earlyAudible++;
   return play.apply(this,args);
  };
  document.addEventListener('pointerdown',()=>{trace.tapped=true;},{capture:true,once:true});
  const observe=()=>{
   const {phase,carriage}=document.body?.dataset||{};
   if(carriage&&trace.cars.at(-1)!==carriage)trace.cars.push(carriage);
   if(trace.tapped)for(const a of sounds)if(!a.paused&&!a.muted&&a.volume>0&&a.currentTime>.01){
    if(phase==='prologue'&&a.src.endsWith('/prologue.mp3'))trace.introSound=true;
    if(carriage==='01'&&a.src.endsWith('/hospital.mp3'))trace.roomSound=true;
   }
   requestAnimationFrame(observe);
  };requestAnimationFrame(observe);
 });
 await page.goto('./?mode=visual');
 const start=await entry.ready;
 expect(start).toMatchObject({activated:false,muted:0,audible:0,clips:['prologue.mp3','train-horn.mp3'],z:0,filmPaused:true,stage:'idle'});
 const audioRequests=()=>[...files].filter(f=>f.startsWith('assets/audio/')).sort();
 expect(audioRequests()).toEqual(['assets/audio/prologue.mp3','assets/audio/train-horn.mp3']);
 await page.touchscreen.tap(...start.point);
 await expect.poll(()=>page.evaluate(()=>window.mobileTrace.introSound),{timeout:25000}).toBe(true);
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','held',{timeout:330000});
 const trace=await page.evaluate(()=>window.mobileTrace);
 expect(trace.cars).toEqual(['00','01','02','03','04','05','06','07']);
 expect(trace).toMatchObject({tapped:true,earlyAudible:0,introSound:true,roomSound:true});expect(outside).toEqual([]);expect(workers).toEqual([]);expect(errors).toEqual([]);
 expect([...files].filter(file=>file.includes('face_landmarker')||file.includes('vision-worker')||file.startsWith('vendor/vision/'))).toEqual([]);
 for(const name of ['assets/films/planet-womb.mp4','assets/films/incense-ending.mp4','assets/models/forest.glb'])expect(files.has(name),name).toBe(true);
 expect([...files].filter(file=>file.startsWith('assets/audio/')).sort()).toEqual(Object.values(AUDIO_FILES).map(file=>'assets/audio/'+file).sort());
 expect([...sizes.keys()].sort()).toEqual([...files].sort());
 const bytes=[...sizes.values()].reduce((a,b)=>a+b,0);
 console.log(`[mobile-demo] ${files.size} unique files, ${bytes} bytes`);
 expect(bytes).toBeLessThanOrEqual(uniqueByteBudget);
});

// The gated QR entry unlocks sound immediately. Exercise the input-free exception
// separately with real media elements so that a previously requested door cannot replay.
test('a late first touch unlocks the active room without reviving an expired door',async({page})=>{
 const ready=waitForMobileSignal(page,'policy');
 await page.route('**/audio-policy-check',route=>route.fulfill({contentType:'text/html',body:`
  <meta name="viewport" content="width=device-width,initial-scale=1"><button>시작</button>
  <script type="module">
   import {JourneyAudio} from './src/journey-audio.js';
   const sound=new JourneyAudio(document.createElement('video'));
   const attempts=[];let touched=false;
   document.addEventListener('pointerdown',()=>{touched=true;},true);
   const play=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){
    if(!this.muted)attempts.push({file:this.src,touched});
    return play.call(this);
   };
   sound.prepare();sound.play('door');
   setInterval(()=>sound.update({phase:'objects',carId:'01',paused:false,dt:.016}),16);
   window.audioPolicyState=()=>({attempts,hospital:sound.clips.hospital.currentTime,door:sound.clips.door.currentTime});
   setTimeout(()=>console.debug('[mobile-test:policy] '+JSON.stringify({active:navigator.userActivation.hasBeenActive,attempts:attempts.length})),800);
  </script>`}));
 await page.goto('./audio-policy-check');expect(await ready).toEqual({active:false,attempts:0});
 await page.touchscreen.tap(18,18);
 await expect.poll(()=>page.evaluate(()=>window.audioPolicyState().hospital)).toBeGreaterThan(.05);
 const state=await page.evaluate(()=>window.audioPolicyState());
 expect(state.door).toBe(0);
 expect(state.attempts.filter(a=>a.file.endsWith('/carriage-door.mp3'))).toEqual([]);
});
