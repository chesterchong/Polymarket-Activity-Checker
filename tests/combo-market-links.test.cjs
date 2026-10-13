const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function harness(extra = {}) {
  const c = vm.createContext({titleCache:new Map(), legMarketCache:new Map(),
    esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'), ...extra});
  for(const name of ['comboLegPresentation', 'comboMarketsHtml', 'fetchComboLegs', 'legsHtml', 'splitComboTitle', 'posTooltipHtml', 'showPosTooltipFor']) {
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

const statusLegs = [
  {leg_index:0,leg_condition_id:'win-a',leg_status:'WON',leg_current_price:1,leg_outcome_label:'Yes'},
  {leg_index:1,leg_condition_id:'win-b',leg_status:'RESOLVED_TRUE',leg_current_price:1,leg_outcome_label:'No'},
  {leg_index:2,leg_condition_id:'open',leg_status:'OPEN',leg_current_price:0.5,leg_outcome_label:'Yes'}
];
test('expanded list and History tooltip show the same WON WON OPEN leg outcomes',()=>{
  const c=harness({short:s=>s, posStatus:()=> 'history', POS_STATUS_LABEL:{history:'HISTORY'}});
  const expanded=c.comboMarketsHtml(statusLegs);
  const activity=c.legsHtml(statusLegs);
  const position=c.posTooltipHtml({isCombo:true,isActivityOnly:true,legs:statusLegs});
  for(const result of [expanded,activity,position]){
    assert.equal((result.match(/✓ WON/g)||[]).length,2);
    assert.equal((result.match(/OPEN/g)||[]).length,1);
    assert.equal((result.match(/class="leg-won"/g)||[]).length,2);
    assert.match(result,/0\.50/);
  }
  assert.match(position,/Current holdings and position results are unavailable/);
});
test('loss aliases are consistent and price alone never invents a settled status',()=>{
  const c=harness();
  for(const status of ['LOST','RESOLVED_FALSE','RESOLVED_LOSS']){
    assert.equal(c.comboLegPresentation({leg_status:status,leg_current_price:0}).label,'✗ LOST');
  }
  assert.equal(c.comboLegPresentation({leg_current_price:1}).label,'UNKNOWN');
  assert.equal(c.comboLegPresentation({leg_status:'OPEN',leg_current_price:0.5}).label,'OPEN');
  assert.equal(c.comboLegPresentation({leg_current_price:'invalid'}).price,'');
  assert.equal(c.comboLegPresentation({leg_current_price:0}).price,'0.00');
});
test('History hover resolves its legs and ignores late results after pointer leaves',async()=>{
  let resolve;
  const c=harness({short:s=>s,posStatus:()=> 'history',POS_STATUS_LABEL:{history:'HISTORY'},
    ttToken:0, tooltip:{innerHTML:''},positionTooltip:()=>{},
    posRendered:[{isCombo:true,isActivityOnly:true,title:'History combo'}]});
  c.fetchComboLegs=()=>new Promise(r=>{resolve=r;});
  const pending=c.showPosTooltipFor({dataset:{pi:'0'}},0,0);
  resolve(statusLegs);
  await pending;
  assert.match(c.tooltip.innerHTML,/✓ WON/);
  const stale=c.showPosTooltipFor({dataset:{pi:'0'}},0,0);
  c.ttToken++;
  c.tooltip.innerHTML='Another tooltip';
  resolve(statusLegs);
  await stale;
  assert.equal(c.tooltip.innerHTML,'Another tooltip');
});
