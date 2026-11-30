# SkyTide 平台编辑器

平台编辑器由 SkyTide App 内置，位于已安装插件列表底部，不能卸载或单独更新。卡片的开关默认开启，只控制是否向机器人提供平台编辑工具，不影响第三方插件的 `tide.platform.execute`。开启后，机器人的普通编辑不需要逐次确认；需要用户输入、选择文件或提供凭据的操作仍使用原生界面。下面的逐次确认规则只适用于第三方插件。内置 ID `skytide.builtin.platform-editor` 保留，不可用于第三方插件包。

插件在清单中把 `platform.editor` 加入 `permissions` 和 `requiredCapabilities`，通过 `tide.platform.execute(operation, args)` 使用。建议从用户主动操作（例如聊天命令）进入；不要从通知、定时任务、启动钩子或循环中自动弹窗。运行环境必须在 App 前台，每次请求由宿主原生界面显示真实来源，用户确认后才读写；取消、离开前台或超时不会将待确认内容保存为草稿。同时只处理一个请求。

成功返回 `{ok: true, ...}`，取消或操作不成立返回 `{ok: false, error}`；缺少清单权限或插件实例失效时也可能抛出桥接错误。不要自动重试被拒绝的操作。具体参数见 [TypeScript 声明](../sdk/index.d.ts)。

| 模块 | 操作与限制 |
| --- | --- |
| 表情包 | `stickers.add/update/delete`。上传 PNG、JPEG、GIF、WebP（至多 4 MiB、1200 万像素）；小图可直接传 `imageBase64`，如超出插件桥接消息限制则让用户选图。用 `category` 设置分类、`enabled` 启停。新增会返回编号，已有表情包可在设置中复制编号。没有单张名称、搜索、预览或导出接口。 |
| 世界书 | `worldBook.list/add/update/delete`。插件需传 `robotId`；可编辑内容、标题、分类、关键词和优先级。列表最多 50 条，单条内容最多返回 2000 个字符。不再提供单条注入开关。 |
| 机器人 | `robot.update`。修改名称、人格设定、说话方式、头像、聊天背景、主模型和备用模型；模型传已配置的聊天提供商编号，空字符串清除指定模型。头像和背景传 `pick`（用户选图）或 `clear`，不接收文件路径。 |
| API 提供商 | `providers.list/add/update`。列表返回已配置的聊天、语音识别和语音合成提供商及其模型，不从远端导入模型。API Key 仅显示掩码：首尾各三位，中间为星号；短密钥全部遮挡。新增时宿主直接请用户输入 Key；更换地址或 Key 时传 `replaceKey: true`，不允许旧 Key 跟随新地址。Key 不作为参数或返回值。 |
| Skill | `skills.list/install/update`。用户通过系统选择器导入 Markdown/ZIP；安装或更新后默认停用，敏感工具不继承授权。 |
| MCP | `mcp.list/add/update/connect/tool`。新增默认停用；连接仅发现工具，不执行工具；通过编辑器新增/发现的新工具须另行启用。移到新地址会清除已有凭据和工具授权。传 `replaceKey: true` 由用户在原生框输入 Bearer Token。不支持把 MCP 调用代理给插件。 |
| 定时任务 | `tasks.list/add/update/delete`。指定机器人、标题、未来时间（ISO 8601，未写时区时按设备本地时间），可选 `prompt`、`frequency: 'once' / 'daily'`、`enabled`。启用过期任务时请提供新的未来时间。宿主会返回原生闹钟是否注册成功，不代表任务已经执行。 |
| 主动联系 | `proactive.get/update`。全局启停和最短/最长间隔，范围 1–1440 分钟；不立即发起联系。 |
| 界面 | `appearance.update`，`theme` 可用 `default/wechat/qq/telegram`。开发插件自有界面仍用[配置表单](CONFIGURATION.md)、[消息快捷操作](MESSAGE_ACTIONS.md)和[界面外观插件](INTERFACE_THEME.md)，不用平台编辑权限替代其它权限。 |
| 通用弹窗 | `user.request`，传 `title`、`message` 和可选 `fields`，成功后以 `values` 返回输入。支持单行文字、多行文字、数字、开关、单选、多选，最多六项。一般输入会回传给发起者，不可用于收集密码、API Key 或其他凭据。 |

机器人使用 `skytide_edit` 和独立的 `skytide_ask_user`；普通编辑不要求逐次确认。机器人只能修改自身设置和所属世界书、定时任务。

## 最小示例

可直接打包[示例插件](../examples/platform_editor/)，安装并启用后在聊天里发送 `/tideappearance`。插件不会在启动时弹窗。

```js
// 只在用户主动点击或提交命令时调用。
const response = await tide.platform.execute('user.request', {
  title: '选择界面',
  message: '你想把 SkyTide 切换到哪一种界面？',
  fields: [{
    id: 'theme', label: '界面', type: 'single', required: true,
    options: ['default', 'wechat', 'qq', 'telegram'],
  }],
});
if (response.ok) {
  // 用户选择后，宿主还会显示实际修改的确认弹窗。
  const changed = await tide.platform.execute('appearance.update', {
    theme: response.values.theme,
  });
  if (!changed.ok) throw new Error(changed.error);
}
```
