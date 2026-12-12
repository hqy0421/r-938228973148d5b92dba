import { formatBytes, formatMillis } from '../analysis/timing.mjs';
import { setupDescription } from '../catalog/scenarios.mjs';
import { editionText, makeEdition, publicationDecision } from '../publication/decision.mjs';
import { replayComparison, replaySummary } from '../publication/replay.mjs';
import { reviewActions, reviewDocument, splitOptions, splitPlan, warmupPlan } from '../publication/plans.mjs';
import { archiveDocument, readArchive } from '../storage/archive.mjs';
import { downloadJson, downloadText } from '../storage/library.mjs';
import { button, dataTable, el, list, notice, observations, options, panel, paragraph, wrappedField } from './elements.mjs';

const readabilityLabels = { full: '设置完整', partial: '部分设置可读', minimal: '仅基本可读' };
const verdictSourceLabels = { recorded: '原记录保存', derived: '按保存预算重建', unavailable: '无法复原' };

function filename(run, category, ext = 'json') {
  return `${run.settings.scenario}-${category}-${run.id.slice(0, 6)}.${ext}`;
}

function verdictLine(verdict) {
  return `${verdict.allowed ? '刊发预算满足' : '刊发暂缓'} · ${verdict.label}`;
}

function editionPanel(run, budget, callbacks) {
  const gate = publicationDecision(run, budget);
  const heading = gate.allowed ? '刊发预算满足' : '刊发暂缓';
  const recorded = run.verdict
    ? observations([
      ['原刊发判定', verdictLine(run.verdict)],
      ['判定来源', verdictSourceLabels[run.verdict.source] ?? run.verdict.source],
      ['同启动时间按现行预算', Number.isFinite(run.elapsed)
        ? `${formatMillis(run.elapsed)} / ${budget} ms · ${gate.allowed ? '刊发预算满足' : '仍超预算'}`
        : '原记录缺少启动时间'],
    ])
    : null;
  return panel('编辑包',
    notice(`${heading} · ${gate.label}`, gate.allowed ? 'good' : 'caution', 'publish-result'),
    recorded,
    run.paper ? observations([
      ['标题', run.paper.title],
      ['时段', run.paper.period],
      ['实际分栏', run.paper.sections.map(section => section.title).join('、')],
      ['观测规模', `${run.paper.stationCount} 站 / ${run.paper.readingCount} 条`],
    ]) : null,
    el('div', { class: 'actions' },
      button('签发编辑包', () => {
        try {
          const edition = callbacks.rememberEdition(makeEdition(run, budget));
          downloadJson(filename(run, 'edition'), edition);
        } catch (error) {
          callbacks.message(error.message);
        }
      },
        { id: 'publish', class: 'primary', disabled: !gate.allowed }),
      button('下载可读文稿', () => downloadText(filename(run, 'paper', 'txt'), editionText(makeEdition(run, budget))),
        { id: 'save-paper', disabled: !gate.allowed }),
    ),
  );
}

function recordPanel(run) {
  if (run.origin !== 'import' && !run.replayOf) return null;
  const report = run.importReport;
  const items = [
    ['来源', run.origin === 'import' ? '导入的启动记录' : '本机会话试验'],
    ['启动设定', setupDescription(run.settings)],
    ['启动时间', formatMillis(run.elapsed)],
  ];
  if (run.replayOf) items.push(['复演自', run.replayOf.slice(0, 8)]);
  if (run.verdict) {
    items.push(['原刊发判定', verdictLine(run.verdict)]);
    items.push(['判定来源', verdictSourceLabels[run.verdict.source] ?? run.verdict.source]);
  }
  if (report) {
    items.push(['可读程度', readabilityLabels[report.readability] ?? report.readability]);
    items.push(['保存版本', `第 ${report.version} 版`]);
  }
  const missingLine = report?.missing.length
    ? `缺少原设置：${report.missing.join('、')}`
    : '原设置齐全，交接可按当时设置复演';
  return panel('启动记录证据',
    report ? notice(missingLine, report.readability === 'full' ? 'good' : 'caution', 'record-readability') : null,
    observations(items),
    report?.notes?.length
      ? el('details', {}, el('summary', {}, '可读范围说明'), list(report.notes))
      : null,
    run.origin === 'import' && Number.isFinite(run.elapsed)
      ? notice(`旧启动时间 ${formatMillis(run.elapsed)} 可按新预算复核，旧刊发判定保持不变。`, 'info', 'record-verdict-note')
      : null,
  );
}

