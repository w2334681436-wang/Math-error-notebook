import { Zip, ZipPassThrough } from 'fflate';
import {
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

async function packImage(id, url) {
  const image = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i.exec(url);
  if (!image) throw new Error('有一张本地图片无法读取');

  let mime = image[1].toLowerCase();
  let base64 = image[2].replace(/\s/g, '');
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!MISTAKE_PACK_IMAGE_TYPES.has(mime)) {
    const element = new Image();
    element.src = url;
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    canvas.getContext('2d').drawImage(element, 0, 0);
    mime = 'image/png';
    base64 = canvas.toDataURL(mime).split(',')[1];
    if (!base64) throw new Error('有一张图片无法转换为错题包支持的格式');
  }
  return { id, mime, base64 };
}

async function packImages(storedAssets, extraImages, prefix) {
  const assets = [];
  const idsByUrl = new Map();
  for (const [id, url] of Object.entries(storedAssets || {})) {
    assets.push(await packImage(id, url));
    if (!idsByUrl.has(url)) idsByUrl.set(url, id);
  }

  let nextId = 1;
  const ids = new Set(assets.map(asset => asset.id));
  const extraIds = [];
  for (const url of extraImages) {
    let id = idsByUrl.get(url);
    if (!id) {
      do {
        id = prefix + nextId++;
      } while (ids.has(id));
      assets.push(await packImage(id, url));
      ids.add(id);
      idsByUrl.set(url, id);
    }
    extraIds.push(id);
  }
  return { assets, extraIds };
}

async function packMistake(record) {
  const importPrefix = MISTAKE_PACK_FORMAT + ':';
  const importedId = record.importKey?.startsWith(importPrefix) ? record.importKey.slice(importPrefix.length) : '';
  const question = await packImages(record.questionAssets, getStoredQuestionImages(record), 'question-');
  const analysisImages = record.analysisImages?.length ? record.analysisImages : [record.analysisImg].filter(Boolean);
  const analysis = await packImages(record.analysisAssets, analysisImages, 'analysis-');
  const analysisImagesMarkdown = analysis.extraIds.map((id, index) => `![解析图片 ${index + 1}](note-asset:${id})`);

  return {
    sourceId: importedId || `local-${exportOrigin()}-${record.id}`,
    title: record.title?.trim() || '未命名错题',
    questionMarkdown: record.questionMarkdown?.trim() || '题目见截图。',
    questionAssets: question.assets,
    questionThumbnailAssetId: question.extraIds[0] || '',
    analysisMarkdown: [...analysisImagesMarkdown, record.analysisText?.trim()].filter(Boolean).join('\n\n') || '暂无文字解析',
    analysisAssets: analysis.assets,
    reflectionMarkdown: record.reflection || '',
    tags: record.tags || [],
  };
}

const JSON_MIME = 'application/json;charset=utf-8';

async function* buildMistakePacks(db, { subjectId, subjectName, ids, onProgress }, baseName) {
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
      item = await packMistake(record);
    } catch (error) {
      throw new Error(`「${record.title || '未命名错题'}」无法导出：${error.message}`);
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
