# AGENTS.md

本文档面向参与本仓库开发的 AI 编程代理（LLM Agents）与人类开发者。**所有代码改动、架构决策、打包发布必须严格遵守以下硬性约束。**

---

## 1. 核心工程原则

- **第一性原理 + 奥卡姆剃刀**：优先最小、最直接、可维护的实现；禁止为了“优雅”而堆砌抽象层、引入重型状态管理框架或无关第三方依赖。
- **先读后改**：修改任何模块前，先阅读对应的现有实现以及 `docs/` 下的相关设计文档（[新客户端功能描述-v1.1.md](./docs/新客户端功能描述-v1.1.md)、[新客户端架构设计-v1.1.md](./docs/新客户端架构设计-v1.1.md)、[UI设计规范-v2.0.md](./docs/UI设计规范-v2.0.md)、[素材导入.md](./docs/素材导入.md)）。
- **零侵入升级**：用户的真实数据保存在 `release/toeic-go/data/user.db`。任何新功能都必须保证老用户直接替换 `toeic-go.exe` 和 `resources/` 后无损升级。

---

## 2. 产品定位与范围红线（Scope Guardrails）

1. **产品形态**：Windows 绿色免安装便携桌面客户端（`Tauri 2 + Rust + WebView2 + React 19 + TypeScript + Tailwind CSS v4 + bundled SQLite`）。
2. **明确暂缓 / 禁止事项**：
   - **听力模块（Part 1–4、MP3 音频）明确搁置至 V2**，切勿私自接入或添加半成品入口。
   - **禁止任何第三方教培机构品牌字样**（如原资料中的机构名）出现在 UI、标题或提示文本中。
   - **禁止引入外部数据库或常驻服务端依赖**：应用必须保持纯离线单 exe + 本地 SQLite 运行（AI 讲解为可选联网增强功能）。
   - **严禁覆盖、清空或静默修改 `release/toeic-go/data/user.db`**。

---

## 3. 代码结构与职责边界

```text
d:\workspace\proj\toeic-go\
├── src/                        # React 19 + TypeScript + Tailwind v4 前端
│   ├── App.tsx                 # 顶层路由、弹窗窗口分流、全局 busy 状态同步
│   ├── lib/
│   │   ├── api.ts              # 所有 Tauri invoke 封装（前端唯一后端入口）
│   │   └── types.ts            # 与 Rust DTO 严格对齐的 TypeScript 类型
│   ├── components/             # 复用组件（Sidebar / MarkdownView / AiExplainDrawer /
│   │                           # ExplanationPanel / PageImageViewer / WordSelectionPopover / CoreVocabTab）
│   ├── pages/                  # 业务页面（Home / Practice / MockExam / MockRunner /
│   │                           # WrongBook / VocabBook / Notes / Guides / Stats / Settings / ReminderPopup）
│   └── styles/index.css        # CSS 主题变量（Warm Charcoal Dark / Warm Paper Light）
├── src-tauri/src/              # Rust 后端（Tauri 2）
│   ├── lib.rs                  # 应用初始化、托盘菜单、自定义协议 toeicres、彻底退出逻辑、命令注册
│   ├── paths.rs                # 便携路径解析（基于 current_exe().parent()）
│   ├── db.rs                   # user.db 初始化与 schema 迁移、ATTACH 只读 bank.db
│   ├── commands.rs             # 刷题、模考、错题本、生词本、笔记、手册、统计、设置等命令
│   ├── dict.rs                 # 57k 离线词典查询 + 6.2k 核心词库查询
│   ├── reminder.rs             # 单所有者后台提醒调度器 + 独立置顶微任务小窗
│   └── ai.rs                   # OpenAI 兼容 API 连接测试与 SSE 流式讲解（reqwest + rustls-tls）
├── scripts/
│   ├── package_portable.ps1    # 组装绿色便携目录 release/toeic-go/
│   └── pipeline/               # 离线静态资源构建管线（uv + Python）
│       ├── build_bank.py       # 解析阅读 1000 题 -> bank.db + 页图
│       ├── import_extras.py    # 导入补充题池、试题集与 24 篇 Markdown 速查手册及配图
│       ├── tag_categories.py   # 考点分类打标
│       ├── build_dict.py       # 构建 57k 离线词典与 6.2k 核心分级词表
│       └── gen_icons.py        # 生成应用与托盘图标
├── resources/                  # 只读静态产物（bank.db / images/ / guides/）
└── release/toeic-go/           # 最终绿色便携发布目录（含 exe / resources/ / data/）
```

