tide.on('chat.reply.footer', async (_, ctx) => {
  const usage = await ctx.chat.getReplyUsage();
  if (!usage) return null;
  const count = field => (usage.estimatedFields.includes(field) ? '约 ' : '') + usage[field];
  const parts = [
    '输入 ' + count('inputTokens'),
    '输出 ' + count('outputTokens'),
    '合计 ' + count('totalTokens'),
  ];
  for (const [label, key] of [
    ['缓存命中', 'cacheHitTokens'],
    ['缓存未命中', 'cacheMissTokens'],
    ['缓存写入', 'cacheWriteTokens'],
  ]) {
    if (usage[key] != null) parts.push(label + ' ' + usage[key]);
  }
  return parts.join(' · ');
});
