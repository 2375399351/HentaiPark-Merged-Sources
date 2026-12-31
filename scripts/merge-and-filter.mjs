#!/usr/bin/env node
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs';

const SOURCES = [
  {
    name: 'sucipnoto5-bit',
    url: 'https://raw.githubusercontent.com/sucipnoto5-bit/hentaipark-thirdparty/sources/index.json',
    // 用 GitHub API 拿真实最后提交时间
    apiUrl: 'https://api.github.com/repos/sucipnoto5-bit/hentaipark-thirdparty/commits?sha=sources&per_page=1',
    baseRaw: null,
  },
  {
    name: 'DXlaboratory',
    url: 'https://raw.githubusercontent.com/DXlaboratory/HentaiPark-Sources-CN/refs/heads/main/index.json',
    apiUrl: 'https://api.github.com/repos/DXlaboratory/HentaiPark-Sources-CN/commits?per_page=1',
    baseRaw: 'https://raw.githubusercontent.com/DXlaboratory/HentaiPark-Sources-CN/main/',
  },
];

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'HentaiPark-Merge-Bot' },
  });
  if (!res.ok) throw new Error(`Fetch failed ${url}: ${res.status}`);
  return res.json();
}

async function getLastCommitTime(apiUrl) {
  try {
    const data = await fetchJson(apiUrl);
    if (Array.isArray(data) && data[0]?.commit?.author?.date) {
      return new Date(data[0].commit.author.date).getTime();
    }
  } catch (e) {
    console.warn('Failed to get commit time from', apiUrl, e.message);
  }
  return 0;
}

function normalizeEntry(entry, source) {
  const out = { ...entry };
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

  // 同时检查 key + name + description
  const text = `${entry.key || ''} ${entry.name || ''} ${entry.description || ''}`.toLowerCase();
  for (const kw of (config.keywords || [])) {
    if (text.includes(String(kw).toLowerCase())) return `keyword:${kw}`;
  }
  return null;
}

async function main() {
  console.log('Fetching sources...');

  const results = [];
  for (const s of SOURCES) {
    const [data, lastModified] = await Promise.all([
      fetchJson(s.url),
      getLastCommitTime(s.apiUrl),
    ]);
    results.push({ ...s, data, lastModified });
  }

  // 按更新时间从新到旧排序
  results.sort((a, b) => b.lastModified - a.lastModified);
  console.log('Order (newer first):');
  for (const r of results) {
    console.log(`  - ${r.name}: ${new Date(r.lastModified).toISOString()} (${r.data.sources?.length || 0} sources)`);
  }

  const map = new Map();
  const sourceOf = new Map();

  for (const src of results) {
    for (const raw of (src.data.sources || [])) {
      if (!raw?.key) continue;
      if (map.has(raw.key)) continue; // 已有更新版本，跳过
      const entry = normalizeEntry(raw, src);
      map.set(entry.key, entry);
      sourceOf.set(entry.key, src.name);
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
