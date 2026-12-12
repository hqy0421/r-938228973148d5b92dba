import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getScenario, settingsFor } from '../src/catalog/scenarios.mjs';
import { closure } from '../src/catalog/modules.mjs';
import { topologyLevels } from '../src/analysis/topology.mjs';
import { resourceWindows } from '../src/analysis/resources.mjs';
import { ExperimentSession } from '../src/experiment/session.mjs';
import { acceptTrace, normalizeResources } from '../src/experiment/trace.mjs';
import { archiveDocument, readArchive } from '../src/storage/archive.mjs';
import { readLibrary, saveLibrary } from '../src/storage/library.mjs';
import { writeRegister, readRegister } from '../src/storage/editions.mjs';
import { publicationDecision, makeEdition, editionText } from '../src/publication/decision.mjs';
import { replayComparison, replaySettings, replaySummary } from '../src/publication/replay.mjs';
import { registerIssue, toggledIssue, removeIssue, registerReceipt } from '../src/publication/register.mjs';
import { proofReadout } from '../src/publication/material.mjs';
import { coverageByStation } from '../lab/foundation/calendar.mjs';
import { stationSummary } from '../lab/editorial/statistics.mjs';

function readyRun() {
  return {
    id: '4000-a100',
    createdAt: '2026-11-30T10:30:00.000Z',
    elapsed: 91,
    status: 'ready',
    settings: settingsFor(),
    scenarioLabel: '观测图册',
    timeOrigin: 1,
    importStart: 25,
    trace: [],
    resources: [],
    paper: {
      kind: 'feature', title: '月刊', period: '试刊', subtitle: '',
      stationCount: 1, readingCount: 1, readingCards: [],
      sections: [{ id: 'digest', title: '摘要', description: '', columns: [[{ title: '北岸', value: '22' }]] }],
    },
  };
}

function memory() {
  const slots = new Map();
  return {
    getItem: key => slots.get(key),
    setItem: (key, value) => slots.set(key, value),
  };
}

test('settings retain supported extremes and safe defaults', () => {
  assert.deepEqual(settingsFor({ scenario: 'desk', collection: 'upland', deadline: '10', extraDelay: '15' }), {
    scenario: 'desk', collection: 'upland', adjustment: 'interaction', deadline: 100,
    extraDelay: 15, publicationLimit: 500, appendixSource: 'available',
  });
});

test('static topology is finite when the proof and legend reference each other', () => {
  const folio = getScenario('folio');
  assert.ok(closure('folio').includes('legend'));
  assert.ok(closure('folio').includes('proof'));
  assert.ok(topologyLevels(folio.graph).levels.flat().includes('stage'));
  assert.equal(closure('atlas').includes('appendix'), false);
});

test('captured resources keep query strings and reject entries from other origins', () => {
  const assets = normalizeResources([
    { path: '/lab/editorial/index.mjs?layout=compact', start: 2, end: 4, transfer: 400 },
    { path: '/lab/editorial/index.mjs?layout=detailed', start: 3, end: 5, transfer: 420 },
    { path: '//example.invalid/file.mjs', start: 1, end: 3 },
  ]);
  assert.deepEqual(assets.map(item => item.id), ['index', 'index']);
  assert.notEqual(assets[0].path, assets[1].path);
  assert.deepEqual(resourceWindows(assets), { first: 2, last: 5, requestedSpan: 3, busySpan: 3 });
  assert.equal(acceptTrace({ id: 'unknown', type: 'begin', at: 3 }), null);
});

test('an archived record keeps its original launch verdict and replays its settings', () => {
  const run = { ...readyRun(), settings: settingsFor({ extraDelay: 260, publicationLimit: 60, deadline: 1600 }) };
  const text = JSON.stringify(archiveDocument(run));
  const { run: imported, report } = readArchive(text);
  assert.equal(report.readability, 'full');
  assert.deepEqual(report.missing, []);
  assert.equal(imported.origin, 'import');
  assert.equal(imported.verdict.allowed, false);
  assert.equal(imported.verdict.limit, 60);
  assert.equal(imported.verdict.source, 'recorded');
  assert.equal(imported.settings.extraDelay, 260);
  assert.equal(imported.settings.publicationLimit, 60);
  assert.equal(publicationDecision(imported).code, 'budget');
  const rechecked = publicationDecision({ ...imported, verdict: null }, 300);
  assert.equal(rechecked.allowed, true);
  assert.equal(rechecked.limit, 300);
});

