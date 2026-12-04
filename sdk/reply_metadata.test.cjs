'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {createMock} = require('./mock.cjs');

const event = {
  __tideEvent: true, contextToken: 'scope-42',
  payload: {botId: 'bot-1', replyId: 'reply-1'},
};
const call = host => host.dispatch('event', 'chat.reply.footer', event);

test('footer hook passes original payload and defaults to no footer', async () => {
  const host = createMock();
  assert.equal(await call(host), null);
  host.load(`
    tide.on('chat.reply.footer', () => 'count');
    tide.on('chat.reply.footer', ({replyId}) => {
      if (replyId !== 'reply-1') throw new Error('missing original reply id');
    });
  `);
  assert.equal(await call(host), 'count');
  host.load("tide.on('chat.reply.footer', () => ({text: 'count', color: '#3978C5'}))");
  assert.deepEqual(await call(host), {text: 'count', color: '#3978C5'});
  host.load(`
    tide.on('chat.reply.footer', () => {
      if (!tide.capabilities.includes('chat.reply.footer.card')) throw new Error('missing capability');
      return {type: 'web', entry: 'web/footer.html', transparent: true, data: {count: 2}};
    });
  `);
  assert.deepEqual(await call(host), {
    type: 'web', entry: 'web/footer.html', transparent: true, data: {count: 2},
  });
  host.load("tide.on('chat.reply.footer', () => null)");
  assert.equal(await call(host), null);
});

test('example shows actual zero, estimates and never exposes unknown cache as zero', async () => {
  const host = createMock({handlers: {'chat.getReplyUsage': () => ({
    inputTokens: 20, outputTokens: 5, totalTokens: 25, cacheHitTokens: 0,
    cacheMissTokens: null, cacheWriteTokens: null, estimatedFields: ['outputTokens'],
  })}});
  host.load(fs.readFileSync(path.join(__dirname, '../examples/reply_footer/main.js'), 'utf8'));
  assert.equal(await call(host), '输入 20 · 输出 约 5 · 合计 25 · 缓存命中 0');
  assert.deepEqual(host.calls[0].args, {contextToken: 'scope-42'});
});

test('Web footer example passes only its display data and a fallback', async () => {
  const host = createMock({handlers: {'chat.getReplyUsage': () => ({
    totalTokens: 25, estimatedFields: ['totalTokens'],
  })}});
  host.load(fs.readFileSync(path.join(__dirname, '../examples/reply_footer_web/main.js'), 'utf8'));
  assert.deepEqual(await call(host), {
    type: 'web', entry: 'web/footer.html', width: 220, height: 64, transparent: true,
    text: '合计 约 25 Token', data: {text: '合计 约 25 Token'},
  });
});

test('current bot readers forward only the scoped context', async () => {
  const methods = ['getVitals', 'getEncounterDays', 'getTodayQuote', 'getTodayDiary'];
  const host = createMock({handlers: Object.fromEntries([
    ...methods.map(name => ['chat.' + name, () => null]),
    ['chat.getReplyUsage', () => null],
  ])});
  host.load(`tide.on('chat.reply.footer', async (_, ctx) => {
    for (const name of ${JSON.stringify(methods)}) {
      await ctx.chat[name]();
      await tide.chat[name](ctx);
    }
    await tide.chat.getReplyUsage(ctx, {messageId: 'msg-1'});
  })`);
  assert.equal(await call(host), null);
  assert.deepEqual(host.calls.map(({method, args}) => [method, args]), [
    ...methods.flatMap(name => Array.from({length: 2}, () => ['chat.' + name, {contextToken: 'scope-42'}])),
    ['chat.getReplyUsage', {messageId: 'msg-1', contextToken: 'scope-42'}],
  ]);
});
