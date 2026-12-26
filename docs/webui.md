# Yukari WebUI

## 实现

前端位于 `module/webroot/`，后端为 `module/webui.sh`。界面使用 MDUI 2.x Web
Components 和 `@mdui/icons` SVG 图标，包括应用列表的占位图标。真机通过 KernelSU
官方 npm 包调用管理器的 exec 与 PackageManager 接口，读取模块配置和当前用户的应用数据。

## 页面与偏好

底部导航包含三个页面。

- **模块（Module）**管理过滤总开关，显示状态、版本和目标数。状态取自模块目录、
  停用标记和配置开关。验证目标进程的实际过滤行为请使用[设备验收清单](../tests/device/README.md)。
- **应用（Apps）**可按名称或包名搜索，并按全部、已选或失效筛选。全选只添加当前
  可见的结果，清空则在确认后移除所有目标。两种批量操作均可撤销。可手动添加包名
  或 `com.example.app:remote` 这样的精确进程规则。
- **设置（Settings）**包含独立的特性和资源过滤开关。打开「运行日志」对话框会读取
  最近最多 150 行 Yukari 日志，可刷新或复制。「关于」对话框提供模块信息、配置路径
  的复制按钮和 GitHub 链接。强停已配置目标和恢复默认设置均需确认。

顶栏提供刷新、语言和主题切换。首次打开时使用 WebView 的 `navigator.language`，
为空时读取 `navigator.languages[0]`。`zh` 及其地区或文字变体使用简体中文，其余使用英文。
手动语言优先于 WebView 默认值。主题可选跟随系统、浅色和深色。语言和主题选择通过
WebView 的本地存储保留。

## 配置保存

配置变更立即反映在界面上。前端将短时间内的连续修改合并（180 毫秒防抖），按顺序
保存完整配置。保存期间产生的新修改会在当前请求完成后继续保存。失败时保留待保存
的改动，可通过提示重试。

前端将完整配置序列化为单个 JSON 参数，调用 `webui.sh save '<json>'`。后端验证配置
结构及目标后，在模块目录写入 `.config.json.$$`（`$$` 为脚本的进程 ID）。设定
`0644` 权限、`0:0` 所有者及 `u:object_r:system_file:s0` SELinux 标签后，用
`mv -f` 原子替换同目录的 `config.json`。写入、设置属性或替换失败时，脚本清理临时
文件并报告错误。前端收到 `saved` 回执后才确认保存成功。

后端还提供 `info`、`targets`、`apps`、`logs` 和 `force-stop`。

## 本地预览

只有在管理器桥接对象缺席时，以下来源可使用内存预览。

- `http:` 或 `https:` 下的 `localhost` 和 `127.0.0.1`。
- 带 `?preview=1` 的 `file:` URL。

预览配置只存在内存中。其他来源缺少桥接时会显示连接错误并禁用编辑。管理器调用失败
时会报告错误。

安装 WebUI 开发依赖后，运行 `npm run --prefix tools/webui preview`，访问
`http://127.0.0.1:4273`。

## 构建与验证

运行时重建和 ZIP 分发规则见[构建指南](build.md)。浏览器测试见 [WebUI 测试说明](../tests/webui/README.md)。
