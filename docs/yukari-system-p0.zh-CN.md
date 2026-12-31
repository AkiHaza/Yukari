<!-- SPDX-License-Identifier: GPL-2.0-only -->

# Yukari System P0 技术报告

## 阶段结论

**该机制不符合要求**

结论限于下文已核对的参考版本，涉及标准 ServiceManager、SELinux `list` / `find` 和管理器提供的模块能力。在不重编、不注入、不替换核心、不放宽 SELinux 且服务照常工作的约束下，未找到受支持的接口，能够可逆地仅对普通应用按指定名称改变 `service list`，同时保持系统设置、预装组件、ADB Shell 和 Root 的原有表现。其他 ROM 或版本不在结论范围内。特定设备尚未验证，当前不具备进入 P1 的条件。

验收以有效对照中精确的服务名称差异为准，分别核实命令显示、服务枚举、按名查找和方法授权。空表、拒绝、占位、改写、UID 猜测和宽泛关键词均不作为通过依据。

## 源码证据

### 枚举、查找与显示

核对版本为 AOSP `frameworks/native` 的 `android-16.0.0_r1`（读取 GitHub `aosp-mirror-neo` 镜像固定提交）和 LineageOS `android_frameworks_native` 的 `lineage-23.2` 固定提交。下表每项均核对了两边对应文件。

| 文件 | 两个参考版本中的行为 | 固定源码 |
| --- | --- | --- |
| `cmds/service/service.cpp` | `service list` 先调用 `listServices` 枚举名称，再逐名调用 `checkService`。查找失败时仍打印名称，描述符为空。 | [AOSP 镜像][aosp-cli] · [LineageOS][los-cli] |
| `libs/binder/IServiceManager.cpp` | `CppBackendShim::listServices` 遇到底层非 OK 返回空向量。`checkService` 走 `checkService2`。 | [AOSP 镜像][aosp-shim] · [LineageOS][los-shim] |
| `cmds/servicemanager/ServiceManager.cpp` | `listServices` 只检查一次 `canList`，不允许时返回 `EX_SECURITY`。允许时按 `dumpPriority` 位交集收集名称，省略逐名 `canFind` 检查。`checkService2`、`tryGetService` 和 `tryGetBinder` 的查找路径受 `canFind` 约束。 | [AOSP 镜像][aosp-manager] · [LineageOS][los-manager] |
| `cmds/servicemanager/Access.cpp` | `canList` 对 `mThisProcessContext` 检查 `service_manager:list`。`canFind` 经 `actionAllowedFromLookup` 查询 `service_contexts`，对查得的上下文检查 `find`。 | [AOSP 镜像][aosp-access] · [LineageOS][los-access] |

同一 LineageOS 提交的 `IServiceManager.h` 将 `listServices` 的默认参数声明为 `DUMP_FLAG_PRIORITY_ALL`。该参数只按服务的转储优先级筛选，接口没有按调用者和名称筛选的参数。 [LineageOS 接口声明][los-header]

参考 LineageOS 策略的 `private/untrusted_app_all.te` 允许对 `servicemanager` 执行 `list`，`private/domain.te` 将 `list` 的目标限定为服务管理器域。特定设备的构建策略未知，实际命令能否执行待验证。 [应用域策略][sepolicy-app] · [域约束][sepolicy-domain]

### 一项服务的源码归属

LineageOS SDK 将 `LINEAGE_LIVEDISPLAY_SERVICE` 定义为 `lineagelivedisplay`。`LiveDisplayService.onStart` 发布该服务，`setMode` 另检查 `MANAGE_LIVEDISPLAY`。`LineageSystemServer.startServices` 受 `config_externalLineageServices`、`Feature` 和 `coreAppsOnly` 等条件限制。这条证据只确认源码归属，目前没有经真机确认的目标。 [名称常量][live-name] · [发布与方法授权][live-service] · [启动条件][live-start]

### 本仓库基线与参考项目

基线 `539a0f3` 的 `main.cpp` 使用 `REGISTER_ZYGISK_MODULE`，包含 `preAppSpecialize` 和 `postAppSpecialize`。清空目标只改变回调内的后续匹配，回调内卸载 SO 也无法证明零注入。原版打包脚本第 99 行与校验脚本第 28 行均绑定 `zygisk/arm64-v8a.so`。原版流程保留，本阶段未生成或改动 `Yukari.zip`。 [模块入口][repo-main] · [打包路径][repo-package] · [校验路径][repo-verify]

