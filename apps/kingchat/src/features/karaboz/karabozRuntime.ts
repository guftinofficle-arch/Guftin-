import { initLlama } from 'llama.rn';
import * as Device from 'expo-device';
import * as FileSystem from 'expo-file-system/legacy';

type ModelTier = 'compact'|'balanced'|'advanced';
type RuntimeStatus = 'downloading'|'loading'|'ready';
type KarabozMessage = { role:string; content:string };

const MODELS:Record<ModelTier,{name:string;url:string;file:string;size:number;context:number}> = {
  compact:{
    name:'Qwen 0.5B · Compact',
    url:'https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf',
    file:'qwen-0.5b-q4km.gguf',size:420*1024*1024,context:2048
  },
  balanced:{
    name:'Qwen 1.5B · Balanced',
    url:'https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
    file:'qwen-1.5b-q4km.gguf',size:1024*1024*1024,context:3072
  },
  advanced:{
    name:'Qwen 3B · Advanced',
    url:'https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/Qwen2.5-3B-Instruct-Q4_K_M.gguf',
    file:'qwen-3b-q4km.gguf',size:2*1024*1024*1024,context:4096
  }
};
let activeContext:any=null;
let activeTier:ModelTier|null=null;
let loadPromise:Promise<any>|null=null;

export function getKarabozModelLabel():string{
  return activeTier?MODELS[activeTier].name:'Adaptive local model';
}
function chooseTier(totalMemory:number|null|undefined,freeStorage:number):ModelTier{
  const ram=Number(totalMemory)||0;
  let tier:ModelTier=ram>=10*1024**3?'advanced':ram>=6*1024**3?'balanced':'compact';
  if(freeStorage<MODELS[tier].size+350*1024*1024){
    tier=tier==='advanced'?'balanced':'compact';
  }
  if(freeStorage<MODELS[tier].size+150*1024*1024){
    throw new Error('فون میں Karaboz ماڈل کے لیے کافی خالی اسٹوریج نہیں ہے۔ کچھ جگہ خالی کرکے دوبارہ کوشش کریں۔');
  }
  return tier;
}
export async function ensureKarabozModel(onProgress?:(status:RuntimeStatus,progress:number)=>void):Promise<any>{
  if(activeContext)return activeContext;
  if(loadPromise)return loadPromise;
  loadPromise=(async()=>{
    const free=await FileSystem.getFreeDiskStorageAsync();
    const tier=chooseTier(Device.totalMemory,free);
    const model=MODELS[tier];
    const directory=(FileSystem.documentDirectory||'')+'karaboz-models/';
    if(!FileSystem.documentDirectory)throw new Error('Local model storage is unavailable on this device.');
    await FileSystem.makeDirectoryAsync(directory,{intermediates:true});
    const destination=directory+model.file;
    let info=await FileSystem.getInfoAsync(destination);
    if(!info.exists){
      onProgress?.('downloading',0);
      const task=FileSystem.createDownloadResumable(model.url,destination,{},progress=>{
        const total=progress.totalBytesExpectedToWrite||model.size;
        onProgress?.('downloading',Math.min(99,(progress.totalBytesWritten/total)*100));
      });
      const result=await task.downloadAsync();
      if(!result||result.status<200||result.status>=300)throw new Error('Karaboz model download failed. Please check your internet connection and retry.');
      info=await FileSystem.getInfoAsync(destination);
      if(!info.exists||Number((info as any).size)<model.size*0.85){
        try{await FileSystem.deleteAsync(destination,{idempotent:true});}catch{}
        throw new Error('Downloaded AI model is incomplete. Please retry the download.');
      }
    }
    onProgress?.('loading',100);
    const context=await initLlama({
      model:destination,
      n_ctx:model.context,
      n_batch:256,
      n_threads:Math.max(2,Math.min(4,Number(Device.supportedCpuArchitectures?.length)||4)),
      n_gpu_layers:0,
      use_mlock:false
    });
    activeContext=context;
    activeTier=tier;
    onProgress?.('ready',100);
    return context;
  })().catch(error=>{loadPromise=null;throw error;}).finally(()=>{if(activeContext)loadPromise=null;});
  return loadPromise;
}
export async function generateKarabozReply(context:any,messages:KarabozMessage[],mode:string):Promise<string>{
  const guidance:Record<string,string>={
    chat:'Answer directly in the user language, especially Urdu, Roman Urdu, Hindi or English. Keep the usual answer to 1–3 short sentences. Do not repeat the question, add long introductions or over-explain. Give more detail only when the user asks. Be accurate and do not claim to know current facts without a source.',
    write:'Help draft or improve text. Preserve the user’s intended meaning and requested tone.',
    translate:'Translate the user’s text accurately. If target language is unclear, ask briefly.',
    summarize:'Summarize only the supplied content. Do not invent missing information.',
    reply:'Suggest three respectful reply options. Do not send messages.'
  };
  const history=messages.slice(-12).map(item=>({role:item.role,content:item.content}));
  const result=await context.completion({
    messages:[
      {role:'system',content:'You are Karaboz, the private on-device AI assistant built into Guftin. You run locally on this phone. Respond naturally in Urdu, Roman Urdu, Hindi or English according to the user. Be helpful, accurate and concise. Lead with the answer; avoid unnecessary preambles and repeated explanations. If you do not know something, say so. '+(guidance[mode]||guidance.chat)},
      ...history
    ],
    n_predict:192,
    temperature:0.65,
    top_p:0.9,
    stop:['</s>','<|im_end|>','<|endoftext|>']
  });
  const reply=String(result?.text||'').trim();
  if(!reply)throw new Error('Karaboz did not produce a reply. Please try a shorter question.');
  return reply;
}
