# NGA 图片上传辅助

一个油猴脚本（UserScript），优化 NGA 论坛发帖/编辑时的图片上传体验。

## 功能

- **上传模式三选一**：`压缩(pngquant)`（默认）、`不压缩(原图)`、`转webp`
  - 会同时写入站点「默认设置上传附件」的默认值，勾选自动上传也能生效
  - 自动把该附件的水印切换为「无水印」
- **图片自动折叠**：站内附件图插入编辑器时用 `[collapse=图片]` 包裹
  - 批量上传只折叠成一块，不会一张图一个折叠
  - 切换到可视化编辑器时保留原有 BBCode，不做改动
- **可视化编辑器加载看门狗**：切到可视化编辑器后先探测 iframe 是否已初始化；若检测不到响应（白屏），自动补发初始化消息，最多补发 3 次，不会自动切回传统编辑器，也不会在编辑器已就绪时重置正文
- **可视化编辑器「展开」按钮修复**：站点收到 `wysiwygEditorReciveHeight` 时会校验 iframe origin 是否等于 `__IMG_BASE`，域不一致时高度消息被丢弃；脚本直接监听高度消息并设置 iframe 高度，编辑区大小切换恢复正常
- **批量删除附件**：右下角按钮批量删除当前已上传的全部附件
  - 删除前弹出可取消的二次确认，取消则不会发送任何删除请求
  - 删除完成后在页面顶部显示自动消失的非阻断消息条，成功、部分失败、全部失败均有明确提示；不再弹出删除成功后的原生 `alert` 确认框
  - 绕过站点串行队列，改为并行 `fetch(keepalive)`，删除速度显著提升，关闭页面后请求仍会继续完成
  - 单个附件失败不会影响其他附件：自动重试，仍失败则恢复该附件行并提示；未完成任务会存到本地，下次打开 NGA 自动续传
  - 兼容站点以 HTML 包裹 `script_muti_get_var_store={...}` 形式返回的删除结果；已不存在的附件视为删除成功
- **右下角控制面板**：上传模式、折叠开关、批量删除三个按钮，模式与折叠状态本地保存

## 三种模式怎么选

| 模式 | 优点 | 缺点 |
|---|---|---|
| 压缩(pngquant) | 近乎无损、保透明、体积小 | 颜色量化到 256 色，渐变易出色带 |
| 转webp | 体积最小 | 有损，线条和文字可能发虚 |
| 不压缩 | 想保原文件 | 服务端仍转 webp，基本等于转webp |

## 安装

任选一个来源安装：

- [GreasyFork](https://greasyfork.org/zh-CN/scripts/610822)
- [OpenUserJS](https://openuserjs.org/scripts/kvassjuice/NGA_图片上传默认原图_压缩(pngquant)_转webp_切换)
- [GitHub Raw](https://raw.githubusercontent.com/kvassjuice/nga-image-upload-helper/main/nga-image-upload-helper.user.js)

安装后打开 NGA 发帖页，右下角出现 `上传图片：压缩(pngquant)`、`图片折叠：开`、`批量删除附件` 三个按钮即为生效。

## 说明

- 支持域名：`nga.cn`、`bbs.nga.cn`、`nga.178.com`、`ngabbs.com`、`ngacn.cc` 及其子域
- 「不压缩」会提交 `auto_size=0`，但 NGA 服务端仍会把图片转成 webp，无法得到字节级原图
- 折叠逻辑依赖正文插入位置：如果上传过程中手动移动了光标，后续图片可能不会并入同一折叠块

## 更新

脚本 `@downloadURL` / `@updateURL` 指向本仓库，Tampermonkey 会自动检查更新；各分发站点也会通过 GitHub push webhook 自动同步。

发版流程：修改脚本并提升 `@version` → 推送到 `main` → GreasyFork / OpenUserJS 自动同步新版本 → 油猴按 `@updateURL` 自动更新。

## 许可证

[MIT](https://opensource.org/licenses/MIT)