基线已有 native 和构建测试，缺少三身份快照比较器，因此 `eb63f5e` 增加了 Python 标准库离线比较。设备指南仅用于借鉴有效对照原则，原注入流程和占位方式未复用。 [系统离线指南](../tests/system/README.md) · [原设备验收指南](../tests/device/README.md)

`Lineage_Hide` 的应用端和服务端 Zygisk 回调超出本 P0 边界，项目为 GPLv3，README 另列的内核脚本例外不在本报告范围内。该项目仅用于资料核对。没有复制代码、资源或提交，也没有引入依赖或新增第三方署名义务。本仓库的授权说明保留。 [参考 README][hide-readme] · [回调源码][hide-entry] · [参考许可证][hide-license] · [本仓库授权说明](../LICENSING.md)

## 官方文档证据

| 管理器 | 文档核对结果 | 固定文档 |
| --- | --- | --- |
| KernelSU | Root Profile 管理 `su` 权限。非 Root 应用的卸载挂载选项控制应用可见的文件系统挂载，Binder 枚举由 ServiceManager 处理。模块指南说明软重启会保留已加载策略，其 Late-load mode 表明确音量键检测禁用。救援指南另记按键时机和非 GKI 集成等限制。 | [应用配置][ksu-profile] · [模块指南][ksu-module] · [救援指南][ksu-rescue] |
| APatch | 模块指南描述 APM 生命周期，救援指南描述安全模式禁用模块。APatch 在特定设备上的救援能力需要独立验证。 | [APM 指南][apatch-module] · [救援指南][apatch-rescue] |

管理器 ZIP、`disable`、`remove`（下次重启处理）、`uninstall.sh` 和安全模式禁用模块属于生命周期约定。这些文档未提供按调用身份和精确服务名称选择性枚举的接口，也未证实特定设备可独立恢复。

## 推断及范围

参考源码中的 `list` 权限控制整次枚举。整体拒绝会让客户端失去本次枚举的全部名称，正常服务也会随目标一并消失，表现可为空表。`find` 权限控制按名查找，即使查找不到服务，命令仍可能显示已枚举的名称。方法授权发生在服务自身，LiveDisplay 的权限检查提供了一个源码例证。结合管理器的文档能力，已核对的路径未提供阶段结论所要求的逐名、可逆的枚举控制。

## 已有验证与真机缺口

下表记录本阶段已审查的验证结果。

| 证据层级 | 已验证结果 | 范围 |
| --- | --- | --- |
| 离线逻辑 | WSL Ubuntu（Python 3.14.4）和 Windows 原生环境（Python 3.12.16）的同一套 20 项合成测试均通过，测试入口为 `python3 -B -m unittest discover -s tests/system -v`。缺文件与非 JSON 输入的手工 CLI 检查仅在 WSL 运行，两种输入均为 `invalid`，退出码 `3`。 | 验证离线比较逻辑。 [接口及采样指南](../tests/system/README.md) |
| 主机回归 | `bash tests/native/run.sh` 通过原版主机回归，包括 20,000 次差分。 | 验证原版主机逻辑。 [原版回归入口](../tests/native/run.sh) |
| 主机编译 | CMake Release／JNI 构建通过，使用 Android log shim。 | 仅有主机构建证据，NDK 构建和真机运行未验证。 [主机构建入口](../tests/native/production_build.sh) |

本阶段未连接设备、未安装模块、未生成 ZIP。下列项目均无实测记录。

| 待验证项 | 缺口 |
| --- | --- |
| 设备与构建 | 无授权设备实测或匹配构建及其实际策略证据。 |
| 三身份对照 | 无同次稳定启动内 `app`、`shell`、`root` 各三次、共九次的有效样本。 |
| 正向目标与动态项 | 无目标在三次应用基线均出现的真机证据，也无动态项实测或复测。 |
| 系统功能 | 无系统设置、预装组件、ADB Shell、Root 及实际功能和异常的对照。 |
| 独立恢复 | 无独立救援可用性、恢复结果及恢复后功能复核。 |

重评至少需要匹配构建的受支持机制证据、有效对照及正向基线、独立救援证据。即使这些证据齐备，进入 P1 仍须另行确认。

