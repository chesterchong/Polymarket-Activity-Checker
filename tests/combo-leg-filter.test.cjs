const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function productionFunction(name) {
  const match = html.match(new RegExp('^  (?:async )?function ' + name + '\\([^]*?^  }', 'm'));
  assert.ok(match, `Missing production function ${name}`);
  return match[0];
}
const wallet = '0x' + 'a'.repeat(40);
const legs = n => Array.from({length: n}, (_, leg_index) => ({leg_index, leg_condition_id: `leg-${leg_index}`}));
const combo = (id, n, extra = {}) => ({isCombo: true, conditionId: id, proxyWallet: wallet,
  type: 'TRADE', side: 'BUY', timestamp: 150, title: `Combo ${id}`, ...(n == null ? {} : {legs: legs(n)}), ...extra});
const response = (body, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => Array.isArray(body) ? {data: body, pagination: {has_more: false}} : body});
const turn = () => new Promise(resolve => setImmediate(resolve));
function harness({records = [], positions = [], fetch} = {}) {
  const elements = new Map(), calls = [];
  const c = vm.createContext({
    URLSearchParams, DATA_API: "https://data-api.polymarket.com/v2", allRecords: records, allPositions: positions, filteredRecords: [],
    comboLegFilter: '', comboLegCounts: new Map(), comboLegAttempts: new Set(),
    comboLegLoading: false, comboCache: new Map(), catFilter: new Set(['combo']),
    posRunSeq: 1, posRenderKey: 'old', marketFilter: null, sortDir: 'desc', searchByTx: false,
    posStatusFilter: new Set(), pageSize: 100, refreshes: 0, renders: 0,
    dateBound: id => c.$(id).value === '' ? null : Number(c.$(id).value),
    recCategory: r => r.isCombo ? 'combo' : r.type === 'TRADE' ? 'single' : 'deposit',
    transactionMatches: (r, q) => (r.transactionHash || '').toLowerCase().includes(q),
    searchPositions: () => c.allPositions,
    refreshResults() { c.refreshes++; }, renderPositions() { c.renders++; },
    renderSummary() {}, renderTableChunk() {},
    fetchWithRetry: async url => { calls.push(String(url)); return fetch ? fetch(String(url)) : response([]); },
    window: {DateRangePicker: {sync() {}}}, document: {querySelectorAll: () => []},
    renderChips() {}, updateSearchMode() {}, updateFchips: () => c.updateComboLegFilter(),
    $: id => {
      if (!elements.has(id)) {
        const classes = new Set();
        elements.set(id, {value: '', innerHTML: '', textContent: '', hidden: false,
          setAttribute() {},
          classList: {
            add: name => classes.add(name), contains: name => classes.has(name),
            toggle: (name, on) => on ? classes.add(name) : classes.delete(name)
          }});
      }
      return elements.get(id);
    }
  });
  const names = ['comboLegCount', 'matchesComboLegCount', 'syncComboLegResults', 'updateComboLegFilter',
    'loadComboLegCounts', 'fetchComboLegData', 'normalizeDataRow', 'readData', 'readPages', 'applySearch', 'basePositions', 'resetFilters'];
  vm.runInContext(names.map(productionFunction).join('\n'), c);
  return {c, calls};
}

function enableResultDisplays(c) {
  Object.assign(c, {
    fmtUsd: n => Number(n).toFixed(2), computeFeeFor: () => 0,
    visiblePositions: () => c.basePositions(), valuesHelpers: {},
    ValuesData: {activity: rows => rows, positions: rows => rows},
    valuePanels: {activity: {getConfig: () => []}, positions: {getConfig: () => []}},
    renderTableChunk() { c.renderedRows = Array.from(c.filteredRecords); }
  });
  c.$('tableWrap').classList.add('active');
  vm.runInContext(html.match(/^  const csvCell = [^]*?^  };/m)[0] + '\n' +
    ['renderSummary', 'refreshValues', 'toCsv'].map(productionFunction).join('\n'), c);
}

test('leg counts use explicit totals, composition arrays or matching cached metadata, never title text', () => {
  const {c} = harness();
  assert.equal(c.comboLegCount(combo('two', 2)), 2);
  assert.equal(c.comboLegCount(combo('total', 2, {legs_total: '4'})), 4);
  assert.equal(c.comboLegCount(combo('invalid', 3, {legs_total: 'unknown'})), 3);
  for (const total of [null, '', 0, 1, 2.5, 'no']) {
    assert.equal(c.comboLegCount(combo('missing', null, {legs_total: total, title: 'A AND B + C, D'})), null);
  }
  c.comboLegCounts.set('cached', 12);
  assert.equal(c.comboLegCount(combo('CACHED')), 12);
  assert.equal(c.comboLegCount({isCombo: false, conditionId: 'cached', legs: legs(2)}), null);
});

