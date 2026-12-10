import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RNPlugin } from '@remnote/plugin-sdk';
import { createSseParser, extractGradeScore, ratingOptions, recommendedRating } from '../src/utils/core';
import { chatStream } from '../src/utils/api';
test('四按钮评分边界与 SDK 数值', () => {
  for (const [value, key, score] of [[0,'AGAIN',0],[59.99,'AGAIN',0],[60,'HARD',0.5],[74.99,'HARD',0.5],[75,'GOOD',1],[89.99,'GOOD',1],[90,'EASY',1.5],[100,'EASY',1.5]] as const) {
    const actual = recommendedRating(value,'4'); assert.equal(actual.key,key); assert.equal(actual.score,score);
  }
  assert.equal(ratingOptions('4').length,4);
  for (const value of [-1,101,NaN,Infinity]) assert.throws(() => recommendedRating(value,'4'));
});
test('双按钮只提供 Again / Good，60 分为分界', () => {
  assert.deepEqual(ratingOptions('2').map(x=>x.key),['AGAIN','GOOD']);
  for (const value of [0,59,59.99]) assert.equal(recommendedRating(value,'2').key,'AGAIN');
  for (const value of [60,75,90,100]) assert.equal(recommendedRating(value,'2').key,'GOOD');
});
test('只从完整分数字段提取评分，支持 0 分且不误读 150/100', () => {
  assert.equal(extractGradeScore('### 评分：0/100（错误）'),0);
  assert.equal(extractGradeScore('### 评分：95/100（正确）'),95);
  assert.equal(extractGradeScore('评分：150/100'),undefined);
  assert.equal(extractGradeScore('### 评分：'),undefined);
});
test('SSE 跨 chunk、CRLF、注释、空行、DONE 与无末尾换行', () => {
  const updates: string[] = [], parser = createSseParser(t=>updates.push(t));
  const raw = ': ping\r\n\r\ndata: {"choices":[{"delta":{"content":"你"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\ndata: {"choices":[{"delta":{"content":"忽略"}}]}\n\n';
  for (const char of raw) parser.push(char);
  parser.end(); assert.equal(parser.text,'你好'); assert.equal(parser.done,true); assert.deepEqual(updates,['你','你好']);
  const final = createSseParser(()=>{}); final.push('data: {"choices":[{"message":{"content":"完整内容"}}]}'); final.end(); assert.equal(final.text,'完整内容');
});
test('SSE 多行 data、role chunk 与服务端错误', () => {
  const parser = createSseParser(()=>{});
  parser.push('event: message\ndata: {"choices":\ndata: [{"delta":{"role":"assistant"}}]}\n\n');
  assert.equal(parser.text,'');
  assert.throws(()=>parser.push('data: {"error":{"message":"failure"}}\n\n'),/服务返回错误/);
});
const plugin = {settings:{getSetting:async(id:string)=>({apiBaseUrl:'http://localhost:11434/v1',apiKey:'',modelName:'model'}[id])}} as unknown as RNPlugin;
const json = (text='完整回答') => new Response(JSON.stringify({choices:[{message:{content:text}}]}), {headers:{'Content-Type':'application/json'}});
function sse(raw: string) {
  const bytes = new TextEncoder().encode(raw);
  return new Response(new ReadableStream<Uint8Array>({start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); }}), {headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
}
async function mocked(responses: (() => Response)[], task: (bodies:any[])=>Promise<void>) {
  const original=globalThis.fetch; const bodies:any[]=[];
  globalThis.fetch=async(_url,init)=> { bodies.push(JSON.parse(init!.body as string)); const response=responses.shift(); assert.ok(response,'unexpected extra request'); return response(); };
  try { await task(bodies); } finally { globalThis.fetch=original; }
}
test('stream API 逐字节解码中文、实时回调、提早 DONE 结束', async () => {
  await mocked([()=>sse('data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: {"choices":[{"delta":{"content":"世界"}}]}\n\ndata: [DONE]\n\n')], async bodies=>{
    const updates:string[]=[];
    assert.equal(await chatStream(plugin,[],new AbortController().signal,t=>updates.push(t)),'你好世界');
    assert.deepEqual(updates,['你好','你好世界']); assert.equal(bodies[0].stream,true); assert.equal(bodies.length,1);
  });
});
test('忽略 stream 的服务返回普通 JSON，单次请求完成', async () => {
  await mocked([()=>json()],async bodies=>{
    const updates:string[]=[]; assert.equal(await chatStream(plugin,[],new AbortController().signal,t=>updates.push(t)),'完整回答');
    assert.deepEqual(updates,['完整回答']); assert.equal(bodies.length,1);
  });
});
test('400/422/501 与空 SSE/空 JSON 均仅降级一次 stream:false', async () => {
  for (const response of [()=>new Response('',{status:400}),()=>new Response('',{status:422}),()=>new Response('',{status:501}),()=>sse('data: [DONE]\n\n'),()=>json('')]) {
    await mocked([response,()=>json('兜底回答')], async bodies=>{
      const updates:string[]=[]; assert.equal(await chatStream(plugin,[],new AbortController().signal,t=>updates.push(t)),'兜底回答');
      assert.deepEqual(bodies.map(b=>b.stream),[true,false]); assert.equal(updates[updates.length-1],'兜底回答');
    });
  }
});
test('认证失败不重试；降级仍为空时报告错误', async () => {
  await mocked([()=>new Response('',{status:401})],async bodies=>{
    await assert.rejects(chatStream(plugin,[],new AbortController().signal,()=>{}),/401/); assert.equal(bodies.length,1);
  });
  await mocked([()=>sse('data: [DONE]\n\n'),()=>json('')], async bodies=>{
    await assert.rejects(chatStream(plugin,[],new AbortController().signal,()=>{}),/为空/); assert.equal(bodies.length,2);
  });
});
test('流式取消停止回调且不触发降级', async () => {
  await mocked([()=>sse('data: {"choices":[{"delta":{"content":"第一段"}}]}\n\ndata: {"choices":[{"delta":{"content":"第二段"}}]}\n\n')],async bodies=>{
    const controller=new AbortController(), updates:string[]=[];
    await assert.rejects(chatStream(plugin,[],controller.signal,t=>{updates.push(t);controller.abort();}),{name:'AbortError'});
    assert.deepEqual(updates,['第一段']); assert.equal(bodies.length,1);
  });
});
