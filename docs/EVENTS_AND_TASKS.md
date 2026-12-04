# 消息事件与持久任务

常驻任务、AI 文本生成、私有文档数据库与命令接口见[常驻任务、AI 与文档数据库](WORKERS_AI_DATABASE.md)。

插件在 `manifest.json` 中声明 `hooks`；声明 `requiredCapabilities` 可让不支持这些能力的宿主在导入时拒绝安装。

```json
{
  "permissions": ["chat.read", "chat.send", "tasks"],
  "hooks": ["chat.message", "task.trigger"],
  "requiredCapabilities": ["events.chat", "tasks"]
}
```

以上字段合并到完整清单中使用。插件默认对全部机器人启用，包括新建机器人；用户可在插件管理页取消勾选部分机器人。查询、发送、消息事件和任务都遵守这一范围。

## 消息事件

`chat.message` 在当前运行引擎收到用户消息插入事件时触发，`chat.sent` 对应其它角色的消息插入事件。需要 `chat.read` 权限。由插件发送的消息不再次触发插件消息事件，避免递归。

处理函数的第一个参数为 `{botId, messageId, message}`，其中 `message` 只包含 `id`、`role`、`type`、`content`、`timestamp`。第二个参数是绑定该机器人的上下文：

```javascript
tide.on('chat.message', async (event, context) => {
  const recent = await context.chat.getRecentMessages({limit: 10});
  await tide.log(`当前会话最近 ${recent.length} 条消息`);
});
```

`context.chat.getBotInfo()`、`getRecentMessages({limit})`、`getUnreadCount()` 需要 `chat.read`。最近消息按时间和 ID 倒序返回，默认 20 条，最多 100 条。查询不接受机器人 ID。上下文在处理结束、插件停用或机器人被排除后失效，不能缓存起来用于稍后调用。`app.ready` 等普通生命周期事件没有会话上下文。

消息事件来自当前引擎内的消息总线，不是持久订阅，也不补发历史消息；前后台引擎各自处理本引擎收到的消息；同一插件、机器人、事件和消息 ID 使用 SQLite 去重，记录保留七天。应用退出期间的消息不保证送达，已领取事件即使处理失败也不重投。宿主最多同时接收 32 个待处理事件，超过上限的事件会丢弃。业务不能依赖逐条必达。

## 持久任务

工具调用或带会话上下文的事件可以使用 `context.tasks`：

```javascript
tide.registerTool('remind', async (args, context) => {
  await context.tasks.schedule({
    id: args.id,
    at: Date.now() + 60000,
    payload: {text: args.text}
  });
  return {scheduled: true};
});

tide.on('task.trigger', async (event, context) => {
  await context.chat.sendText({
    text: event.payload.text,
    requestId: `task-${event.id}`
  });
});
```

工具仍须在清单的 `tools` 中声明其参数 schema。发送需要额外的 `chat.send` 权限。

- `schedule({id, at, payload, intervalMs?})` 返回 `{id, status: 'pending'}`。`at` 为毫秒 Unix 时间，必须在当前时间到未来一年内。
- ID 允许 1～128 个英文字母、数字、下划线、点和连字符，在同一插件内唯一；重复 ID 会报错，不覆盖旧任务。
- `payload` 必须可 JSON 序列化，编码后最多 16 KiB。每个插件最多 100 个等待或运行中的任务。
- `cancel(id)` 取消当前机器人的等待或运行中任务，成功返回 `true`；不存在、已结束或属于其它机器人时返回 `false`。取消使运行任务的会话上下文失效，已完成的外部副作用不会回滚。
- `task.trigger` 收到 `{id, botId, scheduledAt, payload}`，上下文绑定任务所属机器人。

任务保存在 SQLite 中，前台启动、前台分钟心跳和后台服务心跳会领取到期任务，每次最多处理 8 个。应用和后台服务停止时不会唤醒系统，时间表示最早执行时间，不保证准点执行。

任务领取使用事务和十分钟租约，进程中断后可重新领取，最多三次领取；单次任务的普通处理异常直接结束为失败；周期任务记录错误并进入下一周期。停用插件、删除机器人或排除机器人会让执行检查失败。卸载插件会清除其任务。终态记录在后续任务结束时清理，保留窗口为到期时间起 30 天。

中断恢复可能重复进入处理函数。发送时应使用稳定的 `requestId`，其它外部副作用由插件自行实现幂等。

## 本地协议测试

```sh
node --test sdk/events.test.cjs
```

mock 要求显式提供宿主 API handler，验证上下文绑定与错误传递；不模拟 Android 服务、SQLite 恢复或真实权限隔离。

## 周期任务与修改

