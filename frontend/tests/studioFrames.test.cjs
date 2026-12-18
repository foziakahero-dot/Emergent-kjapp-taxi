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
    if (id.endsWith('.webp')) return id;
    if (id in modules) return modules[id];
    throw new Error(`Unmocked dependency ${id}`);
  }
  new Function('exports', 'require', js)(api, resolve);
  return api;
}
const frames = compile('lib/studioFrames.ts');
const { badges } = compile('lib/vehicleComparison.ts');
let reduced = false, changeState;
const dependencies = {
  'react-native':{
    View:'View', Pressable:'Pressable', ScrollView:'ScrollView',
    StyleSheet:{create:s=>s}, Platform:{OS:'web'},
    PanResponder:{create:handlers=>({panHandlers:handlers})},
    AppState:{currentState:'active', addEventListener:(_,cb)=>{changeState=cb;return {remove(){changeState=null}}}},
    useWindowDimensions:()=>({width:390,height:844}),
  },
  'expo-image':{Image:'Image'},
  'expo-router':{useFocusEffect:fn=>React.useEffect(fn,[fn])},
  './Motion':{useReducedMotion:()=>reduced},
  './V10CategoryImage':{V10CategoryImage:'Still'},
  '@/src/lib/studioFrames':frames,
  '@/src/theme':{colors:{},font:{},useColorTheme:()=>({}),themedStyles:fn=>fn()},
  './Typography':{Text:'Text'},
};
const studio = compile('components/VehicleStudio.tsx',dependencies);
const booking = compile('components/CustomerBookingView.tsx',{
  ...dependencies,
  './VehicleStudio':studio,
  '@/src/components/Motion':dependencies['./Motion'],
  '@/src/components/Typography':dependencies['./Typography'],
  '@/src/lib/vehicleComparison':{badges},
  '@/src/lib/format':{kr:n=>`${n} kr`},
  '@/src/lib/vehicleAssets':{CUSTOMER_VEHICLE_ART:{'ai-first':{label:'SNAR'},premium:{label:'Premium'}}},
  '@/src/components/V10Icon':{V10Icon:'Icon'},
  '@/src/components/V10UI':{v10:{},V10Action:'Action'},
  '@/src/components/BookingPrimitives':{paymentLabel:()=>'Visa',finiteMetric:n=>String(n)},
  './snar10/Sheet':{SheetFrame:'Sheet',SheetHandle:'Handle'},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:22,bottom:24})},
  './BookingPrice':{},'@/src/components/WebWalletSetup':{},'@/src/components/ApplePaySetupButton':{},
  './FigmaGradient':{},'./V10Glass':{V10Glass:'Glass'},'./V10CustomerAvatar':{},'./V10Entrance':{},
  './GooglePaySetupButton':{},'./AvailableDriverList':{},'expo-haptics':{},
});
test('each direction reaches 64 unique views, with correct quadrant transitions',()=>{
  const coords=Array.from({length:64},(_,i)=>frames.studioCell(i));
  assert.equal(new Set(coords.map(cell=>JSON.stringify(cell))).size,64);
  assert.deepEqual(coords[16],{col:4,row:0});
  assert.deepEqual(coords[32],{col:0,row:4});
  assert.deepEqual(coords[48],{col:4,row:4});
  assert.equal(frames.studioFrame(-1),63);assert.equal(frames.studioFrame(64),0);
  assert.equal(frames.studioFrame(NaN),0);
});
test('drag, autoplay, pause, background, reduced motion and failed image',()=>{
  const realSet=global.setInterval, realClear=global.clearInterval;
  let spin=null, root;
  global.setInterval=(fn)=>{spin=fn;return 1};
  global.clearInterval=()=>{spin=null};
  const view=()=>React.createElement(studio.VehicleStudio,{kind:'premium',title:'Premium'});
  try {
    act(()=>{root=create(view())});
    const spinView=()=>root.root.findByProps({testID:'vehicle-spin'});
    act(()=>root.root.find(n=>typeof n.props.onLayout==='function').props.onLayout({nativeEvent:{layout:{width:320}}}));
    act(()=>root.root.findByType('Image').props.onLoad());
    act(()=>spin());
    assert.equal(spinView().props.accessibilityValue.now,1);
    act(()=>root.root.findByProps({testID:'vehicle-turntable'}).props.onPress());
    assert.equal(spin,null);
    const handlers=spinView().props;
    assert.equal(handlers.onMoveShouldSetPanResponder(null,{dx:10,dy:60}),false);
    act(()=>{handlers.onPanResponderGrant();handlers.onPanResponderMove(null,{dx:160});handlers.onPanResponderRelease()});
    assert.equal(spinView().props.accessibilityValue.now,33);
    act(()=>changeState('background'));
    assert.equal(root.root.findAllByType('Image').length,0);
    reduced=true;
    act(()=>changeState('active'));
    act(()=>root.root.find(n=>typeof n.props.onLayout==='function').props.onLayout({nativeEvent:{layout:{width:320}}}));
    act(()=>root.root.findByType('Image').props.onLoad());
    assert.equal(spin,null);
    act(()=>spinView().props.onAccessibilityAction({nativeEvent:{actionName:'decrement'}}));
    assert.equal(spinView().props.accessibilityValue.now,60);
    act(()=>root.root.findByType('Image').props.onError());
    assert.equal(root.root.findAllByType('Still').length,1);
  } finally {
    if(root)act(()=>root.unmount());
    reduced=false;global.setInterval=realSet;global.clearInterval=realClear;
  }
});
test('actual vehicle sheet consumes the current offer and preserves the review boundary',()=>{
  const selected=[],review=[],orders=[];
  const props={ stage:'vehicles',destination:{name:'Test'},pickup:'Test A',vehicle:'ai-first',
    estimate:{options:[{vehicle_type:'premium',price:243,passenger_seats:4},{vehicle_type:'ai-first',price:114},
      {vehicle_type:'trygg',price:-4}]},pickupOptions:{premium:{eta_min:6,distance_km:1}},
    payment:{},price:114,canReview:true,onVehicle:k=>selected.push(k),onReview:v=>review.push(v),onBook:()=>orders.push(1)};
  let root;
  const render=updates=>React.createElement(booking.CustomerBookingView,{...props,...updates});
  act(()=>{root=create(render({}))});
  try{
    const get=testID=>root.root.findByProps({testID}).props;
    assert.match(get('vehicle-premium').accessibilityLabel,/243 kr.*6 min.*4 seter/);
    assert.ok(get('vehicle-suv').disabled && get('vehicle-trygg').disabled);
    act(()=>get('vehicle-premium').onPress());
    assert.deepEqual(selected,['premium']);
    act(()=>get('booking-review').onPress());
    assert.deepEqual(review,[true]);assert.deepEqual(orders,[]);
    for (const change of [{quoteFresh:false,canReview:false},{busy:true,canReview:false}]) {
      act(()=>root.update(render(change)));
      assert.ok(get('vehicle-premium').disabled && get('booking-review').disabled);
      act(()=>get('vehicle-premium').onPress());assert.equal(selected.length,1);
      if(change.quoteFresh===false)assert.doesNotMatch(get('vehicle-premium').accessibilityLabel,/243/);
    }
  } finally {act(()=>root.unmount())}
});