test('dropdown learns position metadata for activity and sorts arbitrary leg counts numerically', () => {
  const {c} = harness({records: [combo('two', 2), combo('four', 4), combo('ten'), combo('unknown')],
    positions: [combo('TEN', 10), combo('three', 3), combo('twelve', 12)]});
  c.updateComboLegFilter();
  assert.equal(c.comboLegCount(c.allRecords[2]), 10);
  assert.deepEqual([...c.$('comboLegSel').innerHTML.matchAll(/value="(\d+)"/g)].map(m => +m[1]), [2, 3, 4, 10, 12]);
  assert.match(c.$('comboLegSel').innerHTML, /Unknown legs/);
  assert.equal(c.$('comboLegControl').hidden, false);
  c.comboLegFilter = '7';
  c.updateComboLegFilter();
  assert.match(c.$('comboLegSel').innerHTML, /value="7">7 legs/);
  assert.equal(c.$('comboLegSel').value, '7', 'a selected count survives changes in loaded results');
  c.catFilter.clear();
  c.updateComboLegFilter();
  assert.equal(c.$('comboLegControl').hidden, true);
});

test('Activity and positions narrow combos by leg count while preserving selected single trades', () => {
  const two = combo('two', 2), three = combo('three', 3), unknown = combo('unknown');
  const single = {...combo('single', 4), isCombo: false};
  const {c} = harness({records: [two, three, unknown, single], positions: [two, three, unknown, single]});
  c.comboLegFilter = '2';
  c.applySearch();
  assert.deepEqual(Array.from(c.filteredRecords), [two]);
  assert.deepEqual(Array.from(c.basePositions()), [two]);
  c.catFilter.add('single');
  c.applySearch();
  assert.deepEqual(Array.from(c.filteredRecords), [two, single]);
  assert.deepEqual(Array.from(c.basePositions()), [two, single]);
  c.comboLegFilter = 'unknown';
  c.applySearch();
  assert.deepEqual(Array.from(c.filteredRecords), [unknown, single]);
  assert.deepEqual(Array.from(c.basePositions()), [unknown, single]);
  c.comboLegFilter = '';
  c.applySearch();
  assert.equal(c.filteredRecords.length, 4);
});

test('leg filtering composes with date, type, side, market and transaction filters', () => {
  const match = combo('target', 3, {transactionHash: '0xabc'});
  const {c} = harness({records: [match, combo('target', 2), combo('target', 3, {side: 'SELL'}),
    combo('target', 3, {timestamp: 250}), combo('other', 3), combo('target', 3, {transactionHash: '0xdef'})]});
  c.comboLegFilter = '3'; c.searchByTx = true;
  c.$('searchBox').value = 'abc'; c.$('typeSel').value = 'TRADE'; c.$('sideSel').value = 'BUY';
  c.$('dateFrom').value = '100'; c.$('dateTo').value = '200'; c.marketFilter = {conditionId: 'target'};
  c.applySearch();
  assert.deepEqual(Array.from(c.filteredRecords), [match]);
});

test('combo metadata requires exact case-insensitive identity instead of accepting the first response row', async () => {
  const expected = legs(3);
  const {c, calls} = harness({fetch: async () => response([
    {combo_condition_id: 'unrelated', legs: legs(10)}, {combo_condition_id: 'TARGET', legs: expected}
  ])});
  const actual = await c.fetchComboLegData(combo('target'));
  assert.equal(actual, expected);
  assert.equal(c.comboLegCount(combo('target')), 3);
  assert.equal(c.comboLegCounts.has('unrelated'), false);
  assert.equal(new URL(calls[0]).searchParams.get('condition'), 'target');
  await c.fetchComboLegData(combo('target'));
  assert.equal(calls.length, 1, 'repeated trades reuse metadata');
});

test('unrelated, empty, malformed and failed metadata responses remain unknown and retryable', async () => {
  for (const result of [response([{combo_condition_id: 'other', legs: legs(2)}]), response([]),
    response([{combo_condition_id: 'target', legs: []}]), response({activity: null}), response([], 503)]) {
    const {c} = harness({fetch: async () => result});
    await assert.rejects(c.fetchComboLegData(combo('target')));
    assert.equal(c.comboLegCount(combo('target')), null);
    assert.equal(c.comboCache.has('target'), false);
  }
});

