const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const iconPath = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const buildInfoPath = path.join(context.packager.projectDir, 'src', 'main', 'buildInfo.json');
  const rceditBin = path.join(context.packager.projectDir, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');

  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath) || !fs.existsSync(rceditBin)) {
    return;
  }

  let buildInfo = null;
  try {
    if (fs.existsSync(buildInfoPath)) {
      buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
    }
  } catch (_) {}

  const desc = buildInfo
    ? `DZ Tiktok Studio (${buildInfo.buildDateDisplay} #${buildInfo.dailyBuild}) - Design by Thang Dai De`
    : 'DZ Tiktok Studio - Design by Thang Dai De';
  const ver = buildInfo ? `${buildInfo.version}.${buildInfo.dailyBuild}` : '1.0.0.0';

  await new Promise((resolve, reject) => {
    execFile(
      rceditBin,
      [
        exePath,
        '--set-icon',
        iconPath,
        '--set-file-version',
        ver,
        '--set-product-version',
        ver,
        '--set-version-string',
        'ProductName',
        'DZ Tiktok Studio',
        '--set-version-string',
        'FileDescription',
        desc,
      ],
      { windowsHide: true },
      (err) => (err ? reject(err) : resolve())
    );
  });
};
