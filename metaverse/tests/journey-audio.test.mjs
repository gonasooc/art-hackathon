import test from 'node:test';
import assert from 'node:assert/strict';
import { JourneyAudio,FOOTSTEP_VOLUME,AUDIO_FILES } from '../src/journey-audio.js';

test('room loops stop at the next room; finale continues incense without restarting; pause and restart are respected',async()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 globalThis.Audio=class {
  addEventListener(){}
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.plays=0;}
  play(){this.paused=false;this.plays++;return Promise.resolve();}
  pause(){this.paused=true;}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  const audio=new JourneyAudio({hidden:true});audio.prepare({gesture:true});await Promise.resolve();
  assert.match(audio.clips.hospital.src,/\/hospital\.mp3$/);
  assert.ok(!audio.clips.deathHospital.src?.endsWith('/death-hospital.mp3'));
  assert.notEqual(audio.clips.hospital,audio.clips.deathHospital);
  const update=(carId,extra={})=>audio.update({phase:'walking',paused:false,carId,...extra});
  for(const [id,key] of [['01','hospital'],['02','home'],['03','playground'],['04','cafe'],['05','forest'],['06','deathHospital'],['07','incense']]){
   const previous=audio.ambience;update(id,{playgroundStartedCount:id==='03'?1:0});
   if(previous)assert.equal(previous.paused,true);
   assert.equal(audio.ambience,audio.clips[key]);assert.equal(audio.ambience.loop,true);
   const plays=audio.ambience.plays;update(id,{playgroundStartedCount:id==='03'?1:0});assert.equal(audio.ambience.plays,plays);
  }
  update('06');assert.match(audio.clips.deathHospital.src,/\/death-hospital\.mp3$/);update('06',{paused:true});assert.equal(audio.clips.deathHospital.paused,true);
  update('06');assert.equal(audio.clips.deathHospital.paused,false);
  update('07');assert.equal(audio.clips.deathHospital.paused,true);
  update('07',{paused:true});assert.equal(audio.clips.incense.paused,true);
  update('07');assert.equal(audio.clips.incense.paused,false);
  audio.clips.incense.currentTime=2.5;
  const plays=audio.clips.incense.plays;
  update('07',{phase:'finale'});update('07',{phase:'finale'});
  assert.equal(audio.ambience,audio.clips.incense);assert.equal(audio.clips.incense.plays,plays);
  assert.equal(audio.clips.incense.currentTime,2.5);assert.equal(audio.clips.incense.loop,true);
  assert.deepEqual(Object.entries(audio.clips).filter(([,clip])=>!clip.paused).map(([key])=>key),['incense']);
  update('07',{phase:'finale',paused:true});assert.equal(audio.clips.incense.paused,true);
  update('07',{phase:'finale'});assert.equal(audio.clips.incense.paused,false);assert.equal(audio.clips.incense.currentTime,2.5);
  update('03');assert.equal(audio.ambience,null);assert.equal(audio.clips.playground.paused,true);
  update('03',{playgroundStartedCount:1});assert.equal(audio.ambience,audio.clips.playground);
  const playgroundPlays=audio.clips.playground.plays;audio.clips.playground.currentTime=1.2;
  update('03',{playgroundStartedCount:1});assert.equal(audio.clips.playground.plays,playgroundPlays);assert.equal(audio.clips.playground.currentTime,1.2);
  update('03',{playgroundStartedCount:2});assert.equal(audio.ambience,audio.clips.playgroundSecond);assert.equal(audio.clips.playground.paused,true);
  assert.equal(audio.clips.playgroundSecond.loop,true);assert.match(audio.clips.playgroundSecond.src,/playground-second\.mp3$/);
  const secondPlays=audio.clips.playgroundSecond.plays;audio.clips.playgroundSecond.currentTime=1;
  update('03',{playgroundStartedCount:2});assert.equal(audio.clips.playgroundSecond.plays,secondPlays);assert.equal(audio.clips.playgroundSecond.currentTime,1);
  update('03',{playgroundStartedCount:2,paused:true});assert.equal(audio.clips.playgroundSecond.paused,true);
  update('03',{playgroundStartedCount:2});assert.equal(audio.clips.playgroundSecond.paused,false);assert.equal(audio.clips.playgroundSecond.currentTime,1);
  update('04');assert.equal(audio.clips.playground.paused,true);assert.equal(audio.clips.playgroundSecond.paused,true);
  update('03');assert.equal(audio.ambience,null);assert.equal(audio.clips.playgroundSecond.paused,true);
  const horn=audio.clips.horn;
  update(null,{phase:'prologue',journeyStage:'platform',travelDistance:0});assert.equal(horn.paused,true);
  update(null,{journeyStage:'platform',travelDistance:0});assert.equal(horn.paused,false);assert.equal(horn.volume,1);assert.equal(audio.awaitingHornLead,true);
  const lead=audio.hornLeadElapsed;update(null,{paused:true,journeyStage:'platform',dt:.08});assert.equal(audio.hornLeadElapsed,lead);
  for(let i=0;i<11;i++)update(null,{journeyStage:'platform',dt:.08});assert.equal(audio.awaitingHornLead,false);
  const hornPlays=horn.plays;update(null,{phase:'boarding',journeyStage:'boarding'});assert.equal(horn.plays,hornPlays);
  update('00',{journeyStage:'carriage',travelDistance:7.5});assert.ok(horn.volume>0&&horn.volume<1);
  const faded=horn.volume;update('00',{paused:true,journeyStage:'carriage',travelDistance:8});assert.equal(horn.volume,faded);assert.equal(horn.paused,true);
  update('00',{journeyStage:'carriage',travelDistance:9.8});assert.equal(horn.volume,0);assert.equal(horn.paused,true);
  update('00',{journeyStage:'carriage',travelDistance:10});assert.equal(horn.plays,hornPlays);
  const feet=audio.clips.footsteps;
  assert.equal(feet.loop,true);assert.equal(feet.paused,true);
  update('07',{phase:'visual',paused:true,footstepsPaused:false,moving:true,dt:.05});
  assert.equal(feet.paused,false);assert.ok(feet.volume>0&&feet.volume<FOOTSTEP_VOLUME);
  update('07',{phase:'visual',paused:true,footstepsPaused:false,moving:true,dt:.05});
  assert.equal(feet.volume,FOOTSTEP_VOLUME);
  update('07',{phase:'visual',paused:true,footstepsPaused:false,moving:false,dt:.04});
  assert.ok(feet.volume>0&&feet.volume<FOOTSTEP_VOLUME);
  update('07',{phase:'visual',paused:true,footstepsPaused:false,moving:false,dt:.08});
  assert.equal(feet.paused,true);assert.equal(feet.volume,0);
  update('07',{moving:true,dt:.08});assert.equal(feet.paused,false);
  update('07',{paused:true,moving:true});assert.equal(feet.paused,true);assert.equal(feet.volume,0);
  audio.stop();assert.equal(audio.pending.size,0);assert.equal(audio.room,null);
  update('01');assert.equal(audio.clips.hospital.currentTime,0);assert.equal(audio.clips.hospital.paused,false);
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});