---

## 4. 工具链、构建与打包硬性命令

### 4.1 Python 数据管线（强制 `uv`）
- **严禁直接执行系统 `python` 或 `pip`**，统一使用 `uv run`。
- 若运行在权限受限环境，必须附加 `--cache-dir .uv-cache`：
  ```powershell
  uv run --cache-dir .uv-cache python scripts/pipeline/build_bank.py
  ```

### 4.2 前端类型检查与构建
```powershell
npm run build
# 等价于 tsc && vite build，提交/打包前必须 0 TypeScript 错误
```

### 4.3 Rust 便携版编译（关键开关不可省略！）
```powershell
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
```
> **红线提醒**：**必须带上 `--features custom-protocol`**！否则 Tauri 会把前端指向开发地址 `http://localhost:1420`，导致双击 `toeic-go.exe` 后白屏或无法连接。

### 4.4 组装绿色便携发布包
```powershell
.\scripts\package_portable.ps1
```
- 该脚本只替换 `release\toeic-go\toeic-go.exe` 与 `release\toeic-go\resources\`，**绝不触碰 `data\user.db`**。
- 若打包时提示 `toeic-go.exe` 正被占用（用户正在运行软件），**禁止私自强杀用户进程**，必须先提示用户通过侧边栏或托盘点击「退出程序」后再重试打包。

---

## 5. 双库隔离与持久化规范

1. **静态只读库 `resources/bank.db`**：
   - 通过 `ATTACH DATABASE ... AS bank` 只读挂载。
   - 包含 `questions`（3,506 题：Test 01–24 为 `test_no = 1..24`，补充拓展题池为 `test_no = 0`）、`passages`（651 篇）、`dict_entries`（57,502 词）、`core_vocab`（6,230 词）。
   - **禁止**把用户状态写入 `bank.db`。
2. **动态用户库 `data/user.db`**：
   - 永远定位在 `current_exe().parent()/data/user.db`（开发模式自动回退到项目根目录），开启 WAL 模式与外键约束。
   - 新增表结构必须在 `src-tauri/src/db.rs` 中使用幂等的 `CREATE TABLE IF NOT EXISTS`（或安全的增量 `ALTER TABLE` 检查），严禁破坏老版本用户的已有表数据。

---

## 6. Tauri 2 / Windows 关键避坑红线（血泪经验，严禁复发）

以下问题均已在真实 Windows 环境中踩坑并修复，改动相关代码时必须严格遵守：

1. **Windows WebView2 创建窗口严禁在同步命令中执行（会死锁）**
   - 任何内部调用 `WebviewWindowBuilder::build()` 的 `#[tauri::command]`（如 `test_reminder_popup`、`handle_reminder_action`）**必须声明为 `pub async fn`**，放到 tokio 工作线程执行，绝不能写成同步 `pub fn`。
2. **多窗口路由禁止在 `WebviewUrl::App` 中携带 `#` 哈希**
   - Windows 下 `WebviewUrl::App("index.html#/xxx")` 容易被编码成 `%23`，导致弹窗窗口加载出主界面。
   - 统一使用 `WebviewUrl::App("index.html".into())` 配合 `.initialization_script("window.__TOEIC_POPUP__ = true;")`，并在 `src/App.tsx` 顶层分支渲染。
3. **托盘最小化与彻底退出**
   - `CloseRequested` 拦截窗口关闭转入托盘时，必须检查全局 `IS_QUITTING: AtomicBool`；否则 `app.exit(0)` 会被自身拦截导致软件无法退出。
   - 退出流程统一走 `force_clean_quit()`：置位 `IS_QUITTING` → SQLite `PRAGMA wal_checkpoint(TRUNCATE)` → 移除托盘图标 → 销毁所有窗口 → `app.exit(0)`。
