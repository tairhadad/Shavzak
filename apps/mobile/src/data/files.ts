/** Picking files and reading their bytes, on phones and on the web. */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

export const XLSX_TYPES = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'];
export const SCHEDULE_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

export async function readPicked(asset: DocumentPicker.DocumentPickerAsset): Promise<ArrayBuffer> {
  if (Platform.OS === 'web' && asset.file) return asset.file.arrayBuffer();
  return new File(asset.uri).arrayBuffer();
}

export async function pickFiles(types: string[], multiple = false): Promise<DocumentPicker.DocumentPickerAsset[]> {
  const res = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true, multiple });
  return res.canceled ? [] : res.assets;
}

/** The picker's mime type, or one guessed from the file name. */
export function mediaTypeOf(asset: Pick<DocumentPicker.DocumentPickerAsset, 'name' | 'mimeType'>): string | null {
  if (asset.mimeType && SCHEDULE_FILE_TYPES.includes(asset.mimeType)) return asset.mimeType;
  const ext = asset.name.toLowerCase().split('.').pop();
  return ext === 'pdf' ? 'application/pdf' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : null;
}
