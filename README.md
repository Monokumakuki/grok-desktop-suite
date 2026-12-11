# Grok Desktop Suite

**简体中文** · [English](README.en.md)

非官方 Windows 桌面套件，为本机 Grok Bot 提供拟人挂件、窗内壁纸与磨砂玻璃。挂件支持窗口跟随、桌面悬浮、吸附、表情彩蛋及官方周用量读取。原始 Grok Bot 安装由用户自行获取。

[下载 Windows x64 EXE](https://github.com/Monokumakuki/grok-desktop-suite/releases/latest)

## 画面展示

### 桌面挂件

<img src="docs/images/widget-preview.webp" alt="Grok 拟人挂件、抱 X 斧小挂饰、额度气泡及侧边工具栏" width="530">

额度气泡显示官方账户用量或手动记录。上图为未录入额度时的界面。

### 内置壁纸

| 浅底角色图鉴 | 深色时装海报 |
| --- | --- |
| [![浅底角色图鉴壁纸](docs/images/character-atlas.webp)](assets/wallpapers/Character-Atlas.png) | [![深色时装海报壁纸](docs/images/couture.webp)](assets/wallpapers/Couture.png) |

点击预览可查看原图。套件可分别调节 Grok Bot 输入区和侧栏的磨砂及透明度。

## 安装与使用

1. 在 Releases 下载 Windows x64 的 Grok Desktop Suite EXE，核对 SHA-256 后运行。
2. 启动器按用户安装和启动套件。若安装新版本，先从托盘退出旧套件，再运行新版 EXE。壁纸、挂件设置和用量会话继续复用。
3. 在套件设置的「高级微调」配置 Grok Bot 联动快捷方式。它会备份原快捷方式，再把匹配的开始菜单、桌面或任务栏项指向套件的固定入口。可随时恢复原快捷方式。已运行的宿主按 Windows 默认行为切回。
4. 登录官方用量时使用套件打开的官方网页。有效读数替换缓存；读不到时显示上一读数及缓存状态。

## 宿主更新与排查

套件启动时优先查找当前运行的 Grok Bot，并支持 Windows 常见安装目录、自定义路径及环境变量 GROK_BOT_EXE。皮肤会周期性重新发现本机连接并重挂自有节点。宿主页面结构改变后，壁纸可能需要新适配；挂件和本地壁纸库可独立使用。设置提供连接状态和原快捷方式恢复。新版套件的固定启动器地址不随版本号变化。首次启动仍需本机已安装 Grok Bot。

## 从源码构建

使用 Windows x64、Node.js 和 Electron 45.1.0 的 Windows x64 运行时。测试运行 npm test。构建 EXE 使用 packaging/build-release.ps1，参数 RuntimeDir 指向已解压的 Electron 运行时。原生跟随器用 .NET Framework 编译，手势增强可在 MSVC x64 开发环境构建。构建产物包含 Electron 许可与原生跟随器的第三方许可。

## 免责声明与兼容性

- **非官方项目。** 本项目由社区独立开发，与 xAI、Grok 或 X 无隶属关系，也未经其支持或背书。Grok Bot 须由用户自行安装，发布包不附带官方客户端。
- **宿主更新可能影响适配。** 窗内壁纸依赖 Grok Bot 当前提供的本机连接与页面结构。版本更新可能改变连接方式或导致皮肤暂时失效。可以关闭皮肤，或在设置中恢复原快捷方式。
- **额度供参考。** 挂件读取官方用量页面上可见的周用量，可能因登录过期、页面改版或缓存而滞后。计费、剩余额度和重置时间以官方页面为准。
- **软件按现状提供。** 相关保证和责任限制见 [MIT 许可证](LICENSE)。

## 登录与本地数据

- 登录在套件打开的官方 Grok 页面中完成。用量窗口使用独立的本地浏览会话，因此系统浏览器或 Grok Bot 里已有的登录状态可能不会自动共享。
- 套件将设置、导入壁纸及最后一次有效用量缓存在本机。联动启动是可选操作。配置时会备份匹配的快捷方式，并提供撤销入口。

## 许可

项目源码采用 MIT。项目内原创和生成的图像随仓库提供；第三方组件适用各自许可证。Grok 及相关商标属于其权利人。

## macOS 预览

macOS 构建提供独立桌面挂件、碎碎念和本地壁纸库预览。GitHub Actions 的 macOS preview 工作流分别构建 Apple Silicon 与 Intel 的未签名应用。Windows 宿主跟随、窗内换肤、Wallpaper Engine 联动和套件自动安装更新目前仅支持 Windows。macOS 尚未做实机验收。
# v0.1.7 更新说明

修复 Grok Bot 普通启动后壁纸失联：同版本重开也可恢复连接；刷新页面或壁纸节点丢失时重新挂载。图片缓存受限、表情按需加载，减少空闲后台页面与无关进程轮询；随包动态壁纸缩小约 24%。安装更新时保留一个回退版本，安全清理未运行的更旧版本。详细验证和适配边界见 [v0.1.7 验证记录](docs/v0.1.7-validation.md)。
