# Yukari WebUI 的 Material 3 Expressive 组件基准

这是面向 Android WebView 的 HTML/CSS/JS 实现，不加载 Compose 运行时。参数取自 Google Maven 的
[AndroidX Material 3 1.5.0 源码包](https://dl.google.com/dl/android/maven2/androidx/compose/material3/material3/1.5.0/material3-1.5.0-sources.jar)
（SHA-256 `d389bb542a1637dc202e715b279a178be1b0d51886234fe2810a92427c07b2a6`）。
以下类位于 `commonMain/androidx/compose/material3/tokens/`。默认视口按 1 dp 对应 1 CSS px，
字号按 16px 根字号换算为 rem；安全区、换行和放大文字可增加实际高度。

| 组件 | 采用的参数 | 基准类 |
| --- | --- | --- |
| 小型应用栏 | 高 64，标题 Title Large 22/28，滚动后改为 Surface Container | AppBarSmallTokens、AppBarTokens |
| 紧凑导航栏 | 高 64，指示器 56 × 32，图标 24，图标与标签间距 4，选中使用 Secondary Container | NavigationBarTokens、NavigationBarVerticalItemTokens |
| 折叠导航轨 | 宽 96，顶距 44，项目间距 4；本项目在 600 CSS px 切换 | NavigationRailCollapsedTokens、NavigationRailVerticalItemTokens |
| 搜索栏 | 高 56，Surface Container High、Body Large 16/24 | SearchBarTokens |
| 添加按钮、图标按钮 | 可见高度 40，图标分别为 20、24；外层触控目标至少 48 × 48 | ButtonSmallTokens、SmallIconButtonTokens、InteractiveComponentSize.kt |
| 互斥筛选 | 连接式按钮组，间距 2，内角 8，按下 4，选中为全圆角 | ConnectedButtonGroupSmallTokens、FilledButtonTokens、ButtonGroup.kt |
| 批量操作 | 标准按钮组，间距 12，按下扩展 15%，相邻按钮让出宽度 | ButtonGroupSmallTokens、ButtonGroupDefaults |
| 分组列表 | 间距 2，内角 4，外角及选中行 16，双行最小高度 72；应用图标 40，主副文字 16/24、14/20 | ListTokens、ListItemDefaults.kt、TypeScaleTokens |
| 复选框 | 18 × 18，圆角 2，未选描边 2；整行 label 可点 | CheckboxTokens |
| 开关 | 轨道 52 × 32，关/开/按下的手柄直径 16/24/28；整行 label 可点 | SwitchTokens |
| 手动添加 | 手机端使用上角 28 的底部面板及 32 × 4 拖动条；宽屏使用居中对话框；描边输入框高 56 | SheetBottomTokens、DialogTokens、OutlinedTextFieldTokens |
| 提示与反馈 | Snackbar 单行高 48、双行 68，圆角 4。悬停、焦点、按压状态层不透明度 8%、10%、10% | SnackbarTokens、StateTokens |

## 与 Tricky Addon 的交互对照

- 参考 [Tricky Addon 的搜索栏](https://github.com/KOWX712/Tricky-Addon-Update-Target-List/blob/main/webui/src/search_bar/search_bar.ts)，首页顶栏按需展开搜索，支持 Ctrl/⌘ + F，× 或 Esc 先清词再退出。输入时保留列表节点，按搜索范围更新筛选计数。退出时恢复状态卡及原滚动位置。
- 参考[应用列表](https://github.com/KOWX712/Tricky-Addon-Update-Target-List/blob/main/webui/src/app_list/app_list.scss)的图标加载占位、长名称换行和右侧复选框。分组外角仍为 16，顶栏内搜索框采用 56 高的 SearchBar，尺寸以表中的 AndroidX 参数为准。保留 Yukari 的自动保存与可见的三个批量按钮。

## 色彩、图标与动效

- `tools/tonal-spot-2025.json` 是 [Material Color Utilities](https://github.com/material-foundation/material-color-utilities) 0.4.0 的实际导出值。
  生成参数为 `new SchemeTonalSpot(Hct.fromInt(argbFromHex('#6a49c8')), isDark, 0, '2025', 'phone')`，
  导出同名角色（例如 `surfaceContainerHigh` → `--surface-container-high`）并用 `hexFromArgb` 转为十六进制。
  `tools/monet.py` 读取该基准；用其他种子试色时 Python 近似生成器只供预览，发布前应重新导出官方角色。
- 字体优先使用设备 Roboto 和中文系统字体。[Material Symbols Rounded](https://github.com/google/material-design-icons) 使用 Google Fonts 离线子集，
  `opsz=24, wght=400, FILL=0..1, GRAD=0`，授权见 `module/webroot/assets/NOTICE.txt`。
- 首页状态摘要是自定义组合，采用 ShapeTokens 的 28 外角和 16/4 统计组圆角、2 间距，标题使用 Headline Large Emphasized。启用、关闭或读取中、待重启、未连接分别使用 Primary、Secondary、Tertiary、Error 的 Container / On Container 色对，另配文字说明。首页用内联 SVG 绘制 72 × 72 的扁平五瓣樱花，花瓣与花蕊随状态和主题配色。统计背景将 Surface 与对应容器色按 84:16 混合。日志及关于页仍用 FilledCardTokens 容器。
  关于页与首页共用同一个樱花 SVG，居中显示为 96 × 96，使用 Tertiary Container / On Tertiary Container 色对，不随模块状态改变。GitHub 标识保留品牌图形。
- 按 `ExpressiveMotionTokens` 对单位质量弹簧采样。快速/默认空间变化采用刚度与阻尼比 `(800, 0.6)` / `(380, 0.8)`，
  效果变化使用 `(3800, 1)` / `(1600, 1)`。CSS `linear()` 近似响应曲线，不等同原生运行时的连续速度传递。
  不支持 `linear()` 的 WebView 使用缓动回退；开启减少动态效果时停用过渡与动画。状态层使用 CSS 实现，不宣称原生墨水波纹逐帧等效。

## 检查

```sh
python3 tools/monet.py --verify
node --test tests/webui/app.test.cjs
# 另需本机安装 Playwright 与 Chromium；使用已安装的 Chrome 时设置 CHROME_CHANNEL=chrome。
node --test tests/webui/material.browser.cjs
bash tests/build/package_test.sh
```

浏览器测试使用真实 `module/webroot/index.html` 和模拟管理器桥接，检查 320、360、393、599、600、840、1200 七种视口宽度下的组件尺寸、触控区域及页面溢出，并测试键盘切页、筛选、撤销、开关状态和减少动态效果。它不替代 Android 设备、TalkBack 或实际管理器兼容性验证。
