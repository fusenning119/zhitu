"""Environment probe used by the skill's preflight script."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from preflight import version_major

PREFLIGHT = Path(__file__).resolve().parents[1] / 'scripts' / 'preflight.py'


class VersionMajorTest(unittest.TestCase):
    def test_javac_output(self):
        self.assertEqual(version_major('javac 21.0.2'), 21)
        self.assertEqual(version_major('javac 17'), 17)

    def test_java_output(self):
        self.assertEqual(version_major('openjdk version "21.0.2" 2024-01-16 LTS'), 21)
        self.assertEqual(version_major('openjdk version "11.0.20" 2023-07-18'), 11)
        self.assertEqual(version_major('java version "1.8.0_292"'), 8)

    def test_unparseable_output(self):
        self.assertIsNone(version_major(''))
        self.assertIsNone(version_major('command not found'))


class PreflightRepoTest(unittest.TestCase):
    def run_preflight(self, repo):
        result = subprocess.run([sys.executable, str(PREFLIGHT), '--repo', repo],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def test_repository_without_commits_prints_no_git_noise(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['git', 'init', '-q', tmp], check=True)
            output = self.run_preflight(tmp)
        self.assertIn('环境检查通过', output)
        self.assertNotIn('fatal', output)

    def test_many_untracked_files_warn_about_the_worktree_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['git', 'init', '-q', tmp], check=True)
            for index in range(25):
                Path(tmp, f'note-{index}.md').write_text(f'{index}\n', encoding='utf-8')
            output = self.run_preflight(tmp)
        self.assertIn('25 个未跟踪文件', output)

    def test_ignored_files_do_not_count_as_untracked(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['git', 'init', '-q', tmp], check=True)
            Path(tmp, '.gitignore').write_text('ignored/\n', encoding='utf-8')
            Path(tmp, 'ignored').mkdir()
            for index in range(25):
                Path(tmp, 'ignored', f'note-{index}.md').write_text(f'{index}\n', encoding='utf-8')
            output = self.run_preflight(tmp)
        self.assertNotIn('未跟踪文件', output)


if __name__ == '__main__':
    unittest.main()
