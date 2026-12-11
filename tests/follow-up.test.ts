import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followUpMessages, FollowUpTurn, Quiz } from '../src/utils/core';
const card = { id: 'c1', front: '解释 TCP 重传', answer: '超时重传与快速重传' };
const quiz: Quiz = {question:'哪些会触发重传？',options:['A','B','C','D'].map(id=>({id,text:`选项${id}`})),correctAnswers:['A','C'],explanation:'超时或重复 ACK。'};
test('批改追问携带原始回答、初始批改与卡片完整正背面，不引入重新评分指令', () => {
  const result='### 评分：70/100（部分正确）\n遗漏快速重传。';
  const messages=followUpMessages(card,{mode:'grade',initialAnswer:'超时会重传',initialResult:result},[],'快速重传是什么？');
  assert.equal(messages[0].role,'system');
  for (const instruction of ['仅针对用户当前追问','严禁重新打分','严禁输出评分标题','Markdown']) assert.ok(messages[0].content.includes(instruction));
  const context=JSON.parse(messages[1].content);
  assert.equal(context.正面,card.front);assert.equal(context.标准答案,card.answer);
  assert.equal(context.用户初始回答,'超时会重传');assert.equal(context.AI初始批改结果,result);
  assert.deepEqual(messages[messages.length-1],{role:'user',content:'快速重传是什么？'});
  assert.equal(messages.length,3);
});
test('多选追问携带题干/四个选项/正确答案/解析及用户选择，保持选择快照', () => {
  const selected=['A','B'];
  const messages=followUpMessages(card,{mode:'quiz',quiz,selectedAnswers:selected},[],'B 为什么错？');
  const context=JSON.parse(messages[1].content);
  assert.deepEqual(context.多选题,quiz);assert.deepEqual(context.用户所选答案,['A','B']);
  assert.equal(context.正面,card.front);assert.equal(context.标准答案,card.answer);
  assert.equal(context.模式,'AI 多选');assert.equal(context.用户初始回答,undefined);
  selected.push('D');assert.deepEqual(JSON.parse(messages[1].content).用户所选答案,['A','B']);
});
test('多轮历史按 user / assistant 顺序保留，最新问题位于末尾，不修改历史输入', () => {
  const history: FollowUpTurn[]=[{question:'第一次追问',answer:'第一次解释'},{question:'再举个例子',answer:'第二次解释'}];
  const before=JSON.stringify(history);
  const messages=followUpMessages(card,{mode:'grade',initialAnswer:'initial',initialResult:'review'},history,'最后追问');
  assert.deepEqual(messages.slice(2),[
    {role:'user',content:'第一次追问'},{role:'assistant',content:'第一次解释'},
    {role:'user',content:'再举个例子'},{role:'assistant',content:'第二次解释'},
    {role:'user',content:'最后追问'},
  ]);
  assert.equal(JSON.stringify(history),before);
});
test('批改与多选历史分别传入，不串入另一种模式上下文', () => {
  const grade=followUpMessages(card,{mode:'grade',initialAnswer:'原答',initialResult:'初评'},[{question:'批改追问',answer:'批改解释'}],'G');
  const multiple=followUpMessages(card,{mode:'quiz',quiz,selectedAnswers:['C']},[{question:'多选追问',answer:'多选解释'}],'Q');
  assert.doesNotMatch(JSON.stringify(grade),/多选追问|多选解释/);
  assert.doesNotMatch(JSON.stringify(multiple),/批改追问|批改解释|用户初始回答/);
});
