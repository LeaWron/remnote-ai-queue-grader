import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldPrefetchQuiz, hasUsableApiConfig, normalizeQuizPrefetchMode, extractStreamingGradeScore, advanceGradeFeedback, gradeMessages, GradeFeedback } from '../src/utils/core';
const ready = {prefetchMode:'on_quiz_mode',viewMode:'quiz',hasCard:true,configured:true,hasQuiz:false,pending:false,attempted:false,rated:false} as const;
test('预生成模式：仅多选 / 全部后台 / 手动', () => {
  assert.equal(shouldPrefetchQuiz({...ready}),true);
  assert.equal(shouldPrefetchQuiz({...ready,viewMode:'grade'}),false);
  for (const viewMode of ['grade','quiz'] as const) assert.equal(shouldPrefetchQuiz({...ready,viewMode,prefetchMode:'always'}),true);
  for (const viewMode of ['grade','quiz'] as const) assert.equal(shouldPrefetchQuiz({...ready,viewMode,prefetchMode:'manual'}),false);
  assert.equal(normalizeQuizPrefetchMode(undefined),'on_quiz_mode');
  assert.equal(normalizeQuizPrefetchMode('always'),'always');assert.equal(normalizeQuizPrefetchMode('manual'),'manual');
});
test('缓存/进行中/失败或取消后不自动重试，切卡重置后可再自动生成', () => {
  for (const flag of [{hasQuiz:true},{pending:true},{attempted:true},{rated:true},{hasCard:false},{configured:false}]) assert.equal(shouldPrefetchQuiz({...ready,...flag}),false);
  const failed={...ready,attempted:true};
  assert.equal(shouldPrefetchQuiz({...failed,viewMode:'grade',prefetchMode:'always'}),false);
  assert.equal(shouldPrefetchQuiz({...failed,viewMode:'quiz'}),false);
  const cached={...ready,hasQuiz:true,attempted:true};
  for (const viewMode of ['grade','quiz'] as const) assert.equal(shouldPrefetchQuiz({...cached,viewMode}),false);
  assert.equal(shouldPrefetchQuiz({...ready}),true); // Fresh card clears attempted/cache.
});
test('自动生成只依赖多选 pending，批改忙碌不占用多选通道', () => {
  const state={...ready,prefetchMode:'always' as const,viewMode:'grade' as const,gradeBusy:true};
  assert.equal(shouldPrefetchQuiz(state),true);
  assert.equal(shouldPrefetchQuiz({...state,pending:true}),false);
});
test('自动出题前验证本地免 key / 远程 key / 模型和地址', () => {
  assert.equal(hasUsableApiConfig('http://localhost:11434/v1','','llama'),true);
  assert.equal(hasUsableApiConfig('http://[::1]:1234/v1','','local'),true);
  assert.equal(hasUsableApiConfig('https://api.example.com/v1','example-placeholder','model'),true);
  for (const [base,key,model] of [['https://api.example.com/v1','','model'],['invalid','example-placeholder','model'],['http://localhost/v1','','']]) assert.equal(hasUsableApiConfig(base,key,model),false);
});
test('首行分数流式提取：必须完整换行，支持0/100、CRLF和跨chunk累计', () => {
  let text='';
  for (const chunk of ['### 评','分：0','/100（错','误）']) {text+=chunk;assert.equal(extractStreamingGradeScore(text),undefined);}
  text+='\n';assert.equal(extractStreamingGradeScore(text),0);
  assert.equal(extractStreamingGradeScore('### 评分：100/100（正确）\r\n### 遗漏或错误'),100);
  for (const content of ['正在思考\n### 评分：80/100\n','### 评分：150/100\n','### 评分：80/\n']) assert.equal(extractStreamingGradeScore(content),undefined);
});
test('首行只响一次，最终相同不重复，修订最终分数只更新推荐', () => {
  let feedback:GradeFeedback={chimed:false};
  let next=advanceGradeFeedback(feedback,70,true);assert.equal(next.playChime,true);assert.equal(next.score,70);feedback=next;
  next=advanceGradeFeedback(feedback,70,true);assert.equal(next.playChime,false);
  next=advanceGradeFeedback(next,85,true);assert.equal(next.playChime,false);assert.equal(next.score,85);
  assert.equal(advanceGradeFeedback({chimed:false},0,true).playChime,true);
});
test('无首行 / 非流式在结束补响，静音不响，下一次评估重新允许一次', () => {
  const initial={chimed:false};
  const pending=advanceGradeFeedback(initial,undefined,true);assert.equal(pending.playChime,false);
  assert.equal(advanceGradeFeedback(pending,95,true).playChime,true);
  assert.equal(advanceGradeFeedback(initial,95,false).playChime,false);
  assert.equal(advanceGradeFeedback(initial,95,true).playChime,true);
});
test('Prompt 强制首先输出评分，随后立刻换行流式输出解析', () => {
  const prompt=gradeMessages({id:'c',front:'q',answer:'a'},'u')[0].content;
  for (const text of ['第一行必须第一时间仅输出评分与简短结论','禁止在评分前输出任何铺垫文字','评分首行输出后立刻换行']) assert.ok(prompt.includes(text));
});
