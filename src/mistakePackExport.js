import { Zip, ZipPassThrough } from 'fflate';
import {
  EMPTY_ANALYSIS_MARKDOWN,
  MISTAKE_PACK_FORMAT,
  MISTAKE_PACK_IMAGE_TYPES,
  MISTAKE_PACK_MAX_BYTES,
  MISTAKE_PACK_MAX_ITEMS,
  parseMistakePack,
} from './mistakePack';
import { getStoredQuestionImages } from './mistakePackImages';

const STORAGE_KEY = 'mathNotebook.mistakePackOrigin';

function exportOrigin() {
  let origin = localStorage.getItem(STORAGE_KEY);
  if (!origin) {
    origin = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(STORAGE_KEY, origin);
  }
  return origin;
}

class MistakeImageExportError extends Error {
  constructor(assetKey, position, message) {
    super(`${position}${message}`);
    this.assetKey = assetKey;
    this.position = position;
  }
}

function readDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function packImage(id, source) {
  let url = typeof source === 'string' ? source.trim() : '';
  let objectUrl;
  try {
    let blob = source instanceof Blob ? source : null;
    if (!blob && !/^data:/i.test(url)) {
      const address = new URL(url, document.baseURI);
      if (!url || !['http:', 'https:', 'blob:'].includes(address.protocol)) {
        throw new Error('的图片地址无效');
      }
      let response;
      try {
        response = await fetch(address, { signal: AbortSignal.timeout(15000) });
      } catch {
        throw new Error('的原图无法读取，可能是图源限制了跨域读取，或图片链接已失效');
      }
      if (!response.ok) throw new Error(`的原图无法读取（HTTP ${response.status}）`);
      blob = await response.blob();
    }

    if (blob) {
      objectUrl = URL.createObjectURL(blob);
      url = objectUrl;
    }
    const element = new Image();
    element.src = url;
    try {
      await element.decode();
    } catch {
      throw new Error('的图片无法解码');
    }

    const data = blob ? await readDataUrl(blob) : url;
    const encoded = /^data:(image\/[\w.+-]+)(?:;[^;,]+)*;base64,([\s\S]+)$/i.exec(data);
    const mime = encoded?.[1].toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
    if (MISTAKE_PACK_IMAGE_TYPES.has(mime)) {
      // Keep original bytes for supported images, including animated GIFs.
      const base64 = decodeURIComponent(encoded[2]).replace(/\s/g, '');
      return { id, mime, base64: base64.padEnd(Math.ceil(base64.length / 4) * 4, '=') };
    }

    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    canvas.getContext('2d').drawImage(element, 0, 0);
    const base64 = canvas.toDataURL('image/png').split(',')[1];
    if (!base64) throw new Error('的图片无法转换为 PNG');
    return { id, mime: 'image/png', base64 };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function packImages(storedAssets, extraImages, prefix, recordId, replacements) {
  const position = prefix === 'question-' ? '题图' : '解析图';
  const encode = async (id, url, key, label) => {
    const assetKey = `${recordId}:${prefix}${key}`;
    try {
      return await packImage(id, replacements?.get(assetKey) ?? url);
    } catch (error) {
      throw new MistakeImageExportError(assetKey, label, error.message);
    }
  };
  const assets = [];
  const idsByUrl = new Map();
  for (const [id, url] of Object.entries(storedAssets || {})) {
    assets.push(await encode(id, url, `asset:${id}`, `${position}附件 ${id}`));
    if (!idsByUrl.has(url)) idsByUrl.set(url, id);
  }

  let nextId = 1;
  const ids = new Set(assets.map(asset => asset.id));
  const extraIds = [];
  for (const [index, url] of extraImages.entries()) {
    let id = idsByUrl.get(url);
    if (!id) {
      do {
        id = prefix + nextId++;
      } while (ids.has(id));
      assets.push(await encode(id, url, `image:${index}`, `第 ${index + 1} 张${position}`));
      ids.add(id);
      idsByUrl.set(url, id);
    }
    extraIds.push(id);
  }
  return { assets, extraIds };
}

async function packMistake(record, replacements) {
  const importPrefix = MISTAKE_PACK_FORMAT + ':';
  const importedId = record.importKey?.startsWith(importPrefix) ? record.importKey.slice(importPrefix.length) : '';
  const question = await packImages(record.questionAssets, getStoredQuestionImages(record), 'question-', record.id, replacements);
  const analysisImages = record.analysisImages?.length ? record.analysisImages : [record.analysisImg].filter(Boolean);
  const analysis = await packImages(record.analysisAssets, analysisImages, 'analysis-', record.id, replacements);
  const analysisImagesMarkdown = analysis.extraIds.map((id, index) => `![解析图片 ${index + 1}](note-asset:${id})`);

  return {
    sourceId: importedId || `local-${exportOrigin()}-${record.id}`,
    title: record.title?.trim() || '未命名错题',
    questionMarkdown: record.questionMarkdown?.trim() || '题目见截图。',
    questionAssets: question.assets,
    questionThumbnailAssetId: question.extraIds[0] || '',
    analysisMarkdown: [...analysisImagesMarkdown, record.analysisText?.trim()].filter(Boolean).join('\n\n') || EMPTY_ANALYSIS_MARKDOWN,
    analysisAssets: analysis.assets,
    analysisHtml: record.analysisHtml,
    reflectionMarkdown: record.reflection || '',
    tags: record.tags || [],
  };
}

const JSON_MIME = 'application/json;charset=utf-8';

async function* buildMistakePacks(db, { subjectId, subjectName, ids, onProgress, replacements }, baseName) {
  const header = new Blob([
    JSON.stringify({ format: MISTAKE_PACK_FORMAT, version: 1, subject: subjectName }).slice(0, -1),
    ',"items":[',
  ]);
  const framingBytes = header.size + 2;
  let chunks = [];
  let bytes = framingBytes;

  const finishPack = async () => {
    const file = new File([header, ...chunks, ']}'], baseName + '.merror', { type: JSON_MIME });
    await parseMistakePack(file);
    return file;
  };

  for (const [index, id] of ids.entries()) {
    const record = await db.mistakes.get(id);
    if (!record || record.subjectId !== subjectId) {
      throw new Error('有已选错题被删除或移动，请关闭后重新勾选。');
    }
    let item;
    try {
      item = await packMistake(record, replacements);
    } catch (error) {
      const message = `「${record.title || '未命名错题'}」无法导出：${error.message}`;
      if (error instanceof MistakeImageExportError) {
        error.message = message;
        throw error;
      }
      throw new Error(message);
    }
    const chunk = new Blob([JSON.stringify(item)]);
    if (framingBytes + chunk.size > MISTAKE_PACK_MAX_BYTES) {
      throw new Error(`「${item.title}」单题超过 24 MB，请缩小该题的图片后重试。`);
    }
    if (chunks.length === MISTAKE_PACK_MAX_ITEMS || (chunks.length && bytes + 1 + chunk.size > MISTAKE_PACK_MAX_BYTES)) {
      yield await finishPack();
      chunks = [];
      bytes = framingBytes;
    }
    bytes += chunk.size + (chunks.length ? 1 : 0);
    chunks.push(chunks.length ? new Blob([',', chunk]) : chunk);
    onProgress?.(index + 1);
  }

  if (chunks.length) yield await finishPack();
}

export async function buildMistakePackDownload(db, options) {
  const { subjectName, ids } = options;
  if (!ids.length) throw new Error('请至少勾选一道错题');

  const subjectLabel = (subjectName || '错题本').replace(/[\\/:*?"<>|]/g, '_');
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
  const baseName = `${subjectLabel}_错题_${ids.length}题_${date}`;
  const packs = buildMistakePacks(db, options, baseName);
  const { value: first } = await packs.next();
  const second = await packs.next();
  if (second.done) return { file: first, count: 1 };

  const chunks = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    if (data.length) chunks.push(new Blob([data]));
  });
  let count = 0;
  const numberWidth = Math.max(3, String(ids.length).length);
  const append = async pack => {
    count++;
    const part = String(count).padStart(numberWidth, '0');
    const entry = new ZipPassThrough(`${baseName}_第${part}包.merror`);
    zip.add(entry);
    for await (const bytes of pack.stream()) entry.push(bytes);
    entry.push(new Uint8Array(0), true);
  };

  try {
    await append(first);
    await append(second.value);
    for await (const pack of packs) await append(pack);
    zip.end();
    return {
      file: new File(chunks, baseName + '.zip', { type: 'application/zip' }),
      count,
    };
  } catch (error) {
    zip.terminate();
    throw error;
  } finally {
    await packs.return();
  }
}
