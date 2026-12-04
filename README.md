# Syllable

[English](README.en.md) · 中文

Syllable 是 Windows 和 macOS 上的 Spotify 桌面歌词客户端：打开 Spotify 桌面端播放歌曲，它自动找到同步歌词，在主窗口和一个置顶的透明悬浮窗里逐行显示，可以同时显示原文、中文翻译和日文罗马音。

当前版本：0.5.5

## 功能

- **即开即用**：直接读取本机 Spotify 桌面端的播放状态，不需要开发者账号；也可以选择连接 Spotify Web API。
- **自动匹配歌词**：同时查询 LRCLIB、网易云音乐、酷狗和 QQ 音乐，按歌名、艺人、时长和歌词内容选出最合适的一份；可以在歌名旁的来源菜单里手动换源。
- **多语言轨道**：原文、中文翻译、罗马音和假名（日文歌词用 Kuromoji 自动生成读音，并参考歌词源自带的罗马音校正；假名可以单独一行，也可以作为振假名标在汉字上方）可以同时显示，翻译会对齐到原文的每一行。
- **桌面歌词**：透明、置顶、可拖动缩放的悬浮窗；锁定后鼠标点击穿透；可调字号、字重、每一行的颜色、描边、背景和对齐；可选显示下一句、暂停时自动隐藏。
- **听音自动校准**：播放日语、中文、英文歌曲时听几段声音，自动把歌词整体提前或延后（需要本机的识别模型，模型不随仓库发布）。
- **查歌词**：不用播放也能看歌词。输入歌名或艺人搜索，或者直接打开资料库里的歌。
- **歌词资料库**：播放过的歌的歌词和校准结果保存在本机，可以导出备份、导入恢复。
- **编辑与导入**：搜索候选歌词、逐行改词和校时；把 LRC 文件拖进窗口即可导入。
- **粘贴翻译**：歌曲没有某种语言的翻译时（比如 English），在浏览器里找到翻译，复制后粘贴进来，程序把它逐行对到歌词上。日语歌的英文翻译按词义对行，分行和歌词不一样也可以。
- **界面语言**：中文或 English，在设置页的「偏好设置」里切换，默认跟随系统。

## 使用

1. 打开 Spotify 桌面端并播放一首歌。
2. 启动 Syllable，主窗口显示这首歌的歌词。
3. 点歌名右边的调节按钮打开「显示与同步」面板，选择要显示的语言；用底部播放条右边的「桌面歌词」开关打开悬浮窗。
4. 歌词不对时，点歌名右边的来源菜单换一个来源，或点铅笔按钮手动搜索和校时。

| 快捷键 | 作用 |
|---|---|
| `Ctrl + Alt + S` | 打开主窗口 |
| `Ctrl + Alt + L` | 显示或隐藏桌面歌词 |
| `Ctrl + Alt + M` | 锁定或解锁桌面歌词（锁定后点击穿透） |
| `Ctrl + Alt + U` | 解锁并显示歌词工具栏 |
| `F11` | 专注模式：只显示歌词 |
| `Ctrl + F` | 在歌词中查找 |
| `空格`、`←` `→` | 播放 / 暂停，后退 / 前进 5 秒 |

关闭主窗口后程序留在托盘，桌面歌词继续显示。

### Windows