4. **本地图片加载协议 `toeicres`**
   - 严禁把 `resources/images/`（452 张图）打进前端包或使用 `file://` 绝对路径。
   - 统一经由 `lib.rs` 中注册的 `toeicres://localhost/<filename>` 自定义协议读取，并保持文件名安全校验（禁止 `..` 路径穿越，仅放行 `.png/.jpg/.jpeg/.webp`）。
5. **AI 请求必须在 Rust 侧发起**
   - OpenAI 兼容接口（含逐题讲解 `ai_explain_stream` 与划词词汇教学 `ai_teach_word_stream` 的 SSE 流式输出）统一在 `src-tauri/src/ai.rs` 中通过 `reqwest`（`rustls-tls`）直连，分别通过 Tauri Event（`ai:*` / `ai-word:*`）推送前端；禁止前端 `fetch` 直连第三方 API（避免 CORS 限制与配置分散）。
6. **定时提醒状态机（Single Owner）**
   - 仅由 Rust 后台 `spawn_scheduler`（10 秒轮询，按秒比对 `>= interval_minutes * 60`，支持最小 1 分钟间隔）直接查库触发；严禁前端 `setInterval` 重复实现调度。
   - **仅托盘态触发**：`check_and_fire` 必须检查主窗口隐藏状态（`!main_win.is_visible()`），主窗口打开期间（含刷题、模考、看笔记等）一律静默不弹窗；窗口隐藏至托盘时通过 `on_enter_tray` 重置 `interval` 规则起始计时。
   - 数值输入框（如间隔分钟数、每日目标）在前端使用字符串状态承接输入，提交时再做范围钳制，避免用户删空数字时自动弹回默认值。

---

## 7. UI 与交互硬约束

详见 [UI设计规范-v2.0.md](./docs/UI设计规范-v2.0.md)，核心红线如下：

- **配色与玻璃拟态**：采用暖调 Glassmorphism（默认「暗炭磨砂」暖炭底 + 低饱和琥珀/赤陶光斑，可切换「浅色磨砂」晨雾暖璃），应用内纯 CSS 自绘环境光场，不依赖系统透明窗口 API；按「外壳 `.glass-chrome` → 卡片 `.surface-card` → 长文厚磨砂 `.glass-reading` → 浮层 `.glass-panel`/`.glass-drawer`」四级分层磨砂保证长文阅读可读性；仅使用语义色（绿/红/琥珀）表示正确、错误、待复习或提示状态，严禁霓虹炫光或高饱和彩虹装饰。
- **全局划词查词**：所有题目正文、选项、解析、速查手册、笔记正文区域必须保留 `selectable-text` 类，确保全局 `WordSelectionPopover` 在应用任意可读区域可用。
- **Markdown 统一渲染**：速查手册与个人笔记均复用 `src/components/MarkdownView.tsx`（支持 GFM 表格/任务列表、GitHub Alerts `[!NOTE]`/`[!TIP]`/`[!IMPORTANT]`/`[!WARNING]`/`[!CAUTION]`、以及 `toeicres` 本地图片点击灯箱）。
- **前后端契约一致**：每次新增或修改 Rust `#[tauri::command]` 或 DTO 字段，必须同步更新 `src-tauri/src/lib.rs`（`generate_handler!`）、`src/lib/types.ts` 和 `src/lib/api.ts`。

---

## 8. 改动验收清单（Verification Gate）

在向用户交付任何功能或修复前，必须确认：

1. [ ] `npm run build` 退出码为 `0`（无 TypeScript 与 Vite 打包错误）。
2. [ ] `cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml` 编译通过。
3. [ ] 若涉及便携包更新，运行 `.\scripts\package_portable.ps1` 成功，且未修改或清空 `release\toeic-go\data\user.db`。
4. [ ] 若改动了数据库 Schema，确认老数据库启动时自动幂等升级且不丢数据。
5. [ ] 若改动了数据管线脚本，确认已用 `uv run` 验证 `resources/bank.db` 记录数与字段完整性。