test('only the horn exists before an entry; stop and frame updates do not create clips; prepare adds the other eleven once and reuses the horn',()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 const created=[],listeners={};
 globalThis.Audio=class {
  addEventListener(){}
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.muted=false;created.push(this);}
  play(){this.paused=false;return Promise.resolve();}
  pause(){this.paused=true;}
 };
 globalThis.document={addEventListener(type,fn){listeners[type]=fn;},removeEventListener(type){delete listeners[type];}};
 try{
  const audio=new JourneyAudio({hidden:true});
  audio.stop();
  for(const phase of ['prologue','walking','visual'])audio.update({phase,paused:false,carId:'01',moving:true,footstepsPaused:false,journeyStage:'platform',dt:.05});
  audio.play('door');assert.equal(audio.awaitingHornLead,true);
  listeners.pointerdown();
  // The horn alone is prepared with the page (preload, as before), so a slow response does not fall behind the walk.
  assert.equal(created.length,1);assert.match(created[0].src,/\/train-horn\.mp3$/);assert.equal(created[0].preload,'auto');assert.equal(audio.clips,null);
  assert.equal(created[0].paused,true);assert.equal(created[0].muted,false);
  // An input before any clip exists keeps the listener for the entry.
  assert.equal(typeof listeners.pointerdown,'function');
  const horn=created[0];
  audio.prepare();audio.prepare();
  assert.equal(created.length,12);assert.equal(audio.clips.horn,horn);
  const early=['prologue','horn','door','footsteps','hospital'].map(key=>AUDIO_FILES[key]).sort();
  assert.deepEqual(created.filter(clip=>clip.src).map(clip=>clip.src.split('/').at(-1)).sort(),early);
  assert.ok(created.every(clip=>clip.preload===(clip.src?'auto':'none')));
  for(let i=0;i<8;i++)audio.update({phase:'walking',paused:false,carId:String(i).padStart(2,'0')});
  assert.deepEqual(created.map(clip=>clip.src.split('/').at(-1)).sort(),Object.values(AUDIO_FILES).sort());
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});

