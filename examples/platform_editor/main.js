tide.registerCommand('tideappearance', async () => {
  const reply = await tide.platform.execute('user.request', {
    title: '选择界面',
    message: '你想把 SkyTide 切换到哪一种界面？',
    fields: [{
      id: 'theme',
      label: '界面',
      type: 'single',
      required: true,
      options: ['default', 'wechat', 'qq', 'telegram'],
    }],
  });
  if (!reply.ok) return reply;
  return tide.platform.execute('appearance.update', {theme: reply.values.theme});
});
