import { execFileSync } from 'node:child_process';
import path from 'node:path';

export default async function checkDesktopPackage({ appOutDir, electronPlatformName, packager }) {
  const name = packager.appInfo.productFilename;
  const mac = electronPlatformName === 'darwin';
  const bundle = path.join(appOutDir, name + '.app');
  const executable = mac
    ? path.join(bundle, 'Contents', 'MacOS', name)
    : path.join(appOutDir, electronPlatformName === 'win32' ? name + '.exe' : packager.executableName);

  // Seal the renamed app and helpers on unsigned builders. Developer ID signing,
  // when configured, runs after this hook.
  if (mac) {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
  }

  // Execute with the packaged runtime so the build checkout cannot supply missing peers.
  execFileSync(executable, ['-e', `
    const path = require('node:path');
    const root = path.join(process.resourcesPath, 'app.asar');
    const load = require('node:module').createRequire(path.join(root, 'package.json'));
    load('ai');
    const fs = require('node:fs');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'traces-package-'));
    fs.writeFileSync(path.join(dir, 'Sample.md'), 'Needle');
    const index = load('./main/dist/main/ipc/vault-file-cache.js').startIndex(dir);
    index.search('needle').then(hits => {
      require('node:assert/strict').deepEqual(hits, ['Sample.md']);
    }).catch(error => {
      console.error(error);
      process.exitCode = 1;
    }).finally(() => {
      index.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  `], {
    cwd: appOutDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
    timeout: 30000,
  });
}
