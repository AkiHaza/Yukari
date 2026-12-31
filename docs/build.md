# 构建流程

本文介绍 Zygisk 模块的构建与打包。内核构建请另见
[SELinux 补丁与 SUSFS 适配指南](../patches/selinux/README.zh-CN.md)，
其宿主测试入口为 `bash tests/kernel/run.sh`，不包含在 `scripts/build.sh test` 中。

## 环境与版本

构建脚本支持 Linux/WSL。宿主验证需要 Git、Bash、C++20 编译器、Python 3.9+、
CMake、make、binutils 和 JDK JNI 头文件。WebUI 本地开发和测试需要 Node.js 20+，
建议使用与 CI 一致的 Node.js 24 LTS。Android 构建需要 JDK 17 和 Android SDK 命令行工具。

- Gradle 版本和分发 SHA-256：`gradle/wrapper/gradle-wrapper.properties`。
- AGP 版本：根目录 `build.gradle.kts`。
- compile/target/min SDK、Build Tools、NDK、CMake：`gradle.properties`。
- SDK 准备脚本和 Gradle 读取相同的版本属性，避免两处漂移。

请从仓库根目录执行以下命令，并将示例路径替换为实际安装位置。

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT="$ANDROID_HOME"
bash scripts/build.sh all
```

两个 SDK 环境变量同时设置时必须指向同一目录。SDK 中需先有
`cmdline-tools/latest/bin/sdkmanager` 或带版本号的命令行工具；脚本不下载未知
来源的初始化程序。Wrapper 使用仓库指定的官方分发地址及哈希，不需要全局 Gradle。

### 从源码压缩包构建

统一入口需要 Git 提交信息。从不含 `.git` 的源码压缩包构建时，设置好上面的环境变量，
在解压后的项目根目录依次运行以下命令。源码包已包含离线 WebUI 资源。

```bash
bash scripts/android-sdk.sh
bash gradlew --no-daemon --max-workers=2 :module:assembleRelease
bash scripts/package.sh
```

最后一步会生成并验证 `out/Yukari.zip`。

## 统一入口

| 命令 | 行为 |
| --- | --- |
| `bash scripts/build.sh test` | 运行 native、构建基础设施和 WebUI Node 测试，无需 Android SDK。 |
| `bash scripts/build.sh android` | 检查 JDK、准备 SDK、使用 Wrapper 编译 release、打包并验证。 |
| `bash scripts/build.sh all` | 先测试，再执行 Android 构建；无参数时默认此模式。 |
| `bash scripts/build.sh package` | 使用已有 Gradle 编译产物重新打包。 |
| `bash scripts/android-sdk.sh --check` | 仅校验现有 SDK 元数据与所需工具，不安装或接受许可。 |
| `bash scripts/verify_package.sh out/Yukari.zip` | 独立校验 ZIP 结构、模块属性与 arm64 ELF。 |

SDK 脚本只请求项目声明的五类包，不请求旧 `tools` 包。校验读取安装元数据
及工具文件，不依赖 SDK CLI 的表格输出格式。已满足依赖时跳过重复安装。
需要安装时会接受 SDK 许可；失败保留真实命令退出码，避免 `yes` 的 SIGPIPE
或过量进度输出掩盖错误。

## 打包与诊断

默认产物为 `out/Yukari.zip`。也可显式指定库和输出：

```bash
bash scripts/package.sh --library /path/to/libyukari.so --output /path/to/Yukari.zip
```

打包使用输出目录内的隔离暂存目录。只有完整验证成功，才原子替换目标 ZIP；
失败不破坏已有 ZIP。CI 的版本号只写入暂存 `module.prop`，不修改仓库原文件。
ELF 验证要求 AArch64 动态库且仅导出 Zygisk 入口。ZIP 验证检查条目清单、
重复或危险路径、CRC 和模块属性。打包和 ZIP 校验共用 `scripts/package-files.txt`。
ZIP 回归测试独立断言精确的条目集合。生成的 native 库放在 `zygisk/arm64-v8a.so`。
入口脚本使用 `0755`，共享脚本 `config.sh`、许可文件和 WebUI 静态文件使用 `0644`。

## WebUI 运行时

`module/webroot/assets/` 下的 `runtime.js`、`runtime.css` 和 `NOTICE.txt`
随仓库提交。打包按分发清单复制这些文件，无需 npm。

依赖由 `tools/webui/package-lock.json` 锁定。在仓库根目录运行以下命令重建并更新
运行时与第三方声明。

```sh
npm ci --prefix tools/webui
npm run --prefix tools/webui build
```

## 构建日志与产物

每次统一入口运行创建 `out/diagnostics/<模式>.<随机ID>/`，记录源码提交、
请求 ref/SHA、工作区状态及各阶段日志。失败时输出对应目录，旧日志不会冒充
本次阶段日志。GitHub Actions 只上传一个模块产物，不再上传诊断、APK 或编译中间文件。
上传时使用已验证模块包的解包内容，使下载的 ZIP 根目录直接包含 `module.prop`
和 `zygisk/`，可直接刷入，无需再解压取出内层 ZIP。构建排错信息可在任务日志查看。

## GitHub Actions

`host-tests` 通过 `setup-node` 配置 Node.js 24，执行 `npm ci --prefix tools/webui`，
重建 WebUI 并核对 `runtime.js`、`runtime.css` 和 `NOTICE.txt` 是否与仓库版本一致。
配置 JDK 17 后，运行 ASan 和 UBSan 检查、ShellCheck、`bash scripts/build.sh test`
（含 WebUI Node 测试），并在 BusyBox 普通模式和独立模式下重复安装与配置测试。
配置测试还会使用宿主版 mksh、One True Awk 和 Toybox，复核 Android 脚本兼容性。随后安装
Chromium 及其系统依赖并运行浏览器测试。`host-tests` 通过后，`android-build`
准备 SDK、编译并打包 Android 模块。详见 [WebUI 测试说明](../tests/webui/README.md)。

main、dev、codex/** 推送，以及 pull request 和手动触发均可运行。实际 checkout
必须与事件的 `GITHUB_SHA` 一致。

重新运行历史任务不会切换到新代码。验证修复时应推送包含修复的新提交，或在
手动触发时选择正确分支，并核对日志中的完整提交哈希。下载的日志只作为诊断
数据，不作为脚本执行来源。
