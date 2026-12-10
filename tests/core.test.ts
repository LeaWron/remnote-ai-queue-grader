import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionUrl, formatChildren, assembleContent, gradeMessages, quizMessages, parseQuiz, quizScore, TextNode } from '../src/utils/core';
test('URL 去除尾斜杠，支持本地接口，拒绝无效地址', () => {
  assert.equal(completionUrl(' https://api.openai.com/v1/// '), 'https://api.openai.com/v1/chat/completions');
  assert.equal(completionUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1/chat/completions');
  for (const bad of ['abc','file:///tmp','https://x/v1?key=secret','https://user:pass@x']) assert.throws(() => completionUrl(bad));
});
test('子树缩进、深度上限与循环保护', () => {
  const a: TextNode = { id: 'a', front: 'A', back: 'B' }; const b: TextNode = { id: 'b', front: 'C', children: [a] }; a.children = [b];
  assert.equal(formatChildren([a]), '- A → B\n  - C');
  assert.equal(formatChildren([{id:'1',front:'1',children:[{id:'2',front:'2',children:[{id:'3',front:'3',children:[{id:'4',front:'4'}]}]}]}]), '- 1\n  - 2\n    - 3');
});
test('正向、反向、填空内容与提示词', () => {
  const c = assembleContent('id','Q','A',[]);
  assert.equal(c.answer, 'A'); assert.equal(assembleContent('i','Q','A',[],true).front, 'A');
  assert.equal(assembleContent('i','Q','A',[],true).answer, 'Q');
  assert.match(assembleContent('i','[…]','',[],false,'完整上下文').answer, /完整/);
  const m = gradeMessages(c, 'my response'); assert.match(m[0].content, /0-100/); assert.equal(JSON.parse(m[1].content).用户回答, 'my response');
  assert.match(quizMessages(c)[0].content, /JSON/);
});
const valid = { question:'题目', options: ['A','B','C','D'].map(id => ({id,text:`选项${id}`})), correctAnswers:['A','C'], explanation:'解析' };
test('多选 JSON 支持代码围栏、前后说明', () => {
  assert.deepEqual(parseQuiz('```json\n'+JSON.stringify(valid)+'\n```'), valid);
  assert.deepEqual(parseQuiz('结果：'+JSON.stringify(valid)+' 完毕'), valid);
});
test('拒绝空 JSON、错误选项、重复/越界答案', () => {
  for (const raw of ['oops','null','{}',JSON.stringify({...valid,options:[]}),JSON.stringify({...valid,correctAnswers:[]}),JSON.stringify({...valid,correctAnswers:['E']}),JSON.stringify({...valid,correctAnswers:['A','A']}),JSON.stringify({...valid,question:3})]) assert.throws(() => parseQuiz(raw));
});
test('单选、多选精确判分', () => {
  assert.equal(quizScore(['C','A'], ['A','C']),100); assert.equal(quizScore(['A'],['A','C']),0); assert.equal(quizScore(['A','B'],['A']),0); assert.equal(quizScore(['B'],['B']),100);
});