function comparisonPanel(original, replay) {
  const comparison = replayComparison(original, replay);
  const rows = [original, replay].map((run, index) => {
    const decision = publicationDecision(run);
    return [
      index === 0 ? '旧记录' : '复演',
      run.paper?.title ?? '—',
      run.paper ? run.paper.sections.map(section => section.title).join('、') : '—',
      formatMillis(run.elapsed),
      decision.limit == null ? '—' : `${decision.limit} ms`,
      decision.allowed ? '满足' : '暂缓',
    ];
  });
  const recheck = comparison.rechecked
    ? `旧启动时间 ${formatMillis(original.elapsed)} 按复演预算 ${comparison.rechecked.limit} ms 复核：${comparison.rechecked.allowed ? '刊发预算满足' : '仍超预算'}`
    : '旧记录缺少启动时间，无法按复演预算复核';
  const sameTime = comparison.rechecked
    ? `同一启动时间 ${formatMillis(original.elapsed)} 在 ${replay.settings.publicationLimit} ms 预算下${comparison.rechecked.allowed ? '刊发预算满足' : '仍超预算'}`
    : `旧记录没有启动时间，无法按复演预算复核`;
  const replayLine = `复演启动时间 ${formatMillis(replay.elapsed)}，实际预算 ${replay.settings.publicationLimit} ms`;
  return panel('旧文稿与复演结果',
    notice(replaySummary(comparison), comparison.after.allowed && !comparison.before.allowed ? 'good' : 'info', 'replay-status'),
    notice(sameTime, comparison.rechecked?.allowed ? 'good' : 'info', 'replay-time'),
    paragraph(replayLine, 'replay-actual'),
    dataTable(['记录', '文稿', '分栏', '启动时间', '预算', '判定'], rows, {
      id: 'replay-table', caption: '旧文稿与复演结果的并排核对',
    }),
    observations([
      ['启动资料与等待一致', comparison.sameLaunch ? '是' : '否'],
      ['预算一致', comparison.sameBudget ? '是' : `旧 ${original.settings.publicationLimit} ms / 新 ${replay.settings.publicationLimit} ms`],
      ['启动时间一致', comparison.sameElapsed ? '是' : '否'],
      ['同预算复核', recheck],
      ['旧文稿分栏', original.paper?.sections.map(section => section.title).join('、') || '—'],
      ['复演文稿分栏', replay.paper?.sections.map(section => section.title).join('、') || '—'],
    ]),
  );
}

function replayPanel(run, original, replay, callbacks) {
  const pair = original && replay ? comparisonPanel(original, replay) : null;
  const target = original ?? run;
  const replayButton = button('按当时设置复演', () => callbacks.replay(target), {
    id: 'replay-run', class: pair ? '' : 'primary', disabled: !callbacks.canReplay,
  });
  return el('div', { class: 'stack' },
    panel('空会话交接与复演',
      paragraph(run.importReport
        ? '这条记录保存了当时的线路、资料、追加等待与等待上限。复演会按这些设置重新发起一次完整试验，刊发预算沿用当前设定。'
        : '可用这条记录保存的线路、资料、追加等待与等待上限重新发起一次完整试验，刊发预算沿用当前设定。'),
      el('div', { class: 'actions' }, replayButton)),
    pair,
  );
}

function reviewPanel(run) {
  const actions = reviewActions(run);
  const rows = actions.map(item => [
    String(item.order), item.label, item.action, item.reason, formatMillis(item.elapsed),
  ]);
  return panel('初始化复查',
    actions.length ? dataTable(['次序', '模块', '处置', '理由', '观测'], rows, { id: 'review-table', caption: '初始化复查清单' })
      : paragraph('没有可列入复查清单的模块。'),
    el('div', { class: 'actions' },
      button('下载复查清单', () => downloadJson(filename(run, 'review'), reviewDocument(run)), { id: 'save-review' })),
  );
}

