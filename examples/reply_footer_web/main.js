tide.on('chat.reply.footer', async (_, ctx) => {
  const usage = await ctx.chat.getReplyUsage();
  if (!usage || usage.totalTokens == null) return null;
  const text = '合计 ' +
    (usage.estimatedFields.includes('totalTokens') ? '约 ' : '') +
    usage.totalTokens + ' Token';
  if (!tide.capabilities.includes('chat.reply.footer.card')) return text;
  return {
    type: 'web',
    entry: 'web/footer.html',
    width: 220,
    height: 64,
    transparent: true,
    text,
    data: {text},
  };
});