test('login keeps the real method gates, clears the model during SMS and requires confirmation',async()=>{
  const routes=[];
  const {default:Login}=compile('../app/login.tsx',{
    ...dependencies,
    'react-native':{...dependencies['react-native'], KeyboardAvoidingView:'KeyboardAvoidingView'},
    'expo-router':{useLocalSearchParams:()=>({}),useRouter:()=>({replace:p=>routes.push(p)})},
    '@/src/components/VehicleStudio':studio,
    '@/src/components/V10UI':{V10Action:'Action',v10:{}},
    '@/src/components/Icon':{Icon:'Icon'},
    '@/src/components/Typography':{Text:'Text',TextInput:'TextInput'},
    'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:22,bottom:24})},
    '@/src/context/AuthContext':{useAuth:()=>({
      loginWithOtp:async()=>({id:'test',role:'customer',legal_accepted:true}),
    })},
    '@/src/components/AppleSignInButton':{},'@/src/lib/format':{},
    '@/src/lib/api':{authApi:{
      nativeConfig:async()=>({google_enabled:false,apple_enabled:false}),
      otpConfig:async()=>({enabled:true,signup_enabled:false}),
      otpStart:async()=>({challenge_id:'fixture'}),
    }},
    '@/src/components/SnarWordmark':{SnarWordmark:'Wordmark'},
    '@/src/components/V10Entrance':{V10Entrance:'Entrance'},
    '@/src/components/PhoneSignupFields':{},
    '@/src/lib/socialAccountRecovery':{socialProvider:()=>null},
  });
  let tree;
  await act(async()=>{tree=create(React.createElement(Login))});
  const get=testID=>tree.root.findByProps({testID}).props;
  try {
    assert.equal(tree.root.findAllByType(studio.VehicleStudio).length,1);
    assert.equal(tree.root.findAllByProps({testID:'login-google'}).length,0);
    assert.equal(get('login-phone-submit').disabled,true);
    act(()=>get('login-switch-method').onPress());
    assert.equal(tree.root.findAllByType(studio.VehicleStudio).length,0);
    assert.ok(get('login-email'));
    act(()=>get('login-switch-method').onPress());
    act(()=>get('login-phone').onChangeText('00000000'));
    await act(async()=>{get('login-phone-submit').onPress()});
    assert.deepEqual(routes,[]);
    assert.equal(tree.root.findAllByType(studio.VehicleStudio).length,0);
    act(()=>get('login-otp').onChangeText('000000'));
    await act(async()=>{get('login-phone-submit').onPress()});
    assert.deepEqual(routes,['/(app)/home']);
  } finally {act(()=>tree.unmount())}
});
