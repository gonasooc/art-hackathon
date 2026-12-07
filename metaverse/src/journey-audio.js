import {TRAIN} from './config.js';
export const FOOTSTEP_VOLUME=.18;
export const HORN_LEAD_SECONDS=.8;

// Every sound the journey uses. prepare() creates the clips on entry; the horn alone is prepared with the page (below).
export const AUDIO_FILES=Object.freeze({prologue:'prologue.mp3',horn:'train-horn.mp3',door:'carriage-door.mp3',hospital:'hospital.mp3',deathHospital:'death-hospital.mp3',home:'home.m4a',playground:'playground.mp3',playgroundSecond:'playground-second.mp3',cafe:'cafe.mp3',forest:'forest.mp3',incense:'incense.mp3',footsteps:'footsteps.mp3'});
export const audioURL=file=>new URL(`../assets/audio/${file}`,import.meta.url).href;

// Keep media playback tied to the experience clock and its pause controls.
export class JourneyAudio {
 constructor(video){
  this.video=video;
  // The horn starts the walk, so it is prepared with the page as before: a slow response arrives while the first
  // screen waits instead of after the walk has begun. prepare() reuses this element.
  this.horn=new Audio(audioURL(AUDIO_FILES.horn));this.horn.preload='auto';
  // null until prepare(). stop(), update() and the horn/footstep checks never create clips.
  this.clips=null;this.unlocked=false;this.claimed=new Set();
  this.pending=new Set();this.ambience=null;this.room=null;this.hornStarted=false;this.hornLeadElapsed=0;
  // Media playback is allowed after a real input. A page opened without one (?mode=visual, ?mode=inspect) creates its
  // clips on entry and unlocks them at the next pointerdown/keydown; inputs before any clip exists keep waiting.
  this.onInput=()=>{if(this.clips)this.unlock();};
  document.addEventListener('pointerdown',this.onInput);
  document.addEventListener('keydown',this.onInput);
 }
 // Create the other eleven clips (once) on a valid entry, next to the horn. Called inside a click (gesture=true), it also unlocks them
 // there: the same one-gesture muted play → pause as before.
 prepare({gesture=false}={}){
  // A horn whose first-screen request failed (the connection may be back by now) is loaded once more, before the
  // unlock below; if that fails too it stays silent as before (no retry loop).
  if(this.horn.error&&!this.hornReloaded){this.hornReloaded=true;this.horn.load();}
  if(!this.clips){
   this.clips=Object.fromEntries(Object.entries(AUDIO_FILES).map(([key,file])=>{
    if(key==='horn')return [key,this.horn];
    const audio=new Audio(audioURL(file));audio.preload='auto';
    return [key,audio];
   }));
   this.clips.footsteps.loop=true;this.clips.footsteps.volume=0;
   for(const key of ['hospital','deathHospital','home','playground','playgroundSecond','cafe','forest','incense'])this.clips[key].loop=true;
  }
  if(gesture)this.unlock();
 }
 unlock(){
  if(this.unlocked||!this.clips)return;
  this.unlocked=true;this.claimed.clear();
  for(const audio of Object.values(this.clips)){
   if(this.pending.has(audio))continue;
   audio.muted=true;
   // A clip asked to really play while this muted play was in flight keeps playing: only unmute it.
   audio.play()?.then(()=>{if(!this.pending.has(audio)&&!this.claimed.has(audio)){audio.pause();audio.currentTime=0;}audio.muted=false;}).catch(()=>{audio.muted=false;});
  }
  document.removeEventListener('pointerdown',this.onInput);
  document.removeEventListener('keydown',this.onInput);
 }
 play(key){const audio=this.clips?.[key];if(!audio)return;audio.currentTime=0;this.pending.add(audio);this.tryPlay(audio);}
 tryPlay(audio){this.claimed.add(audio);if(audio.paused)audio.play()?.catch(()=>{});}
 // A stop or pause between frames also withdraws the claim, so a later unlock may rewind it as before.
 halt(audio){audio.pause();audio.currentTime=0;this.claimed.delete(audio);}
 stop(){
  if(this.clips){for(const audio of Object.values(this.clips))this.halt(audio);this.clips.horn.volume=1;this.clips.footsteps.volume=0;}
  this.pending.clear();this.ambience=null;this.room=null;this.hornStarted=false;this.hornLeadElapsed=0;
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
  this.updateFootsteps(moving,footstepsPaused,dt);
  this.updateHorn({phase,paused,carId,journeyStage,travelDistance,dt});
  if(!paused&&this.clips){
   const room=carId||null;
   if(room!==this.room){
    if(this.ambience){this.halt(this.ambience);this.pending.delete(this.ambience);}
    this.room=room;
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
   if(!paused&&!intro.ended)this.tryPlay(intro);else intro.pause();
  }else{intro.pause();this.claimed.delete(intro);}
  for(const audio of this.pending){
   if(audio.ended){this.pending.delete(audio);continue;}
   if(paused){audio.pause();this.claimed.delete(audio);}else this.tryPlay(audio);
  }
 }
}
