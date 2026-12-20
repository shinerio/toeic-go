# TOEIC Go iPhone 客户端构建与 SideStore 安装续签指南

本指南面向 **无付费 Apple 开发者账号（仅需普通免费 Apple ID）** 的 iPhone 自用方案：通过 Mac 本地构建未签名真机 `.ipa`，使用 **SideStore** 在 iPhone 上完成安装与每 7 天手机端无线续签。

---

## 一、前置准备（Mac 端一次性）

1. **安装 Xcode**：
   - 在 Mac App Store 搜索并安装 **Xcode**（约 3.2 GB）。
   - 安装完成后在终端执行：
     ```bash
     sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
     sudo xcodebuild -license accept
     ```
   - 仅使用内置 `iPhoneOS SDK` 即可完成真机无签名编译，**无需下载数 GB 的 iOS 模拟器运行时**。
2. **Rust / XcodeGen / CocoaPods**（本仓库已预装完成）：
   - `aarch64-apple-ios`、`aarch64-apple-ios-sim`、`xcodegen`、`libimobiledevice`、`cocoapods` 均已就绪。

---

## 二、一键构建 SideStore 专用 `.ipa`

在项目根目录运行：

```bash
npm run build:ios:sidestore
```

脚本会自动完成以下全部流程：
1. 编译前端（`npm run build`）与 iOS 真机 Release 二进制（`aarch64-apple-ios`，跳过 Xcode 签名要求 `--no-sign`）。
2. 自动注入 iPhone 专属 `Info.plist` 配置：
   - 仅支持 iPhone（`TARGETED_DEVICE_FAMILY = 1`）。
   - 开启 `UIFileSharingEnabled` 与 `LSSupportsOpeningDocumentsInPlace`（让 iPhone「文件」App 可见 `TOEIC Go` 文件夹）。
   - 允许局域网 HTTP 传输（方便从 Mac 局域网直接下载离线素材包）。
3. 打包输出标准未签名安装包（也可以直接从 GitHub Releases 下载预构建好的 `toeic-go-v<版本>-ios-arm64.ipa`）：
   ```text
   release/dist/toeic-go-v0.4.0-ios-arm64.ipa
   release/ios/TOEIC-Go-iPhone-SideStore.ipa   # 本地兼容副本
   ```

> **说明**：因为使用了 `--no-sign`，Mac 端**不需要**付费开发者证书，甚至不需要在 Xcode 中配置签名 Team；签名会在下一步由 iPhone 上的 SideStore 使用你的免费 Apple ID 自动完成。

---

## 三、通过 SideStore 安装到 iPhone（首次配置）

1. **在 iPhone 上安装 SideStore**：
   - 按 [SideStore 官方文档](https://docs.sidestore.io/) 使用 Mac 版 AltServer 将 `SideStore.ipa` 安装到 iPhone（需连接一次数据线并登录你的免费 Apple ID）。
   - 在 iPhone「设置 → 隐私与安全性 → 开发者模式」中开启**开发者模式**，并在「设置 → 通用 → VPN 与设备管理」中信任你的 Apple ID 证书。
   - 在 iPhone 上配置好 SideStore 所需的本地环回 VPN（如 StosVPN / WireGuard）和配对文件（`pairingfile`）。
2. **把 `TOEIC-Go-iPhone-SideStore.ipa` 传到 iPhone**：
   - 直接通过 **AirDrop** 把 `release/ios/TOEIC-Go-iPhone-SideStore.ipa` 发送到 iPhone（选择「存储到文件」或直接用 SideStore 打开）。
3. **在 SideStore 中安装**：
   - 打开 iPhone 上的本地环回 VPN。
   - 打开 **SideStore → Apps → 左上角 `+`**，选中 `TOEIC-Go-iPhone-SideStore.ipa`，等待自动重签与安装完成。

> **免费 Apple ID 额度提示**：每个免费 Apple ID 最多同时激活 3 个自签 App（SideStore 占 1 个，TOEIC Go 占 1 个，还剩 1 个空位）。

---

## 四、导入离线素材包与三端同步学习进度

### 4.1 导入离线素材包（任选其一，只需导入一次）

- **方式 1（推荐 · AirDrop / 文件 App）**：
  1. 将 `resources-full.zip`（听力+阅读完整包）或 `resources-reading.zip`（仅阅读轻量包）AirDrop 到 iPhone，存入 **「文件 → 我的 iPhone → TOEIC Go」**。
  2. 打开 TOEIC Go，在首次引导页（或「更多 → 设置中心 → 云备份与素材」）点击 **「刷新扫描」→「导入」**。
- **方式 2（局域网一键下载）**：
  1. 在同一 Wi-Fi 下的 Mac 终端，进入存放 `resources-full.zip` 的目录执行：
     ```bash
     uv run python -m http.server 8080
     ```
  2. 在 iPhone 的 TOEIC Go 中输入 `http://<Mac局域网IP>:8080/resources-full.zip` 点击 **「下载导入」**，下载并解压完成后会自动清理临时压缩包。

### 4.2 与 Windows / macOS 同步学习记录（GitHub Gist）

由于免费 Apple ID 不支持 iCloud，本 App 内置的 **GitHub Gist 私密云备份** 是最佳跨端同步方案：
1. 在 iPhone 端进入「更多 → 设置中心 → 云备份与素材」。
2. 填入与桌面端相同的 **GitHub Personal Access Token（勾选 `gist` 权限）**（Gist ID 留空可自动发现 `toeic-go-backup`）。
3. 点击 **「从 Gist 恢复」** 即可同步所有刷题进度、错题库、生词本与笔记；平时刷完题点 **「立即备份」** 即可回传桌面端。

---

## 五、每 7 天续签流程（手机端操作，不丢数据）

免费 Apple ID 的签名有效期为 **7 天**，到期前：
1. 在 iPhone 上开启本地环回 VPN（StosVPN / WireGuard）。
2. 打开 **SideStore → My Apps**，点击 **「Refresh All」**（或单独点击 TOEIC Go 旁的剩余天数按钮）。
3. 等待几秒刷新完成后，有效期重新恢复为 **7 天**。

> **数据安全提醒**：续签和升级新版 `.ipa` 时都直接**覆盖安装/刷新**，**切勿卸载重装**。只要不卸载，沙盒 `Documents/` 下的 `data/user.db` 和已解压的 `resources/` 素材包都会完整保留；建议同时配合 GitHub Gist 备份双保险。