test('unsupported targeted query surfaces the Polymarket error and permits a retry', async () => {
  const {c, calls} = harness({fetch: async url => new URL(url).searchParams.has('condition')
    ? response([], 400) : response([{combo_condition_id: 'target', legs_total: 4, legs: []}])});
  await assert.rejects(c.fetchComboLegData(combo('target')), /HTTP 400/);
  assert.equal(c.comboCache.has('target'), false);
  await assert.rejects(c.fetchComboLegData(combo('target')), /HTTP 400/);
  assert.equal(calls.length, 2);
});

test('concurrent requests for one combo share a request and preserve the resulting count', async () => {
  let resolve;
  const {c, calls} = harness({fetch: () => new Promise(done => { resolve = done; })});
  const one = c.fetchComboLegData(combo('same')), two = c.fetchComboLegData(combo('SAME'));
  assert.equal(calls.length, 1);
  resolve(response([{combo_condition_id: 'same', legs: legs(3)}]));
  await Promise.all([one, two]);
  assert.equal(c.comboLegCount(combo('same')), 3);
});

test('background metadata loading is bounded to four requests and deduplicates repeated trades', async () => {
  let active = 0, peak = 0;
  const records = Array.from({length: 11}, (_, i) => combo(`combo-${i}`));
  const {c, calls} = harness({records: records.concat(records), fetch: async url => {
    active++; peak = Math.max(peak, active);
    await turn(); active--;
    return response([{combo_condition_id: new URL(url).searchParams.get('condition'), legs: legs(2)}]);
  }});
  const loading = c.loadComboLegCounts();
  assert.equal(c.comboLegLoading, true);
  await loading;
  assert.equal(peak, 4);
  assert.equal(calls.length, 11);
  assert.equal(c.comboLegCounts.size, 11);
  assert.equal(c.comboLegLoading, false);
  assert.equal(c.posRenderKey, null);
  await c.loadComboLegCounts();
  assert.equal(calls.length, 11);
});

test('failed counts are attempted once per search without looping; a fresh search can retry', async () => {
  const {c, calls} = harness({records: [combo('missing')], fetch: async () => response([])});
  await c.loadComboLegCounts();
  await turn();
  await c.loadComboLegCounts();
  assert.equal(calls.length, 1);
  assert.match(c.$('comboLegNote').textContent, /unavailable/);
  c.comboLegAttempts.clear(); c.posRunSeq++;
  await c.loadComboLegCounts();
  assert.equal(calls.length, 2);
});

test('progressively arriving Activity combos receive counts while an earlier metadata request is pending', async () => {
  const pending = new Map();
  const first = combo('first'), late = combo('late');
  const {c, calls} = harness({records: [first], fetch: url => new Promise(resolve => {
    pending.set(new URL(url).searchParams.get('condition'), resolve);
  })});
  Object.assign(c, {
    positionGroupCache: null, renderSummary() {}, loadFeesFor() {}, showPositions() {}, showTable() {},
    refreshResults() { c.refreshes++; c.applySearch(); }
  });
  vm.runInContext(productionFunction('renderAll'), c);
  c.comboLegFilter = '3';
  c.renderAll();
  assert.equal(calls.length, 1);
  assert.equal(c.comboLegLoading, true);
  c.allRecords.push(late);
  c.renderAll();
  assert.equal(calls.length, 1, 'a progressive chunk does not duplicate in-flight requests');
  pending.get('first')(response([{combo_condition_id: 'first', legs: legs(2)}]));
  await turn();
  assert.equal(calls.length, 2, 'the later combo is picked up after the first batch');
  pending.get('late')(response([{combo_condition_id: 'late', legs: legs(3)}]));
  await turn();
  assert.equal(c.comboLegLoading, false);
  assert.deepEqual(Array.from(c.filteredRecords), [late]);
  assert.match(c.$('comboLegSel').innerHTML, /value="3">3 legs/);
  assert.equal(c.$('comboLegNote').textContent, '');
});

test('missing counts try another wallet once when its combo is shared, then stop', async () => {
  const {c, calls} = harness({records: [combo('missing'), combo('missing', null, {proxyWallet: '0x' + 'b'.repeat(40)})],
    fetch: async () => response([])});
  await c.loadComboLegCounts(); await turn();
  await c.loadComboLegCounts(); await turn();
  assert.equal(calls.length, 2);
  assert.equal(new Set(calls.map(url => new URL(url).searchParams.get('user'))).size, 2);
  assert.equal(c.comboLegLoading, false);
});

