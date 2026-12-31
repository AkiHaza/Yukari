# Yukari

[English](README.md) | [中文](README.zh-CN.md)

---

Zygisk 模块，用于隐藏指定目标应用的自定义 ROM 服务信号。

### 固定服务关键词

匹配方式为 ASCII 大小写不敏感，并内置在模块中：

- `lineage`
- `crdroid`
- `aospa`
- `pixelexperience`
- `omnirom`
- `protonaosp`
- `profile`

用户可配置目标应用和可选过滤通道。模块不会全局停止或注销服务；过滤仅作用于选定的应用进程。

### 当前 native 行为

- Zygisk 应用特化时匹配配置的目标包名。
- 包名规则同时覆盖 `com.example.app:remote` 等私有子进程；包含冒号的进程规则
  仍为精确匹配。系统 appId 和受保护框架包（含其子进程）不会注入。
- 移除 Java `ServiceManager.sCache` 中包含固定 ROM 关键词的条目。
- Binder 请求过滤：验证 ServiceManager 接口后，仅在私有副本中改写首个服务名
  参数。原始请求和写命令保持不变，部分写入重试也不会污染调用者的数据。
- Binder 回复过滤：使用安全的缓冲区交换机制，扫描并过滤所有 ServiceManager 回复（包括 `listServices` 和 `getServiceDebugInfo`）。阻止应用枚举隐藏的服务。
- Binder 拦截使用 Zygisk 的标准 PLT hook API，而非内联修补 libc。

请求/回复过滤使用等长占位符替换，不改变 Parcel 大小。

服务名直接就地匹配，无需构造临时字符串。未命中隐藏服务的回复保留原始
Binder 缓冲区；命中的回复使用按需增长、可复用的线程本地缓冲区，上限仍为
256 KiB。释放过滤后的回复时，也会将原始缓冲区归还 Binder 驱动。

### 配置

```json
{
  "enabled": true,
  "hide_features": true,
  "hide_resources": true,
  "targets": [
    "com.example.app"
  ]
}
```

三个开关均默认开启，可显式设为 `false` 关闭对应行为。文件大小上限为 64 KiB。
`targets` 必填，可以为空。键名和目标名使用未转义的 ASCII 字符。未知字段、重复键、
重复目标或不完整的 JSON 会导致整份配置被拒绝。此时新进程不会启用模块，WebUI
会报告读取失败。修复文件后可在 WebUI 中刷新。

`hide_features` 为目标进程启用精确 Lineage feature 过滤，默认开启。查询使用
私有 Parcel；枚举仅替换已登记的 PackageManager 回复所读取的字符串。日志分别
报告查询与枚举是否可用；JNI 方法或生命周期 ABI 不支持时，对应能力保持可见。
覆盖 Java 调用和首次枚举回复；ParceledListSlice 延迟分片、未知回复头、主动重设
Parcel 位置时保守放行。

`hide_resources` 独立过滤 `lineageos.platform` 的资源 ID 查询、单资源值和名称
反查，默认开启。必须由当前 AssetManager 的包映射确认后才过滤 ID，不会把
无关的 `0x3f` 包当成 Lineage；映射缺失时 ID 访问保持可见。资源数组、theme
和包映射列表不在此通道范围内。

### 升级与恢复

安装器根据系统语言显示中文或英文。升级时自动保留目标列表和开关选择，补齐旧版本缺少的
开关，无需按音量键。如果补齐后超过大小限制，则原样保留已通过校验的文件。

旧配置无效时，安装器会在新模块目录保留 `config.json.invalid`，同名文件已存在时使用
带编号的副本。新配置恢复出厂默认值，目标列表为空。读取旧文件、写入配置或备份失败时
安装会中止。可对照备份修正配置，或在 WebUI 中重新选择目标。

### WebUI

Yukari 自带离线 WebUI。在 **KernelSU / APatch** 中从模块卡片打开。在 **Magisk**
中，通过 KSU WebUI Standalone 或 WebUI X 打开 Yukari。

- **模块**显示总开关、版本、目标数及本次启动最近一次加载的时间、进程和各通道状态。
  可确认停用异常的可选通道，并在本次会话中恢复选择。
- **应用**支持搜索和筛选目标，也可手动添加包名或 `com.example.app:remote` 这样的进程名。
- **设置**包含特性与资源过滤开关、运行日志、诊断摘要、强停、恢复默认设置和「关于」对话框。

使用底部导航切换页面。配置改动会自动保存，保存失败时可重试。顶栏可切换英文和
简体中文，以及跟随系统、浅色和深色主题。初始语言跟随 WebView，中文环境使用简体
中文，其他语言使用英文。WebView 允许本地存储时会记住手动选择的语言。

管理器集成、保存流程和本地预览见 [WebUI 指南](docs/webui.md)。

### 可选内核补丁

构建 KernelSU、BakaSU、KernelSU Next 或 FinaSU 内核时，请参阅
[SELinux 补丁指南](patches/selinux/README.zh-CN.md)，了解可选的 SUSFS 适配器、
已测试的源码版本和回退方法。内核补丁不包含在 `Yukari.zip` 中，也不读取 WebUI 目标列表。

### 构建

```bash
bash scripts/build.sh test     # 宿主测试，不需要 Android SDK
bash scripts/build.sh android  # SDK 准备、Gradle 编译、ZIP 验证
# 或完整执行：bash scripts/build.sh all
```

Android 构建需要 JDK 17 和 Android SDK 命令行工具。设置 `JAVA_HOME` 和
`ANDROID_HOME`（或 `ANDROID_SDK_ROOT`）。模块 ZIP 位于 `out/Yukari.zip`。
构建依赖、打包和 CI 见[构建指南](docs/build.md)。

测试说明见 [native 测试](tests/native/README.md)、[构建基础设施测试](tests/build/README.md)
和 [WebUI 测试](tests/webui/README.md)。

各通道在特化前独立安装，特化后日志分别报告 `services`、`cache`、
`feature_query`、`feature_enum`、`resources` 的 `off`、`ready`、`partial`
（仅资源）或 `unavailable` 状态。状态代表安装结果，不代表已通过设备检测；
缓存清理失败也不会关闭其他已安装通道。

可运行 `bash scripts/diagnose_device.sh 包名 [adb序列号]` 收集只读加载诊断。
真实 API 行为按[设备验收清单](tests/device/README.md)逐项验证；宿主测试与
JNI 模拟测试不能替代 Android ART、Zygisk 和驱动上的实测。

### 许可

Yukari 原创代码使用 [GNU GPL 第 2 版](LICENSE)（`GPL-2.0-only`）。WebUI 的两项
Apache-2.0 依赖适用[附加许可](LICENSING.md)。改编自 Magisk 的 Zygisk API 头文件保留
其原有的宽松授权，其他第三方组件保留各自的许可。
