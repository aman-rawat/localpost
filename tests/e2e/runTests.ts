import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../../../');
  const extensionTestsPath = path.resolve(__dirname, './suite/index.js');
  const tempWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'localpost-e2e-ws-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localpost-e2e-ud-'));

  const macCandidates = [
    '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
  ];
  const vscodeExecutablePath =
    process.env.VSCODE_EXECUTABLE_PATH ||
    macCandidates.find((p) => fs.existsSync(p));

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      ...(vscodeExecutablePath ? { vscodeExecutablePath } : {}),
      launchArgs: [
        tempWorkspace,
        '--disable-extensions',
        '--user-data-dir',
        userDataDir,
      ],
    });
  } finally {
    fs.rmSync(tempWorkspace, { recursive: true, force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Failed to run VS Code E2E tests:', err);
  process.exit(1);
});
