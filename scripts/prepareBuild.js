const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const counterPath = path.join(rootDir, 'build', 'build-counter.json');
const buildInfoPath = path.join(rootDir, 'src', 'main', 'buildInfo.json');

const now = new Date();
const yyyy = String(now.getFullYear());
const mm = String(now.getMonth() + 1).padStart(2, '0');
const dd = String(now.getDate()).padStart(2, '0');

const isoDate = `${yyyy}-${mm}-${dd}`;
const tagDate = `${dd}-${mm}-${yyyy}`;
const displayDate = `${dd}/${mm}/${yyyy}`;

let counter = { date: '', count: 0 };
try {
  if (fs.existsSync(counterPath)) {
    counter = JSON.parse(fs.readFileSync(counterPath, 'utf8'));
  }
} catch (_) {}

const dailyBuild = counter.date === isoDate ? (Number(counter.count) || 0) + 1 : 1;
const buildTag = `${tagDate}_v${dailyBuild}`;

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const baseVersion = pkg.version || '1.0.0';

const buildInfo = {
  version: baseVersion,
  buildDate: isoDate,
  buildDateDisplay: displayDate,
  dailyBuild,
  buildTag,
  label: `Cập nhật: ${displayDate} • Bản #${dailyBuild} trong ngày`,
};

fs.mkdirSync(path.dirname(counterPath), { recursive: true });
fs.writeFileSync(counterPath, JSON.stringify({ date: isoDate, count: dailyBuild }, null, 2), 'utf8');
fs.writeFileSync(buildInfoPath, JSON.stringify(buildInfo, null, 2), 'utf8');

pkg.build = pkg.build || {};
pkg.build.nsis = pkg.build.nsis || {};
pkg.build.nsis.artifactName = `\${productName} Setup \${version} (${buildTag}).\${ext}`;
pkg.build.portable = pkg.build.portable || {};
pkg.build.portable.artifactName = `\${productName} \${version} (${buildTag}).\${ext}`;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

console.log('Prepared build stamp:', buildInfo.label, '->', pkg.build.nsis.artifactName);
