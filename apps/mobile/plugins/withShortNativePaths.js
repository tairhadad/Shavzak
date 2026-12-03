/**
 * Windows only: keeps the native (C++) build paths under the 260-character limit, without needing
 * admin rights to turn on Windows long paths.
 *
 * Some libraries (react-native-gesture-handler's codegen) produce object files like
 *   <app>/.cxx/RelWithDebInfo/<hash>/arm64-v8a/<lib>_autolinked_build/CMakeFiles/<target>.dir/C_/<full path to node_modules>/....cpp.o
 * which is over 350 characters. Two changes bring it down:
 *   - CMAKE_OBJECT_PATH_MAX makes CMake replace the long source directory in object names with a short hash
 *     (CMake only does this when the target folder itself is shorter than the limit, hence 240, not lower);
 *   - the C++ build folder moves from apps/mobile/android/app/.cxx to <repo>/.cxx (gitignored).
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// shavzak-short-native-paths';

const ANDROID_BLOCK = `
    externalNativeBuild { ${MARKER}
        if (System.getProperty('os.name').toLowerCase().contains('windows')) {
            cmake {
                buildStagingDirectory = file("\${rootDir}/../../../.cxx")
            }
        }
    }`;

const DEFAULT_CONFIG_BLOCK = `
        if (System.getProperty('os.name').toLowerCase().contains('windows')) {
            externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=240" } }
        }`;

function applyShortPaths(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  const android = /^android \{$/m;
  const defaultConfig = /^(\s*defaultConfig \{)$/m;
  if (!android.test(gradle) || !defaultConfig.test(gradle)) throw new Error('withShortNativePaths: android/defaultConfig not found in build.gradle');
  return gradle.replace(android, `android {${ANDROID_BLOCK}`).replace(defaultConfig, `$1${DEFAULT_CONFIG_BLOCK}`);
}

module.exports = function withShortNativePaths(config) {
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyShortPaths(cfg.modResults.contents);
    return cfg;
  });
};

module.exports.applyShortPaths = applyShortPaths;
