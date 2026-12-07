import {test,expect} from '@playwright/test';

test('horn precedes boarding and fades in 00; playground switches audio when each dissolution starts',async({page})=>{
 test.setTimeout(90000);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.addInitScript(()=>{
  const OriginalAudio=window.Audio;window.__sounds={};window.__hornHistory=[];window.__playgroundStarts=[];
  window.Audio=function(...args){
   const audio=new OriginalAudio(...args),record=()=>{if(audio.src.includes('/assets/audio/'))window.__sounds[audio.src.split('/').at(-1)]=audio;};
   record();audio.addEventListener('loadstart',record);
   const play=audio.play.bind(audio);audio.play=()=>{
    const file=audio.src.split('/').at(-1);
    if(!audio.muted&&file.startsWith('playground')){const state=JSON.parse(document.querySelector('#world').dataset.objectState||'[]');window.__playgroundStarts.push({file,targets:state.filter(t=>t.id.startsWith('03-'))});}
    return play();
   };return audio;
  };
  const sample=()=>{const a=window.__sounds['train-horn.mp3'],world=document.querySelector('#world');if(a&&world&&window.__hornHistory.length<3000)window.__hornHistory.push({phase:document.body.dataset.phase,stage:document.body.dataset.journeyStage,car:document.body.dataset.carriage,z:Number(world.dataset.z),time:a.currentTime,volume:a.volume,paused:a.paused,muted:a.muted});requestAnimationFrame(sample);};requestAnimationFrame(sample);
 });
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','01',{timeout:35000});
 const history=await page.evaluate(()=>window.__hornHistory);
 expect(history.some(s=>s.stage==='platform'&&s.phase==='walking'&&!s.paused&&!s.muted&&s.z===0&&s.time>.2)).toBe(true);
 expect(history.some(s=>s.car==='00'&&s.volume>0&&s.volume<.95&&!s.paused)).toBe(true);
 expect(history.some(s=>s.car==='00'&&s.z>=9.72&&s.volume===0&&s.paused)).toBe(true);
 await page.locator('#demo-next').click();await page.locator('#demo-next').click();await page.locator('#demo-pause').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','03');
 expect(await page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(true);
 await page.locator('#demo-pause').click();
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).some(t=>t.id.startsWith('03-')&&t.gone)),{timeout:25000}).toBe(true);
 await expect.poll(()=>page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(false);
 await page.locator('#demo-pause').click();await expect.poll(()=>page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(true);
 await page.locator('#demo-pause').click();await expect.poll(()=>page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(false);
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('03-')&&t.gone).length),{timeout:15000}).toBe(2);
 await expect.poll(()=>page.evaluate(()=>window.__sounds['playground-second.mp3'].paused)).toBe(false);
 await expect.poll(()=>page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(true);
 await page.locator('#demo-pause').click();await expect.poll(()=>page.evaluate(()=>window.__sounds['playground-second.mp3'].paused)).toBe(true);
 await page.locator('#demo-pause').click();await expect.poll(()=>page.evaluate(()=>window.__sounds['playground-second.mp3'].paused)).toBe(false);
 const starts=await page.evaluate(()=>window.__playgroundStarts);
 const first=starts.find(s=>s.file==='playground.mp3');
 expect(first.targets.some(t=>t.progress!==null&&!t.gone)).toBe(true);
 expect(first.targets.filter(t=>t.gone).length).toBe(0);
 const second=starts.find(s=>s.file==='playground-second.mp3');
 expect(second.targets.some(t=>t.progress!==null&&!t.gone)).toBe(true);
 expect(second.targets.filter(t=>t.gone).length).toBe(1);
 await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-carriage','04');
 await expect.poll(()=>page.evaluate(()=>window.__sounds['playground-second.mp3'].paused)).toBe(true);
 await expect.poll(()=>page.evaluate(()=>window.__sounds['playground.mp3'].paused)).toBe(true);
});

test('paused navigation preloads the destination and a failed deferred sound retries once on use',async({page})=>{
 test.setTimeout(100000);
 await page.emulateMedia({reducedMotion:'reduce'});
 let failed=false;
 await page.route('**/assets/audio/incense.mp3',route=>{
  if(failed)return route.continue();
  failed=true;return route.fulfill({status:503,body:''});
 });
 await page.addInitScript(()=>{
  const Original=window.Audio;
  window.sounds=[];
  window.Audio=function(...args){
   const clip=new Original(...args),load=clip.load.bind(clip);
   clip.reloads=0;clip.load=()=>{clip.reloads++;load();};
   window.sounds.push(clip);return clip;
  };
 });
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:45000});
 await page.locator('#demo-pause').click();
 for(const id of ['01','02','03','04','05','06','07']){
  await page.locator('#demo-next').click();
  await expect(page.locator('body')).toHaveAttribute('data-carriage',id);
 }
 const sound=()=>page.evaluate(()=>{
  const clip=window.sounds.find(a=>a.src.endsWith('/incense.mp3'));
  return clip&&{paused:clip.paused,error:clip.error?.code||0,reloads:clip.reloads,time:clip.currentTime};
 });
 await expect.poll(async()=>(await sound())?.error).toBeGreaterThan(0);
 expect(await sound()).toMatchObject({paused:true,reloads:0,time:0});
 await page.locator('#demo-pause').click();
 await expect.poll(async()=>(await sound())?.time).toBeGreaterThan(.05);
 expect(await sound()).toMatchObject({paused:false,error:0,reloads:1});
});