周期任务需要 `tasks` 权限、`task.trigger` Hook 和 `tasks.recurring` 能力。`schedule` 增加 `intervalMs`，范围为 60000～31536000000 毫秒；省略或设为 0 表示单次任务。周期基于到期时间保持固定节拍，执行完成后进入当前时间之后的下一个周期；错过的周期不逐个补跑。处理失败也进入下一周期；单个周期因进程中断最多重新领取三次，达到上限时记录错误并跳到下一周期。

```javascript
await context.tasks.schedule({
  id: 'hourly', at: Date.now() + 60000,
  intervalMs: 3600000, payload: {text: '定时提醒'}
});
await context.tasks.update({id: 'hourly', intervalMs: 7200000});
const statuses = await context.tasks.list();
await context.tasks.cancel('hourly');
```

`update({id, at?, payload?, intervalMs?})` 原子修改属于当前机器人的等待任务，至少提供一个修改字段，返回是否成功；正在执行和终态任务返回 `false`。`at` 和 `payload` 沿用 schedule 的校验规则；`intervalMs: 0` 将等待中的周期任务改为单次任务。省略字段保持原值，修改周期不会自动调整已保存的 `at`。

`list()` 返回最近到期的最多 100 条记录，字段为 `id/due_at/state/attempts/error/interval_ms`。`interval_ms` 为 0 表示单次任务；`attempts` 表示当前周期的领取次数。任务和私有文件在插件更新后保留，卸载时清除。

周期发送的幂等键应包含计划时间，例如 `requestId: 'task-' + event.id + '-' + event.scheduledAt`，这样不同周期可以分别发送，中断重试仍使用相同键。时间表示最早执行时间，应用和后台服务退出期间不会唤醒系统。

## 发出前拦截机器人回复

清单声明 `hooks: ["chat.reply.before"]`，并把 `chat.reply.intercept` 加到
`permissions` 和 `requiredCapabilities`。插件必须启用并作用于当前机器人。
此事件在普通聊天及共用模型管线的后台主动联系、定时生成等回复中触发，
发生在回复首次展示和写入之前；不会重写历史消息，也不拦截插件自己另发的消息。
启用拦截后，仍可流式请求模型，但原始字词不会直接显示在聊天中。

- `draft.messages` 是当前待发的正文数组；没有内心独白正文、媒体路径或模型凭据。
  `hasInnerThought` / `hasMedia` 只表示相应内容是否存在。
- 返回 `{messages: ["改写后的第一条", "第二条"]}` 可以改写、增删和重排正文。
  空数组只移除正文；`hideMedia: true` 和 `hideInnerThought: true` 可分别去掉媒体和独白。
  返回 `{cancel: true}` 取消整轮原回复，不会触发其 `chat.sent`。
- 不返回值表示放行。建议每个插件只注册一个此事件处理器。
  多个插件按 `eventPriority` 从高到低处理，同优先级按插件 ID 排序。
  异步回调不设总等待时限；回复会等处理器返回才继续。用户取消回复时，宿主停止等待并撤销该次调用上下文。
  错误或非法结果保留上一份有效回复，同步 JS 的执行预算不变。
  改写后的正文不设条数上限，每条最多 16,000 字符，总长最多 64,000 字符。
- `context.chat.sendTextBatch([{text, requestId}, ...])` 依序另外发送文字消息，不设固定条数上限，
  需要 `chat.send`。请求 ID 不能重复。批量发送不是原子的，失败前已发送的消息不会撤回。
- `context.chat.scheduleText({id, at, text})` 需要 `chat.send` 和 `tasks`，无需声明
  `task.trigger`；建议在 `requiredCapabilities` 中声明 `chat.scheduleText`。传入未来的
  Unix 毫秒时间（JavaScript 安全整数），不设最远排程期限。文本最长 4,000 字符，任务 ID 最长 85 字符。
  可通过 `context.tasks.list()` 查看，`context.tasks.update({id, at})` 改期，
  `context.tasks.cancel(id)` 取消。普通 `tasks.schedule` 建立的事件任务仍只允许排到一年内；
  用 `tasks.update` 将普通任务改期到一年以后不会生效。任务保存在本地，在应用或持久服务的任务轮询中投递，
  不保证准点；应用和服务都不运行时，会在下次轮询时处理，不会为此单独唤醒 Android。
- 取消原回复不会撤销插件已经执行的发送、排程或模型工具操作。应用运行时可在回调内
  逐条 `await context.chat.sendText(...)`，并用 `await context.sleep(ms)` 在各段之间等待。
  拦截回调的 `context.sleep` 不设固定时长上限，取消回复会结束这次等待；全局 `tide.sleep` 的规则不变。
  长延迟或需要跨重启时，为每段设置不同的 `at`，
  并在排程成功后才取消原回复，无需让回调一直挂起。

可参考 `examples/reply_interceptor`。示例仅处理带有演示标记的机器人正文。

