# Windows TOEIC 客户端 · UI 设计规范 v2.0（Glassmorphism）

> 本规范承接并升级自 [UI设计规范-v1.0.md](./UI设计规范-v1.0.md)，在**不改动任何业务逻辑与交互路径**的前提下，将全站视觉升级为**暖调毛玻璃拟态（Warm Obsidian & Frosted Vellum Glassmorphism）**，兼顾桌面质感与长时间刷题阅读的护眼可读性。

---

## 一、风格定位

**一句话定义**：**暖炭磨砂 × 晨雾暖璃（Warm Obsidian & Frosted Vellum Glassmorphism）**

### 核心设计原则
1. **应用内自绘暖调环境光场（纯 CSS，离线稳定）**：
   - 不依赖 Windows 原生透明 API（不改动 `tauri.conf.json` 与 Rust 窗口配置），避免系统壁纸干扰文字对比度。
   - 根节点 `.app-glass-shell` 通过多层柔和低饱和径向渐变绘制暖调环境光斑（琥珀 / 赤陶 / 暖砂），确保所有磨砂玻璃层在离线桌面环境下拥有一致、稳定的折射层次。
2. **双主题全面玻璃化**：
   - **暗炭磨砂（默认 `data-theme="dark"`）**：深炭黑底（`#0f0e0d`）叠低饱和琥珀/赤陶光斑，上覆暗夜磨砂玻璃与微弱顶部高光线。
   - **浅色磨砂（`data-theme="light"`）**：温润米灰底（`#ece6db`）叠淡杏/暖砂光斑，上覆白雾磨砂玻璃与高光白边。
3. **四级分层磨砂体系（可读性优先）**：
   - 外壳、卡片、弹窗采用通透磨砂突出层次；**长文阅读、题干选项、原书页图、手册、笔记与解析面板采用接近不透明的高密度磨砂（Tier 3）**，保证 75–120 分钟模考与精读零视觉疲劳。
4. **语义色克制**：
   - 仅用翡翠绿（正确 / 达标）、柔珊瑚红（错误 / 超时 / 危险）、暖琥珀（蒙对 / 标疑 / 待复习）承载学习反馈，杜绝彩虹渐变或霓虹光污染。

---

## 二、四级玻璃材质层级（Surface Tiers）

| 层级 | CSS 类名 | 典型承载组件 | 深色透明度 / 模糊 | 浅色透明度 / 模糊 |
| :--- | :--- | :--- | :--- | :--- |
| **Root** | `.app-glass-shell` | `App` 根容器、`ReminderPopupPage` 外壳 | `#0f0e0d` + 暖琥珀/赤陶光斑 | `#ece6db` + 淡杏/暖砂光斑 |
| **Tier 1 · 外壳磨砂** | `.glass-chrome` | `TitleBar`、`Sidebar`、页顶/页底专注条、设置/笔记/手册左侧索引轨 | `rgba(22,20,18,0.56)` · `blur(22px)` | `rgba(255,252,247,0.52)` · `blur(22px)` |
| **Tier 2 · 卡片磨砂** | `.surface-card` | 首页统计卡与套卷卡、模考卡、错题/单词列表项、设置分组卡、听力播放器、闪卡 | `rgba(36,32,28,0.46)` · `blur(18px)` + 微高光斜面 | `rgba(255,253,249,0.58)` · `blur(18px)` + 白色玻璃边 |
| **Tier 3 · 厚磨砂阅读** | `.glass-reading` | Part 6/7 阅读原文、Part 3/4 听力原文、原书页图容器、速查手册正文、笔记阅读/编辑区、原书解析、AI 讲解消息气泡、做题选项条 | `rgba(23,21,19,0.84)` · `blur(26px)` | `rgba(255,254,251,0.86)` · `blur(26px)` |
| **Tier 4 · 浮层磨砂** | `.glass-panel` / `.glass-drawer` | `CommandPalette`、`ConfirmModal`、`Toast`、划词弹窗与 AI 词卡、AI 逐题抽屉、模考答题卡抽屉、提醒浮窗 | `rgba(28,25,22,0.74)` · `blur(28px)` + 强阴影与顶光边 | `rgba(255,253,249,0.78)` · `blur(28px)` + 暖灰漫射阴影 |

> **内嵌玻璃槽（`--bg-canvas`）**：用于 `<input>`、`<select>`、嵌套小数据块与次级按钮的半透明凹槽（暗色 `rgba(12,11,10,0.36)` / 浅色 `rgba(255,253,249,0.48)`）；同时为 Windows WebView2 原生 `select option` 保留实色 `--bg-select-option` 回退，保证下拉菜单清晰可读。

---

## 三、核心 Design Tokens（定义于 `src/styles/index.css`）

- **背景与光场**：`--bg-base`、`--ambient-mesh`、`--bg-sidebar`、`--bg-surface`、`--bg-elevated`、`--bg-reading`、`--bg-glass`、`--bg-canvas`、`--bg-subtle`、`--bg-backdrop`
- **玻璃描边与高光**：`--border-subtle`、`--border-strong`、`--border-focus`、`--surface-sheen`、`--surface-highlight`、`--surface-highlight-strong`
- **文字层级（满足 WCAG AA ≥ 4.5:1）**：
  - 深色：`--text-primary: #f5f2ec` / `--text-secondary: #b4aea3` / `--text-muted: #847e74`
  - 浅色：`--text-primary: #1d1916` / `--text-secondary: #5c544b` / `--text-muted: #787066`
- **语义反馈色**：`--correct-*`、`--wrong-*`、`--guess-*`

---

## 四、字体、圆角与动效约束

1. **字体栈与等宽数字**：沿用无衬线正文字体栈（`Inter / Segoe UI Variable / Microsoft YaHei UI`）与等宽数字类 `.font-mono-num`（`tabular-nums`），确保计时器、题号与百分比零抖动。
2. **圆角体系**：模态窗 / 闪卡 / 阅读纸面 `rounded-2xl`（`16px`），卡片与选项条 `rounded-xl`（`12px`），按钮与输入框 `rounded-lg`（`8px`），键帽与徽章 `rounded-md`（`6px`）。
3. **动效与无障碍**：
   - 严格指定具体过渡属性（如 `transition-[width]`、`transition-[border-color,background-color,box-shadow]`），禁止使用 `transition-all`。
   - 统一采用 `120ms–180ms cubic-bezier(0.22, 1, 0.36, 1)` 缓出曲线。
   - 全局支持 `@media (prefers-reduced-motion: reduce)`，在系统开启减弱动态效果时自动关闭动画。
4. **全局划词与原书页图兼容**：
   - 所有题干、选项、解析、手册与笔记区域必须保留 `selectable-text` 类。
   - `PageImageViewer` 维持「暗色护眼 / 柔光原图 / 原色」三档纯 CSS 滤镜切换，并配合 `--bg-page-frame` 适配双主题玻璃容器。
