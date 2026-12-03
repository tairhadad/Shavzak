/**
 * Embedded Hebrew font (Heebo, OFL) for the printed schedule. The TTFs ship inside the app,
 * so the PDF looks the same on every phone and nothing is fetched from the network.
 */
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

const FONTS: Array<[weight: number, module: number]> = [
  [400, require('@expo-google-fonts/heebo/400Regular/Heebo_400Regular.ttf')],
  [700, require('@expo-google-fonts/heebo/700Bold/Heebo_700Bold.ttf')],
];

let cached: Promise<string> | null = null;

/** @font-face rules with the font inlined as base64; '' if loading fails (falls back to system fonts). */
export function loadFontCss(): Promise<string> {
  cached ??= Promise.all(FONTS.map(([w, m]) => fontFace(w, m))).then(
    (rules) => rules.join('\n'),
    () => {
      cached = null;
      return '';
    },
  );
  return cached;
}

async function fontFace(weight: number, module: number): Promise<string> {
  const asset = Asset.fromModule(module);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  const b64 = Platform.OS === 'web' ? toBase64(await (await fetch(uri)).arrayBuffer()) : await new File(uri).base64();
  return `@font-face { font-family: 'Heebo'; font-weight: ${weight}; font-style: normal; src: url(data:font/ttf;base64,${b64}) format('truetype'); }`;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