## 回复页脚、Token 用量和机器人生活数据

- `chat.reply.footer`：在 manifest 的 `hooks` 和 `permissions` 声明同名项。监听 `tide.on('chat.reply.footer', async ({botId, replyId}, ctx) => ...)`，返回最多 240 字符的单行纯文本，或返回 `{ text: '合计 50 Token', color: '#3978C5' }` 自定义文字颜色。颜色只接受 `#RRGGBB`，省略或无效时使用当前主题的默认页脚颜色；兼容旧版客户端时请返回纯文本。也可返回 `null` / 不返回任何内容。一个插件注册多个处理器时，每个都收到原始事件；最后一个显式返回值生效，`null` 可清空先前结果。不同插件的页脚按插件优先级显示。该钩子只用于产生当前回复页脚，不改正文，不进入模型上下文；分段时只在最后一条下显示。用户可长按单条页脚删除，不影响正文、其他页脚或用量统计。钩子超时或报错不会阻止回复。
- `chat.usage.read`：`ctx.chat.getReplyUsage()` 在页脚钩子里读取当前轮；在有聊天上下文的其他事件或工具里，可用 `getReplyUsage({messageId})` 查询同一机器人的历史助手消息。包括 `requestCount`、`inputTokens`、`outputTokens`、`totalTokens`、`cacheHitTokens`、`cacheMissTokens`、`cacheWriteTokens` 和 `estimatedFields`。用量汇总该轮的模型请求（包括工具调用后的续写），不包含语音合成或插件自己的请求。缓存属于输入统计，不能再加进合计；缓存值 `0` 表示已知为零，`null` 表示至少一笔缺失或不能确定。旧消息没有记录时返回 `null`；删掉存有元数据的末条消息也会删掉该轮页脚和用量。
- `chat.botData.read`：`ctx.chat.getVitals()` 返回已保存的角色模拟数据，包括心情、压力、身高/体重/体温/心率、健康状态、步数，以及已结束睡眠的分钟数（按结束日归属）。日期和时间以设备当地时间为准，时间戳为 Unix 毫秒。当天未记录步数/睡眠时返回 `null`，不会将昨日记录当成今天。
- 同一权限下，`ctx.chat.getEncounterDays()` 返回相遇天数（创建当天算第 1 天）；`getTodayQuote()` 返回 `{date, text}`；`getTodayDiary()` 返回 `{date, content, createdAt, updatedAt}`。尚未生成的今日一言及日记返回 `null`，读取不会触发生成。所有接口都只读取有效聊天上下文中的当前机器人，不能传入其他机器人 ID。

也可以使用对应的 `tide.chat.*(ctx, ...)` 方法。建议在 manifest 的 `requiredCapabilities` 同步声明所用能力；Token 页脚见 `examples/reply_footer`。

#### 在回复末尾嵌入卡片

卡片继续使用同一个 `chat.reply.footer` 钩子。不同插件的文字和卡片按插件优先级依次纵向排列，每项都可以独立长按删除。

```js
tide.on('chat.reply.footer', async (_, ctx) => {
  const usage = await ctx.chat.getReplyUsage();
  if (!usage) return null;
  const text = `合计 ${usage.totalTokens} Token`;
  if (!tide.capabilities.includes('chat.reply.footer.card')) return text;
  return {
    type: 'web',
    entry: 'web/footer.html',
    width: 280,
    height: 100,
    transparent: true,
    text, // WebView 不可用时显示
    data: { totalTokens: usage.totalTokens },
  };
});
```

- `type: 'card'` 由宿主绘制，可传 `title`、`text`、`color`、`width`、`height`、`transparent`；标题和正文至少有一项。省略高度时按内容排版。
- `type: 'web'` 在 Android 的聊天列表内打开当前插件包中的 `.html` 入口，入口所在目录及其子目录可放 CSS、JS 和图片等静态资源。通过 `window.tideFooterData` 读取本次页脚的 JSON 数据（最多 16 KiB）。页面可使用 DOM 和 CSS 自定义布局，设置 `transparent: true` 并让 HTML 和 body 保持透明可露出聊天背景。内嵌页面没有 `tideUI` 或宿主权限桥，不访问外部网络。插件停用、卸载、版本不匹配、加载失败或平台不支持时显示备用文字。
- 尺寸使用逻辑像素：宽度 80–720，且不超过可用聊天宽度；高度 48–720，Web 默认 160。未填宽度时使用可用宽度。卡片保存在回复展示数据里，不进入模型上下文。
- 只支持新版宿主的插件可以在 `requiredCapabilities` 声明 `chat.reply.footer.card`；兼容旧版时请按上例在运行时探测并回退到文字。不需要新增权限；读取 Token 仍额外需要 `chat.usage.read`。完整示例见 `examples/reply_footer_web`。
