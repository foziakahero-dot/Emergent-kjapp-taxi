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
const frames = compile('lib/studioFrames.ts');
const { badges } = compile('lib/vehicleComparison.ts');
let reduced = false, changeState;
let player;
const dependencies = {
  'expo-video':{VideoView:'Video',useVideoPlayer:(clip,setup)=>React.useMemo(()=>{
    player={clip,status:'readyToPlay',currentTime:0,playing:false,handlers:{},play(){this.playing=true},pause(){this.playing=false},
      addListener(name,cb){this.handlers[name]=cb; return {remove(){}}}};
    setup(player);
    return player;
  },[clip])},
  'expo-linear-gradient':{LinearGradient:'Gradient'},
  './SplashArt':{SplashBackground:'City'},
  './BrandBadge':{BrandBadge:'Mark'},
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
  './FigmaGradient':{},'./V10Glass':{V10Glass:'Glass'},'./V10CustomerAvatar':{V10CustomerAvatar:'Avatar'},'./V10Entrance':{V10Entrance:'Entrance'},
  './GooglePaySetupButton':{},'./AvailableDriverList':{},'expo-haptics':{},
});
test('one revolution is 192 frames at 30 fps, including negative drag and wrapping',()=>{
  assert.equal(frames.STUDIO_FRAMES,192);
  assert.equal(frames.STUDIO_FPS,30);
  assert.equal(frames.studioFrame(-1),191);
  assert.equal(frames.studioFrame(192),0);
  assert.equal(frames.studioFrame(NaN),0);
  for(const kind of ['snar','premium','suv','xl']){
    const file = path.resolve(__dirname, '../assets/vehicles/showroom',kind+'.mp4');
    const film = fs.readFileSync(file);
    assert.ok(film.indexOf('moov')>0 && film.indexOf('moov')<film.indexOf('mdat'));
    const avc = film.indexOf('avc1',film.indexOf('stsd'));
    assert.ok(avc>0);
    assert.equal(film.readUint16BE(avc+28),1536);
    assert.equal(film.readUint16BE(avc+30),1140);
    assert.equal(film.readUInt32BE(film.indexOf('stsz')+12),192);
    assert.equal(film.indexOf('soun'),-1);
  }
});
test('native rotation, poster, drag, pause, background, reduced motion and video failure',()=>{
  let root;
  const get=testID=>root.root.findByProps({testID}).props;
  try {
    act(()=>{root=create(React.createElement(studio.VehicleStudio,{kind:'premium',title:'Premium'}))});
    assert.ok(player.playing && player.muted && player.loop);
    assert.equal(root.root.findAllByType('Image').length,1);
    act(()=>root.root.findByType('Video').props.onFirstFrameRender());
    assert.equal(root.root.findAllByType('Image').length,0);
    act(()=>root.root.find(n=>typeof n.props.onLayout==='function').props.onLayout({nativeEvent:{layout:{width:320}}}));
    act(()=>get('vehicle-turntable').onPress());
    assert.equal(player.playing,false);
    const handlers=get('vehicle-spin');
    assert.equal(handlers.onMoveShouldSetPanResponder(null,{dx:10,dy:60}),false);
    act(()=>{handlers.onPanResponderGrant();handlers.onPanResponderMove(null,{dx:160});handlers.onPanResponderRelease(null,{dx:160})});
    assert.equal(get('vehicle-spin').accessibilityValue.now,96);
    assert.equal(player.currentTime,3.2);
    act(()=>changeState('background'));
    assert.equal(root.root.findAllByType('Video').length,0);
    reduced=true;
    act(()=>changeState('active'));
    assert.equal(player.playing,false);
    act(()=>get('vehicle-spin').onAccessibilityAction({nativeEvent:{actionName:'decrement'}}));
    assert.equal(get('vehicle-spin').accessibilityValue.now,176);
    act(()=>player.handlers.statusChange({status:'error'}));
    assert.equal(root.root.findAllByType('Video').length,0);
    assert.equal(root.root.findAllByType('Image').length,1);
  } finally { if(root)act(()=>root.unmount()); reduced=false; }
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

function loginScreen(routes, otpConfig) {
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
      otpConfig,
      otpStart:async()=>({challenge_id:'fixture'}),
    }},
    '@/src/components/SnarWordmark':{SnarWordmark:'Wordmark'},
    '@/src/components/V10Entrance':{V10Entrance:'Entrance'},
    '@/src/components/PhoneSignupFields':{},
    '@/src/lib/socialAccountRecovery':{socialProvider:()=>null},
  });
  return Login;
}

