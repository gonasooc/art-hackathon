import {expect} from '@playwright/test';

// Use the established browser-test timings from support.mjs and visual-demo.spec.mjs.
// The real tracker, projection, pick, blink and dissolve paths stay in place.
export async function shortenJourneyTiming(page){
 const timings={
  'visual-demo.js':[['turn:1.2,dwell:1.1,blink:.16,after:.65','turn:.25,dwell:.3,blink:.16,after:.15']],
  'config.js':[['speed: 2.7','speed: 9'],['alignmentSeconds: 1.5','alignmentSeconds: 0.15']],
 };
 for(const [file,substitutions] of Object.entries(timings)){
  await page.route('**/src/'+file,async route=>{
   const response=await route.fetch();let body=await response.text();
   for(const [from,to] of substitutions){expect(body.split(from).length,file).toBe(2);body=body.replace(from,to);}
   await route.fulfill({response,body});
  });
 }
}

// A console signal is one-way: unlike an exposed function, the driver does not
// evaluate a callback in the page after receiving it and set userActivation.
export function waitForMobileSignal(page,name){
 const prefix='[mobile-test:'+name+'] ';
 return page.waitForEvent('console',{predicate:m=>m.type()==='debug'&&m.text().startsWith(prefix),timeout:150000})
  .then(m=>JSON.parse(m.text().slice(prefix.length)));
}

// Install before navigation. Observing from the page avoids granting activation through
// a driver evaluation while the QR page is still waiting for its first real tap.
export async function watchVisualEntry(page){
 const ready=waitForMobileSignal(page,'entry').then(state=>{
  expect(state.phase,'QR must stay on its start screen until the first tap').toBe('visual-start');
  expect(state.point,'visible and enabled #tap-start-button').not.toBeNull();
  return state;
 });
 await page.addInitScript(()=>{
  if(new URLSearchParams(location.search).get('mode')!=='visual')return;
  const clips=[];
  const Original=window.Audio;
  window.Audio=function(...args){const clip=new Original(...args);clips.push(clip);return clip;};
  const play=HTMLMediaElement.prototype.play;let muted=0,audible=0;
  HTMLMediaElement.prototype.play=function(...args){
   if(this instanceof HTMLAudioElement){if(this.muted)muted++;else audible++;}
   return play.apply(this,args);
  };
  let enabledSince=null;
  const check=()=>{
   const phase=document.body?.dataset.phase;
   const panel=document.getElementById('tap-start'),button=document.getElementById('tap-start-button');
   const rect=button?.getBoundingClientRect();
   const shown=phase==='visual-start'&&panel&&!panel.hidden&&rect?.width&&rect.height&&!button.disabled;
   if(shown&&document.readyState==='complete')enabledSince??=performance.now();else enabledSince=null;
   // Observe half a second of a ready, untouched gate. Report an automatic start immediately as a failure.
   if(phase==='prologue'||(enabledSince!==null&&performance.now()-enabledSince>=500)){
    console.debug('[mobile-test:entry] '+JSON.stringify({phase,point:shown?[rect.x+rect.width/2,rect.y+rect.height/2]:null,
     activated:navigator.userActivation.hasBeenActive,muted,audible,clips:clips.map(a=>a.src.split('/').at(-1)).sort(),
     z:Number(document.getElementById('world').dataset.z||0),filmPaused:document.getElementById('prologue-video').paused,
     stage:document.getElementById('prologue-layer').dataset.stage}));
    return;
   }
   requestAnimationFrame(check);
  };requestAnimationFrame(check);
 });
 return {ready};
}
