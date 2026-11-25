import { execFileSync } from 'node:child_process';

export default function buildFixtures() {
  execFileSync('cargo', ['build', '--workspace', '--locked', '--target-dir', 'target'], {
    cwd: __dirname,
    stdio: 'inherit',
  });
}
