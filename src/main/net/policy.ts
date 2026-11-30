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
  return `(()=>{try{const open=new Set(${names});const N=window.Notification;if(N&&open.has('notifications')){const d=Object.getOwnPropertyDescriptor(N,'permission');if(d&&d.get){const raw=d.get;let asked=false;Object.defineProperty(N,'permission',{configurable:true,enumerable:d.enumerable,get(){const v=raw.call(this);return !asked&&v==='denied'?'default':v}});const req=N.requestPermission;N.requestPermission=function(...a){asked=true;return req.apply(this,a)}}}const P=navigator.permissions;if(P&&P.query){const q=P.query;P.query=function(desc){return q.call(this,desc).then((s)=>{if(desc&&open.has(desc.name)&&s.state==='denied'){try{Object.defineProperty(s,'state',{configurable:true,get(){return 'prompt'}})}catch(e){}}return s})}}}catch(e){}})();
`;
}

export const MEDIA_SCRIPT = "(()=>{try{const M=window.MediaDevices&&MediaDevices.prototype;if(!M||!M.enumerateDevices)return;const real=M.enumerateDevices;const gum=M.getUserMedia;let live=false;const E=EventTarget.prototype;const add=E.addEventListener;const remove=E.removeEventListener;const held=new Map();const on=Object.getOwnPropertyDescriptor(M,'ondevicechange');let handler=null;const wake=(md)=>{if(live)return;live=true;for(const [l,o] of held)add.call(md,'devicechange',l,o);held.clear();if(handler&&on&&on.set)on.set.call(md,handler)};Object.defineProperty(M,'addEventListener',{configurable:true,writable:true,value:function addEventListener(t,l,o){if(!live&&t==='devicechange'&&l){held.set(l,o);return}return add.call(this,t,l,o)}});Object.defineProperty(M,'removeEventListener',{configurable:true,writable:true,value:function removeEventListener(t,l,o){if(!live&&t==='devicechange'){held.delete(l);return}return remove.call(this,t,l,o)}});if(on&&on.set)Object.defineProperty(M,'ondevicechange',{configurable:true,enumerable:on.enumerable,get(){return live?on.get.call(this):handler},set(v){handler=typeof v==='function'?v:null;if(live)on.set.call(this,v)}});const fake=(kind,P)=>{const v={deviceId:'',kind,label:'',groupId:''};const d=Object.create(P.prototype);for(const k of Object.keys(v))Object.defineProperty(d,k,{value:v[k],enumerable:true});Object.defineProperty(d,'toJSON',{value(){return {...v}}});if(kind!=='audiooutput')Object.defineProperty(d,'getCapabilities',{value(){return {}}});return d};Object.defineProperty(M,'enumerateDevices',{configurable:true,writable:true,value:function enumerateDevices(){if(live)return real.call(this);const I=window.InputDeviceInfo||MediaDeviceInfo;return Promise.resolve([fake('audioinput',I),fake('videoinput',I),fake('audiooutput',MediaDeviceInfo)])}});if(gum)Object.defineProperty(M,'getUserMedia',{configurable:true,writable:true,value:function getUserMedia(...a){return gum.apply(this,a).then((s)=>{wake(this);return s})}})}catch(e){}})();\n";

export const COOKIE_SCRIPT = "(()=>{try{Object.defineProperty(Document.prototype,'cookie',{configurable:true,enumerable:true,get(){return ''},set(v){}})}catch(e){}try{Object.defineProperty(window,'cookieStore',{configurable:true,get(){return undefined}})}catch(e){}})();\n";
