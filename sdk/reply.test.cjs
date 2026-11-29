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
