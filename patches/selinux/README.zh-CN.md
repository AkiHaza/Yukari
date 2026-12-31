# Yukari 内核补丁

[English](README.md) | [简体中文](README.zh-CN.md)

这组可选补丁供**内核构建者**使用，不包含在 `Yukari.zip` 中。安装 Zygisk 模块、
编辑 `config.json` 或修改 WebUI 目标列表，都不会安装或配置内核补丁。

## 选择源码目录

请在 Linux 或 WSL 下使用干净的 LF 换行源码，准备 Bash、Git、`grep` 和 `awk`。
先集成 KernelSU 驱动和所需的 SUSFS 改动，再从 Yukari 仓库根目录执行以下命令，
最后生成内核配置。

```bash
# 指向包含 drivers/kernelsu 的目录，通常是 Android 内核树中的 common/。
KERNEL=/path/to/android/common
DRIVER="$KERNEL/drivers/kernelsu"
bash patches/selinux/apply.sh --check "$DRIVER"
bash patches/selinux/apply.sh "$DRIVER"
```

`DRIVER` 也可以指向独立的 KSU 仓库或仓库内的 `kernel/` 目录。脚本还接受含有
`drivers/kernelsu` 或 `common/drivers/kernelsu` 的内核树。若检测到多个驱动，
请直接指定其中一个驱动的路径，回退时使用同一路径。

`apply.sh` 按源码结构选择**一个** `0002` 补丁，与 `0001-lineage-types.patch`
一起应用。不要按编号依次应用目录里的所有补丁。

| 驱动 | 测试版本 | 选用的适配器 |
| --- | --- | --- |
| KernelSU | v3.3.2 · `fdd2012` | `ksu` |
| BakaSU | v1.0.0 · `5a0e8dd` | `bakasu`（自动钩子） |
| KernelSU Next | v3.4.2 · `4c706b5` | `ksu-legacy` |
| KernelSU Next | 开发版 · `c62f8b0` | `ksu` |
| FinaSU | v2.2.3 · `b044a46` | `ksu` |

表格记录的是**源码补丁和宿主测试**，不代表完整内核已编译或通过真机验收。
完整提交号见[内核测试工作流](../../.github/workflows/kernel.yml)。

## 可选的 SUSFS 适配器

普通 KSU 构建跳过这一步。仅当**内核本身**已通过支持的 SUSFS 处理函数分发
SELinux 上下文查询时，才需要此适配器。例如，BakaSU 使用 SUSFS 手动钩子时，
会跳过自动解析器。此时缺少适配器会产生构建警告，不会中止构建。仅凭内核带有
SUSFS，不能判定此补丁适用。

```bash
# KERNEL 下应同时存在 security/selinux/selinuxfs.c 和已集成的驱动。
bash patches/selinux/apply-susfs.sh --check "$KERNEL"
bash patches/selinux/apply-susfs.sh "$KERNEL"
```

`0003-susfs-context.patch` 仅适配已有运行时开关控制的 `susfs_sel_write_context`
路径。它不安装 SUSFS，不修改常规 SELinux 处理函数，也不增加文件重定向。
请先应用驱动补丁，确保内核树下能找到声明 `KSU_YUKARI_LINEAGE` 的 Kconfig。
目前验证了[一个固定版本的 selinuxfs.c](https://github.com/FlopKernel-Series/flop_s5e8825_kernel/blob/45efa35eead73a2d8331cd8efa422174a4da4563/security/selinux/selinuxfs.c)。
其他源码结构及没有该源码路径的外置模块不在验证范围内。检查失败时不要强制应用。

## 构建与作用范围

按设备原有流程重新生成内核配置，检查最终 `.config` 中的 `CONFIG_KSU_YUKARI_LINEAGE`。
该选项依赖 `KSU` 和 `SECURITY_SELINUX`，依赖满足时默认 `y`。设为 `n` 可在编译时
关闭过滤。修改后需要重新构建内核，仅构建 Android 模块或单独的驱动不会更新内核的
`selinuxfs.c`。

补丁不会自动开启 KernelSU 的 SELinux Hide，也不会改写已加载的策略或授予权限。
在适配的查询路径上，仅对 Android 应用 ID（`uid % 100000`）不小于 10000 的调用者，
把命中的类型视为未知。此范围**不受 WebUI 的目标列表控制**，次用户下的系统 ID 同样排除。

- 只匹配类型字段，区分大小写。`lineage`、`lineageos`、`adbroot` 和 `livedisplay`
  必须是由下划线分隔的完整片段。例如 `hal_lineage_health_default` 命中，`lineagex_prop` 不命中。
- `custom_version_prop` 与 `legal_url_prop` 只接受完整类型名匹配。

## 检查与回退

两个脚本的 `--check` 都不写文件。`ready to apply` 表示可以应用，`already applied`
表示已经应用，**两者都返回成功**。若返回非零，请先核对源码目录、LF 换行和本地差异。
发现补丁不完整或文件被修改时，先保存本地改动，再处理冲突。

```bash
# 没有应用 SUSFS 适配器时，跳过第一条命令。
bash patches/selinux/apply-susfs.sh --revert "$KERNEL"
bash patches/selinux/apply.sh --revert "$DRIVER"
```

回退源码不会改变正在运行的内核。真机测试前请保留可正常启动的镜像。

## 复现宿主测试

需要 C11 编译器、`diff` 和常用 Linux 工具。测试在临时副本中执行，第一条命令可离线运行。

```bash
bash tests/kernel/run.sh
bash tests/kernel/run.sh /path/to/KernelSU "$KERNEL/security/selinux/selinuxfs.c"
```

第二条命令应使用尚未应用 Yukari 补丁的输入，且 `selinuxfs.c` 已集成 SUSFS。
测试覆盖只读检查、重复应用、回退、拒绝不兼容或被修改的源码，以及开关两种状态下的
实际补丁头文件。它不会编译完整内核。真机验收仍需在两种配置下检查构建、启动、
SELinux 强制模式和系统服务运行情况。

Yukari 原创补丁与脚本采用 [GPL-2.0-only](../../LICENSE)。设计参考：
[Lineage_Hide](https://github.com/3515615107/Lineage_Hide) 及其
[raw 分支提交记录](https://github.com/3515615107/Lineage_Hide/commits/raw/)。
