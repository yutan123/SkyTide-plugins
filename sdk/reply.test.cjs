'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createMock} = require('./mock.cjs');

const clean = obj => JSON.parse(JSON.stringify(obj));
const draft = messages => ({botId: 'bot', messages, hasMedia: false, hasInnerThought: false});
const deliver = (mock, messages, token = 'reply-scope') => mock.dispatch('event', 'chat.reply.before', {
  __tideEvent: true, contextToken: token, payload: draft(messages),
});

test('scoped wait chunks long delays without losing scope and stops on cancellation', async () => {
  let rejectWait = false;
  const mock = createMock({handlers: {
    'runtime.sleep': () => { if (rejectWait) throw new Error('context ended'); },
    'chat.sendText': () => ({messageId: 'sent'}),
  }});
  mock.load(`tide.on('chat.reply.before', async (_, ctx) => {
    await ctx.sleep(125000);
    await ctx.chat.sendText({requestId: 'after', text: 'after'});
  });`);
  await deliver(mock, []);
  assert.deepEqual(mock.calls.map(({method, args}) => [method, args.ms, args.contextToken]), [
    ['runtime.sleep', 60000, 'reply-scope'],
    ['runtime.sleep', 60000, 'reply-scope'],
    ['runtime.sleep', 5000, 'reply-scope'],
    ['chat.sendText', undefined, 'reply-scope'],
  ]);
  rejectWait = true;
  await assert.rejects(deliver(mock, []), /context ended/);
  assert.equal(mock.calls.length, 5);
});

test('example rewrites or cancels a draft and schedules delayed replacement', async () => {
  const mock = createMock({handlers: {
    'chat.scheduleText': args => ({id: args.id, status: 'pending'}),
  }});
  mock.load(fs.readFileSync(path.join(__dirname, '../examples/reply_interceptor/main.js'), 'utf8'));
  assert.deepEqual(clean(await deliver(mock, ['ordinary'])), draft(['ordinary']));
  assert.deepEqual(clean(await deliver(mock, ['[demo:split] first | second'])), {messages: ['first', 'second']});
  assert.deepEqual(clean(await deliver(mock, ['[demo:drop]'])), {cancel: true});
  assert.deepEqual(clean(await deliver(mock, ['[demo:delay] later'])), {cancel: true});
  const [call] = mock.calls;
  assert.equal(call.method, 'chat.scheduleText');
  assert.equal(call.args.contextToken, 'reply-scope');
  assert.equal(call.args.text, 'later');
  assert.ok(call.args.at > Date.now());
});

test('batch validates every item before sending and preserves order and scope', async () => {
  const mock = createMock({handlers: {'chat.sendText': args => ({messageId: args.requestId})}});
  mock.load(`tide.on('chat.reply.before', (draft, ctx) => ctx.chat.sendTextBatch(
    draft.messages.map(text => ({text, requestId: text, contextToken: 'forged'}))
  ));`);
  await assert.rejects(deliver(mock, ['same', 'same']), /duplicate requestId/);
  await assert.rejects(deliver(mock, ['valid', ' ']), /Invalid text/);
  assert.equal(mock.calls.length, 0);
  assert.deepEqual(clean(await deliver(mock, ['first', 'second'])), [{messageId: 'first'}, {messageId: 'second'}]);
  assert.deepEqual(mock.calls.map(({args}) => [args.requestId, args.contextToken]), [
    ['first', 'reply-scope'], ['second', 'reply-scope'],
  ]);
  const many = Array.from({length: 32}, (_, index) => 'part-' + index);
  assert.deepEqual(clean(await deliver(mock, many)), many.map(messageId => ({messageId})));
});

test('paced example sends each segment after the requested spacing', async () => {
  const mock = createMock({handlers: {
    'runtime.sleep': () => null,
    'chat.sendText': args => ({messageId: args.requestId}),
  }});
  mock.load(fs.readFileSync(path.join(__dirname, '../examples/reply_interceptor/main.js'), 'utf8'));
  assert.deepEqual(clean(await deliver(mock, ['[demo:pace] one | two | three'])), {cancel: true});
  assert.deepEqual(mock.calls.map(({method, args}) => [method, args.text ?? args.ms]), [
    ['chat.sendText', 'one'], ['runtime.sleep', 2500],
    ['chat.sendText', 'two'], ['runtime.sleep', 2500],
    ['chat.sendText', 'three'],
  ]);
});
