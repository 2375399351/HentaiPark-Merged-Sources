#!/usr/bin/env node
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';

const SOURCES = [
  {
    name: 'sucipnoto5-bit',
    url: 'https://raw.githubusercontent.com/sucipnoto5-bit/hentaipark-thirdparty/sources/index.json',
    baseRaw: null, // 已有完整 url
  },
  {
    name: 'DXlaboratory',
    url: 'https://raw.githubusercontent.com/DXlaboratory/HentaiPark-Sources-CN/refs/heads/main/index.json',
    baseRaw: 'https://raw.githubusercontent.com/DXlaboratory/HentaiPark-Sources-CN/main/',
  },
];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'HentaiPark-Merge-Bot' } });
  if (!res.ok) throw new Error(`Fetch failed ${url}: ${res.status}`);
  const lastModified = res.headers.get('last-modified');
  const data = await res.json();
  return { data, lastModified: lastModified ? new Date(lastModified).getTime() : 0 };
}

function normalizeEntry(entry, source) {
  const out = { ...entry };
  // 统一成 url（完整地址），方便用户直接使用
  if (out.file && !out.url && source.baseRaw) {
    out.url = source.baseRaw + out.file;
    delete out.file;
  }
  return out;
}

function loadFilterConfig() {
  if (!existsSync('filter-config.json')) {
    return { blacklistKeys: [], blacklistCategories: [], blacklistTypes: [], keywords: [] };
  }
  return JSON.parse(readFileSync('filter-config.json', 'utf8'));
}

function shouldFilter(entry, config) {
  if (config.blacklistKeys?.includes(entry.key)) return 'key-blacklist';
  if (config.blacklistCategories?.includes(entry.category)) return 'category-blacklist';
  if (config.blacklistTypes?.includes(entry.type)) return 'type-blacklist';
  const text = `${entry.name || ''} ${entry.description || ''}`.toLowerCase();
  for (const kw of config.keywords || []) {
    if (text.includes(kw.toLowerCase())) return `keyword:${kw}`;
  }
  return null;
}

async function main() {
  console.log('Fetching sources...');
  const results = await Promise.all(SOURCES.map(async (s) => {
    const { data, lastModified } = await fetchJson(s.url);
    return { ...s, data, lastModified };
  }));

  // 按更新时间排序，新的在前
  results.sort((a, b) => b.lastModified - a.lastModified);
  console.log('Order (newer first):', results.map(r => `${r.name} (${new Date(r.lastModified).toISOString()})`));

  const map = new Map(); // key -> entry
  const sourceOf = new Map(); // key -> source name

  for (const src of results) {
    for (const raw of src.data.sources || []) {
      const entry = normalizeEntry(raw, src);
      if (!map.has(entry.key)) {
        map.set(entry.key, entry);
        sourceOf.set(entry.key, src.name);
      }
      // 已经存在的 key 跳过（因为我们按时间从新到旧处理）
    }
  }

  const filterConfig = loadFilterConfig();
  const kept = [];
  const deleted = [];

  for (const [key, entry] of map) {
    const reason = shouldFilter(entry, filterConfig);
    if (reason) {
      deleted.push({
        key,
        name: entry.name,
        reason,
        source: sourceOf.get(key),
        original: entry,
      });
    } else {
      kept.push(entry);
    }
  }

  // 按 key 排序，保持稳定
  kept.sort((a, b) => a.key.localeCompare(b.key));

  const final = {
    name: 'HentaiPark 合并第三方源（自动同步）',
    apiVersion: 2,
    sources: kept,
    _meta: {
      generatedAt: new Date().toISOString(),
      total: kept.length,
      deletedCount: deleted.length,
      sources: results.map(r => ({
        name: r.name,
        lastModified: new Date(r.lastModified).toISOString(),
        originalCount: r.data.sources?.length || 0,
      })),
    },
  };

  writeFileSync('index.json', JSON.stringify(final, null, 2) + '\n');
  console.log(`Written index.json: ${kept.length} sources`);

  // 写删除记录
  if (deleted.length > 0) {
    mkdirSync('logs', { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const logPath = `logs/deleted-${ts}.json`;
    writeFileSync(logPath, JSON.stringify({
      generatedAt: new Date().toISOString(),
      count: deleted.length,
      items: deleted,
    }, null, 2) + '\n');
    console.log(`Deleted log: ${logPath} (${deleted.length} items)`);
  } else {
    console.log('No items filtered.');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
