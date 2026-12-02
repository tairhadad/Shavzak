// Runs the generated Gradle wrapper in ./android on any OS: node scripts/gradle.js <task> [args...]
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const cwd = path.join(__dirname, '..', 'android');
const isWin = process.platform === 'win32';
const wrapper = path.join(cwd, isWin ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(wrapper, process.argv.slice(2), { cwd, stdio: 'inherit', shell: isWin });
process.exit(r.status ?? 1);
