import test from 'node:test';
import assert from 'node:assert/strict';
import { JourneyAudio,FOOTSTEP_VOLUME,AUDIO_FILES } from '../src/journey-audio.js';

test('room loops stop at the next room; finale continues incense without restarting; pause and restart are respected',()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 globalThis.Audio=class {
  constructor(src){this.src=src;this.paused=true;this.ended=false;this.currentTime=0;this.plays=0;}
  play(){this.paused=false;this.plays++;return Promise.resolve();}
  pause(){this.paused=true;}
 };
 globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  const audio=new JourneyAudio({hidden:true});audio.prepare();
  assert.match(audio.clips.hospital.src,/\/hospital\.mp3$/);
  assert.match(audio.clips.deathHospital.src,/\/death-hospital\.mp3$/);
  assert.notEqual(audio.clips.hospital,audio.clips.deathHospital);
  const update=(carId,extra={})=>audio.update({phase:'walking',paused:false,carId,...extra});
  for(const [id,key] of [['01','hospital'],['02','home'],['03','playground'],['04','cafe'],['05','forest'],['06','deathHospital'],['07','incense']]){
   const previous=audio.ambience;update(id,{playgroundStartedCount:id==='03'?1:0});
   if(previous)assert.equal(previous.paused,true);
   assert.equal(audio.ambience,audio.clips[key]);assert.equal(audio.ambience.loop,true);
   const plays=audio.ambience.plays;update(id,{playgroundStartedCount:id==='03'?1:0});assert.equal(audio.ambience.plays,plays);
  }
  update('06');update('06',{paused:true});assert.equal(audio.clips.deathHospital.paused,true);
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
  assert.deepEqual(created.map(clip=>clip.src.split('/').at(-1)).sort(),Object.values(AUDIO_FILES).sort());
  assert.ok(created.every(clip=>clip.preload==='auto'));
 }finally{globalThis.Audio=originalAudio;globalThis.document=originalDocument;}
});

test('a late unlock does not stop or rewind a clip that started for real meanwhile',async()=>{
 const originalAudio=globalThis.Audio,originalDocument=globalThis.document;
 const listeners={};let settle=[];
 globalThis.Audio=class {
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