test('a late unlock does not stop or rewind a clip that started for real meanwhile',async()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 const listeners={};let settle=[];
 globalThis.Audio=class {
  addEventListener(){}
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.muted=false;}
  play(){this.paused=false;return new Promise(resolve=>settle.push(resolve));}
  pause(){this.paused=true;}
 };
 globalThis.document={addEventListener(type,fn){listeners[type]=fn;},removeEventListener(type){delete listeners[type];}};
 try{
  const audio=new JourneyAudio({hidden:true});
  // Opened by URL: clips exist, the next real input unlocks them.
  audio.prepare({gesture:false});assert.equal(audio.unlocked,false);
  listeners.keydown();assert.equal(audio.unlocked,true);assert.equal(listeners.keydown,undefined);
  // The prologue stops walking, but must not abort the first gesture's still-muted play.
  audio.update({phase:'prologue',paused:false,footstepsPaused:true,dt:.016});
  assert.equal(audio.clips.footsteps.muted,true);assert.equal(audio.clips.footsteps.paused,false);
  // Before the muted unlock plays resolve, the room loop and the footsteps start for real.
  audio.update({phase:'walking',paused:false,carId:'01',moving:true,footstepsPaused:false,dt:.05});
  audio.clips.hospital.currentTime=1.5;audio.clips.footsteps.currentTime=.4;
  for(const resolve of settle)resolve();settle=[];await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(audio.clips.hospital.paused,false);assert.equal(audio.clips.hospital.currentTime,1.5);assert.equal(audio.clips.hospital.muted,false);
  assert.equal(audio.clips.footsteps.paused,false);assert.equal(audio.clips.footsteps.currentTime,.4);
  // Clips nobody asked for are paused and rewound as before.
  assert.equal(audio.clips.forest.paused,true);assert.equal(audio.clips.forest.currentTime,0);assert.equal(audio.clips.forest.muted,false);
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});

test('a horn that failed to load before the entry is loaded once more on entry, never again after that',()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 const created=[];
 globalThis.Audio=class {
  addEventListener(){}
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.muted=false;this.error=null;this.loads=0;created.push(this);}
  load(){this.loads++;}
  play(){this.paused=false;return Promise.resolve();}
  pause(){this.paused=true;}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  // A horn that loaded is not reloaded.
  const fine=new JourneyAudio({hidden:true});fine.prepare({gesture:true});
  assert.equal(fine.clips.horn.loads,0);
  // A horn whose first-screen request failed (MediaError 4): one load() on entry, before the unlock.
  const audio=new JourneyAudio({hidden:true}),horn=audio.horn;horn.error={code:4};
  audio.prepare({gesture:true});assert.equal(horn.loads,1);assert.equal(audio.clips.horn,horn);
  // Still failing: the later entries leave it (no retry loop).
  audio.stop();audio.prepare({gesture:true});audio.prepare();assert.equal(horn.loads,1);
  // The other clips are never reloaded.
  assert.ok(Object.entries(audio.clips).every(([key,clip])=>key==='horn'||clip.loads===0));
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});


