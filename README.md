# ops-studio (`opsctl`)

本地运维台：管理本机的 Git、SSH、隧道与 RouterOS 配置，并查看和调整多台远程 Linux 主机（前后端一体单二进制，含 Web UI 与 CLI 诊断）。

## 快速安装

预编译 Release 目前提供 **macOS arm64** 与 **Linux amd64** 两个平台的二进制包，安装脚本默认将其安装到 `/usr/local/bin/opsctl` 并校验 SHA-256。

### 使用 `curl` 安装（默认最新版）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/ops-studio/refs/heads/main/scripts/install.sh | sudo bash
```

> 若当前终端需要交互式输入 `sudo` 密码（管道会占用标准输入），可先下载脚本再执行，或使用进程替换：
>
> ```bash
> curl -fsSL -o install.sh https://raw.githubusercontent.com/sunliang711/ops-studio/refs/heads/main/scripts/install.sh
> sudo bash install.sh
> ```

### 指定版本安装

通过 `--version`（或位置参数）指定 Release 标签（例如 `v0.2.0`）：

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/ops-studio/refs/heads/main/scripts/install.sh | sudo bash -s -- --version v0.2.0
```

### 安装到自定义目录（无需 `sudo`）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/ops-studio/refs/heads/main/scripts/install.sh | bash -s -- --install-dir "$HOME/.local/bin"
```

### 仅预览安装信息（不写入文件）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/ops-studio/refs/heads/main/scripts/install.sh | bash -s -- --dry-run
```

## 常用命令

```bash
opsctl [serve] [--host 127.0.0.1] [--port 17890] [--listen ADDR] [--no-open]   # 启动服务（默认 127.0.0.1:17890）
opsctl open                                                                    # 打印登录地址，在 macOS 上同时打开浏览器
opsctl doctor                                                                  # 执行环境体检
opsctl version                                                                 # 查看版本
```

## 打开页面

页面能修改 SSH 配置、推送脚本，所以只接受本机访问，并且要先登录：

- 在 macOS 上启动时会自动打开浏览器并登录。在 Linux 上，或者页面提示会话已失效时，运行 `opsctl open`，用它给出的地址打开。
- 这个地址里带有访问令牌，不要发给别人。令牌保存在 `~/.local/state/opsctl/session-token`，删除该文件并重启 `opsctl`，所有已登录的页面都会失效。

要从另一台电脑打开页面，用 SSH 隧道。假设 `opsctl` 运行在 `server` 上：

1. 在 `server` 上运行 `opsctl --no-open`。
2. 在自己的电脑上运行 `ssh -L 17890:127.0.0.1:17890 server`。本机的 17890 已被占用时，换一个端口，例如 `-L 17891:127.0.0.1:17890`。
3. 在 `server` 上运行 `opsctl open`，把地址粘贴到自己电脑的浏览器里。第 2 步换过端口的，地址里的端口也要一起改。

## 多台机器共用 Git 配置

在「Git 档案」页面里：

1. **从本机导入**：把 `~/.gitconfig` 的设置分成「公共层」（所有机器都用）和每台机器自己的部分。带密码的设置不会进档案。
2. **共用档案**：在「设置」里把工作目录换成 Dropbox 等同步盘里的目录，其他电脑指向同一个目录即可使用，见[工作目录](#工作目录)。
3. **改设置**：按身份、日常习惯、网络、签名和高级分类，每一项可以选放在公共层还是这台机器。身份文件、授权签名者会跟着设置一起走。在对应本机的机器里，「身份」下面可以检查某个仓库实际会用谁的身份。
4. **选好每台机器是哪台电脑**：一台电脑一份档案，第一次选本机或 SSH 主机，以后直接点「应用到 …」。没有特别设置的电脑也新建一台机器，留空就完全使用公共层。这个对应关系只记在当前电脑上，不随档案同步，换一台电脑操作时要再选一次。在「SSH 主机」里给主机改名，对应关系会自动跟着更新。
5. **应用**：写入前能看到差别，并自动备份。改了公共层以后，用到它的机器会标为「待应用」，可以一次全部更新；连不上的会跳过，也可以下载压缩包，在目标机器上解压后运行 `sh install.sh`（加 `--dry-run` 只检查、不修改）。SSH 主机的状态按这台电脑上次应用的内容判断，不会自动连过去检查。

档案装在目标机器的 `~/.config/opsctl/git/`，由 `~/.gitconfig` 开头的一行 `[include]` 引入。目标机器原有的设置优先，除非在应用时勾选改用档案的值。

想装到别的目录，启动 `opsctl` 前设置环境变量 `OPSCTL_GIT_DIR`，例如 `~/dotfiles/git`：

- 必须是主目录里专门放档案的文件夹，路径只能用字母、数字、点、横线和下划线。所有机器都装到各自主目录下的同一位置。
- 只由运行 `opsctl` 的电脑读取。多台电脑管理同一批机器时，要设成一样的。
- 修改后要重新应用档案才生效。

档案里引用附属文件时写成 `@files/文件名`，应用时会换成实际目录，所以换目录不用改档案。

## 工作目录

Git 档案（`git-profiles/`）和 RouterOS 配置档案（`ros-profiles.json`）放在同一个工作目录，默认是 `~/.local/state/opsctl`，可以在「设置」里更换：

- 切换时可以选择把现有档案复制过去。新目录里已经有档案时不会覆盖。
- 这个设置只对当前电脑生效，每台电脑各设一次。
- 登录令牌、备份、主机状态和执行记录只属于当前电脑，始终放在 `~/.local/state/opsctl`，不要把这个目录放进同步盘。

## 远程主机

「主机状态」页面列出 SSH 配置里的主机，把各台的日志限额、swap 和 fail2ban 放在一起对比。点一台进入详情，可以执行操作：

1. **填写参数**：初始值取自这台机器现在的设置。
2. **核对预览**：列出改动前后的值、要执行的命令和脚本版本。会中断服务或删除数据的操作，要输入主机名确认。预览 10 分钟内有效。
3. **查看进度**：任务在远程主机上独立运行，关闭页面、断网或重启 `opsctl` 都不会中断它。结束后自动核对结果，并保存到「执行记录」。

使用前要知道：

- **主机要求**：能用 SSH 密钥登录的 Linux 主机。第一次连接前，先在终端里 `ssh` 一次并核对指纹，`opsctl` 不会自动接受指纹。
- **管理员权限**：用 root 或免密 sudo 登录时直接可用。sudo 需要密码时，在预览和执行时各输入一次，密码不写入磁盘。
- **不需要的主机**可以隐藏，在「设置」里恢复。GitHub 这类只用于 Git 的地址不会列出。

### 增加或修改工具

工具内置在 `opsctl` 里，源文件在 `internal/tools/builtin/`，修改后需要重新构建。脚本放在这个目录下，`manifests/<工具>/` 下有两个文件：

- `tool.yaml`：说明书，声明显示哪些状态、能执行哪些操作、什么情况下不许执行。
- `probe.sh`：读取状态的脚本，只读不改。

说明书有错误时，`go test ./internal/tools` 会指出文件和原因。

## 从源码构建

需要 Go（见 `go.mod`）与 Node.js：

```bash
make build
```

构建产物输出至 `bin/opsctl`。

开发前端时，先启动后端并允许开发服务器的地址，再启动前端：

```bash
bin/opsctl --dev-origin http://localhost:5173
```

```bash
cd web && npm run dev
```

地址要和浏览器里打开的完全一致：`localhost` 和 `127.0.0.1` 不能混用。
