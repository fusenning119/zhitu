# 枝图 · Zhitu

枝图是一个 Codex Skill，可以把本地 Git 仓库生成一份离线源码阅读页。你可以从业务场景进入调用链，点击阶段查看对应源码，再对照 Git 变更理解这次修改影响了哪些步骤。

## 安装

需要 Git、Python 3.9 或更高版本。分析 Java 项目还需要 JDK 21 或更高版本。

首次安装到当前用户的技能目录，在终端运行以下命令。

```sh
mkdir -p "$HOME/.agents/skills"
git clone https://github.com/fusenning119/zhitu.git "$HOME/.agents/skills/zhitu"
```

如果已通过上述命令安装，可用以下命令更新。

```sh
git -C "$HOME/.agents/skills/zhitu" pull --ff-only
```

## 使用

在 Codex 中打开待阅读的本地 Git 仓库，输入类似下面的请求。

> 用 $zhitu 为当前项目生成离线阅读页，按业务场景梳理从请求进入到返回响应的完整流程。

> 用 $zhitu 对比当前工作区与 HEAD，标出每处改动在完整业务流程中的位置。

生成后，双击 HTML 文件即可阅读。

| 菜单 | 适合回答的问题 |
| --- | --- |
| 功能 | 项目有哪些功能，分别从哪里进入？ |
| 场景 | 一次业务操作经过哪些阶段，分支最终走向哪里？ |
| 源码 | 某个方法在哪里定义，它调用了谁？ |
| 变更 | 本次修改涉及哪些流程和文件，修改前后有何区别？ |

## 分析范围与隐私

Java、MyBatis XML 和独立 SQL 支持方法或语句级关系。其他语言支持文件和行号定位。反射、动态绑定、生成代码和第三方库内部调用可能无法静态解析。

离线 HTML 内嵌源码和比较数据。工作区快照还会收录未被 Git 忽略的未跟踪文件。生成前请检查 `git status --short`，分享前请确认内容可以公开。

更多说明见 [使用说明](SKILL.md) 和 [常见问题](references/troubleshooting.md)。