test('first input drops an overdue door, starts current ambience, and preserves a door paused after playing',async t=>{
 let now=0;t.mock.method(performance,'now',()=>now);
 const savedAudio=globalThis.Audio,savedDocument=globalThis.document;
 const listeners={};
 globalThis.document={addEventListener(k,f){listeners[k]=f;},removeEventListener(k){delete listeners[k];}};
 globalThis.Audio=class extends EventTarget{
  constructor(src=''){super();this.src=src;this.muted=false;this.paused=true;this.currentTime=0;this.audible=0;}
  play(){this.paused=false;if(!this.muted)this.audible++;return Promise.resolve();}
  pause(){this.paused=true;}
 };
 try{
  const journey=new JourneyAudio({hidden:true});journey.prepare();
  const update=(paused=false)=>journey.update({phase:'walking',paused,carId:'01',dt:.016});
  journey.play('door');for(let i=0;i<20;i++)update();
  const {door,hospital}=journey.clips;assert.equal(door.audible,0);assert.equal(hospital.audible,0);
  now=501;listeners.pointerdown({type:'pointerdown',pointerType:'touch'});
  assert.equal(journey.unlocked,false);listeners.pointerup({type:'pointerup',pointerType:'touch'});await Promise.resolve();
  assert.equal(door.audible,0);assert.equal(door.paused,true);assert.equal(hospital.audible,1);
  journey.play('door');now+=150;door.dispatchEvent(new Event('playing'));door.currentTime=.15;
  update(true);now+=2000;update();
  assert.equal(door.paused,false);assert.equal(door.currentTime,.15);assert.equal(door.audible,2);
  // Permission is granted: a slow buffer/decoder still gets to start after 500 ms.
  journey.play('door');now+=750;update();
  assert.equal(journey.pending.has(door),true);door.dispatchEvent(new Event('playing'));
  // A policy denial on an already unlocked document does expire an unstarted door.
  door.pause();door.play=()=>Promise.reject(new DOMException('blocked','NotAllowedError'));
  journey.play('door');await Promise.resolve();now+=501;update();
  assert.equal(door.paused,true);assert.equal(journey.pending.has(door),false);
 }finally{globalThis.Audio=savedAudio;globalThis.document=savedDocument;}
});

test('QR waiting screen buffers the prologue without playing and reuses it on the start gesture',async()=>{
 const savedAudio=globalThis.Audio,savedDocument=globalThis.document,created=[];
 globalThis.Audio=class extends EventTarget{
  constructor(src=''){super();this.src=src;this.paused=true;this.currentTime=0;this.plays=0;this.loads=0;created.push(this);}
  play(){this.plays++;this.paused=false;return Promise.resolve();}
  pause(){this.paused=true;}
  load(){this.loads++;}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  const audio=new JourneyAudio({ownerDocument:{location:{search:'?mode=visual'}}});
  assert.deepEqual(created.map(x=>x.src.split('/').at(-1)),['train-horn.mp3','prologue.mp3']);
  const intro=created[1];assert.equal(intro.preload,'auto');assert.equal(intro.plays,0);
  audio.prepare();assert.equal(intro.loads,0); // A later gesture still recovers a failed preload.
  intro.error={code:2};audio.prepare({gesture:true});await Promise.resolve();audio.prepare();
  assert.equal(created.length,12);assert.equal(audio.clips.prologue,intro);assert.equal(intro.loads,1);assert.equal(intro.plays,1);
 }finally{globalThis.Audio=savedAudio;globalThis.document=savedDocument;}
});


