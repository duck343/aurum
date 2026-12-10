import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

interface RawRule {
  include?: unknown;
  exclude?: unknown;
  action?: unknown;
  param?: unknown;
  prepend_scheme?: unknown;
}

interface DebounceRule {
  include: RegExp[];
  exclude: RegExp[];
  param: string;
  base64: boolean;
  scheme: string | null;
}

const NO_UPGRADE = /(^|\.)(localhost|local|test|internal|lan|home\.arpa|onion)$/i;
const IP = /^(\d{1,3}\.){3}\d{1,3}$|^\[.*\]$/;

function escape(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function compile(pattern: unknown): RegExp | null {
  if (typeof pattern !== 'string') return null;
  const match = /^(\*|https?):\/\/([^/]+)(\/.*)?$/.exec(pattern);
  if (!match) return null;
  const host = match[2]!;
  const hostRe = host === '*' ? '[^/:]+' : host.startsWith('*.') ? `(?:[^/:]+\\.)?${escape(host.slice(2))}` : escape(host);
  const pathRe = escape(match[3] ?? '/*').replace(/\*/g, '.*');
  return new RegExp(`^${match[1] === '*' ? 'https?' : match[1]}://${hostRe}(?::\\d+)?${pathRe}$`, 'i');
}

export function loadDebounce(file: string): DebounceRule[] {
  let raw: RawRule[] = [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (Array.isArray(parsed)) raw = parsed as RawRule[];
  } catch {
    return [];
  }
  const rules: DebounceRule[] = [];
  for (const rule of raw) {
    const action = typeof rule.action === 'string' ? rule.action : '';
    if (!action.split(',').includes('redirect') || typeof rule.param !== 'string') continue;
    const include = (Array.isArray(rule.include) ? rule.include : []).map(compile).filter((re): re is RegExp => re !== null);
    if (include.length === 0) continue;
    rules.push({
      include,
      exclude: (Array.isArray(rule.exclude) ? rule.exclude : []).map(compile).filter((re): re is RegExp => re !== null),
      param: rule.param,
      base64: action.split(',').includes('base64'),
      scheme: typeof rule.prepend_scheme === 'string' ? rule.prepend_scheme : null,
    });
  }
  return rules;
}

export function debounce(rules: DebounceRule[], url: string): string | null {
  if (rules.length === 0) return null;
  const plain = url.split('#')[0]!;
  for (const rule of rules) {
    if (!rule.include.some((re) => re.test(plain)) || rule.exclude.some((re) => re.test(plain))) continue;
    let value: string | null;
    try {
      value = new URL(url).searchParams.get(rule.param);
    } catch {
      return null;
    }
    if (!value) continue;
    if (rule.base64) value = Buffer.from(value, 'base64').toString('utf8');
    if (rule.scheme && !/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `${rule.scheme}://${value}`;
    try {
      const target = new URL(value);
      if ((target.protocol === 'http:' || target.protocol === 'https:') && target.href !== url) return target.href;
    } catch {}
  }
  return null;
}

export function upgradable(url: string): URL | null {
  if (!url.startsWith('http:')) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname;
  if (parsed.port !== '' || !host.includes('.') || IP.test(host) || NO_UPGRADE.test(host)) return null;
  return parsed;
}

export const GPC_SCRIPT = "(()=>{try{Object.defineProperty(Navigator.prototype,'globalPrivacyControl',{configurable:true,enumerable:true,get(){return true}})}catch(e){}})();\n";
export const CHROME_SCRIPT = "(()=>{try{const c=window.chrome;if(!c||c.loadTimes)return;const own=new WeakSet();const src=Function.prototype.toString;const toString=new Proxy(src,{apply(f,self,args){return own.has(self)?'function '+self.name+'() { [native code] }':Reflect.apply(f,self,args)}});own.add(toString);Object.defineProperty(Function.prototype,'toString',{value:toString,writable:true,configurable:true,enumerable:false});const nav=()=>performance.getEntriesByType('navigation')[0]||{};const o=performance.timeOrigin;const at=(v)=>v?(o+v)/1000:0;const paint=()=>{const p=performance.getEntriesByName('first-paint')[0];return p?(o+p.startTime)/1000:0};const proto=()=>nav().nextHopProtocol||'http/1.1';const fns={loadTimes(){const n=nav(),p=proto();return{requestTime:o/1000,startLoadTime:o/1000,commitLoadTime:at(n.responseStart),finishDocumentLoadTime:at(n.domContentLoadedEventEnd),finishLoadTime:at(n.loadEventEnd),firstPaintTime:paint(),firstPaintAfterLoadTime:0,navigationType:'Other',wasFetchedViaSpdy:p==='h2'||p==='h3',wasNpnNegotiated:p==='h2'||p==='h3',npnNegotiatedProtocol:p==='h2'||p==='h3'?p:'unknown',wasAlternateProtocolAvailable:false,connectionInfo:p}},csi(){const n=nav();return{startE:Math.round(o),onloadT:n.domContentLoadedEventEnd?Math.round(o+n.domContentLoadedEventEnd):0,pageT:performance.now(),tran:15}}};const app={isInstalled:false,InstallState:{DISABLED:'disabled',INSTALLED:'installed',NOT_INSTALLED:'not_installed'},RunningState:{CANNOT_RUN:'cannot_run',READY_TO_RUN:'ready_to_run',RUNNING:'running'},getDetails(){return null},getIsInstalled(){return false},installState(cb){if(typeof cb==='function')setTimeout(()=>cb('not_installed'),0)},runningState(){return 'cannot_run'}};for(const k of ['getDetails','getIsInstalled','installState','runningState'])own.add(app[k]);own.add(fns.loadTimes);own.add(fns.csi);c.loadTimes=fns.loadTimes;c.csi=fns.csi;c.app=app;const d=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'contentWindow');if(d&&d.get){const raw=d.get;const get=Object.getOwnPropertyDescriptor({get contentWindow(){const w=raw.call(this);try{if(w&&w.chrome&&!w.chrome.loadTimes){w.chrome.loadTimes=fns.loadTimes;w.chrome.csi=fns.csi;w.chrome.app=app}}catch(e){}return w}},'contentWindow').get;own.add(get);Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{get,set:undefined,enumerable:d.enumerable,configurable:true})}}catch(e){}})();\n";
export function permissionScript(undecided: string[]): string {
  if (!undecided.length) return '';
  const names = JSON.stringify(undecided.map((kind) => (kind === 'location' ? 'geolocation' : kind === 'microphone' ? 'microphone' : kind)));
  return `(()=>{try{const open=new Set(${names});const own=Object.getOwnPropertyDescriptor;const put=Object.defineProperty;const N=window.Notification;if(N&&open.has('notifications')){const d=own(N,'permission');const r=own(N,'requestPermission');if(d&&d.get&&r){let asked=false;put(N,'permission',{...d,get:new Proxy(d.get,{apply(f,self,args){const v=Reflect.apply(f,self,args);return !asked&&v==='denied'?'default':v}})});put(N,'requestPermission',{...r,value:new Proxy(r.value,{apply(f,self,args){asked=true;return Reflect.apply(f,self,args)}})})}}const P=window.Permissions&&Permissions.prototype;const T=window.PermissionStatus&&PermissionStatus.prototype;if(P&&T){const waiting=new WeakSet();const q=own(P,'query');const g=own(T,'state');put(P,'query',{...q,value:new Proxy(q.value,{apply(f,self,args){const name=args[0]&&args[0].name;const found=Reflect.apply(f,self,args);return open.has(name)?found.then((status)=>{waiting.add(status);return status}):found}})});put(T,'state',{...g,get:new Proxy(g.get,{apply(f,self,args){const v=Reflect.apply(f,self,args);return v==='denied'&&waiting.has(self)?'prompt':v}})})}}catch(e){}})();
`;
}

export const MEDIA_SCRIPT = "(()=>{try{const M=window.MediaDevices&&MediaDevices.prototype;if(!M||!M.enumerateDevices)return;const real=M.enumerateDevices;const gum=M.getUserMedia;let live=false;const E=EventTarget.prototype;const add=E.addEventListener;const remove=E.removeEventListener;const held=new Map();const on=Object.getOwnPropertyDescriptor(M,'ondevicechange');let handler=null;const wake=(md)=>{if(live)return;live=true;for(const [l,o] of held)add.call(md,'devicechange',l,o);held.clear();if(handler&&on&&on.set)on.set.call(md,handler)};Object.defineProperty(M,'addEventListener',{configurable:true,writable:true,value:function addEventListener(t,l,o){if(!live&&t==='devicechange'&&l){held.set(l,o);return}return add.call(this,t,l,o)}});Object.defineProperty(M,'removeEventListener',{configurable:true,writable:true,value:function removeEventListener(t,l,o){if(!live&&t==='devicechange'){held.delete(l);return}return remove.call(this,t,l,o)}});if(on&&on.set)Object.defineProperty(M,'ondevicechange',{configurable:true,enumerable:on.enumerable,get(){return live?on.get.call(this):handler},set(v){handler=typeof v==='function'?v:null;if(live)on.set.call(this,v)}});const fake=(kind,P)=>{const v={deviceId:'',kind,label:'',groupId:''};const d=Object.create(P.prototype);for(const k of Object.keys(v))Object.defineProperty(d,k,{value:v[k],enumerable:true});Object.defineProperty(d,'toJSON',{value(){return {...v}}});if(kind!=='audiooutput')Object.defineProperty(d,'getCapabilities',{value(){return {}}});return d};Object.defineProperty(M,'enumerateDevices',{configurable:true,writable:true,value:function enumerateDevices(){if(live)return real.call(this);const I=window.InputDeviceInfo||MediaDeviceInfo;return Promise.resolve([fake('audioinput',I),fake('videoinput',I),fake('audiooutput',MediaDeviceInfo)])}});if(gum)Object.defineProperty(M,'getUserMedia',{configurable:true,writable:true,value:function getUserMedia(...a){return gum.apply(this,a).then((s)=>{wake(this);return s})}})}catch(e){}})();\n";

export const COOKIE_SCRIPT = "(()=>{try{Object.defineProperty(Document.prototype,'cookie',{configurable:true,enumerable:true,get(){return ''},set(v){}})}catch(e){}try{Object.defineProperty(window,'cookieStore',{configurable:true,get(){return undefined}})}catch(e){}})();\n";

const IDENTITY_HOSTS = new Set(['accounts.google.com', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com', 'www.facebook.com']);

export function isIdentityProvider(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && IDENTITY_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

const SIGN_IN_HOSTS = new Set(['accounts.google.com', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com']);

export function isSignInPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && SIGN_IN_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export const FEDCM_HIDE_SCRIPT = '(()=>{try{delete window.IdentityCredential;delete window.IdentityProvider}catch(e){}})();\n';

export function isGoogleOwned(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'google.com' || host.endsWith('.google.com') || host === 'youtube.com' || host.endsWith('.youtube.com');
  } catch {
    return false;
  }
}

const SESSION_SEED = randomBytes(4).readUInt32LE(0);

export function fingerprintScript(site: string): string {
  let hash = 0x811c9dc5 ^ SESSION_SEED;
  for (let i = 0; i < site.length; i++) hash = Math.imul(hash ^ site.charCodeAt(i), 0x01000193) >>> 0;
  return FINGERPRINT_SCRIPT.replace('SEED', String(hash >>> 0));
}

const FINGERPRINT_SCRIPT = "(()=>{try{const seed=SEED>>>0;const own=new WeakSet();const src=Function.prototype.toString;const ts=new Proxy(src,{apply(f,self,args){return own.has(self)?'function '+self.name+'() { [native code] }':Reflect.apply(f,self,args)}});own.add(ts);Object.defineProperty(Function.prototype,'toString',{value:ts,writable:true,configurable:true,enumerable:false});const mark=(fn,k,o)=>{Object.defineProperty(fn,'name',{value:k});Object.defineProperty(fn,'length',{value:o.length});own.add(fn);return fn};const wrap=(p,k,make)=>{if(!p)return;const d=Object.getOwnPropertyDescriptor(p,k);if(!d||typeof d.value!=='function')return;Object.defineProperty(p,k,{...d,value:mark(make(d.value),k,d.value)})};const noise=(data)=>{if(!data||!data.length)return;const px=Math.floor(data.length/4);if(!px)return;let s=(seed^px)>>>0;const n=Math.min(12,1+Math.floor(px/20000));for(let i=0;i<n;i++){s=(Math.imul(s,1664525)+1013904223)>>>0;const q=(s%px)*4;if(data[q+3]===0)data[q+3]=1;else{const at=q+((s>>>11)%3);data[at]=data[at]^1}}};const C2=window.CanvasRenderingContext2D&&CanvasRenderingContext2D.prototype;const gid=C2&&C2.getImageData;wrap(C2,'getImageData',(o)=>function(...a){const r=o.apply(this,a);try{noise(r.data)}catch(e){}return r});const copy=(c)=>{const w=c.width,h=c.height;if(!w||!h||w*h>16777216||!gid)return null;const t=document.createElement('canvas');t.width=w;t.height=h;const x=t.getContext('2d');x.drawImage(c,0,0);const d=gid.call(x,0,0,w,h);noise(d.data);x.putImageData(d,0,0);return t};const H=window.HTMLCanvasElement&&HTMLCanvasElement.prototype;for(const k of ['toDataURL','toBlob'])wrap(H,k,(o)=>function(...a){let t=null;try{t=copy(this)}catch(e){}return o.apply(t||this,a)});for(const G of [window.WebGLRenderingContext,window.WebGL2RenderingContext])wrap(G&&G.prototype,'readPixels',(o)=>function(...a){const r=o.apply(this,a);try{const v=a[6];if(v instanceof Uint8Array)noise(v)}catch(e){}return r});const N=Navigator.prototype;const hc=Object.getOwnPropertyDescriptor(N,'hardwareConcurrency');if(hc&&hc.get){const real=hc.get.call(navigator);const v=real>2?2+(seed%(Math.min(real,8)-1)):real;const g=Object.getOwnPropertyDescriptor({get hardwareConcurrency(){return v}},'hardwareConcurrency').get;own.add(g);Object.defineProperty(N,'hardwareConcurrency',{...hc,get:g})}}catch(e){}})();\n";
