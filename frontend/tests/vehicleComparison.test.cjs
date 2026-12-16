// node --test tests/vehicleComparison.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const code = fs.readFileSync(require.resolve('../src/lib/vehicleComparison.ts'), 'utf8');
const api = {};
new Function('exports', ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText)(api);
const types = ['ai-first','premium','suv','trygg'];
const prices = [92,158,119,119].map((price,i)=>({vehicle_type:types[i],price}));
const pickup = Object.fromEntries(types.map((id,i)=>[id,{eta_min:[5,3,4,6][i],distance_km:1}]));
test('rank current quotes, independent of response order',()=>{
  assert.deepEqual(api.badges(types,[...prices].reverse(),pickup,true),{'ai-first':['Lavest pris'],premium:['Raskest']});
});
test('no comparisons on stale, missing, invalid or single quote',()=>{
  for(const rows of [undefined,[],prices.slice(0,1),[prices[0],{vehicle_type:'premium',price:NaN}]]) assert.deepEqual(api.badges(types,rows,pickup,true),{});
  assert.deepEqual(api.badges(types,prices,pickup,false),{});
});
test('missing ETA and ties never imply unique fastest',()=>{
  assert.deepEqual(api.badges(types,prices,{},true),{'ai-first':['Lavest pris']});
  const eta={...pickup,suv:{eta_min:3}};
  assert.deepEqual(api.badges(types,prices,eta,true).suv,['Raskest']);
  assert.deepEqual(api.badges(types,prices,{...pickup,suv:{eta_min:0}},true),{'ai-first':['Lavest pris']});
});
test('turntable wraps at 360 degrees in both directions',()=>{
  assert.equal(api.turn(-1),23);assert.equal(api.turn(24),0);
  for(let n=-100;n<=100;n++) assert.ok(api.turn(n)>=0 && api.turn(n)<24);
});