test('paused jumps fetch the destination; failed real sources get one retry across frames and replays',async()=>{
 const savedAudio=globalThis.Audio,savedDocument=globalThis.document;
 globalThis.Audio=class extends EventTarget{
  constructor(src=''){super();this.src=src;this.paused=true;this.currentTime=0;this.loads=0;this.plays=0;}
  play(){
   this.plays++;
   if(this.unsupported)return Promise.reject(new DOMException('unsupported','NotSupportedError'));
   this.paused=false;return Promise.resolve();
  }
  pause(){this.paused=true;}
  load(){this.loads++;this.error=null;this.paused=true;}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  const audio=new JourneyAudio({hidden:true});audio.prepare({gesture:true});await Promise.resolve();
  const {cafe,forest,incense,home}=audio.clips;
  const update=(carId,paused)=>audio.update({phase:'walking',carId,paused,dt:.016});
  update('04',true);
  assert.match(cafe.src,/cafe\.mp3$/);assert.doesNotMatch(forest.src,/forest\.mp3$/);
  assert.equal(cafe.paused,true);assert.equal(audio.ambience,null);
  update('05',false);assert.match(incense.src,/incense\.mp3$/);
  incense.error={code:4};update('07',true);
  assert.equal(incense.loads,1);assert.equal(incense.paused,true);
  update('07',false);assert.equal(incense.paused,false);await Promise.resolve();
  audio.stop();incense.error={code:4};const plays=incense.plays;
  for(let i=0;i<10;i++)update('07',false);
  assert.equal(incense.loads,1);assert.equal(incense.plays,plays);
  // Some media stacks reject play() before exposing a MediaError.
  home.unsupported=true;const before=home.plays;
  for(let i=0;i<10;i++){update('02',false);await Promise.resolve();}
  assert.equal(home.loads,1);assert.equal(home.plays-before,2);
 }finally{globalThis.Audio=savedAudio;globalThis.document=savedDocument;}
});

test('an eye entry asks for every clip at its gesture; a demo entry still defers the later carriages; a demo that turns into an eye entry catches up',async()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 globalThis.Audio=class {
  addEventListener(){}
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.muted=false;}
  play(){this.paused=false;return Promise.resolve();}
  pause(){this.paused=true;}
  load(){}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 const names=audio=>Object.values(audio.clips).map(clip=>clip.src?.split('/').at(-1)).sort();
 const every=Object.values(AUDIO_FILES).sort(),later=['home','playground','playgroundSecond','cafe','forest','deathHospital','incense'];
 try{
  const eye=new JourneyAudio({hidden:true});eye.prepare({gesture:true,all:true});
  // The gesture's muted play is still on the silent source: nothing real is requested under it.
  for(const key of later)assert.ok(!eye.clips[key].src.endsWith(AUDIO_FILES[key]));
  await Promise.resolve();await Promise.resolve();
  assert.deepEqual(names(eye),every);
  assert.ok(Object.values(eye.clips).every(clip=>clip.preload==='auto'&&clip.paused&&!clip.muted));
  assert.equal(eye.deferred.size,0);

  const demo=new JourneyAudio({hidden:true});demo.prepare({gesture:true});
  await Promise.resolve();await Promise.resolve();
  for(const key of later)assert.ok(!demo.clips[key].src.endsWith(AUDIO_FILES[key]),key);
  assert.equal(demo.deferred.size,later.length);
  // The same page goes on to the eye experience: already unlocked, the rest is asked for directly.
  demo.prepare({gesture:true,all:true});
  assert.deepEqual(names(demo),every);assert.equal(demo.deferred.size,0);

  // Without a gesture (no unlock yet) the real sources are set at once and the later unlock primes them as early clips.
  const quiet=new JourneyAudio({hidden:true});quiet.prepare({all:true});
  assert.deepEqual(names(quiet),every);
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});
