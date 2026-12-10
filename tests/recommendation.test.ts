import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLatestAsyncWriter, recommendationMessageScore, RECOMMEND_MESSAGE_TYPE } from '../src/utils/recommendation';
test('推荐广播支持 SDK message 包装与直接载荷，并拒绝未知消息/分数', () => {
  for (const score of [0, 0.5, 1, 1.5, null]) {
    const message = {type: RECOMMEND_MESSAGE_TYPE, score};
    assert.equal(recommendationMessageScore({message}), score);
    assert.equal(recommendationMessageScore(message), score);
  }
  for (const event of [null, {}, {message:null}, {message:{type:'other',score:1}}, {message:{type:RECOMMEND_MESSAGE_TYPE,score:'1'}}, {message:{type:RECOMMEND_MESSAGE_TYPE,score:2}}, {message:{type:RECOMMEND_MESSAGE_TYPE}}]) assert.equal(recommendationMessageScore(event), undefined);
});
test('CSS 写入串行：进行中的旧高亮结束后清理，跳过尚未执行的旧更新', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes:string[]=[];
  const write = createLatestAsyncWriter(async(css:string)=>{ writes.push(css); if(css==='old') await gate; });
  const first = write('old'); await Promise.resolve();
  const superseded = write('obsolete'), clear = write('');
  assert.deepEqual(writes,['old']); release();
  await Promise.all([first,superseded,clear]); assert.deepEqual(writes,['old','']);
});
test('停用时最终清空覆盖排队推荐；RPC 失败后仍可继续清理', async () => {
  const writes:string[]=[];
  const write = createLatestAsyncWriter(async(css:string)=>{ writes.push(css); if(css==='fail') throw new Error('RPC failed'); });
  await assert.rejects(write('fail'), /RPC failed/);
  const update=write('queued'), clear=write(''); await Promise.all([update,clear]);
  assert.deepEqual(writes,['fail','']);
});
