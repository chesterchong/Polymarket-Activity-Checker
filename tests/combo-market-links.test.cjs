const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function harness(extra = {}) {
  const c = vm.createContext({titleCache:new Map(), legMarketCache:new Map(),
    esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'), ...extra});
  for(const name of ['comboMarketsHtml', 'fetchComboLegs']) {
    vm.runInContext(html.match(new RegExp('^  (?:async )?function '+name+'\\([^]*?^  }','m'))[0], c);
  }
  return c;
}
test('snapshot titles do not prevent exact condition lookup for links', async()=>{
  let requested = '';
  const c = harness({fetch:async url=>{requested=url;return {ok:true,json:async()=>[
    {conditionId:'ABC',question:'Correct market',slug:'market',events:[{slug:'event'}]},
    {conditionId:'unrelated',question:'Wrong market',slug:'wrong'}]};}});
  c.titleCache.set('abc','Cached title');
  const legs = await c.fetchComboLegs({legs:[{leg_condition_id:'abc',leg_outcome_label:'Yes'}]});
  assert.match(requested,/condition_ids=abc/);
  assert.equal(c.legMarketCache.has('unrelated'),false);
  const result=c.comboMarketsHtml(legs);
  assert.match(result,/https:\/\/polymarket.com\/event\/event\/market/);
  assert.match(result,/Correct market/);
  assert.match(result,/noopener noreferrer/);
});
test('history rows fetch leg metadata and preserve unavailable links without guessing',async()=>{
  const c=harness({fetchComboLegData:async()=>[{leg_condition_id:'abc'}],fetch:async()=>{throw Error('offline');}});
  c.titleCache.set('abc','Some event AND another event');
  const result=c.comboMarketsHtml(await c.fetchComboLegs({isActivityOnly:true}));
  assert.match(result,/link unavailable/);
  assert.doesNotMatch(result,/<a /);
});
test('orders legs, escapes names, encodes slugs and supports snapshot metadata',()=>{
  const c=harness();
  const result=c.comboMarketsHtml([
    {leg_index:2,market:{title:'Last',slug:'last'}},
    {leg_index:1,leg_outcome_label:'<Yes>',market:{title:'<script>',slug:'a/b',event:{event_slug:'parent'}}}
  ]);
  assert.ok(result.indexOf('&lt;script>') < result.indexOf('Last'));
  assert.match(result,/parent\/a%2Fb/);
  assert.match(result,/&lt;Yes>/);
  assert.doesNotMatch(result,/<script>/);
});
