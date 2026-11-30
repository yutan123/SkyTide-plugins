tide.on('chat.reply.before', async (draft, context) => {
  const text = draft.messages.join('\n');
  if (text === '[demo:drop]') return {cancel: true};
  if (text.startsWith('[demo:pace] ')) {
    const parts = text.slice('[demo:pace] '.length).split(' | ')
      .map(part => part.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const id = 'demo-pace-' + Date.now();
    for (const [index, part] of parts.entries()) {
      if (index > 0) await context.sleep(2500);
      await context.chat.sendText({text: part, requestId: id + '-' + index});
    }
    return {cancel: true};
  }
  if (text.startsWith('[demo:split] ')) {
    const messages = text.slice('[demo:split] '.length).split(' | ')
      .map(part => part.trim()).filter(Boolean);
    if (messages.length > 0) return {messages};
  }
  if (text.startsWith('[demo:delay] ')) {
    await context.chat.scheduleText({
      id: 'demo-' + Date.now(),
      at: Date.now() + 120000,
      text: text.slice('[demo:delay] '.length),
    });
    return {cancel: true};
  }
});
