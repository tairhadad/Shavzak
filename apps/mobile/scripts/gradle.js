// Runs the generated Gradle wrapper in ./android on any OS: node scripts/gradle.js <task> [args...]
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const cwd = path.join(__dirname, '..', 'android');
const isWin = process.platform === 'win32';

// On Windows the native build of some libraries writes paths longer than 260 characters. The ninja
// bundled with CMake 3.22 (the Android default) cannot handle them; newer ones can, once Windows long
// paths are on (see docs/BUILD.md). So point Gradle at the newest CMake installed in the Android SDK.
if (isWin) useNewestCmake();

const wrapper = path.join(cwd, isWin ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(wrapper, process.argv.slice(2), { cwd, stdio: 'inherit', shell: isWin });
process.exit(r.status ?? 1);

function useNewestCmake() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) return;
  const root = path.join(sdk, 'cmake');
  if (!fs.existsSync(root)) return;
  const parts = (v) => v.split('.').map(Number);
  const newer = (a, b) => {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };
  const versions = fs.readdirSync(root).filter((v) => /^\d+(\.\d+)*$/.test(v) && fs.existsSync(path.join(root, v, 'bin', 'cmake.exe')));
  if (!versions.length) return;
  const best = versions.reduce((a, b) => (newer(b, a) ? b : a));
  if (parts(best)[0] < 4 && !newer(best, '3.28')) return; // nothing newer than the default
  const file = path.join(cwd, 'local.properties');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('cmake.dir=')) : [];
  lines.push('cmake.dir=' + path.join(root, best).replace(/\\/g, '/'));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  console.log(`Using CMake ${best} from the Android SDK`);
}