test('reset clears selected leg count and hides the combo control', () => {
  const {c} = harness({records: [combo('three', 3)]});
  c.comboLegFilter = '3'; c.updateComboLegFilter();
  c.resetFilters();
  assert.equal(c.comboLegFilter, '');
  assert.equal(c.$('comboLegSel').value, '');
  assert.equal(c.$('comboLegControl').hidden, true);
});

test('position snapshots recover failed metadata and synchronize Activity rows, count, summary and CSV', async () => {
  const missing = combo('recovered', null, {size: 25}), other = combo('other', 2, {size: 100});
  const {c, calls} = harness({records: [missing, other], fetch: async () => response([])});
  enableResultDisplays(c);
  c.comboLegFilter = '3'; c.updateComboLegFilter();
  await c.loadComboLegCounts();
  assert.equal(calls.length, 1);
  assert.equal(c.$('activityTabCount').textContent, '0');
  assert.equal(c.comboLegCount(missing), null);
  c.allPositions.push(combo('RECOVERED', 3));
  c.posRenderKey = 'old';
  c.updateComboLegFilter();
  assert.deepEqual(Array.from(c.filteredRecords), [missing]);
  assert.deepEqual(c.renderedRows, [missing]);
  assert.equal(c.$('activityTabCount').textContent, '1');
  assert.equal(c.$('stVolume').textContent, '$25.00');
  assert.equal(c.$('emptyBox').classList.contains('active'), false);
  assert.equal(c.posRenderKey, null);
  assert.match(c.toCsv(c.filteredRecords), /Combo recovered/);
  assert.doesNotMatch(c.toCsv(c.filteredRecords), /Combo other/);
  assert.equal(calls.length, 1, 'authoritative snapshots avoid another metadata request');
});

test('tooltip metadata recovery outside a batch synchronizes an active Unknown legs filter', async () => {
  const missing = combo('recovered', null, {size: 25});
  let recovered = false;
  const {c, calls} = harness({records: [missing], fetch: async () => response(recovered
    ? [{combo_condition_id: 'recovered', legs: legs(3)}] : [])});
  enableResultDisplays(c);
  c.comboLegFilter = 'unknown'; c.syncComboLegResults();
  await c.loadComboLegCounts();
  assert.equal(c.$('activityTabCount').textContent, '1');
  assert.equal(c.comboLegLoading, false);
  const previousRenders = c.renders;
  recovered = true;
  await c.fetchComboLegData(missing);
  assert.equal(calls.length, 2);
  assert.equal(c.comboLegCount(missing), 3);
  assert.equal(c.filteredRecords.length, 0);
  assert.deepEqual(c.renderedRows, []);
  assert.equal(c.$('activityTabCount').textContent, '0');
  assert.equal(c.$('stVolume').textContent, '$0.00');
  assert.equal(c.$('emptyBox').classList.contains('active'), true);
  assert.equal(c.toCsv(c.filteredRecords).split('\n').length, 1);
  assert.equal(c.renders, previousRenders + 1);
});

test('a new position load during metadata fetch reapplies counts to current rows without restoring old records', async () => {
  let resolve;
  const oldRecord = combo('shared', null, {title: 'Old wallet trade', size: 100});
  const newRecord = combo('shared', null, {title: 'Current wallet trade', size: 25,
    proxyWallet: '0x' + 'b'.repeat(40)});
  const {c, calls} = harness({records: [oldRecord], fetch: () => new Promise(done => { resolve = done; })});
  enableResultDisplays(c);
  c.loadFeesFor = () => {};
  vm.runInContext(productionFunction('refreshResults'), c);
  c.comboLegFilter = '3'; c.syncComboLegResults();
  const loading = c.loadComboLegCounts();
  assert.equal(c.comboLegLoading, true);
  c.posRunSeq++;
  c.allRecords = [newRecord];
  c.posRenderKey = 'new position load';
  resolve(response([{combo_condition_id: 'shared', legs: legs(3)}]));
  await loading;
  assert.equal(calls.length, 1, 'composition metadata is shared across the same combo condition');
  assert.deepEqual(Array.from(c.filteredRecords), [newRecord]);
  assert.deepEqual(c.renderedRows, [newRecord]);
  assert.equal(c.$('activityTabCount').textContent, '1');
  assert.equal(c.$('stVolume').textContent, '$25.00');
  assert.equal(c.posRenderKey, null);
  assert.match(c.toCsv(c.filteredRecords), /Current wallet trade/);
  assert.doesNotMatch(c.toCsv(c.filteredRecords), /Old wallet trade/);
  assert.equal(c.comboLegLoading, false);
});