- **安装**：从 [Releases](https://github.com/MachineWJQ6657/spotify-lyrics/releases) 下载 `Syllable-<版本>-Setup.exe` 运行，选「仅为我安装」。不想安装的话，下载 `Syllable-<版本>-Portable.zip`，解压后运行 `Syllable.exe`。需要 Windows 10 或 11（64 位）。
- **第一次运行**：安装包没有代码签名，Windows 可能提示「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」。
- **自动更新**：GitHub 上发布新版本后，用安装包装好的 Syllable 会自己下载，在不播放、主窗口关着的时候安装并回到托盘；也可以在设置页的「自动更新」里立即检查或安装。解压运行的便携版和为所有用户安装的版本没有这一行，更新时下载新的包。

### macOS

- **安装**：打开 dmg，把 Syllable 拖进「应用程序」。Apple 芯片用 `arm64` 的包，Intel 用 `x64` 的包。需要 macOS 13 或更新的系统。
- **第一次打开**：安装包没有 Apple 开发者签名。从网上下载的包第一次打开会被系统拦下，到「系统设置 → 隐私与安全性」里点「仍要打开」。
- **权限**：第一次读取歌曲时，系统会问是否允许 Syllable 控制 Spotify，选允许。
- **快捷键**：上表里的 `Ctrl` 换成 `⌘`，`Alt` 换成 `⌥`。
- **菜单栏**：程序留在菜单栏（三条线的图标），不在托盘。
- **自动更新**：GitHub 上发布新版本后，装在「应用程序」里的 Syllable 会自己下载，在不播放、主窗口关着的时候安装；也可以在设置页的「自动更新」里立即检查或安装。
- **听音自动校准**：需要先运行 `sh scripts/audio-sync/setup-mac.sh` 准备识别用的 Python 环境，并把识别模型放到它提示的位置。第一次校准时系统会问是否允许录制系统音频。

## 导入自己的歌词

把 LRC 文件拖进主窗口，导入给正在播放的歌。文件名里的语言后缀决定它是哪条轨道：

```text
song.ja.lrc       日文原文
song.romaji.lrc   罗马音
song.zh.lrc       中文翻译
song.en.lrc       英文翻译
```

各文件的时间戳不必完全相同，显示时按最近的一行对齐。导入和编辑过的歌词不会被自动匹配的结果覆盖。

## 从源码运行

需要 Windows 10 / 11 或 macOS 13 以上，以及 Node.js 22。

```bash
npm ci
npm run dev        # 开发模式
npm test           # 单元和集成测试
npm run build      # 类型检查并构建
npm run dist       # 打包 Windows 程序（在 Windows 上）
npm run dist:mac   # 打包 macOS 程序（在 macOS 上）
```

## 可选：Spotify Web API

需要 Spotify Connect（比如歌在别的设备上播放）时可以连接 Web API：

1. 在 [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) 创建应用。
2. 添加 Redirect URI：`http://127.0.0.1:43821/callback`。
3. 在 Syllable「显示与同步」面板的「连接」里填入 Client ID 并连接。

使用 PKCE 流程，不需要也不保存 Client Secret。

## 项目结构

```text
Spotify 桌面端（本机）─────────────┐
Spotify Web API（可选）────────────┴─> 播放状态 ─> 歌词时钟 ─┬─> 主窗口
LRCLIB / 网易云音乐 ────────┐                                │
酷狗 / QQ音乐 ──────────────┤                                │
本地 LRC / 编辑器 ──────────┴─> 歌词匹配与多语言对齐 ─────────┴─> 桌面歌词
```

| 位置 | 内容 |
|---|---|
| `electron/local-spotify.ts` | Windows：通过媒体会话读取 Spotify 桌面端的播放状态并控制播放 |
| `electron/local-spotify-mac.ts` | macOS：通过 AppleScript 做同样的事 |
| `electron/app-updater.ts` | 从 GitHub 发布的版本自动更新；安装部分在 `mac-update-install.ts` 和 `windows-update-install.ts` |
| `electron/lyrics-provider.ts` | 多歌词源查询、选择和翻译对齐 |
| `electron/song-search.ts` | 「查歌词」页的歌曲搜索 |
| `electron/audio-sync/` | 听音校准 |
| `src/components/`、`src/Overlay.tsx` | 主窗口和桌面歌词界面 |
| `src/lib/lyrics.ts`、`src/lib/clock.ts` | LRC 解析、多轨对齐和歌词时钟 |
| `src/i18n/` | 界面语言（说明见 [src/i18n/README.md](src/i18n/README.md)） |
| `scripts/qa/` | 测试实例、性能测量和发布脚本（说明见 [scripts/qa/README.md](scripts/qa/README.md)） |

## 仓库里有什么、没有什么

仓库只包含源码和构建所需的资源。打包产物、识别模型、录音、测试配置和用户数据都不进仓库。`scripts/git-hooks/pre-push` 会在推送前检查这一点，克隆后用下面的命令启用：

```bash
git config core.hooksPath scripts/git-hooks
```

歌词来自 LRCLIB、网易云音乐、酷狗和 QQ 音乐，版权归各自的权利人。`src/data/ja-en-lexicon.json` 由 [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project)（EDRDG）生成，采用 CC BY-SA 4.0 许可，说明见 [src/data/README.md](src/data/README.md)。
