import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RNPlugin } from '@remnote/plugin-sdk';
import { readCurrentCard } from '../src/utils/card';
function mock(type: unknown) {
  const child: any = { _id:'child',text:['细节'],backText:['补充'],getChildrenRem:async()=>[child] };
  const rem = { _id:'root',text:['上下文', {i:'m',text:'秘密',cId:'c1'}],backText:['背面'],getChildrenRem:async()=>[child] };
  return { queue:{getCurrentCard:async()=>({_id:'card',type,getRem:async()=>rem})}, richText:{toString:async(parts:any[])=>parts.map(p=>typeof p==='string'?p:p.text).join('')} } as unknown as RNPlugin;
}
test('SDK 适配：异步转换，提取子树并阻止循环', async () => {
  const card=await readCurrentCard(mock('forward'));
  assert.equal(card?.front,'上下文秘密'); assert.equal(card?.answer,'背面\n- 细节 → 补充');
});
test('SDK 适配：反向卡交换正背面', async () => {
  const card=await readCurrentCard(mock('backward'));
  assert.equal(card?.front,'背面'); assert.match(card!.answer,/上下文秘密/);
});
test('SDK 适配：Cloze 题干掩码，答案保留完整上下文', async () => {
  const card=await readCurrentCard(mock({clozeId:'c1'}));
  assert.equal(card?.front,'上下文[…]'); assert.match(card!.answer,/完整填空上下文：上下文秘密/);
});
function fallbackMock(overrides: Record<string, unknown> = {}) {
  const rem = { _id: 'context-rem', text: ['题干'], backText: [], getChildrenRem: async () => [] };
  return {
    widget: { getWidgetContext: async () => ({ remId: rem._id, cardId: 'context-card' }) },
    card: { findOne: async () => ({ _id: 'context-card', remId: rem._id, type: null, getRem: async () => rem }) },
    queue: { getCurrentCard: async () => { throw new Error('queue unavailable'); } },
    rem: { findOne: async () => rem },
    richText: { toString: async (parts: string[]) => { assert.ok(parts.length > 0); return parts.join(''); } },
    ...overrides,
  } as unknown as RNPlugin;
}
test('上下文 cardId 优先，空 RichText 不调用 RPC，null card.type 安全', async () => {
  const card = await readCurrentCard(fallbackMock());
  assert.equal(card?.id, 'context-card'); assert.equal(card?.front, '题干'); assert.equal(card?.answer, '');
});
test('card 查找和队列均抛错时，使用 context.remId', async () => {
  const plugin = fallbackMock({ card: { findOne: async () => { throw new Error('card unavailable'); } } });
  const card = await readCurrentCard(plugin);
  assert.equal(card?.id, 'context-card'); assert.equal(card?.front, '题干');
});
test('getRem 抛错后，使用 card.remId；子节点读取异常可容忍', async () => {
  const plugin = fallbackMock({
    card: { findOne: async () => ({ _id: 'card-id', remId: 'card-rem', type: 'forward', getRem: async () => { throw new Error('getRem failed'); } }) },
    rem: { findOne: async (id: string) => { assert.equal(id, 'card-rem'); return { _id: id, text: ['回退成功'], getChildrenRem: async () => { throw new Error('children failed'); } }; } },
  });
  assert.equal((await readCurrentCard(plugin))?.front, '回退成功');
});
test('仅 remId 上下文可读，过滤空子节点并跳过损坏子节点', async () => {
  const plugin = fallbackMock({
    widget: { getWidgetContext: async () => ({ remId: 'only-rem' }) },
    queue: { getCurrentCard: async () => undefined },
    rem: { findOne: async () => ({ _id:'only-rem', text:['root'], getChildrenRem: async () => [null, undefined, {_id:'bad',text:['bad'],getChildrenRem:async()=>[]}, {_id:'good',text:['good'],getChildrenRem:async()=>[]}] }) },
    richText: { toString: async (parts:string[]) => { if (parts[0] === 'bad') throw new Error('bad text'); return parts.join(''); } },
  });
  const card = await readCurrentCard(plugin);
  assert.equal(card?.id, 'only-rem'); assert.equal(card?.answer, '- good');
});
test('所有回退失败时保留底层错误；无卡片时返回 undefined', async () => {
  await assert.rejects(readCurrentCard(fallbackMock({ card:{findOne:async()=>undefined}, rem:{findOne:async()=>{throw new Error('permission denied');}} })), /queue unavailable.*permission denied/);
  assert.equal(await readCurrentCard(fallbackMock({widget:{getWidgetContext:async()=>undefined},queue:{getCurrentCard:async()=>undefined}})), undefined);
});
