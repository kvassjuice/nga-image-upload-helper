# NGA 图片上传辅助

一个油猴脚本（UserScript），优化 NGA 论坛发帖/编辑时的图片上传体验。

## 功能

- **上传模式三选一**：`压缩(pngquant)`（默认）、`不压缩(原图)`、`转webp`
  - 会同时写入站点「默认设置上传附件」的默认值，勾选自动上传也能生效
  - 自动把该附件的水印切换为「无水印」
- **图片自动折叠**：站内附件图插入编辑器时用 `[collapse=图片]` 包裹
  - 批量上传只折叠成一块，不会一张图一个折叠
  - 切换到可视化编辑器时保留原有 BBCode，不做改动
- **附件裂图/间歇不可见防护**：插入附件时如果点到缩略图尺寸（`.thumb.jpg` / `.medium.jpg` / `.thumb_s.jpg` / `.thumb_ss.jpg`），自动还原为「完整大小」原图链接
  - 浏览帖子时：NGA 懒加载属性（`data-srclazy` / `data-srcnolazy`）若指向缩略图后缀，提前改回完整大小原图
  - 可见区域（或长时间隐藏）的附件图若卡在 `about:blank` 没有开始加载，直接加载原图，不依赖 NGA 懒加载 Observer 的触发时机
  - 缩略图加载失败自动切换完整大小；完整大小因刚上传后 CDN 未同步而失败时，退避重试最多 3 次（带防缓存参数），不需要手动刷新
  - 兼容 `./mon_YYYYMM/DD/xxx` 与 `https://img.nga.cn/attachments/mon_...` 两种附件地址写法，重复引用/重复上传的多张图分别处理
- **可视化编辑器加载看门狗**：切到可视化编辑器后通过 ping/pong 与编辑器内部脚本握手确认就绪；仅当站点初始化消息丢失（白屏）时由脚本补发初始化消息，不再用 `returnContentToParent` 盲探测（避免 iframe 内报错或用空正文覆盖父页面文本框）
- **传统/可视化编辑器互换修复**：
  - 修复重复切换后每次 `loadContentFromParentFrame` 都重新 `sceditor.create` 导致出现多个工具栏/编辑区、后续输入写入错误实例的问题，重复加载只复用已有实例并同步正文
  - 修复 `[size=130%]` 等百分比字号在每次切换后被按计算像素取整成 140%/150% 的字号漂移，保留原始 `[size=...]` 写法
  - 编辑器 iframe 内只安装编辑器自身修复，不再运行发帖页/读帖页的扫描与 UI 逻辑；切换后双向编辑内容保持一致、无控制台报错
- **可视化编辑器「展开/切换编辑区域大小」按钮修复**：
  - 脚本直接监听 `wysiwygEditorReciveHeight` 高度消息并同步 iframe 高度，绕开站点 origin 校验；用内联 `!important` 写入高度并解除 `max-height` 夹制，即使页面样式用 `iframe { height: ... !important }` 覆盖也能正常切换（500px / 800px）
  - 编辑器内部脚本重写 `setheight` 命令：按 iframe 实际视口高度（而非 SCEditor 容器高度）决定 500/800 目标档位，并显式发送高度消息；修复 iframe 初始为 50em/800px 或容器高度与视口不一致时第一次点击算出相同目标高度、看起来没反应的问题
  - 同时原位修改已创建实例的 `inst.commands.setheight`：SCEditor 在构造时把全局命令深拷贝到实例，脚本晚于编辑器初始化注入时只改全局命令不会影响已生成的工具栏按钮；现改为同时 patch 现有实例与后续新建实例
- **批量删除附件（勾选后仅删所选）**：每个可删除附件行左上角有勾选框，右下角有「全选附件」与「批量删除所选（N）」按钮
  - 只删除已勾选的附件，未勾选项不会被删除也不会发送请求；空选时只提示不弹确认框
  - 「全选附件」显示 `已选 x/y`，自动同步全选/半选（indeterminate）状态；新增附件行自动补勾选框且默认不勾选；站点复用附件行时会重置勾选避免误删
  - 删除期间锁定全部勾选框与全选框，防止请求进行中改动选择；删除完成后按剩余附件重新同步勾选状态
  - 删除前弹出可取消的二次确认（提示会保留未勾选项），取消则不会发送任何删除请求
  - 删除完成后在页面顶部显示自动消失的非阻断消息条，成功、部分失败、全部失败均有明确提示；不再弹出删除成功后的原生 `alert` 确认框
  - 绕过站点串行队列，改为并行 `fetch(keepalive)`，删除速度显著提升，关闭页面后请求仍会继续完成
  - 单个附件失败不会影响其他附件：自动重试，仍失败则恢复该附件行并保持勾选以便重试；未完成任务会存到本地，下次打开 NGA 自动续传
  - 兼容站点以 HTML 包裹 `script_muti_get_var_store={...}` 形式返回的删除结果；已不存在的附件视为删除成功
- **右下角控制面板**：上传模式、折叠开关、全选附件、批量删除所选四个控件，模式与折叠状态本地保存
- **稳定性与性能小修**：面板/角标仅在文本变化时更新，避免 MutationObserver 被自身 DOM 写入反复触发；附件行识别在 DOM 结构微调时回退到 `#uploadedattach` 直接子节点；`fetch` 不可用时快速给出失败提示；轮询兜底扫描在完成后停止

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