test('replay keeps the old verdict while the same launch time passes a higher budget', () => {
  const original = {
    ...readyRun(),
    elapsed: 260,
    settings: settingsFor({ extraDelay: 260, publicationLimit: 60 }),
  };
  const settings = replaySettings(original, 600);
  const replay = { ...readyRun(), id: '5000-b200', elapsed: 260, settings };
  const comparison = replayComparison(original, replay);
  assert.equal(comparison.before.allowed, false);
  assert.equal(comparison.after.allowed, true);
  assert.equal(comparison.rechecked.allowed, true);
  assert.equal(comparison.sameElapsed, true);
  assert.equal(comparison.sameLaunch, true);
  assert.equal(comparison.sameBudget, false);
  assert.match(replaySummary(comparison), /旧判定：刊发暂缓/);
  assert.match(replaySummary(comparison), /复演判定：刊发预算满足/);
  assert.equal(publicationDecision(original).code, 'budget');
  assert.equal(publicationDecision(original, 600).allowed, true);
});

test('a version one record without saved settings reports what stays readable', () => {
  const run = { ...readyRun(), settings: settingsFor({ extraDelay: 260, publicationLimit: 60 }) };
  const document = archiveDocument(run);
  const legacy = {
    schema: document.schema, version: 1, created: document.created,
    source: { scenario: document.source.scenario, collection: document.source.collection },
    observation: document.observation,
  };
  const { run: imported, report } = readArchive(JSON.stringify(legacy));
  assert.equal(report.readability, 'minimal');
  assert.ok(report.missing.includes('追加等待时长'));
  assert.equal(imported.verdict.allowed, false);
  assert.equal(imported.verdict.source, 'recorded');
  assert.equal(imported.settings.extraDelay, 0);
  const stripped = { ...legacy, observation: { ...legacy.observation, verdict: undefined } };
  const { run: bare, report: bareReport } = readArchive(JSON.stringify(stripped));
  assert.equal(bare.verdict.source, 'unavailable');
  assert.match(bare.verdict.label, /无法复原/);
  assert.ok(bareReport.notes.some(line => line.includes('无法复原')));
  assert.equal(bare.paper.title, run.paper.title);
});

test('the current library persists a completed sample and settings', () => {
  const library = new ExperimentSession();
  const run = readyRun();
  const storage = memory();
  library.import(run);
  library.configure({ scenario: 'desk', collection: 'upland' });
  assert.equal(saveLibrary(library, storage), '');
  const opened = readLibrary(storage).data;
  assert.equal(opened.selected, run.id);
  assert.equal(opened.runs[0].paper.title, run.paper.title);
  assert.equal(opened.settings.scenario, 'desk');
});

test('editor budget gates actual content and the ledger holds signed material', () => {
  const run = readyRun();
  assert.equal(publicationDecision(run, 90).code, 'budget');
  assert.equal(publicationDecision(run, 91).allowed, true);
  const edition = makeEdition(run);
  assert.match(editionText(edition), /北岸/);
  const storage = memory();
  const registered = registerIssue([], edition);
  const retained = toggledIssue(registered.register, run.id);
  assert.equal(writeRegister(retained, storage), '');
  assert.equal(removeIssue(readRegister(storage).register, run.id).length, 1);
  assert.deepEqual(proofReadout(edition).outline.map(item => [item.title, item.start]), [['摘要', 1]]);
  assert.equal(registerReceipt(retained, [run]).editions[0].grade, 'matched');
});

test('gaps and station statistics describe actual days and levels', () => {
  const readings = [
    { day: '2026-11-21', level: 3, quality: 'regular' },
    { day: '2026-11-23', level: 9, quality: '现场复核' },
    { day: '2026-11-23', level: 5, quality: 'regular' },
  ];
  assert.equal(coverageByStation(readings, '2026-11-21', '2026-11-23').missing, 1);
  const result = stationSummary({ levels: [3, 9, 5], readings });
  assert.equal(result.midpoint, 5);
  assert.equal(result.series.points[1].level, 7);
  assert.equal(result.series.marked, 1);
});
