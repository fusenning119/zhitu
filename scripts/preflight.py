#!/usr/bin/env python3
"""检查生成枝图所需的本机环境。"""
import argparse
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True

JAVA_MAJOR = 21
UNTRACKED_WARN = 20


def version_major(text):
    """从 javac -version 或 java -version 的输出中取主版本号。"""
    match = (re.search(r'version\s+"?(\d+)(?:\.(\d+))?', text)
             or re.search(r'javac\s+(\d+)(?:\.(\d+))?', text))
    if not match:
        return None
    major = int(match.group(1))
    if major == 1 and match.group(2):
        return int(match.group(2))  # 1.8.0_292 → 8
    return major


def command_output(command):
    try:
        result = subprocess.run(command, capture_output=True, text=True)
    except OSError:
        return ''
    return result.stdout + result.stderr


def command_stdout(command):
    """Empty on failure: queries like the branch name are optional probes."""
    try:
        result = subprocess.run(command, capture_output=True, text=True)
    except OSError:
        return ''
    return result.stdout.strip() if result.returncode == 0 else ''


def tracked_java_files(root):
    """Include untracked but unignored files: WORKTREE snapshots index them too."""
    result = subprocess.run(['git', '-C', str(root), 'ls-files', '-z', '-c', '-o', '--exclude-standard'],
                            capture_output=True)
    return [os.fsdecode(path) for path in result.stdout.split(b'\0') if path.endswith(b'.java')]


def untracked_files(root):
    result = subprocess.run(['git', '-C', str(root), 'ls-files', '-z', '-o', '--exclude-standard'],
                            capture_output=True)
    return [os.fsdecode(path) for path in result.stdout.split(b'\0') if path]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path, help='本地 Git 仓库或其子目录')
    args = parser.parse_args()
    repo = args.repo.resolve()
    problems, warnings = [], []
    java_files = []

    result = subprocess.run(['git', '-C', str(repo), 'rev-parse', '--show-toplevel'],
                            capture_output=True, text=True)
    if result.returncode:
        problems.append(f'{repo} 不是可读取的 Git 仓库；先确认路径，必要时 clone 到本地')
    else:
        root = Path(result.stdout.strip())
        branch = command_stdout(['git', '-C', str(root), 'rev-parse', '--abbrev-ref', 'HEAD'])
        print(f'✓ 仓库：{root}' + (f'（分支 {branch}）' if branch and branch != 'HEAD' else ''))
        java_files = tracked_java_files(root)
        if java_files:
            print(f'✓ Java 源码：{len(java_files)} 个文件，解析需要 JDK {JAVA_MAJOR}+')
        else:
            print('✓ Java 源码：未发现，按文件级索引，不需要 JDK')
        untracked = untracked_files(root)
        if len(untracked) > UNTRACKED_WARN:
            warnings.append(f'工作区有 {len(untracked)} 个未跟踪文件，WORKTREE 快照会全部收录；'
                            '与本次阅读无关的笔记可加入 .git/info/exclude，或从已提交的 ref 生成')

    if sys.version_info < (3, 9):
        problems.append(f'Python {platform.python_version()} 过低，需要 3.9+')
    else:
        print(f'✓ Python {platform.python_version()}')

    if java_files:
        javac, java = shutil.which('javac'), shutil.which('java')
        if not javac or not java:
            problems.append(f'仓库包含 Java 源码，但未找到 javac/java；安装 JDK {JAVA_MAJOR}+ 后重试')
        else:
            javac_text = command_output([javac, '-version']).strip()
            java_text = command_output([java, '-version']).strip()
            javac_major, java_major = version_major(javac_text), version_major(java_text)
            if javac_major is None or javac_major < JAVA_MAJOR:
                problems.append(f'javac 版本为 {javac_text or "未知"}，需要 {JAVA_MAJOR}+')
            if java_major is None or java_major < JAVA_MAJOR:
                problems.append(f'java 版本为 {java_text.splitlines()[0] if java_text else "未知"}，需要 {JAVA_MAJOR}+')
            if javac_major and java_major and javac_major >= JAVA_MAJOR and java_major >= JAVA_MAJOR:
                print(f'✓ JDK：javac {javac_major} / java {java_major}')
        m2 = Path.home() / '.m2' / 'repository'
        if m2.is_dir():
            print(f'✓ Maven 本地仓库：{m2}')
        else:
            warnings.append('未找到 ~/.m2/repository；外部依赖可能解析不全，可用 --classpath 指定类路径')

    for message in warnings:
        print(f'! {message}')
    for message in problems:
        print(f'✗ {message}')
    if problems:
        print(f'环境检查未通过（{len(problems)} 项）')
        return 1
    print('环境检查通过')
    return 0


if __name__ == '__main__':
    sys.exit(main())
