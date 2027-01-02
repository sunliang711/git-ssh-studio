# git-ssh-studio (`gsctl`)

本地 Git、SSH、隧道与 RouterOS 配置管理台（前后端一体单二进制，含 Web UI 与 CLI 诊断）。

## 快速安装

预编译 Release 目前提供 **macOS arm64** 与 **Linux amd64** 两个平台的二进制包，安装脚本默认将其安装到 `/usr/local/bin/gsctl` 并校验 SHA-256。

### 使用 `curl` 安装（默认最新版）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/git-ssh-studio/refs/heads/main/scripts/install.sh | sudo bash
```

> 若当前终端需要交互式输入 `sudo` 密码（管道会占用标准输入），可先下载脚本再执行，或使用进程替换：
>
> ```bash
> curl -fsSL -o install.sh https://raw.githubusercontent.com/sunliang711/git-ssh-studio/refs/heads/main/scripts/install.sh
> sudo bash install.sh
> ```

### 指定版本安装

通过 `--version`（或位置参数）指定 Release 标签（例如 `v0.1.1`）：

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/git-ssh-studio/refs/heads/main/scripts/install.sh | sudo bash -s -- --version v0.1.1
```

### 安装到自定义目录（无需 `sudo`）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/git-ssh-studio/refs/heads/main/scripts/install.sh | bash -s -- --install-dir "$HOME/.local/bin"
```

### 仅预览安装信息（不写入文件）

```bash
curl -fsSL https://raw.githubusercontent.com/sunliang711/git-ssh-studio/refs/heads/main/scripts/install.sh | bash -s -- --dry-run
```

## 常用命令

```bash
gsctl [serve] [--host 127.0.0.1] [--port 17890] [--listen ADDR] [--no-open]   # 启动服务（默认 127.0.0.1:17890）
gsctl doctor                                                                  # 执行环境体检
gsctl version                                                                 # 查看版本
```

## 多台机器共用 Git 配置

在「Git 档案」页面里：

1. **从本机导入**：把 `~/.gitconfig` 的设置分成「公共层」（所有机器都用）和每台机器自己的部分。带密码的设置不会进档案。
2. **更换目录**：把档案放到 Dropbox 等同步盘，其他电脑指向同一个目录即可使用。
3. **改设置**：按身份、日常习惯、网络、签名和高级分类，每一项可以选放在公共层还是这台机器。身份文件、授权签名者会跟着设置一起走。在对应本机的机器里，「身份」下面可以检查某个仓库实际会用谁的身份。
4. **选好每台机器是哪台电脑**：一台电脑一份档案，第一次选本机或 SSH 主机，以后直接点「应用到 …」。没有特别设置的电脑也新建一台机器，留空就完全使用公共层。这个对应关系只记在当前电脑上，不随档案同步，换一台电脑操作时要再选一次。在「SSH 主机」里给主机改名，对应关系会自动跟着更新。
5. **应用**：写入前能看到差别，并自动备份。改了公共层以后，用到它的机器会标为「待应用」，可以一次全部更新；连不上的会跳过，也可以下载压缩包，在目标机器上解压后运行 `sh install.sh`（加 `--dry-run` 只检查、不修改）。SSH 主机的状态按这台电脑上次应用的内容判断，不会自动连过去检查。

档案装在目标机器的 `~/.config/gsctl/git/`，由 `~/.gitconfig` 开头的一行 `[include]` 引入。目标机器原有的设置优先，除非在应用时勾选改用档案的值。

## 从源码构建

需要 Go（见 `go.mod`）与 Node.js：

```bash
make build
```

构建产物输出至 `bin/gsctl`。