function splitPanel(run, scratch) {
  const candidates = splitOptions(run);
  if (!candidates.length) return panel('拆分交接', paragraph('线路没有编辑模块可供试排。'));
  const chosen = scratch.split[run.settings.scenario] ?? candidates[0].id;
  const target = el('select', { id: 'split-target' }, options(candidates, chosen));
  const cap = el('input', {
    id: 'split-capacity', type: 'number', min: 0, max: 1000000, step: 1, value: scratch.capacity,
  });
  const summary = el('div', { id: 'split-summary' });

  function refresh() {
    scratch.split[run.settings.scenario] = target.value;
    scratch.capacity = cap.valueAsNumber;
    const plan = splitPlan(run, target.value, cap.valueAsNumber);
    summary.replaceChildren(
      notice(`${plan.eligible ? '可列入拆分' : '暂缓拆分'} · ${plan.capacityMessage}`,
        plan.eligible ? 'good' : 'caution', 'split-status'),
      observations([
        ['移动模块', plan.selected?.label || '—'],
        ['依赖模块', plan.prerequisites.join('、') || '—'],
      ]),
      el('div', { class: 'actions' }, button('下载拆分交接单',
        () => downloadJson(filename(run, 'split'), plan), { id: 'save-split', disabled: !plan.eligible })),
    );
  }
  for (const control of [target, cap]) control.addEventListener('change', refresh);
  refresh();
  return panel('拆分交接',
    el('div', { class: 'form-grid' }, wrappedField('拟移动模块', target), wrappedField('分栏传输上限（字节）', cap)),
    summary);
}

function preloadPanel(run) {
  const output = el('div', { id: 'warmup-output' });
  return panel('预热试排',
    paragraph('按当前启动线路列出建议提前请求的模块。'),
    el('div', { class: 'actions' }, button('生成预热试排单', () => {
      const plan = warmupPlan(run);
      const rows = plan.requests.map(item => [
        item.title, item.path, item.priority, item.observed ? formatBytes(item.observed.transfer) : '—',
      ]);
      output.replaceChildren(notice('待验证的预热建议', 'info', 'warmup-status'),
        dataTable(['候选模块', '请求路径', '建议优先级', '原试验传输'], rows, { id: 'warmup-table', caption: '预热试排单' }),
        el('div', { class: 'actions' }, button('下载预热交接单',
          () => downloadJson(filename(run, 'warmup'), plan), { id: 'save-warmup' })));
    }, { id: 'make-warmup' })),
    output,
  );
}

function archivePanel(run, callbacks) {
  const picker = el('input', { id: 'import-record', type: 'file', accept: '.json,application/json' });
  const readout = notice('', 'info', 'import-message');
  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      if (file.size > 4_000_000) throw new Error('交接文件过大');
      const { run: record, report } = readArchive(await file.text());
      callbacks.importRun(record);
      const missing = report.missing.length ? `，缺少 ${report.missing.join('、')}` : '';
      callbacks.message(`已导入 ${record.scenarioLabel} 的启动记录 · ${readabilityLabels[report.readability]}${missing}`);
    } catch (error) {
      readout.textContent = error instanceof Error ? error.message : '读取启动记录失败';
    }
  });
  return panel('归档与交接',
    el('div', { class: 'actions' }, button('下载启动记录', () =>
      downloadJson(filename(run, 'record'), archiveDocument(run)),
      { id: 'save-record', disabled: !run || run.status === 'loading' })),
    paragraph('启动记录包含启动设定、旧刊发判定、文稿与浏览器证据，可在空会话导入并按原设置复演。'),
    wrappedField('导入启动记录', picker),
    readout,
  );
}

export function handoffView(run, budget, scratch, callbacks) {
  const archive = archivePanel(run, callbacks);
  if (!run || run.status === 'loading') return el('div', { class: 'stack' }, archive);
  const runs = callbacks.runs ?? [];
  const original = run.replayOf ? runs.find(item => item.id === run.replayOf) ?? null : null;
  const replay = run.replayOf ? run : runs.find(item => item.replayOf === run.id) ?? null;
  return el('div', { class: 'stack' },
    editionPanel(run, budget, callbacks),
    recordPanel(run),
    replayPanel(run, original, replay, callbacks),
    reviewPanel(run), splitPanel(run, scratch), preloadPanel(run), archive);
}
