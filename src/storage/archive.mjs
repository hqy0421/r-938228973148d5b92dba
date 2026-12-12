import {
  collections, defaultSettings, getScenario, holdTargets, scenarios, settingLabels, settingsFor,
  setupDescription,
} from '../catalog/scenarios.mjs';
import { acceptTrace, normalizeResources } from '../experiment/trace.mjs';
import { storedEvents } from '../experiment/events.mjs';
import { publicationDecision } from '../publication/decision.mjs';

const maxText = 4_000_000;
const settled = new Set(['ready', 'failed', 'timeout']);
const settingKeys = ['adjustment', 'extraDelay', 'publicationLimit', 'deadline', 'appendixSource'];
const readabilityLevels = new Set(['full', 'partial', 'minimal']);
const verdictSources = new Set(['recorded', 'derived', 'unavailable']);

function time(value) {
  return Number.isFinite(value) ? value : null;
}

function shortText(value, fallback = '') {
  return typeof value === 'string' ? value.slice(0, 700) : fallback;
}

function textList(value, limit = 12) {
  return Array.isArray(value) ? value.slice(0, limit).filter(item => typeof item === 'string').map(item => item.slice(0, 700)) : [];
}

function safeRow(row) {
  if (!row || typeof row.title !== 'string') return null;
  const result = {
    title: shortText(row.title), detail: shortText(row.detail),
    value: shortText(row.value),
  };
  if (Array.isArray(row.points)) {
    result.points = row.points.slice(0, 60)
      .filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite));
  }
  return result;
}

function safeSection(section) {
  if (!section || !Array.isArray(section.columns) || typeof section.title !== 'string') return null;
  const columns = section.columns.slice(0, 8).filter(Array.isArray)
    .map(rows => rows.slice(0, 150).map(safeRow).filter(Boolean));
  return {
    id: shortText(section.id), title: shortText(section.title),
    description: shortText(section.description), columns,
    rowCount: columns.reduce((total, rows) => total + rows.length, 0),
  };
}

function safeColophon(colophon) {
  if (!colophon) return null;
  const items = (set, mapper) => Array.isArray(set) ? set.slice(0, 150).filter(Boolean).map(mapper) : [];
  return {
    observationUnit: shortText(colophon.observationUnit),
    editionPeriod: shortText(colophon.editionPeriod),
    attributes: items(colophon.attributes, value => shortText(value)),
    areas: items(colophon.areas, value => ({
      region: shortText(value.region),
      stations: items(value.stations, station => shortText(station)),
    })),
    coverage: items(colophon.coverage, value => ({
      station: shortText(value.station), value: shortText(value.value), note: shortText(value.note),
    })),
  };
}

function safePaper(paper) {
  if (!paper || typeof paper.title !== 'string' || !Array.isArray(paper.sections)) return null;
  return {
    kind: shortText(paper.kind), title: shortText(paper.title), subtitle: shortText(paper.subtitle),
    period: shortText(paper.period), caption: shortText(paper.caption), colophon: safeColophon(paper.colophon),
    readingCount: time(paper.readingCount) ?? 0,
    stationCount: time(paper.stationCount) ?? 0,
    sections: paper.sections.slice(0, 20).map(safeSection).filter(Boolean),
    readingCards: Array.isArray(paper.readingCards)
      ? paper.readingCards.slice(0, 80).filter(card => card && typeof card.id === 'string').map(card => ({
        id: shortText(card.id), station: shortText(card.station), count: time(card.count) ?? 0,
        latest: shortText(card.latest), region: shortText(card.region),
      }))
      : [],
  };
}

function normalizeVerdict(value) {
  if (!value || typeof value !== 'object' || typeof value.allowed !== 'boolean') return null;
  const code = shortText(value.code) || (value.allowed ? 'component-ready' : 'budget');
  return {
    allowed: value.allowed,
    code,
    label: shortText(value.label) || (value.allowed ? '组件已就绪' : '刊发暂缓'),
    limit: time(value.limit),
    elapsed: time(value.elapsed),
    source: verdictSources.has(value.source) ? value.source : 'recorded',
  };
}

function normalizeImportReport(value) {
  if (!value || typeof value !== 'object' || !readabilityLevels.has(value.readability)) return null;
  return {
    version: Number.isInteger(value.version) ? value.version : 1,
    readability: value.readability,
    missing: textList(value.missing),
    notes: textList(value.notes, 16),
  };
}

export function normalizeRun(raw) {
  if (!raw || typeof raw.id !== 'string' || !settled.has(raw.status) || !raw.settings) return null;
  const settings = settingsFor(raw.settings);
  const scenario = getScenario(settings.scenario);
  const createdAt = new Date(raw.createdAt);
  if (!Number.isFinite(createdAt.getTime())) return null;
  return {
    id: shortText(raw.id),
    createdAt: createdAt.toISOString(),
    scenarioLabel: scenario.label,
    settings, status: raw.status,
    origin: raw.origin === 'import' ? 'import' : 'live',
    verdict: normalizeVerdict(raw.verdict),
    importReport: normalizeImportReport(raw.importReport),
    replayOf: typeof raw.replayOf === 'string' ? shortText(raw.replayOf) : null,
    elapsed: time(raw.elapsed), frameAt: time(raw.frameAt), interactionAt: time(raw.interactionAt),
    importStart: time(raw.importStart), timeOrigin: time(raw.timeOrigin),
    issue: shortText(raw.issue), paper: safePaper(raw.paper),
    trace: Array.isArray(raw.trace) ? storedEvents(raw.trace).map(acceptTrace).filter(Boolean) : [],
    resources: normalizeResources(raw.resources).slice(0, 500),
  };
}

