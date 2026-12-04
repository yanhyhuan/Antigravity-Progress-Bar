// App-independent preferences: no renderer origin, account or conversation data.
import { readFile, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { platformPaths } from './platform.mjs';

export function validateUsageScope(value) {
  if(!['local','account'].includes(value))throw new Error('Invalid usage scope preference');
  return value;
}
function storedUsageScope(value) {
  return ['local','account'].includes(value)?value:undefined;
}
export function validateLanguage(value) {
  if (value!=='en'&&value!=='zh-CN'&&value!=='zh-TW') throw new Error('Invalid language preference');
  return value;
}

export function validateSpeedStyle(value) {
  if (value!=='minimal'&&value!=='cat') throw new Error('Invalid speed style preference');
  return value;
}
const storedSpeedStyle=value=>value==='minimal'||value==='cat'?value:null;

export function validateStripMode(value) {
  if (value!=='full'&&value!=='minimal') throw new Error('Invalid strip mode preference');
  return value;
}
function storedStripMode(value) {
  return value==='full'||value==='minimal'?value:undefined;
}

export const HIDEABLE_BAR_CHIPS=['speed','cache'];
export function validateBarHidden(value) {
  if (!Array.isArray(value)||value.length>HIDEABLE_BAR_CHIPS.length||new Set(value).size!==value.length||value.some(k=>!HIDEABLE_BAR_CHIPS.includes(k))) throw new Error('Invalid bar hidden preference');
  return HIDEABLE_BAR_CHIPS.filter(k=>value.includes(k));
}
function storedBarHidden(value) {
  try { return validateBarHidden(value); } catch { return undefined; }
}

export const BAR_PLACEMENTS=['inline','footer'];
export function validateBarPlacement(value) {
  if (!BAR_PLACEMENTS.includes(value)) throw new Error('Invalid bar placement preference');
  return value;
}
function storedBarPlacement(value) {
  return BAR_PLACEMENTS.includes(value)?value:undefined;
}

export const CACHE_RATE_MODES=['avg','latest'];
export function validateCacheRateMode(value) {
  if (!CACHE_RATE_MODES.includes(value)) throw new Error('Invalid cache rate mode preference');
  return value;
}
function storedCacheRateMode(value) {
  return CACHE_RATE_MODES.includes(value)?value:undefined;
}

export class PreferencesStore {
  constructor({file=join(dirname(platformPaths().settings),'preferences.json')}={}) {
    this.file=file;this.queue=Promise.resolve();
  }
  async get() {
    await this.queue;
    try {
      const value=JSON.parse((await readFile(this.file,'utf8')).replace(/^\uFEFF/,''));
      if(value.schema!==1)throw new Error('Invalid preferences schema');
      const usageScope=storedUsageScope(value.usageScope);
      const stripMode=storedStripMode(value.stripMode);
      const barHidden=storedBarHidden(value.barHidden);
      const barPlacement=storedBarPlacement(value.barPlacement);
      const cacheRateMode=storedCacheRateMode(value.cacheRateMode);
      return {language:value.language===null?null:validateLanguage(value.language),languageGuideDismissed:value.languageGuideDismissed===true,usageGuideDismissed:value.usageGuideDismissed===true,speedStyle:storedSpeedStyle(value.speedStyle),...(usageScope?{usageScope}:{}),...(stripMode?{stripMode}:{}),...(barHidden?{barHidden}:{}),...(barPlacement?{barPlacement}:{}),...(cacheRateMode?{cacheRateMode}:{}),revision:Number.isSafeInteger(value.revision)&&value.revision>=0?value.revision:0};
    } catch(error) {
      if(error.code==='ENOENT')return {language:null,languageGuideDismissed:false,usageGuideDismissed:false,speedStyle:null,revision:0};
      throw new Error('Language preference could not be read');
    }
  }
  async set(input) {
    if(!input||typeof input!=='object'||Array.isArray(input)||!Object.keys(input).length||Object.keys(input).some(key=>!['language','languageGuideDismissed','usageGuideDismissed','speedStyle','usageScope','stripMode','barHidden','barPlacement','cacheRateMode'].includes(key)))throw new Error('Invalid preferences request');
    if(Object.hasOwn(input,'language'))validateLanguage(input.language);
    if(Object.hasOwn(input,'speedStyle'))validateSpeedStyle(input.speedStyle);
    if(Object.hasOwn(input,'usageScope'))validateUsageScope(input.usageScope);
    if(Object.hasOwn(input,'stripMode'))validateStripMode(input.stripMode);
    if(Object.hasOwn(input,'barHidden'))input={...input,barHidden:validateBarHidden(input.barHidden)};
    if(Object.hasOwn(input,'barPlacement'))validateBarPlacement(input.barPlacement);
    if(Object.hasOwn(input,'cacheRateMode'))validateCacheRateMode(input.cacheRateMode);
    if(Object.hasOwn(input,'languageGuideDismissed')&&input.languageGuideDismissed!==true)throw new Error('Invalid guide preference');
    if(Object.hasOwn(input,'usageGuideDismissed')&&input.usageGuideDismissed!==true)throw new Error('Invalid usage guide preference');
    const operation=this.queue.then(async()=>{
      await mkdir(dirname(this.file),{recursive:true});
      let prior=0,previous={language:null,languageGuideDismissed:false,usageGuideDismissed:false,speedStyle:null,usageScope:undefined,stripMode:undefined,barHidden:undefined,barPlacement:undefined,cacheRateMode:undefined};
      try {const value=JSON.parse((await readFile(this.file,'utf8')).replace(/^\uFEFF/,''));if(Number.isSafeInteger(value.revision))prior=value.revision;previous={language:['en','zh-CN','zh-TW'].includes(value.language)?value.language:null,languageGuideDismissed:value.languageGuideDismissed===true,usageGuideDismissed:value.usageGuideDismissed===true,speedStyle:storedSpeedStyle(value.speedStyle),usageScope:storedUsageScope(value.usageScope),stripMode:storedStripMode(value.stripMode),barHidden:storedBarHidden(value.barHidden),barPlacement:storedBarPlacement(value.barPlacement),cacheRateMode:storedCacheRateMode(value.cacheRateMode)};}catch{}
      const language=Object.hasOwn(input,'language')?input.language:previous.language;
      const languageGuideDismissed=previous.languageGuideDismissed||Object.hasOwn(input,'language')||input.languageGuideDismissed===true;
      const usageGuideDismissed=previous.usageGuideDismissed||input.usageGuideDismissed===true;
      const speedStyle=Object.hasOwn(input,'speedStyle')?input.speedStyle:previous.speedStyle;
      const usageScope=Object.hasOwn(input,'usageScope')?input.usageScope:previous.usageScope;
      const stripMode=Object.hasOwn(input,'stripMode')?input.stripMode:previous.stripMode;
      const barHidden=Object.hasOwn(input,'barHidden')?input.barHidden:previous.barHidden;
      const barPlacement=Object.hasOwn(input,'barPlacement')?input.barPlacement:previous.barPlacement;
      const cacheRateMode=Object.hasOwn(input,'cacheRateMode')?input.cacheRateMode:previous.cacheRateMode;
      const revision=Math.max(Date.now(),prior+1);
      const temporary=this.file+'.'+process.pid+'.'+randomUUID()+'.tmp';
      const extra={...(usageScope?{usageScope}:{}),...(stripMode?{stripMode}:{}),...(barHidden?{barHidden}:{}),...(barPlacement?{barPlacement}:{}),...(cacheRateMode?{cacheRateMode}:{})};
      try {
        const handle=await open(temporary,'wx',0o600);
        try {await handle.writeFile(JSON.stringify({schema:1,language,languageGuideDismissed,usageGuideDismissed,speedStyle,...extra,revision})+'\n','utf8');await handle.sync();}
        finally {await handle.close();}
        await rename(temporary,this.file);
      } finally {await rm(temporary,{force:true});}
      return {language,languageGuideDismissed,usageGuideDismissed,speedStyle,...extra,revision};
    });
    this.queue=operation.catch(()=>{});
    return operation;
  }
  async snapshot() {
    try {return await this.get();}catch{return {error:'Language preference could not be read'};}
  }
}
