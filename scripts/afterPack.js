const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const iconPath = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const rceditBin = path.join(context.packager.projectDir, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');

  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath) || !fs.existsSync(rceditBin)) {
    return;
  }

  await new Promise((resolve, reject) => {
    execFile(
      rceditBin,
      [
        exePath,
        '--set-icon',
        iconPath,
        '--set-version-string',
        'ProductName',
        'DZ Tiktok Studio',
        '--set-version-string',
        'FileDescription',
        'DZ Tiktok Studio - Design by Thang Dai De',
      ],
      { windowsHide: true },
      (err) => (err ? reject(err) : resolve())
    );
  });
};