function recordedVerdict(run) {
  if (run.verdict) return { ...run.verdict, elapsed: run.verdict.elapsed ?? time(run.elapsed) };
  const decision = publicationDecision(run);
  return {
    allowed: decision.allowed, code: decision.code, label: decision.label,
    limit: time(decision.limit), elapsed: time(run.elapsed), source: 'recorded',
  };
}

export function archiveDocument(run) {
  if (!settled.has(run.status)) throw new Error('试验仍在进行');
  return {
    schema: 'module-init-lab/run',
    version: 2,
    created: new Date().toISOString(),
    source: {
      scenario: run.settings.scenario,
      collection: run.settings.collection,
      settings: { ...run.settings },
      setup: setupDescription(run.settings),
    },
    observation: {
      originalId: run.id,
      origin: run.origin ?? 'live',
      createdAt: run.createdAt,
      status: run.status,
      elapsed: run.elapsed,
      frameAt: run.frameAt,
      interactionAt: run.interactionAt ?? null,
      importStart: run.importStart,
      timeOrigin: run.timeOrigin,
      issue: run.issue,
      paper: run.paper,
      trace: run.trace,
      resources: run.resources,
      verdict: recordedVerdict(run),
    },
  };
}

function readDocument(text) {
  if (typeof text !== 'string' || text.length > maxText) throw new Error('交接记录过大');
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error('交接文件不是可读取的 JSON');
  }
  if (document?.schema !== 'module-init-lab/run') throw new Error('不是可读取的启动记录');
  if (document.version !== 1 && document.version !== 2) {
    throw new Error(`不支持的启动记录版本：${document.version ?? '未登记'}`);
  }
  if (!document.source || typeof document.source !== 'object') throw new Error('启动记录缺少来源资料');
  const { scenario, collection } = document.source;
  if (!Object.hasOwn(scenarios, scenario)) throw new Error('启动记录中的线路无法识别');
  if (!Object.hasOwn(collections, collection)) throw new Error('启动记录中的资料无法识别');
  return document;
}

function settingsFrom(document, missing) {
  const source = document.source;
  const observation = document.observation && typeof document.observation === 'object' ? document.observation : {};
  const stored = source.settings && typeof source.settings === 'object' ? source.settings : null;
  const input = { scenario: source.scenario, collection: source.collection };
  for (const key of settingKeys) {
    if (stored && Object.hasOwn(stored, key)) input[key] = stored[key];
    else if (!stored && Object.hasOwn(source, key)) input[key] = source[key];
    else if (!stored && Object.hasOwn(observation, key)) input[key] = observation[key];
    else missing.push(key);
  }
  return settingsFor(input);
}

function archivedVerdict(document, run, missing) {
  const observation = document.observation && typeof document.observation === 'object' ? document.observation : {};
  const candidate = observation.verdict ?? observation.decision ?? document.verdict;
  const normalized = normalizeVerdict(candidate);
  if (normalized) return normalized;
  if (!missing.includes('publicationLimit') && Number.isFinite(run.elapsed)) {
    return { ...recordedVerdict({ ...run, verdict: null }), source: 'derived' };
  }
  return {
    allowed: false,
    code: 'unavailable',
    label: '原记录没有保存刊发预算，无法复原原刊发判定',
    limit: null,
    elapsed: time(run.elapsed),
    source: 'unavailable',
  };
}

function reportFor(version, settings, missing, verdict) {
  const applicable = missing.filter(key => key !== 'appendixSource' || settings.scenario === 'supplement');
  const timing = applicable.filter(key => key !== 'appendixSource');
  const notes = [
    '可读取：启动线路、本地资料、启动结果、启动时间、旧文稿内容与浏览器证据。',
  ];
  const guidance = {
    adjustment: `未保存追加等待的模块，按线路主等待“${holdTargets[settings.adjustment].label}”重建。`,
    extraDelay: '未保存追加等待时长，按 0 ms 重建。',
    publicationLimit: '未保存刊发预算，原刊发判定无法复原；可在现行预算下重新判定。',
    deadline: `未保存等待上限，按 ${defaultSettings.deadline} ms 重建。`,
    appendixSource: '未保存附录资料状态，按“资料齐备”重建。',
  };
  for (const key of applicable) if (guidance[key]) notes.push(guidance[key]);
  if (verdict.source === 'derived') notes.push('原记录未单列刊发判定，已按保存的预算与启动时间重建。');
  if (verdict.source === 'unavailable') notes.push('原刊发判定无法复原，但旧文稿与启动时间仍可复核。');
  const readability = timing.length === 0
    ? (applicable.length ? 'partial' : 'full')
    : timing.length <= 2 ? 'partial' : 'minimal';
  return {
    version,
    readability,
    missing: applicable.map(key => settingLabels[key] ?? key),
    notes,
  };
}

export function readArchive(text) {
  const document = readDocument(text);
  const missing = [];
  const settings = settingsFrom(document, missing);
  const observation = document.observation && typeof document.observation === 'object' ? document.observation : {};
  const run = normalizeRun({
    ...observation,
    settings,
    id: crypto.randomUUID(),
    origin: 'import',
  });
  if (!run) throw new Error('启动记录缺少可读取的试验结果');
  const verdict = archivedVerdict(document, run, missing);
  const report = reportFor(document.version, settings, missing, verdict);
  return { run: { ...run, verdict, importReport: report, replayOf: null }, report, document };
}

export function archiveImport(text) {
  return readArchive(text).run;
}
