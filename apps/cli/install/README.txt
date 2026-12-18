cctun：在自己的终端里使用 CC Tunnel 服务端上的原版 Claude Code，与图形客户端共用会话。

安装
  Windows：在这个文件夹里运行  powershell -ExecutionPolicy Bypass -File install.ps1
  macOS、Linux：在这个文件夹里运行  ./install.sh
  不安装也可以直接运行这里的 cctun.cmd（Windows）或 bin/cctun。

开始
  cctun login          登录服务端（地址和证书指纹默认取自图形客户端）
  cd 你的项目目录
  cctun                接着这个项目最近的会话；没有就新建
  cctun -r             从这个项目的会话里选一个
  cctun --help         全部命令

RoxyBrowser（仅个人授权）
  先读 roxy/README.md，再用对应平台的脚本。请保留整个 roxy/ 目录。

cctun 的版本须与服务端相同。cctun upgrade 升级服务端，再把 cctun 换成与服务端相同的版本。
卸载：删除安装目录（Windows 为 %LOCALAPPDATA%\Programs\cctun，并从用户 PATH 去掉它；
macOS、Linux 为 ~/.local/share/cctun 与 ~/.local/bin/cctun，以及 shell 配置文件里标着 # cctun 的一行）。设置与保存的登录在 %APPDATA%\cctun（Windows）、
~/Library/Application Support/cctun（macOS）或 ~/.config/cctun（Linux）。

----------------------------------------------------------------------------------------------------

cctun: the original Claude Code on a CC Tunnel server, in your own terminal, sharing sessions with the
desktop client.

Install
  Windows: in this folder, run  powershell -ExecutionPolicy Bypass -File install.ps1
  macOS, Linux: in this folder, run  ./install.sh
  You can also run cctun.cmd (Windows) or bin/cctun from here without installing.

Get started
  cctun login          Sign in to the server (address and certificate fingerprint default to the desktop client's)
  cd your-project
  cctun                Continue this project's latest session, or start one
  cctun -r             Pick one of this project's sessions
  cctun --help         All commands

RoxyBrowser (personal sign-in only)
  Read roxy/README.en.md before using the helper. Keep the whole roxy/ folder together.

cctun must be the same version as the server. cctun upgrade upgrades the server, then replaces cctun with the
server's version.
Uninstall: delete the install folder (on Windows %LOCALAPPDATA%\Programs\cctun, and remove it from the user PATH;
on macOS and Linux ~/.local/share/cctun and ~/.local/bin/cctun, and the line marked # cctun in the shell's
configuration file). Settings and saved sign-ins are in %APPDATA%\cctun (Windows),
~/Library/Application Support/cctun (macOS) or ~/.config/cctun (Linux).
