import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RNPlugin } from '@remnote/plugin-sdk';
import { chat, chatStream, localProxyBase } from '../src/utils/api';
function plugin(base='https://open.bigmodel.cn/api/paas/v4', rootURL='http://localhost:18765/') {
  const values:Record<string,string>={apiBaseUrl:base,apiKey:'test-placeholder',modelName:'test-model'};
  return {rootURL,settings:{getSetting:async(id:string)=>values[id]}} as unknown as RNPlugin;
}
const json=()=>new Response(JSON.stringify({choices:[{message:{content:'OK'}}]}),{headers:{'Content-Type':'application/json'}});
function location(origin:string|undefined) {
  const previous=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:origin===undefined?undefined:{origin}});
  return ()=>{if(previous)Object.defineProperty(globalThis,'location',previous);else Reflect.deleteProperty(globalThis,'location');};
}
test('代理基址按 localhost location、rootURL、默认地址优先选择', () => {
  for(const [origin,root,expected] of [
    ['http://localhost:19999','http://localhost:18765/','http://localhost:19999'],
    ['null','http://localhost:18888/widgets/','http://localhost:18888'],
    ['https://remnote.com','http://localhost:17777/','http://localhost:17777'],
    ['http://localhost.evil.test','https://example.com','http://localhost:18765'],
    [undefined,'bad','http://localhost:18765'],
  ]){const restore=location(origin);try{assert.equal(localProxyBase(plugin(undefined,root)),expected);}finally{restore();}}
});
test('直连 TypeError 自动重试本机代理一次，保留 body、认证和 signal', async () => {
  const restore=location('null'), original=globalThis.fetch,calls:{url:string;init:RequestInit}[]=[];
  globalThis.fetch=async(url,init)=>{calls.push({url:String(url),init:init!});if(calls.length===1)throw new TypeError('CORS blocked');return json();};
  try{const signal=new AbortController().signal;assert.equal(await chat(plugin(),[],signal),'OK');assert.equal(calls.length,2);
    assert.equal(calls[1].url,'http://localhost:18765/proxy/https://open.bigmodel.cn/api/paas/v4/chat/completions');assert.equal(calls[1].init,calls[0].init);assert.equal(calls[1].init.signal,signal);assert.equal((calls[1].init.headers as Record<string,string>).Authorization,'Bearer test-placeholder');
  }finally{globalThis.fetch=original;restore();}
});
test('流式请求同样自动兜底，实时解析代理 SSE', async () => {
  const restore=location('http://localhost:19999'),original=globalThis.fetch,urls:string[]=[];
  globalThis.fetch=async(url)=>{urls.push(String(url));if(urls.length===1)throw new TypeError('CORS');return new Response('data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});};
  try{const updates:string[]=[];assert.equal(await chatStream(plugin(),[],new AbortController().signal,t=>updates.push(t)),'你好');assert.deepEqual(updates,['你好']);assert.match(urls[1],/^http:\/\/localhost:19999\/proxy\//);}finally{globalThis.fetch=original;restore();}
});
test('代理失败只重试一次并保留最初错误', async () => {
  const original=globalThis.fetch,error=new TypeError('original failure');let calls=0;
  globalThis.fetch=async()=>{if(++calls===1)throw error;throw new TypeError('proxy unavailable');};
  try{await assert.rejects(chat(plugin(),[],new AbortController().signal),e=>e===error);assert.equal(calls,2);}finally{globalThis.fetch=original;}
});
test('已是本机代理、非 TypeError、正常 HTTP 错误与取消请求均不再套代理', async () => {
  const original=globalThis.fetch;
  try{
    for(const base of ['http://localhost:18765/ollama/v1','http://127.0.0.1:18765/proxy/https://example.com/v1']) {
      let calls=0;globalThis.fetch=async()=>{calls++;throw new TypeError('failed');};await assert.rejects(chat(plugin(base),[],new AbortController().signal));assert.equal(calls,1);
    }
    let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('other');};await assert.rejects(chat(plugin(),[],new AbortController().signal),/other/);assert.equal(calls,1);
    calls=0;globalThis.fetch=async()=>{calls++;return new Response('',{status:403});};await assert.rejects(chat(plugin(),[],new AbortController().signal),/403/);assert.equal(calls,1);
    const controller=new AbortController();calls=0;globalThis.fetch=async()=>{calls++;controller.abort();throw new TypeError('aborted');};await assert.rejects(chat(plugin(),[],controller.signal));assert.equal(calls,1);
  }finally{globalThis.fetch=original;}
});
