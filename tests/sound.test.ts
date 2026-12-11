import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCompletionSound, primeAudio, playCompleteChime } from '../src/utils/sound';
function mockAudio(state: AudioContextState = 'running') {
  const oscillators: any[] = [], gains: any[] = [];
  let creates = 0, resumes = 0;
  class Context {
    state = state;
    currentTime = 10;
    destination = {};
    constructor() { creates++; }
    async resume() { resumes++; this.state = 'running'; }
    createOscillator() {
      const node = {type:'', frequency:{setValueAtTime:(hz:number)=>{node.hz=hz;}},hz:0,startAt:0,stopAt:0,disconnected:false,onended:()=>{},connect:()=>{},disconnect:()=>{node.disconnected=true;},start:(at:number)=>{node.startAt=at;},stop:(at:number)=>{node.stopAt=at;}};
      oscillators.push(node);return node;
    }
    createGain() {
      const automation:number[][]=[];
      const node={gain:{setValueAtTime:(value:number,at:number)=>automation.push([value,at]),linearRampToValueAtTime:(value:number,at:number)=>automation.push([value,at])},automation,disconnected:false,connect:()=>{},disconnect:()=>{node.disconnected=true;}};
      gains.push(node);return node;
    }
  }
  return { Constructor: Context as unknown as new()=>AudioContext, oscillators,gains,get creates(){return creates;},get resumes(){return resumes;} };
}
test('同步用户手势中创建并 resume，完成时播放约200ms双音且复用 context', () => {
  const mock=mockAudio('suspended'), sound=createCompletionSound(()=>mock.Constructor);
  sound.primeAudio(); assert.equal(mock.creates,1);assert.equal(mock.resumes,1);
  sound.playCompleteChime(); assert.equal(mock.creates,1);assert.equal(mock.oscillators.length,2);
  assert.deepEqual(mock.oscillators.map(x=>x.hz),[880,1175]);
  for (const node of mock.oscillators) assert.equal(node.type,'sine');
  for (const gain of mock.gains) assert.deepEqual(gain.automation.map((x:number[])=>x[0]),[0,0.12,0]);
  assert.ok(Math.abs(mock.oscillators[1].stopAt-10-0.2)<0.001);
  mock.oscillators.forEach(x=>x.onended());assert.ok(mock.oscillators.every(x=>x.disconnected));assert.ok(mock.gains.every(x=>x.disconnected));
});
test('没有 AudioContext、构造失败与被挂起时安全静默', () => {
  assert.doesNotThrow(()=>{primeAudio();playCompleteChime();}); // Node has no window.
  for (const getConstructor of [()=>undefined,()=>{throw new Error('unavailable');},()=>class {constructor(){throw new Error('blocked');}} as unknown as new()=>AudioContext]) {
    const sound=createCompletionSound(getConstructor);assert.doesNotThrow(()=>{sound.primeAudio();sound.playCompleteChime();});
  }
  const mock=mockAudio('suspended');createCompletionSound(()=>mock.Constructor).playCompleteChime();assert.equal(mock.oscillators.length,0);
});
test('resume promise 拒绝和音频节点创建异常均不抛出', async () => {
  class Rejected {state='suspended';resume(){return Promise.reject(new Error('blocked'));}}
  const blocked=createCompletionSound(()=>Rejected as unknown as new()=>AudioContext);
  blocked.primeAudio();await new Promise(resolve=>setImmediate(resolve));assert.doesNotThrow(()=>blocked.playCompleteChime());
  class Broken {state='running';currentTime=0;createOscillator(){throw new Error('audio device failed');}}
  assert.doesNotThrow(()=>createCompletionSound(()=>Broken as unknown as new()=>AudioContext).playCompleteChime());
});
test('浏览器仅提供 webkitAudioContext 时也能预热和播放', () => {
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  const mock=mockAudio('suspended');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{webkitAudioContext:mock.Constructor}});
  try {primeAudio();playCompleteChime();assert.equal(mock.resumes,1);assert.equal(mock.oscillators.length,2);}
  finally {if(previous) Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');}
});
