import {TRAIN} from './config.js';
export const FOOTSTEP_VOLUME=.18;
export const HORN_LEAD_SECONDS=.8;

// Deployed journey audio. Each element is reused across restarts.
export const AUDIO_FILES=Object.freeze({prologue:'prologue.mp3',horn:'train-horn.mp3',door:'carriage-door.mp3',hospital:'hospital.mp3',deathHospital:'death-hospital.mp3',home:'home.m4a',playground:'playground.mp3',playgroundSecond:'playground-second.mp3',cafe:'cafe.mp3',forest:'forest.mp3',incense:'incense.mp3',footsteps:'footsteps.mp3'});
export const audioURL=file=>new URL(`../assets/audio/${file}`,import.meta.url).href;

// A 10 ms silent PCM WAV unlocks the individual element without fetching a distant room's track.
const SILENT_CLIP='data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
const ROOM_CLIPS=[[],['hospital'],['home'],['playground','playgroundSecond'],['cafe'],['forest'],['deathHospital'],['incense']];
const EARLY_CLIPS=new Set(['horn','prologue','door','footsteps','hospital']);
const DOOR_WAIT_MS=500;
const INPUT_EVENTS=['pointerdown','pointerup','keydown'];

// Keep media playback tied to the experience clock and its pause controls.
export class JourneyAudio {
 constructor(video){
  this.video=video;
  // The horn starts the walk, so it is prepared with the page as before: a slow response arrives while the first
  // screen waits instead of after the walk has begun. prepare() reuses this element.
  this.horn=new Audio(audioURL(AUDIO_FILES.horn));this.horn.preload='auto';
  // QR visitors wait for the start tap. Reuse the exact element that buffered
  // the soundtrack here, including its media range cache, when that tap unlocks it.
  const qrEntry=new URLSearchParams(video?.ownerDocument?.location?.search).get('mode')==='visual';
  this.prologueClip=qrEntry?new Audio(audioURL(AUDIO_FILES.prologue)):null;
  if(this.prologueClip)this.prologueClip.preload='auto';
  // The complete set is created once on entry.
  this.clips=null;this.unlocked=false;this.claimed=new Set();
  this.deferred=new Set();this.priming=new Map();this.blocked=new Set();this.playingRequests=new Map();this.doorRequestedAt=null;
  this.reloaded=new Set();this.unsupported=new Set();
  this.pending=new Set();this.ambience=null;this.room=null;this.prefetchedRoom=null;this.hornStarted=false;this.hornLeadElapsed=0;
  // Touch/pen activation is granted on pointerup in mobile Chrome. An attempt on
  // pointerdown can reject every element before the same finger has finished tapping.
  this.onInput=event=>{
   if(event?.type==='pointerdown'&&event.pointerType!=='mouse')return;
   if(this.clips)this.unlock();
  };
  this.listenForInput();
 }
 listenForInput(){for(const type of INPUT_EVENTS)document.addEventListener(type,this.onInput);}
 // Creating elements here lets one gesture unlock even clips whose real sources are still deferred.
 // all: ask for every deferred clip now instead of by carriage (the eye experience, which holds no transfer
 // budget). A clip still priming on the silent source takes its real one when that play settles (loadClip).
 prepare({gesture=false,all=false}={}){
  this.retrySource(this.horn);
  if(this.prologueClip)this.retrySource(this.prologueClip);
  if(!this.clips){
   this.clips=Object.fromEntries(Object.entries(AUDIO_FILES).map(([key,file])=>{
    if(key==='horn')return [key,this.horn];
    if(key==='prologue'&&this.prologueClip)return [key,this.prologueClip];
    const early=EARLY_CLIPS.has(key);
    const audio=early?new Audio(audioURL(file)):new Audio();
    audio.preload=early?'auto':'none';
    if(!early)this.deferred.add(key);
    return [key,audio];
   }));
   this.clips.footsteps.loop=true;this.clips.footsteps.volume=0;
   for(const keys of ROOM_CLIPS)for(const key of keys)this.clips[key].loop=true;
   // play() sets paused=false before data has actually started playing.
   this.clips.door.addEventListener('playing',()=>this.doorPlaying());
  }
  if(gesture)this.unlock();
  if(all)for(const key of [...this.deferred])this.loadClip(key);
 }
 // Reuse the same element so retrying a real source preserves its gesture grant.
 // After a second failure leave it quiet, even on later frames and replays.
 retrySource(audio){
  if(!audio.error&&!this.unsupported.has(audio))return true;
  if(audio.src===SILENT_CLIP||this.reloaded.has(audio))return false;
  this.reloaded.add(audio);this.unsupported.delete(audio);audio.load();
  return true;
 }
 loadClip(key){
  const audio=this.clips[key];
  if(!this.deferred.has(key)){this.retrySource(audio);return;}
  if(this.priming.has(audio)){this.priming.set(audio,true);return;}
  this.deferred.delete(key);
  audio.preload='auto';audio.src=audioURL(AUDIO_FILES[key]);
 }
 rememberDenial(audio,error){
  if(error?.name!=='NotAllowedError')return;
  this.blocked.add(audio);
  this.listenForInput();
 }
 unlock(){
  if(!this.clips)return;
  this.expireDoor();
  const first=!this.unlocked;this.unlocked=true;
  for(const type of INPUT_EVENTS)document.removeEventListener(type,this.onInput);
  for(const [key,audio] of Object.entries(this.clips)){
   const retry=this.blocked.delete(audio);if(!first&&!retry)continue;
   if(this.claimed.has(audio)&&!this.deferred.has(key)){this.tryPlay(audio);continue;}
   const deferred=this.deferred.has(key);
   this.priming.set(audio,false);
   if(deferred)audio.src=SILENT_CLIP;
   audio.muted=true;
   const finish=()=>{
    // If a real clip was claimed while its muted play was resolving, keep its position.
    const requested=this.priming.get(audio);this.priming.delete(audio);
    if(deferred||!this.claimed.has(audio)){audio.pause();if(audio.currentTime)audio.currentTime=0;}
    audio.muted=false;
    if(deferred){
     if(requested)this.loadClip(key);
    }else if(key==='door'&&!audio.paused)this.doorPlaying();
   };
   audio.play().then(finish,error=>{finish();this.rememberDenial(audio,error);});
  }
 }
 doorPlaying(){
  if(!this.clips.door.muted&&!this.clips.door.paused)this.doorRequestedAt=null;
 }
 expireDoor(){
  if(this.doorRequestedAt===null)return false;
  const door=this.clips.door;
  if(this.unlocked&&!this.blocked.has(door))return false;
  if(performance.now()-this.doorRequestedAt<DOOR_WAIT_MS)return false;
  this.doorRequestedAt=null;this.pending.delete(this.clips.door);this.halt(this.clips.door);return true;
 }
 play(key){
  const audio=this.clips?.[key];if(!audio)return;
  this.loadClip(key);audio.currentTime=0;this.pending.add(audio);
  if(key==='door')this.doorRequestedAt=performance.now();
  this.tryPlay(audio);
 }
 tryPlay(audio){
  this.claimed.add(audio);
  if(!this.unlocked||this.blocked.has(audio)||this.playingRequests.has(audio))return;
  if(!this.retrySource(audio)||!audio.paused||!audio.src||audio.src===SILENT_CLIP)return;
  const retried=this.reloaded.has(audio),request=audio.play();
  if(audio.paused)this.playingRequests.set(audio,request);
  const finish=()=>{if(this.playingRequests.get(audio)===request)this.playingRequests.delete(audio);};
  request.then(finish,error=>{
   finish();
   // A rejection from the old load must not mark a successful retry as unsupported.
   if(this.reloaded.has(audio)!==retried)return;
   if(error?.name==='NotSupportedError')this.unsupported.add(audio);
   this.rememberDenial(audio,error);
  });
 }
 halt(audio,rewind=true){
  this.claimed.delete(audio);
  // A frame can stop footsteps in the prologue before the gesture's muted
  // play resolves. Let finish() pause unclaimed clips once permission is acquired.
  if(this.priming.has(audio))return;
  if(!audio.paused)audio.pause();
  if(rewind&&audio.currentTime)audio.currentTime=0;
 }
 stop(){
  if(this.clips){for(const audio of Object.values(this.clips))this.halt(audio);this.clips.horn.volume=1;this.clips.footsteps.volume=0;}
  this.doorRequestedAt=null;this.pending.clear();this.ambience=null;this.room=null;this.prefetchedRoom=null;this.hornStarted=false;this.hornLeadElapsed=0;
 }
 get awaitingHornLead(){return !this.hornStarted||this.hornLeadElapsed<HORN_LEAD_SECONDS;}
 updateHorn({phase,paused,carId,journeyStage,travelDistance,dt}){
  if(paused)return;
  const horn=this.clips?.horn;
  if(!this.hornStarted&&phase==='walking'&&journeyStage==='platform'){
   this.hornStarted=true;if(horn)horn.volume=1;this.play('horn');
  }
  if(this.hornStarted&&journeyStage==='platform')this.hornLeadElapsed+=Math.min(Math.max(dt,0),.08);
  if(!horn||!this.hornStarted||!this.pending.has(horn))return;
  if(carId&&carId!=='00'){
   this.halt(horn);this.pending.delete(horn);return;
  }
  let volume=1;
  if(carId==='00'){
   const start=TRAIN.exitLength*.5,end=TRAIN.exitLength*.9;
   const p=Math.min(1,Math.max(0,(travelDistance-start)/(end-start)));
   volume=1-p*p*(3-2*p);
  }
  // Even a slow journey gets a fade before the source clip naturally ends.
  if(Number.isFinite(horn.duration))volume=Math.min(volume,Math.max(0,(horn.duration-horn.currentTime)/1.6));
  horn.volume=Math.min(horn.volume,volume);
  if(horn.volume===0){this.halt(horn);this.pending.delete(horn);}
 }
 updateFootsteps(moving,paused,dt){
  const audio=this.clips?.footsteps;if(!audio)return;
  if(paused){this.halt(audio);audio.volume=0;return;}
  const step=Math.min(Math.max(dt,0),.08)*FOOTSTEP_VOLUME/(moving?.09:.12);
  audio.volume=moving?Math.min(FOOTSTEP_VOLUME,audio.volume+step):Math.max(0,audio.volume-step);
  if(moving)this.tryPlay(audio);
  else if(audio.volume===0)this.halt(audio);
 }
 update({phase,paused,carId,moving=false,footstepsPaused=paused,dt=.016,journeyStage,travelDistance=0,playgroundStartedCount=0}){
  this.expireDoor();
  this.updateFootsteps(moving,footstepsPaused,dt);
  this.updateHorn({phase,paused,carId,journeyStage,travelDistance,dt});
  const room=carId||null;
  if(this.clips&&room&&room!==this.prefetchedRoom){
   this.prefetchedRoom=room;
   for(const key of ROOM_CLIPS[Number(room)]||[])this.loadClip(key);
  }
  if(!paused&&this.clips){
   if(room!==this.room){
    if(this.ambience){this.halt(this.ambience);this.pending.delete(this.ambience);}
    this.room=room;
    if(room)for(const keys of ROOM_CLIPS.slice(Number(room)+1,Number(room)+3))for(const key of keys)this.loadClip(key);
    const key=({'01':'hospital','02':'home','04':'cafe','05':'forest','06':'deathHospital','07':'incense'})[carId];
    this.ambience=key?this.clips[key]:null;
    if(key)this.play(key);
   }
   if(room==='03'){
    const key=playgroundStartedCount>=2?'playgroundSecond':playgroundStartedCount>=1?'playground':null;
    const next=key?this.clips[key]:null;
    if(next!==this.ambience){
     if(this.ambience){this.halt(this.ambience);this.pending.delete(this.ambience);}
     this.ambience=next;if(key)this.play(key);
    }
   }
  }
  const intro=this.clips?.prologue;
  if(!intro)return;
  if(phase==='prologue'&&!this.video.hidden&&!this.video.paused&&!this.video.ended){
   if(Math.abs(intro.currentTime-this.video.currentTime)>.3)intro.currentTime=this.video.currentTime;
   if(!paused&&!intro.ended)this.tryPlay(intro);else this.halt(intro,false);
  }else this.halt(intro,false);
  for(const audio of this.pending){
   if(audio.ended){this.pending.delete(audio);this.claimed.delete(audio);continue;}
   if(paused)this.halt(audio,false);else this.tryPlay(audio);
  }
 }
}
