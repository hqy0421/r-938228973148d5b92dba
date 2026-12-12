import { defaultSettings, setupDescription } from '../catalog/scenarios.mjs';
import { formatMillis } from '../analysis/timing.mjs';
import { publicationDecision } from './decision.mjs';

const setupKeys = Object.keys(defaultSettings);
const physicalKeys = setupKeys.filter(key => key !== 'publicationLimit');

export function replaySettings(record, publicationLimit) {
  const limit = Number.isFinite(publicationLimit) ? publicationLimit : record.settings.publicationLimit;
  return { ...record.settings, publicationLimit: limit };
}

export function sameLaunchSetup(left, right) {
  return physicalKeys.every(key => left?.[key] === right?.[key]);
}

export function budgetAtLimit(run, limit) {
  return publicationDecision({ ...run, verdict: null }, limit);
}

export function replayComparison(original, replay) {
  if (!original || !replay) return null;
  const before = publicationDecision(original);
  const after = publicationDecision(replay);
  const rechecked = Number.isFinite(original.elapsed)
    ? budgetAtLimit(original, replay.settings.publicationLimit)
    : null;
  return {
    original,
    replay,
    before,
    after,
    rechecked,
    sameLaunch: sameLaunchSetup(original.settings, replay.settings),
    sameBudget: original.settings.publicationLimit === replay.settings.publicationLimit,
    sameElapsed: Number.isFinite(original.elapsed) && original.elapsed === replay.elapsed,
  };
}

export function replaySummary(comparison) {
  if (!comparison) return '缺少可对照的复演记录。';
  const { before, after, rechecked, original, replay } = comparison;
  const oldLine = `旧判定：${before.allowed ? '刊发预算满足' : '刊发暂缓'} · ${before.label}`;
  const newLine = `复演判定：${after.allowed ? '刊发预算满足' : '刊发暂缓'} · ${after.label}`;
  const sameLine = comparison.sameElapsed
    ? `两次启动时间相同：${formatMillis(original.elapsed)}`
    : `两次启动时间不同：旧 ${formatMillis(original.elapsed)} / 新 ${formatMillis(replay.elapsed)}`;
  const reprocessLine = rechecked
    ? `旧启动时间 ${formatMillis(original.elapsed)} 按复演预算 ${rechecked.limit} ms 复核：${rechecked.allowed ? '满足' : '仍超预算'}`
    : '旧记录没有启动时间，无法按新预算复核。';
  return [oldLine, newLine, sameLine, reprocessLine].join('；');
}
