import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';

export type KarabozLocalChat={
  id:string;
  title:string;
  updatedAt:number;
  messages:Array<{role:string;content:string}>;
};
const storageKey=(userId:string)=>'guftin-karaboz-history-v1:'+userId;
const secretKeyName=(userId:string)=>'guftin-karaboz-key-v1:'+userId;

function toUtf8Bytes(value:string):Uint8Array{
  const encoded=encodeURIComponent(value).replace(/%([0-9A-F]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  return Uint8Array.from(encoded,character=>character.charCodeAt(0));
}
function fromUtf8Bytes(value:Uint8Array):string{
  let binary='';
  for(let i=0;i<value.length;i++)binary+=String.fromCharCode(value[i]);
  return decodeURIComponent(binary.split('').map(character=>'%'+character.charCodeAt(0).toString(16).padStart(2,'0')).join(''));
}
async function getLocalKey(userId:string):Promise<Uint8Array>{
  const keyName=secretKeyName(userId);
  const saved=await SecureStore.getItemAsync(keyName);
  if(saved){
    const parsed=JSON.parse(saved);
    if(Array.isArray(parsed)&&parsed.length===nacl.secretbox.keyLength)return new Uint8Array(parsed);
  }
  const key=await Crypto.getRandomBytesAsync(nacl.secretbox.keyLength);
  await SecureStore.setItemAsync(keyName,JSON.stringify(Array.from(key)));
  return key;
}
export async function loadKarabozHistory(userId:string):Promise<KarabozLocalChat[]>{
  if(!userId)return [];
  const raw=await AsyncStorage.getItem(storageKey(userId));
  if(!raw)return [];
  try{
    const envelope=JSON.parse(raw);
    const key=await getLocalKey(userId);
    const nonce=new Uint8Array(envelope.nonce);
    const box=new Uint8Array(envelope.box);
    const plain=nacl.secretbox.open(box,nonce,key);
    if(!plain)throw new Error('Local chat decryption failed.');
    const decoded=fromUtf8Bytes(plain);
    const parsed=JSON.parse(decoded);
    return Array.isArray(parsed)?parsed:[];
  }catch(error){
    console.warn('Karaboz local history could not be decrypted:',error);
    return [];
  }
}
export async function saveKarabozHistory(userId:string,chats:KarabozLocalChat[]):Promise<void>{
  if(!userId)return;
  const key=await getLocalKey(userId);
  const nonce=await Crypto.getRandomBytesAsync(nacl.secretbox.nonceLength);
  const plain=JSON.stringify(chats.slice(0,30));
  const bytes=toUtf8Bytes(plain);
  const box=nacl.secretbox(bytes,nonce,key);
  await AsyncStorage.setItem(storageKey(userId),JSON.stringify({nonce:Array.from(nonce),box:Array.from(box)}));
}
