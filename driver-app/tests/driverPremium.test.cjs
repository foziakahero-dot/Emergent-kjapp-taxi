const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { act, create } = require('react-test-renderer');
global.IS_REACT_ACT_ENVIRONMENT = true;

// Use the real TSX components, replacing only platform views, image decoding,
// providers and services that require a native runtime.
function compile(file, modules = {}) {
  const code = fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8');
  const js = ts.transpileModule(code, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  }}).outputText;
  const api = {};
  function resolve(id) {
    if (id.startsWith('react/') || id === 'react') return require(id);
    if (id.endsWith('.webp') || id.endsWith('.mp4')) return id;
    if (id in modules) return modules[id];
    throw new Error(`Unmocked dependency ${id}`);
  }
  new Function('exports', 'require', js)(api, resolve);
  return api;
}
const screen=(name,modules)=>compile('components/'+name+'.tsx',modules);
const native={View:'View',StyleSheet:{create:x=>x},Platform:{OS:'ios'},Pressable:'Pressable',
  KeyboardAvoidingView:'KeyboardAvoidingView',ScrollView:'ScrollView',useWindowDimensions:()=>({width:390,fontScale:1})};
const shared={
  'react-native':native,'expo-linear-gradient':{LinearGradient:'Gradient'},'./V10Entrance':{V10Entrance:'Entrance'},
  '@/src/theme':{colors:{success:'green',warning:'yellow'},font:{},useColorTheme:()=>({}),themedStyles:fn=>fn()},
  '@/src/components/V10UI':{V10Action:'Action',v10:{}},
  '@/src/components/Typography':{Text:'Text',TextInput:'TextInput'},'./Typography':{Text:'Text'},
  '@/src/lib/format':{kr:n=>n+' kr',apiError:()=>''},'./V10Icon':{V10Icon:'Icon'},
};
test('driver sign-in enforces account, approval, legal and identity gates',async()=>{
  let response,tree,loggedOut=0;
  const routes=[];
  const {default:Login}=compile('../app/driver-login.tsx',{
    ...shared,'@/src/components/VehicleStudio':{StudioHeader:'Studio'},
    '@/src/components/Icon':{Icon:'Icon'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({bottom:20,top:44})},
    'expo-router':{useRouter:()=>({replace:r=>routes.push(r)})},
    '@/src/context/AuthContext':{useAuth:()=>({login:async()=>response,logout:async()=>{loggedOut++}})}
  });
  const get=testID=>tree.root.findByProps({testID}).props;
  act(()=>{tree=create(React.createElement(Login))});
  const login=async data=>{response=data;await act(async()=>{get('driver-login-submit').onPress()})};
  try {
    act(()=>{get('driver-login-identifier').onChangeText('driver@example.test');get('driver-login-password').onChangeText('test')});
    await login({twofa_required:true});
    await login({role:'customer',approved:true});
    await login({role:'driver',approved:false});
    assert.equal(loggedOut,2);
    assert.deepEqual(routes,[]);
    await login({role:'driver',approved:true});
    await login({role:'driver',approved:true,legal_accepted:true,identity_recheck_required:true});
    await login({role:'driver',approved:true,legal_accepted:true});
    assert.deepEqual(routes,['/driver-legal-consent','/driver-approval','/(driver)/home']);
  } finally {act(()=>tree.unmount())}
});
test('no invented income and no ready status when GPS or network is missing',()=>{
  const ui=screen('DriverHomeChrome',{...shared,'./BrandBadge':{BrandBadge:'Badge'},'./snar10/Glass':{Glass:'Glass'}});
  let tree;
  act(()=>{tree=create(React.createElement(ui.DriverOnlineHeader,{summary:{trips:0},ready:false,busy:false}))});
  try {
    assert.equal(tree.root.findByProps({testID:'driver-kpi-0'}).props.children,'—');
    assert.equal(tree.root.findByProps({testID:'driver-kpi-1'}).props.children,'0');
    for (const [connected,gpsReady,expected] of [[false,true,'Kobler til SNAR…'],[true,false,'Finner GPS-posisjonen…'],[true,true,'Venter på neste tur']]) {
      act(()=>tree.update(React.createElement(ui.DriverWaitingCard,{connected,gpsReady})));
      assert.equal(tree.root.findByProps({accessibilityLiveRegion:'polite'}).props.children,expected);
    }
  } finally {act(()=>tree.unmount())}
});
test('the income chart distinguishes a missing day from zero revenue',()=>{
  const {DriverWeekChart}=screen('DriverWeekChart',shared);
  let tree;
  act(()=>{tree=create(React.createElement(DriverWeekChart,{days:[{income:0},{},{income:500}]}))});
  try {
    assert.equal(tree.root.findAllByProps({accessibilityLabel:'Dag, mangler data'}).length,1);
    assert.equal(tree.root.findAllByProps({accessibilityLabel:'Dag, 0 kroner'}).length,1);
  } finally {act(()=>tree.unmount())}
});
