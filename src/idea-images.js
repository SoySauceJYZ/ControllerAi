// Idea images are compressed locally and stored as data URLs inside the ideas record.
export const IDEA_IMAGE_LIMIT = 4;
export const IDEA_IMAGE_MAX_EDGE = 1440;
export const IDEA_IMAGE_MAX_BYTES = 300000;
export const IDEA_IMAGE_SOURCE_MAX_BYTES = 20 * 1024 * 1024;
// Serialized-ideas budget leaves headroom for Todo/project records in the same local storage.
export const IDEA_STORAGE_BUDGET = 4500000;
export const IDEA_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const IDEA_IMAGE_ACCEPT = IDEA_IMAGE_TYPES.join(',');

const DATA_URL_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function normalizeIdeaImages(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const images = [];
  for (const image of value) {
    if (!image || typeof image.id !== 'string' || seen.has(image.id)) continue;
    if (typeof image.dataUrl !== 'string' || !DATA_URL_PATTERN.test(image.dataUrl)) continue;
    seen.add(image.id);
    const normalized = { id: image.id, dataUrl: image.dataUrl };
    if (Number.isSafeInteger(image.width) && image.width > 0) normalized.width = image.width;
    if (Number.isSafeInteger(image.height) && image.height > 0) normalized.height = image.height;
    images.push(normalized);
    if (images.length === IDEA_IMAGE_LIMIT) break;
  }
  return images;
}

export async function compressIdeaImage(file) {
  if (!IDEA_IMAGE_TYPES.includes(file.type)) throw new Error('仅支持 PNG / JPG / WebP 图片');
  if (file.size > IDEA_IMAGE_SOURCE_MAX_BYTES) throw new Error('图片超过 20MB，请先压缩后再上传');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('图片无法读取，请换一张试试'); }
  try {
    let edge = IDEA_IMAGE_MAX_EDGE;
    for (let round = 0; round < 4; round += 1) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      for (const quality of [0.85, 0.7, 0.55]) {
        let dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length <= IDEA_IMAGE_MAX_BYTES) return { id: crypto.randomUUID(), dataUrl, width, height };
      }
      edge = Math.round(edge * 0.75);
    }
    throw new Error('图片压缩后仍过大，请换一张试试');
  } finally { bitmap.close(); }
}