[aosp-cli]: https://github.com/aosp-mirror-neo/platform_frameworks_native/blob/2827a4a16b0340ecd07c2d5a6c89991799b362bb/cmds/service/service.cpp
[aosp-shim]: https://github.com/aosp-mirror-neo/platform_frameworks_native/blob/2827a4a16b0340ecd07c2d5a6c89991799b362bb/libs/binder/IServiceManager.cpp
[aosp-manager]: https://github.com/aosp-mirror-neo/platform_frameworks_native/blob/2827a4a16b0340ecd07c2d5a6c89991799b362bb/cmds/servicemanager/ServiceManager.cpp
[aosp-access]: https://github.com/aosp-mirror-neo/platform_frameworks_native/blob/2827a4a16b0340ecd07c2d5a6c89991799b362bb/cmds/servicemanager/Access.cpp
[los-cli]: https://github.com/LineageOS/android_frameworks_native/blob/ac70bee677d41be737bfffb380a2a5b6e290324f/cmds/service/service.cpp
[los-shim]: https://github.com/LineageOS/android_frameworks_native/blob/ac70bee677d41be737bfffb380a2a5b6e290324f/libs/binder/IServiceManager.cpp
[los-manager]: https://github.com/LineageOS/android_frameworks_native/blob/ac70bee677d41be737bfffb380a2a5b6e290324f/cmds/servicemanager/ServiceManager.cpp
[los-access]: https://github.com/LineageOS/android_frameworks_native/blob/ac70bee677d41be737bfffb380a2a5b6e290324f/cmds/servicemanager/Access.cpp
[los-header]: https://github.com/LineageOS/android_frameworks_native/blob/ac70bee677d41be737bfffb380a2a5b6e290324f/libs/binder/include/binder/IServiceManager.h
[sepolicy-app]: https://github.com/LineageOS/android_system_sepolicy/blob/885cc500f6078a766d1f6def5ce4c06c55841773/private/untrusted_app_all.te
[sepolicy-domain]: https://github.com/LineageOS/android_system_sepolicy/blob/885cc500f6078a766d1f6def5ce4c06c55841773/private/domain.te
[live-name]: https://github.com/LineageOS/android_lineage-sdk/blob/88600a1d922249cc3e7c159c1ebf3370b1f2ad79/sdk/src/java/lineageos/app/LineageContextConstants.java
[live-service]: https://github.com/LineageOS/android_lineage-sdk/blob/88600a1d922249cc3e7c159c1ebf3370b1f2ad79/lineage/lib/main/java/org/lineageos/platform/internal/display/LiveDisplayService.java
[live-start]: https://github.com/LineageOS/android_lineage-sdk/blob/88600a1d922249cc3e7c159c1ebf3370b1f2ad79/lineage/lib/main/java/org/lineageos/platform/internal/LineageSystemServer.java
[repo-main]: https://github.com/AkiHaza/Yukari/blob/539a0f342637cd75ce2d35ce0a2e7d22eb5bc583/module/src/main/cpp/main.cpp#L52
[repo-package]: https://github.com/AkiHaza/Yukari/blob/539a0f342637cd75ce2d35ce0a2e7d22eb5bc583/scripts/package.sh#L99
[repo-verify]: https://github.com/AkiHaza/Yukari/blob/539a0f342637cd75ce2d35ce0a2e7d22eb5bc583/scripts/verify_package.sh#L28
[hide-readme]: https://github.com/3515615107/Lineage_Hide/blob/fd1aab02e884265c43561c67f214c99be045acd9/README.md
[hide-entry]: https://github.com/3515615107/Lineage_Hide/blob/fd1aab02e884265c43561c67f214c99be045acd9/modules/zygisk/main/cpp/entry.cpp
[hide-license]: https://github.com/3515615107/Lineage_Hide/blob/fd1aab02e884265c43561c67f214c99be045acd9/LICENSE
[ksu-module]: https://github.com/tiann/KernelSU/blob/388134249f2d48c55478b9531755d6c87ce60047/website/docs/guide/module.md
[ksu-rescue]: https://github.com/tiann/KernelSU/blob/388134249f2d48c55478b9531755d6c87ce60047/website/docs/guide/rescue-from-bootloop.md
[ksu-profile]: https://github.com/tiann/KernelSU/blob/388134249f2d48c55478b9531755d6c87ce60047/website/docs/guide/app-profile.md
[apatch-module]: https://github.com/AndroidPatch/APatchDocs/blob/ee0f662c0ffd63c4fba3b3c473db8af35f6cc294/docs/apm-guide.md
[apatch-rescue]: https://github.com/AndroidPatch/APatchDocs/blob/ee0f662c0ffd63c4fba3b3c473db8af35f6cc294/docs/rescue-bootloop.md