test('disabled SMS and a failed config load show email without an unusable SMS action',async()=>{
  for(const otpConfig of [async()=>({enabled:false,signup_enabled:false}), async()=>{throw new Error('offline')}]){
    const Login=loginScreen([],otpConfig);
    let tree;
    await act(async()=>{tree=create(React.createElement(Login))});
    try{
      assert.ok(tree.root.findByProps({testID:'login-email'}));
      assert.ok(tree.root.findByProps({testID:'login-submit'}));
      assert.equal(tree.root.findAllByProps({testID:'login-phone-submit'}).length,0);
      assert.equal(tree.root.findAllByProps({testID:'login-switch-method'}).length,0);
      assert.equal(tree.root.findAllByType('City').length,1);
    }finally{act(()=>tree.unmount())}
  }
});

test('login keeps the real method gates, clears the model during SMS and requires confirmation',async()=>{
  const routes=[];
  const Login=loginScreen(routes,async()=>({enabled:true,signup_enabled:false}));
  let tree;
  await act(async()=>{tree=create(React.createElement(Login))});
  const get=testID=>tree.root.findByProps({testID}).props;
  try {
    assert.equal(tree.root.findAllByType('City').length,1);
    act(()=>get('studio-toggle').onPress());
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

test('every category selects its own turntable without inheriting pause or angle',()=>{
  const entries=[['ai-first','snar'],['suv','suv'],['trygg','xl'],['premium','premium']];
  const items=entries.map(([type,name])=>({type,name,price:'200 kr',details:'',disabled:false}));
  let tree;
  const render=selected=>React.createElement(studio.StudioPicker,{items,selected,onSelect:()=>{}});
  act(()=>{tree=create(render('premium'))});
  try {
    for(const [key,name] of entries){
      act(()=>tree.update(render(key)));
      assert.equal(player.clip,`../../assets/vehicles/showroom/${name}.mp4`);
      assert.equal(player.currentTime,0);
      assert.equal(player.playing,true);
      act(()=>tree.root.findByProps({testID:'vehicle-turntable'}).props.onPress());
      assert.equal(player.playing,false);
    }
  } finally {act(()=>tree.unmount())}
});

test('new home keeps destination, scheduling, saved place, voice and location callbacks separate',()=>{
  const hits=[];
  const render=locationReady=>React.createElement(booking.CustomerBookingView,{
    firstName:'Test',initials:'T',places:[{label:'Hjem',name:'Adresse'}],locationReady,
    onSearch:k=>hits.push(k),onSchedule:()=>hits.push('time'),onVoice:()=>hits.push('voice'),
    onPlace:p=>hits.push(p.name),onLocate:()=>hits.push('location')
  });
  let tree;
  act(()=>{tree=create(render(true))});
  try{
    const press=testID=>act(()=>tree.root.findByProps({testID}).props.onPress());
    for (const id of ['home-where-to','home-schedule','quick-Hjem','home-ai-help','home-recenter'])press(id);
    act(()=>tree.update(render(false)));
    press('home-location-required');
    assert.deepEqual(hits,['dropoff','time','Adresse','voice','location','pickup']);
  }finally{act(()=>tree.unmount())}
});
