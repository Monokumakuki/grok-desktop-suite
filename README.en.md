# Grok Desktop Suite

[简体中文](README.md) · **English**

An unofficial Windows desktop suite for Grok Bot. It adds a chibi desktop companion, in-app wallpapers, and frosted-glass controls. The companion can follow the Grok Bot window or float on the desktop, snap to corners, show expression easter eggs, and display weekly usage. Install Grok Bot separately.

[Download the Windows x64 EXE](https://github.com/Monokumakuki/grok-desktop-suite/releases/latest)

## Gallery

### Desktop companion

<img src="docs/images/widget-preview.webp" alt="Grok desktop companion with a miniature axe charm, usage bubble, and toolbar" width="530">

The usage bubble can display official account usage or manually entered values. The screenshot shows the empty state before usage is available.

### Built-in wallpapers

| Light character atlas | Dark couture poster |
| --- | --- |
| [![Light character atlas wallpaper](docs/images/character-atlas.webp)](assets/wallpapers/Character-Atlas.png) | [![Dark couture poster wallpaper](docs/images/couture.webp)](assets/wallpapers/Couture.png) |

Select a preview to open the full-size image. The suite offers separate frost and opacity controls for the Grok Bot composer and sidebar.

## Install and use

1. Download the Windows x64 EXE from Releases and verify its SHA-256 checksum before running it.
2. The launcher installs and starts the suite for the current Windows user. For an upgrade, exit the old suite from the system tray before running the new EXE. Wallpaper settings, companion preferences, and the local usage session are retained.
3. To link Grok Bot shortcuts, open **Advanced settings** in the suite and configure launch integration. The suite backs up matching Start menu, desktop, or taskbar shortcuts and points them to its stable launcher. You can restore the originals from settings.
4. To read official usage, sign in on the official page opened by the suite. A valid reading replaces the cached reading. If a new reading is unavailable, the bubble retains and labels the last known value.

## Host updates and troubleshooting

The suite first looks for a running Grok Bot installation. It also checks common Windows install locations, supports a custom path, and recognizes the `GROK_BOT_EXE` environment variable. The wallpaper controller periodically rediscovers the local connection and reapplies its own visual layers. Host changes may require a compatibility update. The companion and local wallpaper library can run independently. The installed launcher path stays stable across suite versions.

## Build from source

Use Windows x64, Node.js, and the Windows x64 Electron 45.1.0 runtime. Run `npm test` for the test suite. To build the EXE, run `packaging/build-release.ps1` with `-RuntimeDir` pointing to the extracted Electron runtime. The native window follower builds with .NET Framework. The optional native cursor enhancement can be built with MSVC x64. The release includes the Electron license and the third-party license for the window follower.

## Disclaimer and compatibility

- **Unofficial project.** This is an independent community project. It is not affiliated with, endorsed by, or supported by xAI, Grok, or X. The release does not bundle the official Grok Bot client.
- **Host updates may affect compatibility.** In-app wallpapers depend on the current local connection and page structure of Grok Bot. Updates can change the connection or temporarily break theming. You can disable the theme or restore the original shortcuts in settings.
- **Usage is informational.** The companion reads weekly usage shown on the official page. Readings may lag when the session expires, the page changes, or cached data is shown. Check the official page for billing, remaining usage, and reset times.
- **Provided as is.** See the [MIT license](LICENSE) for the warranty disclaimer and limitation of liability.

## Sign-in and local data

- Sign-in takes place on the official Grok page opened by the suite. The usage window uses a separate local browser session, so sign-in from your system browser or Grok Bot may not carry over.
- Settings, imported wallpapers, and the last valid usage reading are stored locally. Launch integration is optional. Matching shortcuts are backed up before configuration, and settings offers a restore option.

## License

The project source code is available under the [MIT license](LICENSE). Original and generated artwork accompanies the repository. Third-party components retain their own licenses. Grok and related marks belong to their respective owners.

## macOS preview

The macOS build provides a standalone desktop companion, banter, and local wallpaper library previews. The macOS preview GitHub Actions workflow builds unsigned apps for Apple Silicon and Intel. Host window following, in-app skins, Wallpaper Engine integration and in-app update installation currently require Windows. The macOS builds await device testing.
# v0.1.7 update

Wallpaper reconnection now covers ordinary host launches without a debugging port, including the same host version. Removed layers and page reloads recover automatically. Bounded image caching, lazy expression loading and fewer idle background pages reduce resource use. The bundled motion wallpaper is about 24% smaller. Installed payload cleanup keeps one rollback and skips running versions. See [validation and compatibility limits](docs/v0.1.7-validation.md).
