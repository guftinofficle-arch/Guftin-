import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import NetInfo from '@react-native-community/netinfo';
import {
  Alert, Animated, AppState, BackHandler, FlatList, Image, Keyboard, KeyboardAvoidingView, PanResponder,
  Platform, RefreshControl, ScrollView, Share, StatusBar, Switch, Text, TextInput, ToastAndroid,
  TouchableOpacity, View, useWindowDimensions
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase, createIsolatedAuthClient } from './src/lib/supabase';
import { upgrade20 } from './src/features/upgrade20';
import { CallControlButton } from './src/features/calls/CallControlButton';
import { isStatusActive } from './src/features/status/statusUtils';
import { saveMediaToGallery } from './src/features/media/saveMediaToGallery';
import { ChatOptionsPopover } from './src/features/chat-menu/ChatOptionsPopover';
import { DismissibleModal } from './src/features/modal/DismissibleModal';
import { ChatExperiencePanel } from './src/features/chat/ChatExperiencePanel';
import { shouldShowChatInFolder } from './src/features/chat/chatFolderFilters.mjs';
import { LiveverseScreen } from './src/features/liveverse/LiveverseScreen';
import { MagicMomentsScreen } from './src/features/magic-moments/MagicMomentsScreen';
import { createHoloSpaceClient } from './src/features/holospace/holospaceClient';
import { getChannelAnalytics, recordChannelAnalyticsEvent } from './src/features/channels/channelAnalytics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import * as ImagePicker from 'expo-image-picker';
import * as ExpoContacts from 'expo-contacts';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import { Audio, InterruptionModeAndroid } from 'expo-av';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import RNCallKeep from 'react-native-callkeep';
import mobileAds, { BannerAd, BannerAdSize, MaxAdContentRating, TestIds } from 'react-native-google-mobile-ads';
import { File, Paths } from 'expo-file-system';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as ExpoCrypto from 'expo-crypto';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { ensureKarabozModel, generateKarabozReply } from './src/features/karaboz/karabozRuntime';
import { loadKarabozHistory, saveKarabozHistory } from './src/features/karaboz/karabozHistory';
import { DeviceIdentity, E2EE_MEDIA_PREFIX, E2EE_PREFIX, decryptCallKeyForDevice, decryptMediaForDevice, decryptMessageForDevice, encryptCallKeyForDevices, encryptMediaForDevices, encryptMessageForDevices, loadOrCreateDeviceIdentity } from './src/lib/e2ee';
import { E2EE_MEDIA_V2_PREFIX, decryptMediaFileForDevice, encryptMediaFileForDevices, uploadResumableMediaFile } from './src/lib/mediaTransfer';
import { AudioSession, AndroidAudioTypePresets, LiveKitRoom, VideoTrack, isTrackReference, registerGlobals, useLocalParticipant, useParticipants, useRoomContext, useRNE2EEManager, useTracks } from '@livekit/react-native';
import { Track } from 'livekit-client';

WebBrowser.maybeCompleteAuthSession();
registerGlobals();
Notifications.setNotificationHandler({handleNotification:async()=>({shouldShowAlert:true,shouldPlaySound:true,shouldSetBadge:true,shouldShowBanner:true,shouldShowList:true})});

const CALL_BACKGROUND_TASK = 'guftin-incoming-call-v1';
const CALL_NOTIFICATION_CHANNEL_ID = 'guftin_call_ringtone_v5'; // New ID refreshes Android's immutable channel sound settings.
const CALL_RINGTONE_SOUND = 'guftin_call_ringtone.wav';

let activeIncomingCallRingtone: Audio.Sound | null = null;
let incomingCallRingtoneGeneration = 0;
const stopIncomingCallRingtone = async () => {
  incomingCallRingtoneGeneration += 1;
  const current = activeIncomingCallRingtone;
  activeIncomingCallRingtone = null;
  if (!current) return;
  try { await current.stopAsync(); } catch {}
  try { await current.unloadAsync(); } catch {}
};
const startIncomingCallRingtone = async () => {
  if (activeIncomingCallRingtone || AppState.currentState !== 'active') return;
  const generation = ++incomingCallRingtoneGeneration;
  try {
    // Do not let Android duck the incoming-call ringtone behind app audio.
    await Audio.setAudioModeAsync({
      playsInSilentModeIOS: true,
      interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
      shouldDuckAndroid: false,
      playThroughEarpieceAndroid: false,
      staysActiveInBackground: false
    });
    const { sound } = await Audio.Sound.createAsync(
      require('./assets/guftin_call_ringtone.wav'),
      { shouldPlay: true, isLooping: true, volume: 1.0, rate: 1.0, shouldCorrectPitch: true }
    );
    if (generation !== incomingCallRingtoneGeneration || AppState.currentState !== 'active') {
      try { await sound.stopAsync(); } catch {}
      try { await sound.unloadAsync(); } catch {}
      return;
    }
    activeIncomingCallRingtone = sound;
  } catch (error: any) {
    console.warn('Guftin foreground call ringtone could not start:', error?.message || error);
  }
};
const PRIVACY_POLICY_URL = 'https://github.com/uu786uu786uu-source/King-fighter/blob/release/guftin-v1.5.4-otp-channel-admin/apps/kingchat/PRIVACY_POLICY.md';

// LiveKit owns Android's process-wide communication audio mode during calls.
// Serialize start/stop operations and explicitly restore media playback mode
// after every disconnect so video/music apps are not left in call audio mode.
let guftinCallAudioStartPromise: Promise<void> | null = null;
let guftinCallAudioStopPromise: Promise<void> | null = null;
let guftinCallAudioSessionActive = false;
let activeGuftinCallRoom: { callId: string; disconnect: () => Promise<void>; disconnected: boolean } | null = null;
let activeGuftinCallRecordingController: { callId: string; stopAndSave: () => Promise<void> } | null = null;

const startGuftinCallAudioSession = async (): Promise<void> => {
  if (guftinCallAudioStopPromise) await guftinCallAudioStopPromise;
  if (guftinCallAudioStartPromise) return guftinCallAudioStartPromise;
  guftinCallAudioStartPromise = (async () => {
    if (Platform.OS === 'android') {
      await AudioSession.configureAudio({
        android: { audioTypeOptions: AndroidAudioTypePresets.communication }
      });
    }
    await AudioSession.startAudioSession();
    guftinCallAudioSessionActive = true;
  })().finally(() => {
    guftinCallAudioStartPromise = null;
  });
  return guftinCallAudioStartPromise;
};

const stopGuftinCallAudioSession = async (): Promise<void> => {
  if (guftinCallAudioStopPromise) return guftinCallAudioStopPromise;
  guftinCallAudioStopPromise = (async () => {
    if (guftinCallAudioStartPromise) {
      try { await guftinCallAudioStartPromise; } catch { /* start failure is handled by caller */ }
    }
    if (guftinCallAudioSessionActive) {
      try {
        await AudioSession.stopAudioSession();
      } catch (error: any) {
        console.warn('Guftin could not release call audio focus:', error?.message || error);
      } finally {
        guftinCallAudioSessionActive = false;
      }
    }
    if (Platform.OS === 'android') {
      try {
        await AudioSession.configureAudio({
          android: { audioTypeOptions: AndroidAudioTypePresets.media }
        });
      } catch (error: any) {
        console.warn('Guftin could not restore Android media audio mode:', error?.message || error);
      }
    }
  })().finally(() => {
    guftinCallAudioStopPromise = null;
  });
  return guftinCallAudioStopPromise;
};
const incomingCallNotificationId = (callId:string) => 'guftin-incoming-call-'+callId;
const areBackgroundCallsEnabled = async ():Promise<boolean> => {
  try {
    const raw = await AsyncStorage.getItem('guftin-preferences');
    const saved = raw ? JSON.parse(raw) : {};
    return saved?.backgroundCallsEnabled !== false;
  } catch {
    // Keep calls enabled if an older or unreadable preferences record exists.
    return true;
  }
};
const dismissIncomingCallNotification = async (callId:string) => {
  const identifier=incomingCallNotificationId(callId);
  try{await Notifications.cancelScheduledNotificationAsync(identifier);}catch{}
  try{await Notifications.dismissNotificationAsync(identifier);}catch{}
};
const presentNativeIncomingCall = async (payload:any) => {
  const callId = typeof payload?.call_id === 'string' ? payload.call_id :
    typeof payload?.id === 'string' ? payload.id : '';
  if (!callId || Platform.OS !== 'android') return;
  if (!(await areBackgroundCallsEnabled())) return;
  const callerName = typeof payload?.caller_name === 'string' && payload.caller_name.trim()
    ? payload.caller_name.trim() : 'Guftin contact';
  const callType = payload?.call_type === 'video' ? 'video' : 'voice';
  const isGroupCall = payload?.call_scope === 'group';

  // Keep incoming calls as a standard heads-up notification; skip CallKeep setup so login never shows a second Telecom permission dialog.
  // Android 8+ takes sound and vibration from this dedicated channel.
  // The bundled sound is a ring cycle, routed through the ringtone audio usage.
  try {
    await configureGuftinNotificationChannels();
    const identifier=incomingCallNotificationId(callId);
    await dismissIncomingCallNotification(callId);
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: isGroupCall
          ? (callType === 'video' ? 'Incoming group video call' : 'Incoming group voice call')
          : (callType === 'video' ? 'Incoming video call' : 'Incoming voice call'),
        body: callerName + (isGroupCall ? ' started a group call. Tap Accept to join.' : ' is calling you.'),
        sound: AppState.currentState === 'active' ? false : CALL_RINGTONE_SOUND,
        priority: Notifications.AndroidNotificationPriority.MAX,
        sticky: true,
        autoDismiss: false,
        vibrate: [0,500,250,500,250,700],
        categoryIdentifier: 'guftin_incoming_call',
        data: {
          type: 'incoming_call',
          call_id: callId,
          caller_id: String(payload?.caller_id || ''),
          caller_name: callerName,
          call_type: callType,
          call_scope: isGroupCall ? 'group' : 'direct',
          __guftin_local_incoming_call: true,
        }
      } as any,
      trigger: { channelId: CALL_NOTIFICATION_CHANNEL_ID }
    });
  } catch (notificationError:any) {
    console.warn('Guftin ringtone notification failed:', notificationError?.message || notificationError);
  }
};

TaskManager.defineTask(CALL_BACKGROUND_TASK, async ({data,error}:any) => {
  if (error) {
    console.warn('Incoming-call background task failed:', error.message || error);
    return;
  }
  try {
    // Expo's NotificationTaskPayload wraps the remote JSON under "data".
    // Also support Notification objects and older dataString payloads.
    const taskData:any = data || {};
    const candidates = [
      taskData?.data?.dataString,
      taskData?.data,
      taskData?.data?.data,
      taskData?.data?.notification?.request?.content?.data,
      taskData?.notification?.request?.content?.data,
      taskData?.request?.content?.data,
      taskData?.dataString
    ];
    let payload:any = null;
    for (const candidate of candidates) {
      if (candidate == null) continue;
      try {
        const decoded = typeof candidate === 'string' ? JSON.parse(candidate) : candidate;
        const possible = decoded?.data && typeof decoded.data === 'object' ? decoded.data : decoded;
        if (possible?.type === 'incoming_call' && typeof possible.call_id === 'string') {
          payload = possible;
          break;
        }
      } catch {}
    }
    if (payload) {
      console.log('Guftin background incoming-call payload received.');
      await presentNativeIncomingCall(payload);
    } else {
      console.warn('Incoming-call task ran without a usable call payload. Keys:', Object.keys(taskData || {}));
    }
  } catch (taskError:any) {
    console.warn('Could not process incoming-call background payload:', taskError?.message || taskError);
  }
});
let callBackgroundTaskRegistration:Promise<void>|null=null;
const registerIncomingCallBackgroundTask=()=>{
  if(Platform.OS!=='android')return Promise.resolve();
  if(!callBackgroundTaskRegistration){
    callBackgroundTaskRegistration=(async()=>{
      try{
        const registered=await TaskManager.isTaskRegisteredAsync(CALL_BACKGROUND_TASK);
        if(!registered)await Notifications.registerTaskAsync(CALL_BACKGROUND_TASK);
      }catch(error:any){
        callBackgroundTaskRegistration=null;
        console.warn('Could not register incoming-call background task:',error?.message||error);
      }
    })();
  }
  return callBackgroundTaskRegistration;
};


let C:any = { ink:'#17352d', muted:'#81918a', green:'#079b5b', mint:'#e5f7eb', paper:'#fbf5eb', white:'#fff', line:'#eee8df', red:'#b94e48' };
const CHAT_THEME_PRESETS = {
  classic:{label:'Classic',background:'#fbf5eb',incoming:'#ffffff',outgoing:'#d2f8bd',accent:'#079b5b'},
  mint:{label:'Fresh mint',background:'#edf7f0',incoming:'#ffffff',outgoing:'#ccefd9',accent:'#0b9360'},
  ocean:{label:'Ocean blue',background:'#edf5fb',incoming:'#ffffff',outgoing:'#d7ebff',accent:'#327ab5'},
  lavender:{label:'Soft lavender',background:'#f4f0fa',incoming:'#ffffff',outgoing:'#e8dcfb',accent:'#8262b4'},
  sunset:{label:'Warm sunset',background:'#fff2e9',incoming:'#ffffff',outgoing:'#ffe0cb',accent:'#c56b42'}
} as const;
const THEMES:any = {
  emerald:{ink:'#17352d',muted:'#81918a',green:'#079b5b',mint:'#e5f7eb',paper:'#fbf5eb',white:'#fff',line:'#eee8df',red:'#b94e48'},
  ocean:{ink:'#112b46',muted:'#71869e',green:'#2476d2',mint:'#e5f0ff',paper:'#f4f8ff',white:'#fff',line:'#e0e9f5',red:'#c94f68'},
  violet:{ink:'#2d2145',muted:'#8b7c9f',green:'#7950c8',mint:'#efe8ff',paper:'#f8f5ff',white:'#fff',line:'#ece4f7',red:'#c45073'},
  sunset:{ink:'#472b2b',muted:'#987c73',green:'#d45b42',mint:'#ffede4',paper:'#fff7f2',white:'#fff',line:'#f3e4dc',red:'#b63f4b'},
  night:{ink:'#edf3ff',muted:'#9baac0',green:'#77b9ff',mint:'#223d5d',paper:'#101a2b',white:'#1a2940',line:'#2a3b54',red:'#ff8894'}
};
type Chat = { id:string; name:string; avatar:string; avatarUrl?:string; color:string; last:string; time:string; unread:number; online:boolean; kind:string; lastAt:number; peerId?:string; peerUsername?:string; isSelfChat?:boolean; isOfficialBadge?:boolean; isOfficialDirect?:boolean; officialApiEnabled?:boolean; communityId?:string; communityRole?:string; isCommunityAdmin?:boolean; isOfficial?:boolean; isVerified?:boolean; isChannelOwner?:boolean; inviteCode?:string; isPublic?:boolean; ownerId?:string; description?:string; hasConversationActivity?:boolean; hasCallActivity?:boolean; pendingContactId?:string; hasPendingActivity?:boolean };
type Message = { id:string; conversation_id:string; sender_id:string|null; body:string|null; message_type:string; attachment_url?:string|null; created_at:string; edited_at?:string|null; expires_at?:string|null; mine:boolean; deleted_at?:string|null; pending?:boolean };
const sortInboxChats=(items:Chat[])=>items.slice().sort((a,b)=>(Number(!!b.isSelfChat)-Number(!!a.isSelfChat))||(Number(!!b.isOfficial)-Number(!!a.isOfficial))||((Number(b.lastAt)||0)-(Number(a.lastAt)||0)));
const isGuftinUuid=(value:any):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const normalizeGuftinPhone=(value:string):string|null=>{
  const raw=String(value||'').trim();
  if(!raw)return null;
  const digits=raw.replace(/\D/g,'');
  let normalized='';
  if(raw.startsWith('+'))normalized='+'+digits;
  else if(digits.startsWith('00'))normalized='+'+digits.slice(2);
  else if(digits.startsWith('92'))normalized='+'+digits;
  else if(digits.length===11&&digits.startsWith('0'))normalized='+92'+digits.slice(1);
  else if(digits.length===10&&digits.startsWith('3'))normalized='+92'+digits;
  else return null;
  return /^\+[1-9][0-9]{7,14}$/.test(normalized)?normalized:null;
};
const extractCommunityInviteCode=(url:string)=>{
  const parts=url.replace(/[?#].*$/, '').split('/').filter(Boolean);
  const communityIndex=parts.findIndex(part=>part.toLowerCase()==='community');
  if(communityIndex<0||!parts[communityIndex+1])return '';
  try{return decodeURIComponent(parts[communityIndex+1]);}catch{return parts[communityIndex+1];}
};
const extractBusinessStoreOwner=(url:string)=>{
  const parts=url.replace(/[?#].*$/, '').split('/').filter(Boolean);
  const businessIndex=parts.findIndex(part=>part.toLowerCase()==='business'||part.toLowerCase()==='store');
  const owner=businessIndex>=0?parts[businessIndex+1]:'';
  return owner&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(owner)?owner:'';
};
const extractMagicMomentId=(url:string)=>{
  const parts=String(url||'').replace(/[?#].*$/, '').split('/').filter(Boolean);
  const magicIndex=parts.findIndex(part=>part.toLowerCase()==='magic');
  const id=magicIndex>=0?parts[magicIndex+1]:'';
  return isGuftinUuid(id)?id:'';
};
const MAGIC_MOMENT_CARD_PREFIX='GUFTIN_MAGIC_MOMENT_CARD_V1:';
const HOLOSPACE_INVITE_PREFIX='GUFTIN_HOLOSPACE_INVITE:';
const parseMagicMomentCard=(body:any)=>{
  if(typeof body!=='string'||!body.startsWith(MAGIC_MOMENT_CARD_PREFIX))return null;
  try{const card=JSON.parse(body.slice(MAGIC_MOMENT_CARD_PREFIX.length));return card&&isGuftinUuid(card.momentId)&&['birthday','wedding_anniversary'].includes(card.kind)?card:null;}catch{return null;}
};
const extractChannelInviteCode=(url:string)=>{
  const parts=url.replace(/[?#].*$/, '').split('/').filter(Boolean);
  const channelIndex=parts.findIndex(part=>part.toLowerCase()==='channel');
  if(channelIndex<0||!parts[channelIndex+1])return '';
  try{return decodeURIComponent(parts[channelIndex+1]);}catch{return parts[channelIndex+1];}
};
const palette = ['#d49a91','#8796c7','#81ad98','#bd8aa8','#c4a47c','#9a91bd'];
// Supabase chat-media is currently configured for 50 MB per object. Keep encrypted
// uploads below that ceiling because authenticated encryption adds a small overhead.
const MAX_MEDIA_BYTES = 45 * 1024 * 1024;
const getDocumentMimeType=(name:string)=>{
  const ext=(name.split('.').pop()||'').toLowerCase();
  const map:Record<string,string>={
    pdf:'application/pdf',doc:'application/msword',
    docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls:'application/vnd.ms-excel',
    xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt:'application/vnd.ms-powerpoint',
    pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt:'text/plain',csv:'text/csv'
  };
  return map[ext]||'application/octet-stream';
};
const PERMISSION_SETUP_STEPS = [
  {key:'notifications',icon:'🔔',title:'Notifications',description:'Allow Guftin to show message alerts and incoming call notifications. Microphone and camera access will be requested only when you use those features.'}
] as const;
const getExpoProjectId=()=>(
  (Constants as any).easConfig?.projectId||
  (Constants.expoConfig as any)?.extra?.eas?.projectId||
  process.env.EXPO_PUBLIC_EAS_PROJECT_ID
);
const configureGuftinNotificationChannels=async()=>{
  if(Platform.OS==='android'){
    await Notifications.setNotificationChannelAsync('messages',{
      name:'Messages',
      importance:Notifications.AndroidImportance.HIGH,
      vibrationPattern:[0,250,250,250],
      sound:'default',
      enableVibrate:true,
      showBadge:true
    });
    // Use a new ID so Android does not keep the old one-shot notification
    // sound settings from earlier Guftin builds.
    await Notifications.setNotificationChannelAsync(CALL_NOTIFICATION_CHANNEL_ID,{
      name:'Incoming calls',
      description:'Guftin calls with a dedicated ringtone and Accept or Decline notification actions',
      importance:Notifications.AndroidImportance.MAX,
      vibrationPattern:[0,500,250,500,250,700],
      sound:CALL_RINGTONE_SOUND,
      audioAttributes:{
        usage:Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
        contentType:Notifications.AndroidAudioContentType.SONIFICATION
      },
      enableVibrate:true,
      enableLights:true,
      lightColor:'#087e6c',
      showBadge:true
    });
  }
  await Notifications.setNotificationCategoryAsync('guftin_incoming_call',[
    {identifier:'accept_call',buttonTitle:'Accept',options:{opensAppToForeground:true}},
    {identifier:'decline_call',buttonTitle:'Decline',options:{opensAppToForeground:true,isDestructive:true}}
  ]);
};
const registerExpoPushToken = async (userId:string):Promise<string> => {
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) throw new Error("Allow Guftin notifications in Android settings first.");
  const projectId = getExpoProjectId();
  if (!projectId) throw new Error("This build is not linked to an Expo project. Rebuild after setting EXPO_PUBLIC_EAS_PROJECT_ID.");
  await configureGuftinNotificationChannels();
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  if (!token.startsWith("ExponentPushToken[") || !token.endsWith("]")) {
    throw new Error("Expo returned an invalid push token. Check this app's Firebase FCM V1 credentials in EAS.");
  }
  const { error } = await supabase.from("kc_device_tokens").upsert({
    user_id: userId, token, platform: Platform.OS
  }, { onConflict: "token" });
  if (error) throw error;
  const { data: saved, error: verifyError } = await supabase.from("kc_device_tokens")
    .select("token").eq("user_id", userId).eq("token", token).maybeSingle();
  if (verifyError) throw verifyError;
  if (!saved?.token) throw new Error("Push token registration could not be confirmed in the server database.");
  return token;
};
const initials = (s:string) => s.trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase() || 'KC';
const colorFor = (s:string) => { let n=0; for(let i=0;i<s.length;i++) n=(n*31+s.charCodeAt(i))>>>0; return palette[n%palette.length]; };
const timeLabel = (value:string) => {
  if(!value) return '';
  const d=new Date(value), now=new Date();
  if(d.toDateString()===now.toDateString()) return d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  const yesterday=new Date(now); yesterday.setDate(now.getDate()-1);
  return d.toDateString()===yesterday.toDateString()?'Yesterday':d.toLocaleDateString([], {day:'numeric',month:'short'});
};
const isConnectivityFailure=(error:any)=>{
  const message=String(error?.message||error||'').toLowerCase();
  return error?.name==='TypeError'||/network request failed|failed to fetch|network is unreachable|connection refused|connection reset|timed out|timeout|offline|internet disconnected/.test(message);
};
function Btn({children,onPress,onLongPress,style,disabled,delayLongPress=420}:any) {
  // A long press opens a contextual menu; it must never also fire the tap navigation.
  const longPressTriggered=useRef(false);
  return <TouchableOpacity
    disabled={disabled}
    onPressIn={()=>{longPressTriggered.current=false;}}
    onPress={(event)=>{if(longPressTriggered.current){longPressTriggered.current=false;return;}onPress?.(event);}}
    onLongPress={(event)=>{longPressTriggered.current=true;onLongPress?.(event);}}
    delayLongPress={delayLongPress}
    activeOpacity={.75}
    style={[style,disabled?{opacity:.55}:null]}
  >{children}</TouchableOpacity>;
}
function PremiumCallIcon({type,size=34}:any) {
  const isVoice=type==='voice';
  const faceColor=isVoice?'#c91738':'#087f67';
  const edgeColor=isVoice?'#ffd27c':'#a9f5d8';
  return <View style={{width:size,height:size,alignItems:'center',justifyContent:'center'}}>
    <View style={{position:'absolute',width:size*.72,height:size*.72,borderRadius:size*.19,backgroundColor:edgeColor,transform:[{rotate:'45deg'}],opacity:.98}}/>
    <View style={{width:size*.82,height:size*.82,borderRadius:size*.27,backgroundColor:faceColor,borderWidth:1,borderColor:isVoice?'#ffb5c2':'#8de7ca',alignItems:'center',justifyContent:'center',elevation:5,shadowColor:isVoice?'#8c1028':'#075b4b',shadowOpacity:.32,shadowRadius:5,shadowOffset:{width:0,height:2},overflow:'visible'}}>
      <View pointerEvents="none" style={{position:'absolute',top:1,left:3,right:3,height:size*.24,borderRadius:size*.22,backgroundColor:'#ffffff',opacity:.16}}/>
      {isVoice
        ? <Text style={{fontSize:size*.52,lineHeight:size*.62,color:'#fff9ed',fontWeight:'900',textShadowColor:'#8e0924',textShadowRadius:2}}>✆</Text>
        : <View style={{width:size*.48,height:size*.34,borderRadius:size*.09,backgroundColor:'#f5fffb',alignItems:'center',justifyContent:'center'}}>
            <View style={{width:size*.16,height:size*.16,borderRadius:size*.08,borderWidth:1.5,borderColor:'#087f67'}}/>
            <View style={{position:'absolute',right:-size*.13,top:size*.075,width:0,height:0,borderTopWidth:size*.095,borderBottomWidth:size*.095,borderLeftWidth:size*.16,borderTopColor:'transparent',borderBottomColor:'transparent',borderLeftColor:'#f5fffb'}}/>
          </View>}
    </View>
  </View>;
}
function Avatar({label,color,size=52,online=false,uri}:any) {
  return <View style={{width:size,height:size,borderRadius:size*.34,backgroundColor:color,alignItems:'center',justifyContent:'center',overflow:'hidden'}}>
    {uri?<Image source={{uri}} style={{width:size,height:size,borderRadius:size*.34}}/>:<Text style={{color:'#fff',fontWeight:'900',fontSize:size*.25}}>{label}</Text>}
    {online?<View style={{position:'absolute',right:-1,bottom:-1,width:13,height:13,borderRadius:8,backgroundColor:'#29b77e',borderWidth:2,borderColor:C.white}}/>:null}
  </View>;
}
function BrandLogo({size=78}:any) {
  return <Image source={require('./assets/guftin-official-logo.webp')} style={{width:size,height:size}} resizeMode="contain"/>;
}

const GUFTIN_WELCOME_SOUND_KEY='guftin-welcome-chime-played-v1';
const createGuftinWelcomeChime=():Uint8Array=>{
  const sampleRate=22050,seconds=0.78,sampleCount=Math.floor(sampleRate*seconds);
  const buffer=new ArrayBuffer(44+sampleCount*2),view=new DataView(buffer);
  const writeText=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  writeText(0,'RIFF');view.setUint32(4,36+sampleCount*2,true);writeText(8,'WAVE');
  writeText(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);
  view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);writeText(36,'data');view.setUint32(40,sampleCount*2,true);
  const notes=[{at:0,frequency:659.25},{at:0.22,frequency:830.61},{at:0.44,frequency:987.77}];
  for(let i=0;i<sampleCount;i++){
    const t=i/sampleRate;let value=0;
    for(const note of notes){
      const local=t-note.at;
      if(local>=0&&local<0.20){
        const attack=Math.min(1,local/0.018),release=Math.min(1,(0.20-local)/0.055);
        const envelope=Math.max(0,Math.min(attack,release));
        value+=Math.sin(2*Math.PI*note.frequency*local)*envelope*0.115;
      }
    }
    view.setInt16(44+i*2,Math.max(-1,Math.min(1,value))*32767,true);
  }
  return new Uint8Array(buffer);
};
function AnimatedBrandLogo({size=78,playIntroSound=true}:any){
  const turn=useRef(new Animated.Value(0)).current;
  const scale=useRef(new Animated.Value(0.72)).current;
  const glow=useRef(new Animated.Value(0)).current;
  const soundRef=useRef<Audio.Sound|null>(null);
  useEffect(()=>{
    const animation=Animated.parallel([
      Animated.timing(turn,{toValue:1,duration:1350,useNativeDriver:true}),
      Animated.sequence([
        Animated.timing(scale,{toValue:1.12,duration:720,useNativeDriver:true}),
        Animated.spring(scale,{toValue:1,useNativeDriver:true,friction:5,tension:75})
      ]),
      Animated.sequence([
        Animated.timing(glow,{toValue:1,duration:650,useNativeDriver:true}),
        Animated.timing(glow,{toValue:0.35,duration:700,useNativeDriver:true})
      ])
    ]);
    animation.start();
    let mounted=true;
    if(playIntroSound){
      void (async()=>{
        try{
          const played=await AsyncStorage.getItem(GUFTIN_WELCOME_SOUND_KEY);
          if(played==='1'||!mounted)return;
          await AsyncStorage.setItem(GUFTIN_WELCOME_SOUND_KEY,'1');
          const audioFile=new File(Paths.document,'guftin-welcome-chime.wav');
          if(!audioFile.exists){audioFile.create();await audioFile.write(createGuftinWelcomeChime());}
          const loaded=await Audio.Sound.createAsync({uri:audioFile.uri},{shouldPlay:true,volume:0.16});
          if(!mounted){await loaded.sound.unloadAsync();return;}
          soundRef.current=loaded.sound;
          loaded.sound.setOnPlaybackStatusUpdate((status:any)=>{
            if(status?.isLoaded&&status.didJustFinish){
              const finished=soundRef.current;soundRef.current=null;
              if(finished)void finished.unloadAsync().catch(()=>{});
            }
          });
        }catch(error:any){console.warn('Guftin welcome sound unavailable:',error?.message||error);}
      })();
    }
    return ()=>{
      mounted=false;animation.stop();
      const current=soundRef.current;soundRef.current=null;
      if(current)void current.unloadAsync().catch(()=>{});
    };
  },[turn,scale,glow,playIntroSound]);
  const rotation=turn.interpolate({inputRange:[0,1],outputRange:['0deg','720deg']});
  const haloOpacity=glow.interpolate({inputRange:[0,1],outputRange:[0.18,0.9]});
  const frame=size+30;
  return <View accessibilityLabel="Guftin animated logo" style={{width:frame,height:frame,alignItems:'center',justifyContent:'center'}}>
    <Animated.View style={{position:'absolute',width:frame-4,height:frame-4,borderRadius:frame/2,borderWidth:2,borderColor:'#16c8ff',opacity:haloOpacity,transform:[{rotate:rotation},{scale}]}}/>
    <Animated.View style={{position:'absolute',width:frame-15,height:frame-15,borderRadius:frame/2,borderWidth:2,borderColor:'#a52cff',opacity:haloOpacity,transform:[{rotate:rotation}]}}/>
    <Animated.View style={{transform:[{rotate:rotation},{scale}]}}>
      <BrandLogo size={size}/>
    </Animated.View>
  </View>;
}
function GuftinLoader({color=C.green,size=22,style}:any){
  const turn=useRef(new Animated.Value(0)).current;
  useEffect(()=>{
    const loop=Animated.loop(Animated.timing(turn,{toValue:1,duration:1050,useNativeDriver:true}));
    loop.start();return ()=>loop.stop();
  },[turn]);
  const rotation=turn.interpolate({inputRange:[0,1],outputRange:['0deg','360deg']});
  const diameter=Math.max(20,Number(size)||22);
  return <Animated.View accessibilityRole="progressbar" accessibilityLabel="Loading Guftin" style={[{width:diameter,height:diameter,borderRadius:diameter/2,borderWidth:2.5,borderTopColor:color,borderRightColor:'#a62cff',borderBottomColor:'transparent',borderLeftColor:'#24caff',alignItems:'center',justifyContent:'center',transform:[{rotate:rotation}]},style]}>
    <BrandLogo size={Math.max(13,diameter*.68)}/>
  </Animated.View>;
}

function Heading({children}:any) { return <Text style={{fontSize:25,fontWeight:'900',color:C.ink,letterSpacing:-.6}}>{children}</Text>; }


function CallRoomScreen({callId,callType,onHangUp,callScope,sessionUserId}:any) {
  const tracks=useTracks([Track.Source.Camera]);
  const participants=useParticipants();
  const {localParticipant,isMicrophoneEnabled,isCameraEnabled}=useLocalParticipant();
  const room=useRoomContext();
  const insets=useSafeAreaInsets();
  const {height:windowHeight}=useWindowDimensions();
  const [speakerOn,setSpeakerOn]=useState(false);
  const [controlBusy,setControlBusy]=useState(false);
  const [recordingBusy,setRecordingBusy]=useState(false);
  const [recording,setRecording]=useState<any>(null);
  const [consentPrompt,setConsentPrompt]=useState<any>(null);
  const roomHangUpInProgress=useRef(false);
  const recordingPollInProgress=useRef(false);
  const e2eeDisabledForRecording=useRef(false);
  const readyRecordingId=useRef('');
  const savedRecordingIds=useRef(new Set<string>());
  const recordingRef=useRef<any>(null);

  useEffect(()=>{
    const controller={callId,disconnect:()=>room.disconnect(),disconnected:false};
    activeGuftinCallRoom=controller;
    return ()=>{if(activeGuftinCallRoom===controller)activeGuftinCallRoom=null;};
  },[callId,room]);

  const setCallRecording=(value:any)=>{
    const next=value?.recording||null;
    recordingRef.current=next;
    setRecording(next);
  };
  const invokeRecording=useCallback(async(action:string,extra:any={})=>{
    const {data,error}=await supabase.functions.invoke('guftin-call-recording',{body:{action,call_id:callId,...extra}});
    if(error)throw error;
    if(data?.error)throw new Error(data.error);
    return data;
  },[callId]);

  const saveRecordingToPhone=useCallback(async(record:any)=>{
    if(!record?.storage_path||savedRecordingIds.current.has(record.id))return;
    savedRecordingIds.current.add(record.id);
    try{
      const {data,error}=await supabase.storage.from('call-recordings').download(record.storage_path);
      if(error||!data)throw error||new Error('The recording file was not returned by secure storage.');
      const bytes=new Uint8Array(await data.arrayBuffer());
      const stamp=new Date().toISOString().replace(/[:.]/g,'-');
      const fileName='Guftin-'+(record.media_type==='video'?'Video':'Voice')+'-Call-'+stamp+'.mp4';
      const localFile=new File(Paths.document,fileName);
      if(localFile.exists)localFile.delete();
      localFile.create();
      await localFile.write(bytes);
      bytes.fill(0);
      await AsyncStorage.setItem('guftin-call-recording:'+sessionUserId+':'+record.id,localFile.uri);
      let savedToGallery=false;
      try{
        let permission=await MediaLibrary.getPermissionsAsync(false,['video']);
        if(!permission.granted)permission=await MediaLibrary.requestPermissionsAsync(false,['video']);
        if(permission.granted){await MediaLibrary.createAssetAsync(localFile.uri);savedToGallery=true;}
      }catch(mediaError:any){console.warn('Guftin recording gallery copy failed:',mediaError?.message||mediaError);}
      Alert.alert('Recording saved',savedToGallery
        ?'The call recording was saved to your phone gallery and Guftin storage.'
        :'The call recording was saved in Guftin storage on this phone. Allow video-library access to copy it to Gallery.');
    }catch(error:any){
      savedRecordingIds.current.delete(record.id);
      Alert.alert('Recording download failed',error?.message||'The recording remains in secure Guftin storage. Try again when internet is available.');
    }
  },[sessionUserId]);

  const setRecordingEncryption=useCallback(async(enabled:boolean)=>{
    const roomApi=room as any;
    if(typeof roomApi.setE2EEEnabled!=='function')throw new Error('This LiveKit build cannot change media encryption safely for recording.');
    await roomApi.setE2EEEnabled(enabled);
    e2eeDisabledForRecording.current=!enabled;
  },[room]);

  const refreshRecording=useCallback(async()=>{
    if(recordingPollInProgress.current)return;
    recordingPollInProgress.current=true;
    try{
      const data=await invokeRecording('status');
      const next=data?.recording||null;
      if(!next){setCallRecording(null);return;}
      recordingRef.current=next;
      setRecording(next);
      if(next.status==='awaiting_consent'&&data.own_decision==='pending')setConsentPrompt(next);
      else if(next.status!=='awaiting_consent')setConsentPrompt(null);

      if(next.status==='switching_to_recording'&&data.own_decision==='accepted'&&readyRecordingId.current!==next.id){
        readyRecordingId.current=next.id;
        try{
          await setRecordingEncryption(false);
          const readyData=await invokeRecording('ready',{recording_id:next.id});
          setCallRecording(readyData);
        }catch(error:any){
          readyRecordingId.current='';
          try{await setRecordingEncryption(true);}catch{}
          Alert.alert('Recording could not start',error?.message||'Encryption was not changed. The call remains private.');
          try{await invokeRecording('stop',{recording_id:next.id});}catch{}
        }
      }
      if(['complete','declined','cancelled','failed'].includes(next.status)){
        if(e2eeDisabledForRecording.current){
          try{await setRecordingEncryption(true);}
          catch(error:any){console.warn('Could not restore call encryption:',error?.message||error);}
        }
        setConsentPrompt(null);
        if(next.status==='complete')await saveRecordingToPhone(next);
      }
    }catch(error:any){console.warn('Guftin call recording status:',error?.message||error);}
    finally{recordingPollInProgress.current=false;}
  },[invokeRecording,setRecordingEncryption,saveRecordingToPhone]);

  const stopAndSaveRecording=useCallback(async()=>{
    const current=recordingRef.current;
    if(!current)return;
    // Start server finalization immediately, but never make call teardown wait
    // for LiveKit Egress or a large recording download.
    const finalize=async()=>{
      try{
        if(['awaiting_consent','switching_to_recording','starting','recording'].includes(current.status)){
          const stopped=await invokeRecording('stop',{recording_id:current.id});
          const latest=stopped?.recording||null;
          if(latest)recordingRef.current=latest;
          setCallRecording(stopped);
        }
        if(e2eeDisabledForRecording.current){
          try{await setRecordingEncryption(true);}
          catch(error:any){console.warn('Could not restore E2EE before call exit:',error?.message||error);}
        }
        for(let attempt=0;attempt<120;attempt++){
          const data=await invokeRecording('status',{recording_id:current.id});
          const latest=data?.recording;
          if(latest){
            recordingRef.current=latest;
            if(latest.status==='complete'){await saveRecordingToPhone(latest);break;}
            if(['failed','cancelled','declined'].includes(latest.status))break;
          }
          await new Promise<void>(resolve=>setTimeout(resolve,1000));
        }
      }catch(error:any){
        console.warn('Guftin recording finalization will continue from call history:',error?.message||error);
      }
    };
    void finalize();
  },[invokeRecording,setRecordingEncryption,saveRecordingToPhone]);

  useEffect(()=>{
    const controller={callId,stopAndSave:stopAndSaveRecording};
    activeGuftinCallRecordingController=controller;
    return ()=>{if(activeGuftinCallRecordingController===controller)activeGuftinCallRecordingController=null;};
  },[callId,stopAndSaveRecording]);

  useEffect(()=>{
    void refreshRecording();
    const timer=setInterval(()=>void refreshRecording(),1800);
    return ()=>clearInterval(timer);
  },[refreshRecording]);

  const requestRecording=()=>{
    Alert.alert('Request call recording?',
      'Everyone in this call must agree. If all participants accept, end-to-end encryption will be temporarily turned off while LiveKit processes the recording. A red recording notice remains visible, and any participant can stop recording.',
      [{text:'Cancel',style:'cancel'},{text:'Request consent',onPress:()=>void (async()=>{
        setRecordingBusy(true);
        try{const data=await invokeRecording('request');setCallRecording(data);await refreshRecording();}
        catch(error:any){Alert.alert('Recording request failed',error?.message||'Please try again.');}
        finally{setRecordingBusy(false);}
      })()}]);
  };
  const answerRecordingConsent=async(decision:'accepted'|'declined')=>{
    if(!consentPrompt||recordingBusy)return;
    setRecordingBusy(true);
    try{
      const data=await invokeRecording('consent',{recording_id:consentPrompt.id,decision});
      setCallRecording(data);setConsentPrompt(null);
      if(decision==='declined')Alert.alert('Recording declined','No call recording will be created. End-to-end encryption remains on.');
    }catch(error:any){Alert.alert('Could not send your decision',error?.message||'Please try again.');}
    finally{setRecordingBusy(false);}
  };
  const openCallMenu=()=>{
    const state=recordingRef.current?.status;
    const activeRecording=!!state&&['awaiting_consent','switching_to_recording','starting','recording','stopping'].includes(state);
    Alert.alert('Call options','Recording always requires consent from every participant.',[
      ...(!activeRecording?[{text:'Start call recording',onPress:requestRecording}]:[]),
      ...(activeRecording?[{text:state==='recording'?'Stop recording':'Cancel recording request',style:'destructive' as const,onPress:()=>void (async()=>{
        setRecordingBusy(true);
        try{await stopAndSaveRecording();await refreshRecording();}
        catch(error:any){Alert.alert('Could not stop recording',error?.message||'Please try again.');}
        finally{setRecordingBusy(false);}
      })()}]:[]),
      {text:'Close',style:'cancel'}
    ]);
  };

  const handleHangUp=async()=>{
    if(roomHangUpInProgress.current)return;
    roomHangUpInProgress.current=true;
    await onHangUp?.();
  };
  const toggleMicrophone=async()=>{
    if(controlBusy)return;setControlBusy(true);
    try{await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);}
    catch(error:any){Alert.alert('Microphone control failed',error?.message||'Check microphone permission.');}
    finally{setControlBusy(false);}
  };
  const toggleCamera=async()=>{
    if(controlBusy)return;setControlBusy(true);
    try{await localParticipant.setCameraEnabled(!isCameraEnabled);}
    catch(error:any){Alert.alert('Camera control failed',error?.message||'Check camera permission.');}
    finally{setControlBusy(false);}
  };
  const toggleSpeaker=async()=>{
    if(controlBusy)return;setControlBusy(true);
    try{
      const outputs=await AudioSession.getAudioOutputs();
      const target=speakerOn?(outputs.includes('earpiece')?'earpiece':outputs.includes('default')?'default':null)
        :(outputs.includes('speaker')?'speaker':outputs.includes('force_speaker')?'force_speaker':null);
      if(!target){Alert.alert('Audio output unavailable','No compatible speaker or earpiece route was reported.');return;}
      await AudioSession.selectAudioOutput(target);setSpeakerOn(!speakerOn);
    }catch(error:any){Alert.alert('Speaker control failed',error?.message||'Could not change audio output.');}
    finally{setControlBusy(false);}
  };
  const flipCamera=async()=>{
    if(!isCameraEnabled){Alert.alert('Camera is off','Turn on the camera before switching lenses.');return;}
    try{
      const publication=localParticipant.getTrackPublication(Track.Source.Camera);
      const cameraTrack:any=publication?.track;
      const mediaTrack:any=cameraTrack?.mediaStreamTrack;
      if(typeof mediaTrack?._switchCamera==='function')await mediaTrack._switchCamera();
      else if(typeof cameraTrack?.switchCamera==='function')await cameraTrack.switchCamera();
      else Alert.alert('Camera switch unavailable','This device does not expose a camera-switch method.');
    }catch(error:any){Alert.alert('Could not switch camera',error?.message||'Please try again.');}
  };

  const recordingActive=!!recording&&['starting','recording','stopping','switching_to_recording'].includes(recording.status);
  const recordingLabel=recording?.status==='recording'?'RECORDING · ENCRYPTION TEMPORARILY OFF'
    :recording?.status==='awaiting_consent'?'WAITING FOR EVERYONE TO AGREE'
    :recording?.status==='switching_to_recording'?'PREPARING CONSENTED RECORDING':'SAVING RECORDING…';
  const videoTileHeight=Math.max(112,Math.min(220,Math.floor((windowHeight-insets.top-insets.bottom-330-(recordingActive?46:0))/Math.max(1,Math.ceil(tracks.length/2)))));

  return <View style={{flex:1,backgroundColor:'#050a2b'}}>
    <SafeAreaView edges={['top','left','right']} style={{flex:1,backgroundColor:'#080d39'}}>
      <StatusBar barStyle="light-content" backgroundColor="#080d39"/>
      <View style={{height:68,paddingHorizontal:18,flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderBottomWidth:1,borderColor:'#273b91'}}>
        <View style={{flex:1}}>
          <Text style={{fontSize:19,fontWeight:'900',color:'#fff',letterSpacing:-0.3}}>
            {callType==='video'?(callScope==='group'?'Group video call':'Video call'):(callScope==='group'?'Group voice call':'Voice call')}
          </Text>
          <Text style={{fontSize:11,color:'#a8c9ff',marginTop:3}}>{participants.length} participant{participants.length===1?'':'s'} connected</Text>
        </View>
        <Btn onPress={openCallMenu} style={{width:46,height:46,borderRadius:15,backgroundColor:'#171c66',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#436dff'}}>
          <Text style={{fontSize:26,fontWeight:'900',color:'#fff'}}>⋮</Text>
        </Btn>
      </View>
      {recordingActive?<View style={{marginHorizontal:14,marginTop:10,paddingHorizontal:12,paddingVertical:9,borderRadius:12,backgroundColor:'#7a242b',borderWidth:1,borderColor:'#ec6a72',flexDirection:'row',alignItems:'center',gap:8}}>
        <View style={{width:8,height:8,borderRadius:4,backgroundColor:'#fff'}}/>
        <Text style={{fontSize:10,fontWeight:'900',color:'#fff',letterSpacing:0.5,flex:1}}>{recordingLabel}</Text>
      </View>:null}
      <View style={{flex:1,minHeight:0,paddingHorizontal:12,paddingTop:10}}>
        {callType==='video'?<FlatList
          data={tracks} keyExtractor={(item:any)=>item.publication?.trackSid||item.participant.identity}
          numColumns={2} columnWrapperStyle={{gap:9}} style={{flex:1}}
          contentContainerStyle={{gap:9,paddingBottom:12,flexGrow:1}}
          renderItem={({item}:any)=>isTrackReference(item)
            ?<View style={{flex:1,height:videoTileHeight,borderRadius:16,overflow:'hidden',backgroundColor:'#101642',borderWidth:1,borderColor:'#436dff'}}>
              <VideoTrack trackRef={item} style={{width:'100%',height:'100%'}}/>
              <View style={{position:'absolute',left:8,bottom:8,paddingHorizontal:8,paddingVertical:4,backgroundColor:'#070a2dcc',borderRadius:8}}>
                <Text style={{fontSize:10,color:'#fff',fontWeight:'800'}} numberOfLines={1}>{item.participant?.name||item.participant?.identity||'Participant'}</Text>
              </View>
            </View>
            :<View style={{width:'48%',height:videoTileHeight,alignItems:'center',justifyContent:'center',backgroundColor:'#101642',borderRadius:16,borderWidth:1,borderColor:'#436dff'}}><Text style={{color:'#fff'}}>Camera is off</Text></View>}
          ListEmptyComponent={<View style={{flex:1,minHeight:160,alignItems:'center',justifyContent:'center',padding:26}}>
            <Text style={{fontSize:40,color:'#d7e9ff'}}>▣</Text>
            <Text style={{fontSize:13,fontWeight:'800',color:'#fff',marginTop:12}}>Waiting for video participants…</Text>
          </View>}
        />:<View style={{flex:1,alignItems:'center',justifyContent:'center',padding:24}}>
          <View style={{width:184,height:184,borderRadius:92,backgroundColor:'#100d50',borderWidth:3,borderColor:'#19bfff',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:72,color:'#f7f3ff'}}>☎</Text></View>
          <Text style={{color:'#f4f5ff',marginTop:18,fontSize:20,fontWeight:'900'}}>Secure voice connection</Text>
          <Text style={{color:'#a9baff',marginTop:7,fontSize:12,textAlign:'center',lineHeight:18}}>Your microphone, speaker and recording controls stay available below.</Text>
        </View>}
      </View>
    </SafeAreaView>
    <SafeAreaView edges={['bottom']} style={{backgroundColor:'#080d36',borderTopWidth:1,borderColor:'#343b9b',paddingHorizontal:12,paddingTop:10,paddingBottom:10}}>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,justifyContent:'space-between'}}>
        <CallControlButton label={isMicrophoneEnabled?'🎙  Mic on':'🎙  Mic muted'} active={!isMicrophoneEnabled} disabled={controlBusy} onPress={()=>void toggleMicrophone()}/>
        <CallControlButton label={speakerOn?'🔊  Speaker on':'🔊  Speaker'} active={speakerOn} disabled={controlBusy} onPress={()=>void toggleSpeaker()}/>
        {callType==='video'?<>
          <CallControlButton label={isCameraEnabled?'▣  Camera on':'▣  Camera off'} active={!isCameraEnabled} disabled={controlBusy} onPress={()=>void toggleCamera()}/>
          <CallControlButton label="↻  Flip camera" disabled={controlBusy||!isCameraEnabled} onPress={()=>void flipCamera()}/>
        </>:null}
        <CallControlButton label={recordingBusy?'Recording…':'⋮  Call options'} active={recordingActive} disabled={recordingBusy} onPress={openCallMenu}/>
      </View>
      <Btn onPress={()=>void handleHangUp()} style={{marginTop:9,minHeight:64,borderRadius:34,backgroundColor:'#ed075b',borderWidth:1,borderColor:'#ff68b4',alignItems:'center',justifyContent:'center',elevation:5}}>
        <Text style={{fontSize:18,color:'#fff',fontWeight:'900',letterSpacing:0.4}}>End call</Text>
      </Btn>
    </SafeAreaView>
    <DismissibleModal visible={!!consentPrompt} transparent animationType="fade" onRequestClose={()=>{}}>
      <View style={{flex:1,backgroundColor:'#000b',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:'#f6fbf8',borderRadius:24,padding:22,borderWidth:1,borderColor:'#82cfb3'}}>
          <Text style={{fontSize:22,fontWeight:'900',color:'#143c31'}}>Call recording request</Text>
          <Text style={{fontSize:13,color:'#36584d',lineHeight:20,marginTop:12}}>
            Another participant wants to record this {callType==='video'?'video':'voice'} call. If you accept, end-to-end encryption will be temporarily turned off for everyone while LiveKit processes the recording. The recording will be saved on each participant's phone.
          </Text>
          <Text style={{fontSize:12,color:'#9a3138',fontWeight:'900',marginTop:12}}>Recording cannot start unless every participant accepts.</Text>
          <View style={{flexDirection:'row',gap:10,marginTop:22}}>
            <Btn disabled={recordingBusy} onPress={()=>void answerRecordingConsent('declined')} style={{flex:1,paddingVertical:14,borderRadius:13,backgroundColor:'#fbe7e8',alignItems:'center'}}><Text style={{color:'#a42f39',fontWeight:'900'}}>Decline</Text></Btn>
            <Btn disabled={recordingBusy} onPress={()=>void answerRecordingConsent('accepted')} style={{flex:1,paddingVertical:14,borderRadius:13,backgroundColor:'#16845f',alignItems:'center'}}>
              {recordingBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Accept</Text>}
            </Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>
  </View>;
}

function CallLobbyScreen({call,mode,onAccept,onDecline,onCancel,busy}:any) {
  const incoming=mode==='incoming';
  const callType=call?.call_type||call?.callType||'voice';
  const insets=useSafeAreaInsets();
  const ringPulse=useRef(new Animated.Value(0)).current;
  useEffect(()=>{
    const animation=Animated.loop(Animated.sequence([
      Animated.timing(ringPulse,{toValue:1,duration:1450,useNativeDriver:true}),
      Animated.timing(ringPulse,{toValue:0,duration:0,useNativeDriver:true})
    ]));
    animation.start();return ()=>animation.stop();
  },[ringPulse]);
  const pulseScale=ringPulse.interpolate({inputRange:[0,1],outputRange:[1,1.48]});
  const pulseOpacity=ringPulse.interpolate({inputRange:[0,1],outputRange:[0.48,0]});
  const isVideo=callType==='video';
  const isGroup=(call?.call_scope||call?.callScope)==='group';
  const displayName=incoming?(call?.caller_name||'Guftin contact'):(call?.contact_name||call?.caller_name||'Guftin contact');
  const statusLabel=busy?'Preparing secure connection…':incoming?(isVideo?'Incoming video call':'Incoming voice call'):(isVideo?'Calling by video…':'Calling…');
  return <SafeAreaView edges={['top','left','right','bottom']} style={{flex:1,backgroundColor:'#05082b'}}>
    <StatusBar barStyle="light-content" backgroundColor="#05082b"/>
    <View style={{flex:1,paddingHorizontal:22,paddingTop:16,paddingBottom:Math.max(insets.bottom,18)+8}}>
      <View style={{alignItems:'center'}}>
        <Text style={{fontSize:18,fontWeight:'900',letterSpacing:4,color:'#f6f4ff'}}>GUFTIN</Text>
        <View style={{marginTop:8,paddingHorizontal:13,paddingVertical:6,borderRadius:20,backgroundColor:'#17105c',borderWidth:1,borderColor:'#315bce'}}>
          <Text style={{fontSize:9,fontWeight:'900',letterSpacing:2,color:'#83dcff'}}>PRIVATE {isVideo?'VIDEO':'VOICE'} CALL</Text>
        </View>
      </View>
      <View style={{alignItems:'center',justifyContent:'center',flex:1,paddingVertical:12}}>
        <View style={{width:220,height:220,alignItems:'center',justifyContent:'center'}}>
          <Animated.View style={{position:'absolute',width:164,height:164,borderRadius:82,borderWidth:2,borderColor:'#10cfff',opacity:pulseOpacity,transform:[{scale:pulseScale}]}}/>
          <View style={{width:164,height:164,borderRadius:82,borderWidth:3,backgroundColor:'#0b1047',borderColor:'#6b38ff',alignItems:'center',justifyContent:'center',shadowColor:'#a32cff',shadowOpacity:0.28,shadowRadius:25,elevation:14,overflow:'hidden'}}>
            {call?.contact_avatar_url||call?.avatar_url?<Image source={{uri:call.contact_avatar_url||call.avatar_url}} style={{width:154,height:154,borderRadius:77}}/>
              :<View style={{width:138,height:138,borderRadius:69,borderWidth:2,borderColor:'#287dff',backgroundColor:'#17105c',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:49,fontWeight:'900',color:'#f5fff9'}}>{initials(displayName)}</Text></View>}
          </View>
        </View>
        <Text numberOfLines={2} style={{fontSize:30,fontWeight:'900',color:'#fff',textAlign:'center',marginTop:18,letterSpacing:-0.6}}>{displayName}</Text>
        <Text style={{fontSize:13,color:'#b6c8ff',marginTop:8,fontWeight:'700'}}>{isGroup?'Group conversation':isVideo?'Guftin video call':'Guftin voice call'}</Text>
        <Text style={{fontSize:10,color:'#83bfff',marginTop:7,letterSpacing:1.2,fontWeight:'800'}}>END-TO-END ENCRYPTED</Text>
        <View style={{marginTop:18,paddingHorizontal:17,paddingVertical:10,borderRadius:18,backgroundColor:'#12134e',borderWidth:1,borderColor:'#4c3ab8',flexDirection:'row',alignItems:'center',gap:9}}>
          <View style={{width:7,height:7,borderRadius:4,backgroundColor:busy?'#e8c46a':'#52dda2'}}/>
          <Text style={{fontSize:12,color:'#e4e8ff',fontWeight:'800'}}>{statusLabel}</Text>
        </View>
        <Text style={{fontSize:11,color:'#9aa8dc',marginTop:13,textAlign:'center',lineHeight:17}}>{incoming?'Answer to connect, or decline this call.':'Waiting for the other person to answer.'}</Text>
      </View>
      {incoming?<View style={{flexDirection:'row',justifyContent:'space-around',alignItems:'center',paddingTop:10}}>
        <View style={{alignItems:'center',gap:9}}>
          <Btn disabled={busy} onPress={onDecline} style={{width:84,height:84,borderRadius:42,backgroundColor:'#e90055',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#ff64b6',opacity:busy?0.5:1}}><Text style={{fontSize:34,color:'#fff',fontWeight:'500'}}>×</Text></Btn>
          <Text style={{fontSize:12,color:'#ffd7ee',fontWeight:'800'}}>Decline</Text>
        </View>
        <View style={{alignItems:'center',gap:9}}>
          <Btn disabled={busy} onPress={onAccept} style={{width:78,height:78,borderRadius:39,backgroundColor:'#1522ad',alignItems:'center',justifyContent:'center',borderWidth:2,borderColor:'#36d5ff',elevation:10,opacity:busy?0.5:1}}><Text style={{fontSize:31,color:'#fff'}}>{isVideo?'▣':'☎'}</Text></Btn>
          <Text style={{fontSize:12,color:'#cdefff',fontWeight:'900'}}>Answer</Text>
        </View>
      </View>:<View style={{alignItems:'center',paddingTop:10}}>
        <Btn onPress={onCancel} style={{width:78,height:78,borderRadius:39,backgroundColor:'#e90055',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#ff64b6',elevation:7}}><Text style={{fontSize:34,color:'#fff',fontWeight:'500'}}>×</Text></Btn>
        <Text style={{fontSize:12,color:'#ffd7ee',fontWeight:'800',marginTop:9}}>Cancel call</Text>
      </View>}
    </View>
  </SafeAreaView>;
}

function SecureLiveKitRoom({liveCall,onDisconnected,onHangUp,onConnected,sessionUserId}:any) {
  // One group-call key is wrapped separately to every registered participant device.
  const {e2eeManager}=useRNE2EEManager({sharedKey:liveCall.e2eeKey});
  const [audioReady,setAudioReady]=useState(false);

  useEffect(()=>{
    let mounted=true;
    void startGuftinCallAudioSession().then(()=>{
      if(mounted)setAudioReady(true);
      else void stopGuftinCallAudioSession();
    }).catch((error:any)=>{
      console.warn('Guftin call audio session could not start:',error?.message||error);
      if(mounted){
        Alert.alert('Call audio unavailable','Guftin could not initialize the phone audio session. The call will be closed safely.');
        void stopGuftinCallAudioSession().finally(()=>onHangUp?.());
      }
    });
    return ()=>{
      mounted=false;
      void stopGuftinCallAudioSession();
    };
  },[]);

  if(!audioReady){
    return <View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:'#071c1b',padding:24}}>
      <GuftinLoader color="#65d6b2" size="large"/>
      <Text style={{color:'#fff',fontWeight:'700',marginTop:14}}>Preparing secure call audio…</Text>
    </View>;
  }

  return <LiveKitRoom
    serverUrl={liveCall.serverUrl}
    token={liveCall.token}
    connect={true}
    audio={true}
    video={liveCall.callType==='video'}
    options={{e2ee:{e2eeManager}}}
    onConnected={onConnected}
    onDisconnected={async()=>{
      const roomController=activeGuftinCallRoom;
      if(roomController && roomController.callId===liveCall.id){roomController.disconnected=true;}
      await stopGuftinCallAudioSession();
      await onDisconnected?.();
    }}
    onEncryptionError={(error:any)=>Alert.alert('Call encryption error',error?.message||'Media encryption could not be started.')}
  >
    <CallRoomScreen callId={liveCall.id} callType={liveCall.callType} callScope={liveCall.callScope} sessionUserId={sessionUserId} onHangUp={onHangUp}/>
  </LiveKitRoom>;
}
function AudioBubble({uri}:{uri:string}) {
  const [playing,setPlaying]=useState(false);
  const sound=useRef<Audio.Sound|null>(null);
  useEffect(()=>()=>{if(sound.current)void sound.current.unloadAsync();},[]);
  const toggle=async()=>{
    try{
      if(!sound.current){const created=await Audio.Sound.createAsync({uri},{shouldPlay:true});sound.current=created.sound;setPlaying(true);created.sound.setOnPlaybackStatusUpdate((status:any)=>{if(status.didJustFinish)setPlaying(false);});}
      else {const status=await sound.current.getStatusAsync();if(status.isLoaded&&status.isPlaying){await sound.current.pauseAsync();setPlaying(false);}else{await sound.current.playAsync();setPlaying(true);}}
    }catch(e:any){Alert.alert('Audio playback failed',e?.message||'Could not play this voice message.');}
  };
  return <Btn onPress={()=>void toggle()} style={{flexDirection:'row',alignItems:'center',gap:10,minWidth:175,paddingVertical:5}}><Text style={{fontSize:20,color:C.green}}>{playing?'Ⅱ':'▶'}</Text><Text style={{color:C.ink,fontWeight:'800'}}>Voice message</Text></Btn>;
}
function VideoBubble({uri}:{uri:string}) {
  const player=useVideoPlayer(uri);
  return <VideoView player={player} style={{width:260,height:210,borderRadius:12}} nativeControls allowsFullscreen contentFit="contain"/>;
}

function VerifiedBadge({label='Verified account'}:{label?:string}) {
  return <Text accessibilityRole="image" accessibilityLabel={label} style={{color:'#2387e8',fontWeight:'900',fontSize:14,marginLeft:3}}>✓</Text>;
}

function OfficialTickBadge({label='Guftin Official verified account'}:{label?:string}) {
  return <View accessible accessibilityRole="image" accessibilityLabel={label} style={{flexDirection:'row',alignItems:'center',gap:3,marginLeft:3}}>
    <View style={{width:24,height:24,borderRadius:12,backgroundColor:'#16a45c',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#e4fff0',elevation:2,overflow:'visible'}}>
      <View pointerEvents="none" style={{position:'absolute',left:-2,top:-2,width:28,height:28,alignItems:'center',justifyContent:'center'}}>
        <Text style={{fontSize:27,lineHeight:28,includeFontPadding:false,textAlign:'center',textAlignVertical:'center',color:'#fff',fontWeight:'900',textShadowColor:'#087b43',textShadowRadius:1}}>✹</Text>
      </View>
      <View pointerEvents="none" style={{position:'absolute',left:1,top:1,width:22,height:22,alignItems:'center',justifyContent:'center'}}>
        <Text style={{position:'absolute',left:0,top:0,width:22,height:22,fontSize:15,lineHeight:22,includeFontPadding:false,textAlign:'center',textAlignVertical:'center',color:'#2387e8',fontWeight:'900',textShadowColor:'#fff',textShadowRadius:2}}>✓</Text>
      </View>
    </View>
    <Text style={{fontSize:8,lineHeight:11,color:'#2387e8',fontWeight:'900',letterSpacing:.55}}>OFFICIAL</Text>
  </View>;
}

function HoloVoiceControls({onLeave,onConnected}:any){
  const participants=useParticipants();
  const {localParticipant,isMicrophoneEnabled}=useLocalParticipant();
  const room=useRoomContext();
  const [busy,setBusy]=useState(false);
  const [connected,setConnected]=useState(false);
  useEffect(()=>{
    let active=true;
    void startGuftinCallAudioSession().then(()=>{if(active)setConnected(true);}).catch((error:any)=>Alert.alert('Audio unavailable',error?.message||'Could not start the microphone audio session.'));
    return ()=>{active=false;void stopGuftinCallAudioSession();};
  },[]);
  const toggleMic=async()=>{
    if(busy)return;setBusy(true);
    try{await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);}
    catch(error:any){Alert.alert('Microphone unavailable',error?.message||'Check microphone permission.');}
    finally{setBusy(false);}
  };
  const leave=async()=>{try{await room.disconnect();}finally{await stopGuftinCallAudioSession();onLeave?.();}};
  return <View style={{flex:1,backgroundColor:'#090d24',padding:24,justifyContent:'center',alignItems:'center'}}>
    <Text style={{fontSize:22,fontWeight:'900',color:'#fff'}}>HoloSpace Voice Hangout</Text>
    <Text style={{fontSize:12,color:'#aab5d8',marginTop:7}}>{connected?'Connected audio room':'Connecting audio…'} · {participants.length} participant(s)</Text>
    <View style={{width:'100%',backgroundColor:'#151b3a',borderRadius:18,padding:16,marginTop:24}}>
      {participants.map((p:any)=><Text key={p.identity} style={{color:'#fff',paddingVertical:7}}>● {p.name||p.identity}{p.isLocal?' (You)':''}</Text>)}
    </View>
    <View style={{flexDirection:'row',gap:12,marginTop:25}}>
      <Btn disabled={busy||!connected} onPress={()=>void toggleMic()} style={{padding:15,borderRadius:14,backgroundColor:isMicrophoneEnabled?'#2b9a75':'#8b344b'}}><Text style={{color:'#fff',fontWeight:'900'}}>{isMicrophoneEnabled?'Mute microphone':'Unmute microphone'}</Text></Btn>
      <Btn onPress={()=>void leave()} style={{padding:15,borderRadius:14,backgroundColor:'#bd4055'}}><Text style={{color:'#fff',fontWeight:'900'}}>Leave</Text></Btn>
    </View>
  </View>;
}

function GuftinApp() {
  const insets=useSafeAreaInsets();
  const [tab,setTab]=useState('Chats');
  const authUserIdRef=useRef<string|null>(null);
  const activeTabRef=useRef(tab);
  activeTabRef.current=tab;
  const [session,setSession]=useState<any>(null);
  const [authRestoring,setAuthRestoring]=useState(true);
  const [profile,setProfile]=useState<any>(null);
  const [profileReady,setProfileReady]=useState(false);
  const [chats,setChats]=useState<Chat[]>([]);
  const [active,setActive]=useState<Chat|null>(null);
  const [liveverseOpen,setLiveverseOpen]=useState(false);
  const [callMenuOpen,setCallMenuOpen]=useState(false);
  const holoClient=useMemo(()=>createHoloSpaceClient(supabase),[]);
  const [holoView,setHoloView]=useState<'home'|'mine'|'invited'|'recent'|'create'|'room'>('home');
  const [holoRooms,setHoloRooms]=useState<any[]>([]);
  const [holoInvites,setHoloInvites]=useState<any[]>([]);
  const [holoSelected,setHoloSelected]=useState<any>(null);
  const [holoVoiceSession,setHoloVoiceSession]=useState<any>(null);
  const [holoSourceChat,setHoloSourceChat]=useState<any>(null);
  const [holoMemories,setHoloMemories]=useState<any[]>([]);
  const [holoGallery,setHoloGallery]=useState<any[]>([]);
  const [holoEvents,setHoloEvents]=useState<any[]>([]);
  const [holoMembers,setHoloMembers]=useState<any[]>([]);
  const [holoMemberProfiles,setHoloMemberProfiles]=useState<Record<string,any>>({});
  const [holoOnlineMembers,setHoloOnlineMembers]=useState<any[]>([]);
  const [holoLoading,setHoloLoading]=useState(false);
  const [holoSaving,setHoloSaving]=useState(false);
  const [holoName,setHoloName]=useState('');
  const [holoDescription,setHoloDescription]=useState('');
  const [holoPrivacy,setHoloPrivacy]=useState<'private'|'public'>('private');
  const [holoMemoryDraft,setHoloMemoryDraft]=useState('');
  const [holoMemoryEditingId,setHoloMemoryEditingId]=useState<string|null>(null);
  const [holoMemoryEditingBody,setHoloMemoryEditingBody]=useState('');
  const [holoEventEditingId,setHoloEventEditingId]=useState<string|null>(null);
  const [holoRoomNameDraft,setHoloRoomNameDraft]=useState('');
  const [holoRoomDescriptionDraft,setHoloRoomDescriptionDraft]=useState('');
  const [holoRoomPrivacyDraft,setHoloRoomPrivacyDraft]=useState<'private'|'public'>('private');
  const [holoEventTitle,setHoloEventTitle]=useState('');
  const [holoEventDate,setHoloEventDate]=useState('');
  const [pendingNotificationConversation,setPendingNotificationConversation]=useState<string|null>(null);
  const [messages,setMessages]=useState<Record<string,Message[]>>({});
  const [selectedMessage,setSelectedMessage]=useState<Message|null>(null);
  const [messageReactions,setMessageReactions]=useState<Record<string,any[]>>({});
  const [peerLastReadAt,setPeerLastReadAt]=useState<string|null>(null);
  const activeConversationIdRef=useRef<string|null>(null);
  const activeConversationKindRef=useRef<string|null>(null);
  const chatMessagesListRef=useRef<FlatList<Message>|null>(null);
  const scrollChatToLatest=useCallback(()=>{
    requestAnimationFrame(()=>requestAnimationFrame(()=>chatMessagesListRef.current?.scrollToEnd({animated:false})));
  },[]);
  const loadMessagesRef=useRef<((id:string)=>Promise<void>)|null>(null);
  const flushPendingMessagesRef=useRef<((force?:boolean)=>Promise<void>)|null>(null);
  const flushPendingMediaRef=useRef<((force?:boolean)=>Promise<void>)|null>(null);
  const flushingPendingMessages=useRef(false);
  const flushingPendingMedia=useRef(false);
  const flushPendingMessagesAgain=useRef(false);
  const conversationE2eeRosterCache=useRef(new Map<string,{expiresAt:number;memberIds:string[];devices:any[]}>());
  const conversationE2eeRosterRequests=useRef(new Map<string,Promise<{memberIds:string[];devices:any[]}>>());
  const onlineRef=useRef(false);
  const [isOnline,setIsOnline]=useState(true);
  useEffect(()=>{
    void registerIncomingCallBackgroundTask();
  },[]);
  useEffect(()=>{
    activeConversationIdRef.current=active?.id||null;
    activeConversationKindRef.current=active?.kind||null;
  },[active?.id,active?.kind]);
  const [draft,setDraft]=useState('');
  const [chatKeyboardVisible,setChatKeyboardVisible]=useState(false);
  const chatInitialScrollPendingRef=useRef<string|null>(null);
  const [aiDraft,setAiDraft]=useState('');
  const [aiChatId,setAiChatId]=useState<string|null>(null);
  const [aiMessages,setAiMessages]=useState<Array<{role:string;content:string}>>([]);
  const [aiChats,setAiChats]=useState<any[]>([]);
  const [aiBusy,setAiBusy]=useState(false);
  const [aiHistoryOpen,setAiHistoryOpen]=useState(false);
  const [aiChatRowDismissed,setAiChatRowDismissed]=useState(false);
  const [aiMode,setAiMode]=useState<'chat'|'write'|'translate'|'summarize'|'reply'>('chat');
  const [aiVoiceEnabled,setAiVoiceEnabled]=useState(true);
  const [aiListening,setAiListening]=useState(false);
  const [aiRuntimeStatus,setAiRuntimeStatus]=useState<'idle'|'downloading'|'loading'|'ready'|'error'>('idle');
  const [aiDownloadProgress,setAiDownloadProgress]=useState(0);
  const [aiKeyboardVisible,setAiKeyboardVisible]=useState(false);
  const aiMessagesScrollRef=useRef<ScrollView|null>(null);
  const aiSpeechListenersRef=useRef<any[]>([]);
  useEffect(()=>{
    const showEvent=Platform.OS==='ios'?'keyboardWillShow':'keyboardDidShow';
    const hideEvent=Platform.OS==='ios'?'keyboardWillHide':'keyboardDidHide';
    const showSub=Keyboard.addListener(showEvent,(event:any)=>{
      if(tab==='AI'){
        setAiKeyboardVisible(true);
        Keyboard.scheduleLayoutAnimation(event);
      }
    });
    const hideSub=Keyboard.addListener(hideEvent,(event:any)=>{
      setAiKeyboardVisible(false);
      Keyboard.scheduleLayoutAnimation(event);
    });
    return ()=>{showSub.remove();hideSub.remove();};
  },[tab]);
  const [search,setSearch]=useState('');
  const [searching,setSearching]=useState(false);
  const [loading,setLoading]=useState(true);
  const [refreshing,setRefreshing]=useState(false);
  const [sending,setSending]=useState(false);
  const [mediaPreparing,setMediaPreparing]=useState(false);
  const [mediaTransferStatus,setMediaTransferStatus]=useState<Record<string,string>>({});
  const [statuses,setStatuses]=useState<any[]>([]);
  const [selectedStatus,setSelectedStatus]=useState<any|null>(null);
  const [statusOpening,setStatusOpening]=useState(false);
  const [statusComposer,setStatusComposer]=useState(false);
  const [statusText,setStatusText]=useState('');
  const [statusAsset,setStatusAsset]=useState<any>(null);
  const [profileAvatarUrl,setProfileAvatarUrl]=useState('');
  const [profileAvatarPath,setProfileAvatarPath]=useState('');
  const [profileUploading,setProfileUploading]=useState(false);
  const [recording,setRecording]=useState<Audio.Recording|null>(null);
  const [recordingBusy,setRecordingBusy]=useState(false);
  const [voiceComposerMode,setVoiceComposerMode]=useState<'idle'|'recording'|'locked'|'ready'|'cancelling'>('idle');
  const [voicePendingUri,setVoicePendingUri]=useState<string|null>(null);
  const [voiceElapsedMs,setVoiceElapsedMs]=useState(0);
  const [voiceDragOffset,setVoiceDragOffset]=useState({x:0,y:0});
  const voiceRecorderRef=useRef<Audio.Recording|null>(null);
  const voiceComposerModeRef=useRef<'idle'|'recording'|'locked'|'ready'|'cancelling'>('idle');
  const voiceStartedAtRef=useRef(0);
  const voiceComposerActionsRef=useRef({start:async()=>{},send:async()=>{},cancel:async()=>{}});
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [officialUsersOpen,setOfficialUsersOpen]=useState(false);
  const [officialMetrics,setOfficialMetrics]=useState<any>(null);
  const [officialMetricsLoading,setOfficialMetricsLoading]=useState(false);
  const [officialMetricsError,setOfficialMetricsError]=useState('');
  const [canManageOfficialBadges,setCanManageOfficialBadges]=useState(false);
  const [officialOwnerId,setOfficialOwnerId]=useState<string|null>(null);
  const [officialBadgeTarget,setOfficialBadgeTarget]=useState<Chat|null>(null);
  const [officialBadgeMode,setOfficialBadgeMode]=useState<'grant'|'revoke'>('grant');
  const [officialBadgeChallengeId,setOfficialBadgeChallengeId]=useState<string|null>(null);
  const [officialBadgeCode,setOfficialBadgeCode]=useState('');
  const [officialBadgePassword,setOfficialBadgePassword]=useState('');
  const [officialBadgeModalOpen,setOfficialBadgeModalOpen]=useState(false);
  const [officialBadgeIsSelfVerification,setOfficialBadgeIsSelfVerification]=useState(false);
  const [officialBadgeBusy,setOfficialBadgeBusy]=useState(false);
  const [officialBadgeMessage,setOfficialBadgeMessage]=useState('');
  const [officialBadgeError,setOfficialBadgeError]=useState('');
  const [officialBadgeApplicationId,setOfficialBadgeApplicationId]=useState<string|null>(null);
  const [officialBadgeApplications,setOfficialBadgeApplications]=useState<any[]>([]);
  const [officialBadgeApplicationsLoading,setOfficialBadgeApplicationsLoading]=useState(false);
  const [officialBadgeApplicationsOpen,setOfficialBadgeApplicationsOpen]=useState(false);
  const [officialBadgeApplicationDetail,setOfficialBadgeApplicationDetail]=useState<any|null>(null);
  const [officialBadgeApplicationDetailOpen,setOfficialBadgeApplicationDetailOpen]=useState(false);
  const [officialBadgeApplicationBusy,setOfficialBadgeApplicationBusy]=useState(false);
  const [officialBadgeRequestModalOpen,setOfficialBadgeRequestModalOpen]=useState(false);
  const [officialBadgeRequestBusy,setOfficialBadgeRequestBusy]=useState(false);
  const [officialBadgeRequestError,setOfficialBadgeRequestError]=useState('');
  const [officialBadgeRequestCategory,setOfficialBadgeRequestCategory]=useState('YouTuber / Content Creator');
  const [officialBadgeRequestOther,setOfficialBadgeRequestOther]=useState('');
  const [officialBadgeRequestPhone,setOfficialBadgeRequestPhone]=useState('');
  const [officialBadgeRequestReference,setOfficialBadgeRequestReference]=useState('');
  const [profileIsOfficialBadge,setProfileIsOfficialBadge]=useState(false);
  const [myOfficialBadgeApplication,setMyOfficialBadgeApplication]=useState<any|null>(null);
  const [chatOptionsOpen,setChatOptionsOpen]=useState(false);
  const [chatOptionsTarget,setChatOptionsTarget]=useState<Chat|null>(null);
  const [chatOptionsMode,setChatOptionsMode]=useState<'full'|'longPress'|'more'>('full');
  const [chatOptionsAnchor,setChatOptionsAnchor]=useState<{x:number;y:number}|null>(null);
  const [officialMessageAccessOpen,setOfficialMessageAccessOpen]=useState(false);
  const [officialReportsPasswordOpen,setOfficialReportsPasswordOpen]=useState(false);
  const [officialReportsPassword,setOfficialReportsPassword]=useState('');
  const [officialReportsPasswordBusy,setOfficialReportsPasswordBusy]=useState(false);
  const [officialReportsError,setOfficialReportsError]=useState('');
  const [officialReportsOpen,setOfficialReportsOpen]=useState(false);
  const [officialReportsLoading,setOfficialReportsLoading]=useState(false);
  const [officialReports,setOfficialReports]=useState<any[]>([]);
  const [officialReportProfiles,setOfficialReportProfiles]=useState<Record<string,any>>({});
  const [forwardingMessage,setForwardingMessage]=useState<Message|null>(null);
  const [forwardPickerOpen,setForwardPickerOpen]=useState(false);
  const [forwardSearch,setForwardSearch]=useState('');

  useEffect(()=>{
    let live=true;
    setCanManageOfficialBadges(false);
    setOfficialOwnerId(null);
    if(!session?.user?.id)return ()=>{live=false;};
    void (async()=>{
      const [ownerResult,statusResult]=await Promise.all([
        supabase.from('kc_channels').select('owner_id').eq('handle','guftin-official').eq('is_official',true).maybeSingle(),
        supabase.functions.invoke('official-badge-control',{body:{action:'status'}})
      ]);
      if(!live)return;
      const isOwner=!statusResult.error&&statusResult.data?.isOfficialOwner===true;
      setCanManageOfficialBadges(isOwner);
      setOfficialOwnerId(ownerResult.data?.owner_id||(isOwner?session.user.id:null));
    })().catch(()=>{
      if(live){setCanManageOfficialBadges(false);setOfficialOwnerId(null);}
    });
    return ()=>{live=false;};
  },[session?.user?.id]);
  const [chatToolsOpen,setChatToolsOpen]=useState(false);
  const [chatToolsInitialSection,setChatToolsInitialSection]=useState<'Search'|'Library'|'Settings'>('Search');
  const [chatNotificationsMuted,setChatNotificationsMuted]=useState(false);
  const [chatThemeKey,setChatThemeKey]=useState<keyof typeof CHAT_THEME_PRESETS>('classic');
  const [chatThemeOpen,setChatThemeOpen]=useState(false);
  const [disappearingSettingsOpen,setDisappearingSettingsOpen]=useState(false);
  const [disappearingChat,setDisappearingChat]=useState<Chat|null>(null);
  const [disappearingSeconds,setDisappearingSeconds]=useState(0);
  const [disappearingBusy,setDisappearingBusy]=useState(false);

  useEffect(()=>{
    let live=true;
    setChatNotificationsMuted(false);
    if(!active?.id||!session?.user?.id||!isGuftinUuid(active.id))return ()=>{live=false;};
    void upgrade20.getChatPreferences(active.id).then((prefs:any)=>{
      if(live)setChatNotificationsMuted(prefs?.notifications_enabled===false);
    }).catch(()=>{if(live)setChatNotificationsMuted(false);});
    return ()=>{live=false;};
  },[active?.id,session?.user?.id]);

  useEffect(()=>{
    let live=true;
    setChatThemeKey('classic');
    if(!active?.id||!session?.user?.id)return ()=>{live=false;};
    const key='guftin-chat-theme:'+session.user.id+':'+active.id;
    void AsyncStorage.getItem(key).then(value=>{
      if(live&&value&&Object.prototype.hasOwnProperty.call(CHAT_THEME_PRESETS,value))setChatThemeKey(value as keyof typeof CHAT_THEME_PRESETS);
    }).catch(()=>{});
    return ()=>{live=false;};
  },[active?.id,session?.user?.id]);
  const [pendingMessageEffect,setPendingMessageEffect]=useState<'confetti'|'hearts'|'sparkle'|'fireworks'|'reveal'|null>(null);
  const [attachmentTrayOpen,setAttachmentTrayOpen]=useState(false);
  const [advancedCenterOpen,setAdvancedCenterOpen]=useState(false);
  const [advancedCenterLoading,setAdvancedCenterLoading]=useState(false);
  const [advancedCenterRows,setAdvancedCenterRows]=useState<Array<{label:string;count:number;detail:string;ok:boolean}>>([]);
  const [scheduleComposerOpen,setScheduleComposerOpen]=useState(false);
  const [scheduleDraft,setScheduleDraft]=useState('');
  const [scheduleAtInput,setScheduleAtInput]=useState('');
  const [scheduleMode,setScheduleMode]=useState<'at'|'after'>('at');
  const [scheduleDelayAmount,setScheduleDelayAmount]=useState('10');
  const [scheduleDelayUnit,setScheduleDelayUnit]=useState<'minutes'|'hours'|'days'>('minutes');
  const [scheduleBusy,setScheduleBusy]=useState(false);
  const [scheduledMessagesOpen,setScheduledMessagesOpen]=useState(false);
  const [scheduledMessages,setScheduledMessages]=useState<any[]>([]);
  const [scheduledMessagesLoading,setScheduledMessagesLoading]=useState(false);
  const [editModalVisible,setEditModalVisible]=useState(false);
  const [editingMessage,setEditingMessage]=useState<Message|null>(null);
  const [editDraft,setEditDraft]=useState('');
  const [editBusy,setEditBusy]=useState(false);
  const [editHistoryVisible,setEditHistoryVisible]=useState(false);
  const [editHistoryLoading,setEditHistoryLoading]=useState(false);
  const [editHistoryRows,setEditHistoryRows]=useState<any[]>([]);
  const [groupPolls,setGroupPolls]=useState<any[]>([]);
  const [groupEvents,setGroupEvents]=useState<any[]>([]);
  const [eventCreateVisible,setEventCreateVisible]=useState(false);
  const [eventTitle,setEventTitle]=useState('');
  const [eventDetails,setEventDetails]=useState('');
  const [eventStartsAt,setEventStartsAt]=useState('');
  const [eventReminderMinutes,setEventReminderMinutes]=useState(15);
  const [eventBusy,setEventBusy]=useState(false);
  const [groupCollabLoading,setGroupCollabLoading]=useState(false);
  const [pollCreateVisible,setPollCreateVisible]=useState(false);
  const [pollQuestion,setPollQuestion]=useState('');
  const [pollOptionsText,setPollOptionsText]=useState('');
  const [pollAllowsMultiple,setPollAllowsMultiple]=useState(false);
  const [pollBusy,setPollBusy]=useState(false);
  const [savedItemsOpen,setSavedItemsOpen]=useState(false);
  const [savedItems,setSavedItems]=useState<any[]>([]);
  const [savedItemsLoading,setSavedItemsLoading]=useState(false);
  const [chatFolders,setChatFolders]=useState<any[]>([]);
  const [activeFolderId,setActiveFolderId]=useState<string|null>(null);
  const [folderModalVisible,setFolderModalVisible]=useState(false);
  const [folderTitle,setFolderTitle]=useState('');
  const [folderTargetChat,setFolderTargetChat]=useState<Chat|null>(null);
  const [chatShortcutIds,setChatShortcutIds]=useState<string[]>([]);
  useEffect(()=>{
    let mounted=true;
    if(!session?.user?.id){setChatShortcutIds([]);return ()=>{mounted=false;};}
    void AsyncStorage.getItem('guftin-chat-shortcuts:'+session.user.id).then(raw=>{
      if(!mounted)return;
      try{const ids=raw?JSON.parse(raw):[];setChatShortcutIds(Array.isArray(ids)?ids.filter((id:any)=>typeof id==='string'):[]);}
      catch{setChatShortcutIds([]);}
    }).catch(()=>{if(mounted)setChatShortcutIds([]);});
    return()=>{mounted=false;};
  },[session?.user?.id]);
  const [accountEmailInput,setAccountEmailInput]=useState('');
  const [accountEmailPassword,setAccountEmailPassword]=useState('');
  const [accountEmailBusy,setAccountEmailBusy]=useState(false);
  const [accountEmailNotice,setAccountEmailNotice]=useState('');
  const [pinModalVisible,setPinModalVisible]=useState(false);
  const [pinEntry,setPinEntry]=useState('');
  const [pinConfirm,setPinConfirm]=useState('');
  const [pinResetCode,setPinResetCode]=useState('');
  const [pinResetEmail,setPinResetEmail]=useState('');
  const [pinMode,setPinMode]=useState<'set-chat'|'unlock-chat'|'remove-chat-lock'|'set-app'|'unlock-app'|'reset-chat'|'reset-app'>('set-chat');
  const [pinTargetChat,setPinTargetChat]=useState<Chat|null>(null);
  const [appLocked,setAppLocked]=useState(false);
  const [appLockEnabled,setAppLockEnabled]=useState(false);
  const [pinBusy,setPinBusy]=useState(false);
  const [biometricLockEnabled,setBiometricLockEnabled]=useState(false);
  const [biometricAvailable,setBiometricAvailable]=useState(false);
  const [biometricBusy,setBiometricBusy]=useState(false);
  const [showReadReceipts,setShowReadReceipts]=useState(true);
  const [lastSeenVisibility,setLastSeenVisibility]=useState<'everyone'|'contacts'|'nobody'|'selected'>('contacts');
  const [profilePhotoVisibility,setProfilePhotoVisibility]=useState<'everyone'|'contacts'|'nobody'|'selected'>('everyone');
  const [aboutVisibility,setAboutVisibility]=useState<'everyone'|'contacts'|'nobody'|'selected'>('everyone');
  const [privacySettingsLoaded,setPrivacySettingsLoaded]=useState(false);
  const [deviceManagerOpen,setDeviceManagerOpen]=useState(false);
  const [blockedUsers,setBlockedUsers]=useState<any[]>([]);
  const [blockedUsersOpen,setBlockedUsersOpen]=useState(false);
  const [blockedUsersLoading,setBlockedUsersLoading]=useState(false);
  const [registeredDevices,setRegisteredDevices]=useState<any[]>([]);
  const [devicesLoading,setDevicesLoading]=useState(false);
  const [mediaAutoDownload,setMediaAutoDownload]=useState(false);
  const [onlineVisibility,setOnlineVisibility]=useState(true);
  const [autoSync,setAutoSync]=useState(true);
  const [syncIntervalSeconds,setSyncIntervalSeconds]=useState(15);
  const [settingsLoaded,setSettingsLoaded]=useState(false);
  const [publishingStatus,setPublishingStatus]=useState(false);
  const [deviceIdentity,setDeviceIdentity]=useState<DeviceIdentity|null>(null);
  const [e2eeStatus,setE2eeStatus]=useState<'loading'|'ready'|'error'>('loading');
  const [incomingCall,setIncomingCall]=useState<any>(null);
  const [pendingCallAccept,setPendingCallAccept]=useState<any>(null);
  const [outgoingCall,setOutgoingCall]=useState<any>(null);
  const [liveCall,setLiveCall]=useState<any>(null);
  const [callBusy,setCallBusy]=useState(false);
  const [callHistory,setCallHistory]=useState<any[]>([]);
  const [adsReady,setAdsReady]=useState(false);
  const [pushEnabled,setPushEnabled]=useState(false);
  const [backgroundCallsEnabled,setBackgroundCallsEnabled]=useState(true);
  const [pushBusy,setPushBusy]=useState(false);
  const [pushPermissionReady,setPushPermissionReady]=useState(false);
  const [permissionSetupVisible,setPermissionSetupVisible]=useState(false);
  const [permissionSetupStep,setPermissionSetupStep]=useState(0);
  const [permissionSetupBusy,setPermissionSetupBusy]=useState(false);
  const [permissionSetupNotice,setPermissionSetupNotice]=useState('');
  const [themeName,setThemeName]=useState('emerald');
  const [deliveredByMessage,setDeliveredByMessage]=useState<Record<string,string>>({});
  const hiddenMessageIds=useRef(new Set<string>());
  const clearingConversationIds=useRef(new Set<string>());
  const clearGenerationByConversation=useRef(new Map<string,number>());
  const handledNotificationResponses=useRef(new Set<string>());
  const joiningCallIds=useRef(new Set<string>());
  const endingCallIds=useRef(new Set<string>());
  const deviceIdentityRef=useRef<{userId:string;identity:DeviceIdentity}|null>(null);
  const deviceIdentityLoadRef=useRef<{userId:string;promise:Promise<DeviceIdentity>}|null>(null);
  Object.assign(C,THEMES[themeName]||THEMES.emerald);

  // Device identity belongs to a user, not to a refreshed Supabase Session object.
  // Share one initialization promise between startup, outgoing calls and call answers.
  const ensureDeviceIdentity=useCallback(async():Promise<DeviceIdentity>=>{
    const userId=session?.user?.id;
    if(!userId)throw new Error('Sign in to Guftin before making or answering a call.');
    const cached=deviceIdentityRef.current;
    if(cached && cached.userId===userId)return cached.identity;

    let pending=deviceIdentityLoadRef.current;
    if(!pending||pending.userId!==userId){
      pending={userId,promise:loadOrCreateDeviceIdentity(supabase,userId)};
      deviceIdentityLoadRef.current=pending;
    }
    setE2eeStatus('loading');
    try{
      const identity=await pending.promise;
      if(session?.user?.id===userId){
        deviceIdentityRef.current={userId,identity};
        setDeviceIdentity(identity);
        setE2eeStatus('ready');
      }
      return identity;
    }catch(error){
      if(session?.user?.id===userId){
        setDeviceIdentity(null);
        setE2eeStatus('error');
      }
      throw error;
    }finally{
      if(deviceIdentityLoadRef.current===pending)deviceIdentityLoadRef.current=null;
    }
  },[session?.user?.id]);

  const [authBusy,setAuthBusy]=useState(false);
  const [authMode,setAuthMode]=useState<'login'|'signup'>('signup');
  const [fullName,setFullName]=useState('');
  const [username,setUsername]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [authError,setAuthError]=useState('');
  const [emailOtpPending,setEmailOtpPending]=useState(false);
  const [emailOtp,setEmailOtp]=useState('');
  const [otpBusy,setOtpBusy]=useState(false);
  const [otpPurpose,setOtpPurpose]=useState<'signup'|'recovery'>('signup');
  const [newPassword,setNewPassword]=useState('');
  const [confirmNewPassword,setConfirmNewPassword]=useState('');

  const [addOpen,setAddOpen]=useState(false);
  const [contactUsername,setContactUsername]=useState('');
  const [adding,setAdding]=useState(false);
  const [phoneContactMatches,setPhoneContactMatches]=useState<any[]>([]);
  const [phoneContactsLoading,setPhoneContactsLoading]=useState(false);
  const [groupCreateOpen,setGroupCreateOpen]=useState(false);
  const [groupName,setGroupName]=useState('');
  const [groupContacts,setGroupContacts]=useState<any[]>([]);
  const [selectedGroupIds,setSelectedGroupIds]=useState<string[]>([]);
  const [groupContactsLoading,setGroupContactsLoading]=useState(false);
  const [groupCreating,setGroupCreating]=useState(false);
  const [channels,setChannels]=useState<any[]>([]);
  const [hubCommunities,setHubCommunities]=useState<any[]>([]);
  const [hubBusinessProducts,setHubBusinessProducts]=useState<any[]>([]);
  const [myBusinessProfile,setMyBusinessProfile]=useState<any>(null);
  const [hubLoading,setHubLoading]=useState(false);
  const [communityCreateOpen,setCommunityCreateOpen]=useState(false);
  const [communityDraftTitle,setCommunityDraftTitle]=useState('');
  const [communityDraftMembers,setCommunityDraftMembers]=useState('');
  const [communityBusy,setCommunityBusy]=useState(false);
  const [businessSetupOpen,setBusinessSetupOpen]=useState(false);
  const [businessDraftName,setBusinessDraftName]=useState('');
  const [businessDraftDescription,setBusinessDraftDescription]=useState('');
  const [businessDraftEmail,setBusinessDraftEmail]=useState('');
  const [businessDraftPhone,setBusinessDraftPhone]=useState('');
  const [businessLogoAsset,setBusinessLogoAsset]=useState<any>(null);
  const [businessBusy,setBusinessBusy]=useState(false);
  const [productEditorOpen,setProductEditorOpen]=useState(false);
  const [productDraftTitle,setProductDraftTitle]=useState('');
  const [productDraftDescription,setProductDraftDescription]=useState('');
  const [productDraftPrice,setProductDraftPrice]=useState('');
  const [productDraftAvailability,setProductDraftAvailability]=useState<'available'|'out_of_stock'|'preorder'>('available');
  const [productDraftPublished,setProductDraftPublished]=useState(true);
  const [productImageAsset,setProductImageAsset]=useState<any>(null);
  const [productEditing,setProductEditing]=useState<any>(null);
  const [productBusy,setProductBusy]=useState(false);
  const [selectedBusinessProduct,setSelectedBusinessProduct]=useState<any>(null);
  const [communityGroupTarget,setCommunityGroupTarget]=useState<string|null>(null);
  const [pendingChannelInvite,setPendingChannelInvite]=useState<string|null>(null);
  const [pendingMagicMomentId,setPendingMagicMomentId]=useState<string|null>(null);
  useEffect(()=>{if(session?.user?.id&&pendingMagicMomentId&&tab!=='Magic')setTab('Magic');},[session?.user?.id,pendingMagicMomentId,tab]);
  const [pendingCommunityInvite,setPendingCommunityInvite]=useState<string|null>(null);
  const [communityInvitePreview,setCommunityInvitePreview]=useState<any>(null);
  const [communityInvitePreviewLoading,setCommunityInvitePreviewLoading]=useState(false);
  const [pendingBusinessStoreOwner,setPendingBusinessStoreOwner]=useState<string|null>(null);
  const [selectedCommunity,setSelectedCommunity]=useState<any>(null);
  const [communityMembers,setCommunityMembers]=useState<any[]>([]);
  const [communityGroups,setCommunityGroups]=useState<any[]>([]);
  const [communityAnnouncementConversationId,setCommunityAnnouncementConversationId]=useState<string|null>(null);
  const [communityInviteCode,setCommunityInviteCode]=useState('');
  const [communityMemberUsername,setCommunityMemberUsername]=useState('');
  const [communityDetailsLoading,setCommunityDetailsLoading]=useState(false);
  const [communityMenuOpen,setCommunityMenuOpen]=useState(false);
  const [communityMemberBusy,setCommunityMemberBusy]=useState(false);
  const [communityEditOpen,setCommunityEditOpen]=useState(false);
  const [communityEditTitle,setCommunityEditTitle]=useState('');
  const [communityLogoAsset,setCommunityLogoAsset]=useState<any>(null);
  const [communityEditBusy,setCommunityEditBusy]=useState(false);
  const [selectedBusinessStore,setSelectedBusinessStore]=useState<any>(null);
  const [businessStoreProducts,setBusinessStoreProducts]=useState<any[]>([]);
  const [businessStoreLoading,setBusinessStoreLoading]=useState(false);
  const [businessOrderQuantity,setBusinessOrderQuantity]=useState('1');
  const [businessOrderBusy,setBusinessOrderBusy]=useState(false);
  const [channelsLoading,setChannelsLoading]=useState(false);
  const [channelSearch,setChannelSearch]=useState('');
  const [channelCreateOpen,setChannelCreateOpen]=useState(false);
  const [channelJoinOpen,setChannelJoinOpen]=useState(false);
  const [channelTitle,setChannelTitle]=useState('');
  const [channelDescription,setChannelDescription]=useState('');
  const [channelPublic,setChannelPublic]=useState(true);
  const [channelInviteCode,setChannelInviteCode]=useState('');
  const [channelBusy,setChannelBusy]=useState(false);
  const [channelEditOpen,setChannelEditOpen]=useState(false);
  const [channelEditTarget,setChannelEditTarget]=useState<any>(null);
  const [channelEditTitle,setChannelEditTitle]=useState('');
  const [channelEditDescription,setChannelEditDescription]=useState('');
  const [channelLogoAsset,setChannelLogoAsset]=useState<any>(null);
  const [channelEditBusy,setChannelEditBusy]=useState(false);
  const [chatDetailsOpen,setChatDetailsOpen]=useState(false);
  const [chatDetails,setChatDetails]=useState<any>(null);
  const [chatDetailsLoading,setChatDetailsLoading]=useState(false);
  const [groupEditTitle,setGroupEditTitle]=useState('');
  const [groupAdminBusy,setGroupAdminBusy]=useState(false);

  const [profileName,setProfileName]=useState('');
  const [profileUsername,setProfileUsername]=useState('');
  const [profilePhone,setProfilePhone]=useState('');
  const [phoneVerifyError,setPhoneVerifyError]=useState('');
  const [phoneBusy,setPhoneBusy]=useState(false);
  const [about,setAbout]=useState('');
  const [savingProfile,setSavingProfile]=useState(false);
  const handledAuthUrls=useRef(new Set<string>());
  const signedMediaCache=useRef(new Map<string,{url:string;expiresAt:number}>());
  const getSignedMediaUrl=useCallback(async(path:string):Promise<string|null>=>{
    const cached=signedMediaCache.current.get(path);
    if(cached&&cached.expiresAt>Date.now()+60000)return cached.url;
    const {data,error}=await supabase.storage.from('chat-media').createSignedUrl(path,60*60*24);
    if(error||!data?.signedUrl)return null;
    signedMediaCache.current.set(path,{url:data.signedUrl,expiresAt:Date.now()+23*60*60*1000});
    return data.signedUrl;
  },[]);
  const getSignedBusinessMediaUrl=useCallback(async(path:string):Promise<string|null>=>{
    if(!path)return null;
    const {data,error}=await supabase.storage.from('business-store-media').createSignedUrl(path,60*60*24);
    return error||!data?.signedUrl?null:data.signedUrl;
  },[]);
  const cacheBusinessImage=useCallback(async(path:string,cacheKey:string):Promise<string|null>=>{
    if(!path)return null;
    const safeKey=String(cacheKey||'image').replace(/[^a-z0-9_-]/gi,'_').slice(0,110);
    const localFile=new File(Paths.document,'guftin-business-'+safeKey+'.cache');
    if(localFile.exists)return localFile.uri;
    try{
      const signedUrl=await getSignedBusinessMediaUrl(path);
      if(!signedUrl)return null;
      const response=await fetch(signedUrl);
      if(!response.ok)throw new Error('Business image download failed.');
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.byteLength>8*1024*1024){bytes.fill(0);return signedUrl;}
      if(!localFile.exists)localFile.create();
      await localFile.write(bytes);
      bytes.fill(0);
      return localFile.uri;
    }catch(error:any){
      console.warn('Business image offline cache:',error?.message||error);
      return await getSignedBusinessMediaUrl(path);
    }
  },[getSignedBusinessMediaUrl]);

  useEffect(()=>{
    let active=true;
    AsyncStorage.getItem('guftin-preferences').then(raw=>{
      if(!active)return;
      if(raw){
        try{
          const saved=JSON.parse(raw);
          if(typeof saved.showReadReceipts==='boolean')setShowReadReceipts(saved.showReadReceipts);
          if(typeof saved.onlineVisibility==='boolean')setOnlineVisibility(saved.onlineVisibility);
          if(typeof saved.autoSync==='boolean')setAutoSync(saved.autoSync);
          if([15,30,60].includes(saved.syncIntervalSeconds))setSyncIntervalSeconds(saved.syncIntervalSeconds);
          if(typeof saved.mediaAutoDownload==='boolean')setMediaAutoDownload(saved.mediaAutoDownload);
          if(typeof saved.backgroundCallsEnabled==='boolean')setBackgroundCallsEnabled(saved.backgroundCallsEnabled);
          if(['emerald','ocean','violet','sunset','night'].includes(saved.themeName))setThemeName(saved.themeName);
        }catch{ /* Ignore an outdated or malformed local preferences record. */ }
      }
      setSettingsLoaded(true);
    }).catch(()=>{if(active)setSettingsLoaded(true);});
    return ()=>{active=false;};
  },[]);

  useEffect(()=>{
    if(!settingsLoaded)return;
    void AsyncStorage.setItem('guftin-preferences',JSON.stringify({showReadReceipts,onlineVisibility,autoSync,syncIntervalSeconds,mediaAutoDownload,backgroundCallsEnabled,themeName}));
  },[settingsLoaded,showReadReceipts,onlineVisibility,autoSync,syncIntervalSeconds,mediaAutoDownload,backgroundCallsEnabled,themeName]);

  // Create Android notification channels at startup; request OS permissions only
  // after sign-in and profile completion in the permission walkthrough below.
  useEffect(()=>{
    let mounted=true;
    void configureGuftinNotificationChannels()
      .catch(error=>console.warn('Notification channel setup:',error?.message||error))
      .finally(()=>{if(mounted)setPushPermissionReady(true);});
    return ()=>{mounted=false;};
  },[]);

  const completeAuthUrl=useCallback(async(url:string)=>{
    if(!url||handledAuthUrls.current.has(url)) return;
    handledAuthUrls.current.add(url);
    const query=url.includes('?')?url.split('?')[1].split('#')[0]:'';
    const fragment=url.split('#')[1]||'';
    const read=(source:string,key:string)=>{
      const match=source.match(new RegExp('(?:^|&)'+key+'=([^&]+)'));
      return match?decodeURIComponent(match[1].replace(/\+/g,' ')):'';
    };
    const code=read(query,'code');
    const tokenHash=read(query,'token_hash');
    const type=read(query,'type');
    if(code){
      const {error}=await supabase.auth.exchangeCodeForSession(code);
      if(error) setAuthError(error.message);
      return;
    }
    if(tokenHash&&type){
      const {error}=await supabase.auth.verifyOtp({token_hash:tokenHash,type:type as any});
      if(error) setAuthError(error.message);
      return;
    }
    const access_token=read(fragment,'access_token');
    const refresh_token=read(fragment,'refresh_token');
    if(access_token&&refresh_token){
      const {error}=await supabase.auth.setSession({access_token,refresh_token});
      if(error) setAuthError(error.message);
      return;
    }
    const description=read(query,'error_description')||read(fragment,'error_description');
    if(description) setAuthError(description);
  },[]);

  useEffect(()=>{
    let mounted=true;
    let initialResolved=false;
    const backupPrefix='guftin-session-cache:';
    const readOfflineSession=async()=>{
      try{
        const raw=await AsyncStorage.getItem('sb-oyjemlbsmffvofefgxvd-auth-token');
        if(raw){
          const parsed=JSON.parse(raw);
          const candidate=parsed?.currentSession||parsed?.session||parsed;
          if(candidate?.access_token&&candidate?.refresh_token&&candidate?.user?.id)return candidate;
        }
        const keys=await AsyncStorage.getAllKeys();
        for(const key of keys.filter(value=>value.startsWith(backupPrefix))){
          const saved=await AsyncStorage.getItem(key);
          if(!saved)continue;
          const candidate=JSON.parse(saved);
          if(candidate?.access_token&&candidate?.refresh_token&&candidate?.user?.id)return candidate;
        }
      }catch(error:any){console.warn('Offline session cache could not be read:',error?.message||error);}
      return null;
    };
    const persistSession=(next:any)=>{
      if(next?.user?.id)void AsyncStorage.setItem(backupPrefix+next.user.id,JSON.stringify(next)).catch(()=>{});
    };
    const restoreSession=async()=>{
      let timer:any;
      const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve({timedOut:true}),1800);});
      const result:any=await Promise.race([
        supabase.auth.getSession().then(value=>({value})).catch(error=>({error})),
        timeout
      ]);
      if(timer)clearTimeout(timer);
      if(!mounted)return;
      if(result?.value?.error)console.warn('Session restore:',result.value.error.message);
      let restored=result?.value?.data?.session||null;
      if(!restored)restored=await readOfflineSession();
      if(!mounted)return;
      initialResolved=true;
      authUserIdRef.current=restored?.user?.id||null;
      setSession(restored);
      persistSession(restored);
      setAuthRestoring(false);
    };
    void restoreSession();
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,next)=>{
      if(!mounted)return;
      if(next){
        const nextUserId=next.user?.id||null;
        if(authUserIdRef.current&&authUserIdRef.current!==nextUserId){
          setTab('Chats');setActive(null);setSearching(false);setSearch('');setSelectedCommunity(null);
        }
        authUserIdRef.current=nextUserId;
        setSession(next);persistSession(next);setAuthRestoring(false);
      }
      else if(event==='SIGNED_OUT'){
        authUserIdRef.current=null;
        setTab('Chats');setActive(null);setSearching(false);setSearch('');setSelectedCommunity(null);
        setSession(null);
        void AsyncStorage.getAllKeys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(backupPrefix)).map(key=>AsyncStorage.removeItem(key)))).catch(()=>{});
        setAuthRestoring(false);
      }else if(!initialResolved){
        // Keep a previously cached session when the initial auth event has no network session.
      }
    });
    const handleIncomingUrl=(url:string)=>{
      void completeAuthUrl(url);
      const magicMomentId=extractMagicMomentId(url);
       if(magicMomentId)setPendingMagicMomentId(magicMomentId);
       const inviteCode=extractChannelInviteCode(url);
      if(inviteCode)setPendingChannelInvite(inviteCode);
      const communityCode=extractCommunityInviteCode(url);
      if(communityCode)setPendingCommunityInvite(communityCode);
      const businessOwner=extractBusinessStoreOwner(url);
      if(businessOwner)setPendingBusinessStoreOwner(businessOwner);
    };
    const linkSub=Linking.addEventListener('url',({url})=>handleIncomingUrl(url));
    Linking.getInitialURL().then(url=>{if(url)handleIncomingUrl(url);});
    return ()=>{mounted=false;subscription.unsubscribe();linkSub.remove();};
  },[completeAuthUrl]);

  // Ask only for the Android notification permission after account setup.
  // Camera/microphone permissions remain contextual and are requested on first use.
  useEffect(()=>{
    let active=true;
    if(!session?.user?.id){
      setPermissionSetupVisible(false);
      return;
    }
    if(!profileReady || profile?.id!==session.user.id || !profile?.username || !settingsLoaded || !pushPermissionReady)return;
    const key='guftin-permission-setup-v1:'+session.user.id;
    void (async()=>{
      try{
        const done=await AsyncStorage.getItem(key);
        if(done==='completed'||!active)return;
        await configureGuftinNotificationChannels();
        let permission=await Notifications.getPermissionsAsync();
        if(!permission.granted&&permission.canAskAgain!==false){
          permission=await Notifications.requestPermissionsAsync();
        }
        if(permission.granted){
          try{
            await registerExpoPushToken(session.user.id);
            if(active)setPushEnabled(true);
          }catch(error:any){
            if(active)setPushEnabled(false);
            console.warn('Initial Guftin push registration:',error?.message||error);
          }
        }else if(active){
          setPushEnabled(false);
        }
        await AsyncStorage.setItem(key,'completed');
        if(active)setPermissionSetupVisible(false);
      }catch(error:any){
        console.warn('Initial notification permission:',error?.message||error);
        if(active)setPermissionSetupVisible(false);
      }
    })();
    return ()=>{active=false;};
  },[session?.user?.id,profile?.id,profile?.username,profileReady,settingsLoaded,pushPermissionReady]);

  useEffect(()=>{
    const syncIncomingRingtone=(nextState=AppState.currentState)=>{
      if(incomingCall?.id&&nextState==='active'){
        void startIncomingCallRingtone();
      }else{
        void stopIncomingCallRingtone();
        // If the call arrived while Guftin was open and the user switches apps,
        // replace the silent foreground notification with the audible call channel.
        if(incomingCall?.id&&nextState!=='active')void presentNativeIncomingCall({
          call_id:incomingCall.id,
          caller_id:incomingCall.caller_id,
          caller_name:incomingCall.caller_name||'Guftin contact',
          call_type:incomingCall.call_type,
          call_scope:incomingCall.call_scope||'direct'
        });
      }
    };
    syncIncomingRingtone();
    const subscription=AppState.addEventListener('change',syncIncomingRingtone);
    return ()=>{
      subscription.remove();
      void stopIncomingCallRingtone();
    };
  },[incomingCall?.id]);

  useEffect(()=>{
    chatInitialScrollPendingRef.current=active?.id||null;
  },[active?.id]);

  useEffect(()=>{
    const messageCount=active?.id?(messages[active.id]||[]).length:0;
    if(!active?.id||!messageCount||chatInitialScrollPendingRef.current!==active.id)return;
    const frame=requestAnimationFrame(()=>{
      if(chatInitialScrollPendingRef.current!==active.id)return;
      chatMessagesListRef.current?.scrollToEnd({animated:false});
      chatInitialScrollPendingRef.current=null;
    });
    return ()=>cancelAnimationFrame(frame);
  },[active?.id,active?.id?messages[active.id]?.length:0]);

  useEffect(()=>{
    const showSub=Keyboard.addListener('keyboardDidShow',event=>{
      setChatKeyboardVisible(true);
      Keyboard.scheduleLayoutAnimation(event);
      requestAnimationFrame(()=>chatMessagesListRef.current?.scrollToEnd({animated:true}));
    });
    const hideSub=Keyboard.addListener('keyboardDidHide',event=>{
      setChatKeyboardVisible(false);
      Keyboard.scheduleLayoutAnimation(event);
    });
    return ()=>{showSub.remove();hideSub.remove();};
  },[]);

  useEffect(()=>{
    const onHardwareBack=()=>{
      if(liveCall){
        ToastAndroid.show('End the call with the in-app button first.',ToastAndroid.SHORT);
        return true;
      }
      if(statusComposer){setStatusComposer(false);return true;}
      if(addOpen){setAddOpen(false);return true;}
      if(settingsOpen){setSettingsOpen(false);return true;}
      if(active&&chatKeyboardVisible){Keyboard.dismiss();return true;}
      if(active){setActive(null);return true;}
      if(searching){setSearching(false);setSearch('');return true;}
      if(tab!=='Chats'){setTab('Chats');return true;}
      ToastAndroid.show('Guftin is open. Use Home to keep it running in background.',ToastAndroid.SHORT);
      return true;
    };
    const subscription=BackHandler.addEventListener('hardwareBackPress',onHardwareBack);
    return ()=>subscription.remove();
  },[liveCall,statusComposer,addOpen,settingsOpen,active,searching,tab,chatKeyboardVisible]);

  useEffect(()=>{
    if(!session?.user?.id||!session.user.email||!session.user.email_confirmed_at)return;
    void supabase.rpc('kc_set_email_discoverable',{p_enabled:true}).then(({error})=>{
      if(error)console.warn('Verified email discovery could not be enabled:',error.message);
    });
  },[session?.user?.id,session?.user?.email,session?.user?.email_confirmed_at]);

  useEffect(()=>{
    const userId=session?.user?.id;
    if(!userId){
      deviceIdentityRef.current=null;
      deviceIdentityLoadRef.current=null;
      setDeviceIdentity(null);
      setE2eeStatus('loading');
      return;
    }
    let active=true;
    void ensureDeviceIdentity().catch(error=>{
      if(active)console.warn('Guftin secure-device setup failed:',error?.message||error);
    });
    return ()=>{active=false;};
  },[session?.user?.id,ensureDeviceIdentity]);

  const loadProfile=useCallback(async()=>{
    if(!session) return;
    const profileCacheKey='guftin-cache-profile:'+session.user.id;
    try{
      const cached=await AsyncStorage.getItem(profileCacheKey);
      if(cached){
        const cachedProfile=JSON.parse(cached);
        setProfile(cachedProfile);
        try{
          const badgeCache=await AsyncStorage.getItem('guftin-cache-official-badge:'+session.user.id);
          if(badgeCache!==null)setProfileIsOfficialBadge(badgeCache==='1');
        }catch{}
        setProfileName(cachedProfile?.display_name||'');
        setProfileUsername(cachedProfile?.username||'');
        setAbout(cachedProfile?.about||'');
        setProfileAvatarPath(cachedProfile?.avatar_url||'');
        setProfileReady(true);
      }
    }catch{ /* Keep the app usable if the local profile cache is unreadable. */ }
    if(!onlineRef.current){setProfileReady(true);return;}
    const {data,error}=await supabase.from('kc_profiles')
      .select('id,display_name,username,about,avatar_url,is_online')
      .eq('id',session.user.id).maybeSingle();
    if(error){
      if(!isConnectivityFailure(error))console.warn('Profile load:',error.message);
      setProfileReady(true);
      return;
    }
    setProfile(data);
    void AsyncStorage.setItem(profileCacheKey,JSON.stringify(data)).catch(()=>{});
    const {data:ownActiveBadge}=await supabase.from('kc_official_badges')
      .select('user_id').eq('user_id',session.user.id).maybeSingle();
    const ownBadgeActive=!!ownActiveBadge||session.user.id===officialOwnerId||canManageOfficialBadges;
    setProfileIsOfficialBadge(ownBadgeActive);
    void AsyncStorage.setItem('guftin-cache-official-badge:'+session.user.id,ownBadgeActive?'1':'0').catch(()=>{});
    setProfileName(data?.display_name||session.user.user_metadata?.display_name||'');
    setProfileUsername(data?.username||session.user.user_metadata?.username||'');
    const {data:optionalPhone}=await supabase.rpc('kc_get_optional_phone');
    setProfilePhone(typeof optionalPhone==='string'?optionalPhone:'');
    setAbout(data?.about||'');
    setProfileAvatarPath(data?.avatar_url||'');
    if(data?.avatar_url){setProfileAvatarUrl(await getSignedMediaUrl(data.avatar_url)||'');}
    else setProfileAvatarUrl('');
    setProfileReady(true);
  },[session,getSignedMediaUrl,officialOwnerId,canManageOfficialBadges]);

  const loadInbox=useCallback(async()=>{
    if(!session) return;
    const inboxCacheKey='guftin-cache-inbox:'+session.user.id;
    try{
      const cached=await AsyncStorage.getItem(inboxCacheKey);
      if(cached){const parsed=JSON.parse(cached);if(Array.isArray(parsed)){const safeCached=(parsed as Chat[]).filter(chat=>chat.kind!=='channel'&&(chat.isSelfChat===true||chat.isOfficialDirect===true||chat.kind!=='direct'||chat.hasConversationActivity===true||chat.hasCallActivity===true||chat.hasPendingActivity===true));setChats(sortInboxChats(safeCached));setLoading(false);}}
    }catch{ /* Ignore a damaged local inbox cache and try the server. */ }
    if(!onlineRef.current){setLoading(false);return;}
    try{
      const {data:memberships,error}=await supabase.from('kc_conversation_members')
        .select('conversation_id,joined_at,last_read_at,hidden_at,conversation:kc_conversations!inner(id,kind,title,photo_url,updated_at,created_by,is_self)')
        .eq('user_id',session.user.id).is('hidden_at',null);
      if(error) throw error;
      const rows=(memberships||[]) as any[];
      const ids=rows.map(r=>r.conversation_id).filter(Boolean);
      if(ids.length===0){
        setChats(prev=>{
          const pending=prev.filter(chat=>chat.kind==='direct'&&chat.hasPendingActivity===true);
          const next=sortInboxChats(pending);
          void AsyncStorage.setItem(inboxCacheKey,JSON.stringify(next)).catch(()=>{});
          return next;
        });
        return;
      }
      const directConversationIds=rows.filter(r=>r.conversation?.kind==='direct').map(r=>r.conversation_id).filter(Boolean);
      const communityIdsResult=await supabase.from('kc_community_members').select('community_id,role').eq('user_id',session.user.id);
      if(communityIdsResult.error)throw communityIdsResult.error;
      const communityIds=(communityIdsResult.data||[]).map((row:any)=>row.community_id).filter(Boolean);
      const [memberResult,messageResult,hiddenResult,channelResult,callResult,communityMetaResult,communityAnnouncementsResult,communityGroupsResult]=await Promise.all([
        supabase.from('kc_conversation_members').select('conversation_id,user_id,last_read_at,joined_at,official_api_enabled').in('conversation_id',ids),
        supabase.from('kc_messages').select('id,conversation_id,sender_id,body,message_type,created_at,edited_at,deleted_at')
          .in('conversation_id',ids).is('deleted_at',null).order('created_at',{ascending:false}).limit(500),
        supabase.from('kc_message_hidden').select('message_id').eq('user_id',session.user.id),
        supabase.from('kc_channels').select('conversation_id,owner_id,title,description,logo_path,invite_code,is_public,is_official,is_verified').in('conversation_id',ids),
        directConversationIds.length?supabase.from('kc_call_logs').select('conversation_id').in('conversation_id',directConversationIds):Promise.resolve({data:[],error:null}),
        communityIds.length?supabase.from('kc_communities').select('id,title,owner_id,logo_path').in('id',communityIds):Promise.resolve({data:[],error:null}),
        communityIds.length?supabase.from('kc_community_announcements').select('community_id,conversation_id').in('community_id',communityIds):Promise.resolve({data:[],error:null}),
        communityIds.length?supabase.from('kc_community_groups').select('community_id,conversation_id').in('community_id',communityIds):Promise.resolve({data:[],error:null})
      ]);
      if(memberResult.error) throw memberResult.error;
      if(messageResult.error) throw messageResult.error;
      if(channelResult.error) throw channelResult.error;
      if(callResult.error) console.warn('Direct chat call activity could not be checked:',callResult.error.message);
      if(communityMetaResult.error)throw communityMetaResult.error;
      if(communityAnnouncementsResult.error)throw communityAnnouncementsResult.error;
      if(communityGroupsResult.error)throw communityGroupsResult.error;
      const members=(memberResult.data||[]) as any[];
      // Only request profiles for people in this user's conversations. Fetching
      // every other profile on each inbox refresh scales poorly and leaks excess metadata.
      const peerIds=[...new Set([...members.filter(m=>m.user_id!==session.user.id).map(m=>m.user_id),...rows.filter(r=>r.conversation?.is_self===true).map(()=>session.user.id)])];
      const [profileResult,badgeResult]=await Promise.all([
        peerIds.length
          ?supabase.from('kc_profiles').select('id,display_name,username,avatar_url,is_online').in('id',peerIds)
          :Promise.resolve({data:[],error:null}),
        peerIds.length
          ?supabase.from('kc_official_badges').select('user_id').in('user_id',peerIds)
          :Promise.resolve({data:[],error:null})
      ]);
      if(profileResult.error) throw profileResult.error;
      if(badgeResult.error) throw badgeResult.error;
      const officialBadgeUserIds=new Set((badgeResult.data||[]).map((row:any)=>row.user_id));
      const channelMap=new Map((channelResult.data||[]).map((channel:any)=>[channel.conversation_id,channel]));
      const callActivityIds=new Set(((callResult.data||[]) as any[]).map((call:any)=>call.conversation_id).filter(Boolean));
      const hiddenIds=new Set((hiddenResult.data||[]).map((row:any)=>row.message_id));
      hiddenIds.forEach(id=>hiddenMessageIds.current.add(id));
      const inboxMessages=((messageResult.data||[]) as any[]).filter(message=>!hiddenIds.has(message.id)&&!hiddenMessageIds.current.has(message.id));
      const profiles=(profileResult.data||[]) as any[];
      const profileMap=new Map(profiles.map(p=>[p.id,p]));
      const membersByConversation=new Map<string,any[]>();
      for(const member of members){
        const bucket=membersByConversation.get(member.conversation_id)||[];
        bucket.push(member);
        membersByConversation.set(member.conversation_id,bucket);
      }
      const membershipByConversation=new Map(rows.map(row=>[row.conversation_id,row]));
      const unreadByConversation=new Map<string,number>();
      for(const message of inboxMessages){
        if(!message.sender_id||message.sender_id===session.user.id)continue;
        const membership=membershipByConversation.get(message.conversation_id);
        if(!membership)continue;
        const readThrough=Math.max(
          membership.last_read_at?new Date(membership.last_read_at).getTime():0,
          membership.joined_at?new Date(membership.joined_at).getTime():0
        );
        if(new Date(message.created_at).getTime()>readThrough){
          unreadByConversation.set(message.conversation_id,(unreadByConversation.get(message.conversation_id)||0)+1);
        }
      }
      const latest=new Map<string,any>();
      for(const message of inboxMessages) if(!latest.has(message.conversation_id)) latest.set(message.conversation_id,message);
      const mappedRows=await Promise.all(rows.map(async row=>{
        const conv=row.conversation||{};
        const peers=(membersByConversation.get(row.conversation_id)||[]).filter(m=>m.user_id!==session.user.id);
        const isSelfChat=conv.is_self===true;
        const peer=isSelfChat?profileMap.get(session.user.id):(peers.length?profileMap.get(peers[0].user_id):null);
        // A normal direct membership needs a registered peer. Self-chat is intentionally one-member.
        if(conv.kind==='direct'&&!isSelfChat&&(!peer||!peer.id))return null;
        const isOfficialDirect=conv.kind==='direct'&&!isSelfChat&&!!officialOwnerId&&
          (session.user.id===officialOwnerId||peer?.id===officialOwnerId);
        const officialApiMember=(membersByConversation.get(row.conversation_id)||[])
          .find(m=>m.user_id===(session.user.id===officialOwnerId?peer?.id:session.user.id));
        const channel:any=channelMap.get(row.conversation_id);
        const name=isOfficialDirect
          ?(session.user.id===officialOwnerId?(peer?.display_name||peer?.username||'Guftin member'):'Guftin Official')
          :isSelfChat?'You':conv.kind==='group'?(conv.title||'Group chat'):conv.kind==='channel'?(channel?.title||conv.title||'Channel'):(peer?.display_name||'Guftin member');
        const avatarPath=conv.kind==='group'?(conv.photo_url||null):conv.kind==='channel'?(channel?.logo_path||null):(peer?.avatar_url||null);
        const avatarUrl=avatarPath?(await getSignedMediaUrl(avatarPath))||undefined:undefined;
        let last=latest.get(row.conversation_id);
        if(last&&hiddenMessageIds.current.has(last.id))last=undefined;
        const unread=unreadByConversation.get(row.conversation_id)||0;
        let preview='No messages yet';
        if(last){
          if(last.deleted_at)preview='This message was deleted';
          else if(last.message_type==='image')preview='Photo';
          else if(last.message_type==='video')preview='Video';
          else if(last.message_type==='audio')preview='Voice message';
          else if(last.message_type==='file')preview='Document';
          else if(typeof last.body==='string'&&last.body.startsWith(E2EE_PREFIX)){
            try{preview=deviceIdentity?decryptMessageForDevice(last.body,deviceIdentity):'Message';}
            catch{preview='Message';}
          }else preview=last.body||'Attachment';
        }
        return {id:row.conversation_id,name,avatar:initials(name),avatarUrl,color:colorFor(name),last:preview,
          time:last?timeLabel(last.created_at):'',unread,online:!!peer?.is_online,kind:conv.kind||'direct',
          lastAt:last?new Date(last.created_at).getTime():new Date(conv.updated_at||row.joined_at).getTime(),
          peerId:conv.kind==='direct'?peer?.id:undefined,peerUsername:conv.kind==='direct'?peer?.username:undefined,
          isSelfChat,isOfficialDirect,officialApiEnabled:officialApiMember?.official_api_enabled===true,
          isOfficialBadge:(isSelfChat&&session.user.id===officialOwnerId)||(conv.kind==='direct'&&(officialBadgeUserIds.has(peer?.id)||peer?.id===officialOwnerId))||(conv.kind==='group'&&!!officialOwnerId&&conv.created_by===officialOwnerId),
          isOfficial:!!channel?.is_official,isVerified:!!channel?.is_verified,isChannelOwner:channel?.owner_id===session.user.id,
          inviteCode:channel?.invite_code,isPublic:channel?.is_public!==false,ownerId:channel?.owner_id||conv.created_by,description:channel?.description||'',
          hasConversationActivity:!!last&&!!last.sender_id&&last.message_type!=='system',hasCallActivity:callActivityIds.has(row.conversation_id)};
      }));
      const hiddenCommunityConversationIds=new Set<string>([
        ...(communityAnnouncementsResult.data||[]).map((row:any)=>row.conversation_id),
        ...(communityGroupsResult.data||[]).map((row:any)=>row.conversation_id)
      ]);
      const mapped:Chat[]=sortInboxChats(mappedRows.filter(chat=>!!chat&&!hiddenCommunityConversationIds.has(chat.id)&&chat.kind!=='channel'&&(chat.isSelfChat===true||chat.isOfficialDirect===true||chat.kind!=='direct'||chat.hasConversationActivity===true||chat.hasCallActivity===true)) as Chat[]);
      const communityMetaMap=new Map((communityMetaResult.data||[]).map((row:any)=>[row.id,row]));
      const communityRoleMap=new Map((communityIdsResult.data||[]).map((row:any)=>[row.community_id,row.role]));
      const communityChats:Chat[]=await Promise.all(communityIds.map(async(communityId:string)=>{
        const community:any=communityMetaMap.get(communityId)||{};
        const logo=community.logo_path?(await getSignedMediaUrl(community.logo_path))||undefined:undefined;
        const announcement=(communityAnnouncementsResult.data||[]).find((row:any)=>row.community_id===communityId);
        const latestAnnouncement=announcement?latest.get(announcement.conversation_id):null;
        let preview=latestAnnouncement?.body||'Open announcements and community groups';
        if(typeof preview==='string'&&preview.startsWith(E2EE_PREFIX)){try{preview=deviceIdentity?decryptMessageForDevice(preview,deviceIdentity):'Announcement';}catch{preview='Announcement';}}
        return {id:'community:'+communityId,communityId,communityRole:communityRoleMap.get(communityId),name:'Guftin Communication',
          avatar:initials(community.title||'G'),avatarUrl:logo,color:C.green,last:community.title||preview,
          time:latestAnnouncement?timeLabel(latestAnnouncement.created_at):'',unread:0,online:false,kind:'community_hub',
          lastAt:latestAnnouncement?new Date(latestAnnouncement.created_at).getTime():Date.now(),ownerId:community.owner_id,isOfficialBadge:!!officialOwnerId&&community.owner_id===officialOwnerId};
      }));
      setChats(prev=>{
        const pending=prev.filter(chat=>chat.kind==='direct'&&chat.hasPendingActivity===true&&!mapped.some(item=>item.id===chat.id));
        const next=sortInboxChats([...communityChats,...mapped,...pending]);
        void AsyncStorage.setItem(inboxCacheKey,JSON.stringify(next)).catch(()=>{});
        return next;
      });
    }catch(e:any){
      if(!isConnectivityFailure(e))Alert.alert('Inbox could not load',e?.message||'Please try again.');
    }finally{setLoading(false);}
  },[session,deviceIdentity,getSignedMediaUrl,officialOwnerId]);

  // Coalesce bursts of realtime events into one inbox refresh instead of
  // launching a full set of database queries for every individual message.
  const inboxRefreshTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const scheduleInboxRefresh=useCallback(()=>{
    if(inboxRefreshTimer.current)clearTimeout(inboxRefreshTimer.current);
    inboxRefreshTimer.current=setTimeout(()=>{
      inboxRefreshTimer.current=null;
      void loadInbox();
    },400);
  },[loadInbox]);

  const loadCallHistory=useCallback(async()=>{
    if(!session)return;
    const [{data:directRows,error:directError},{data:participantRows,error:participantError}]=await Promise.all([
      supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope,started_at,ended_at')
        .or('caller_id.eq.'+session.user.id+',callee_id.eq.'+session.user.id)
        .order('started_at',{ascending:false}).limit(100),
      supabase.from('kc_call_participants').select('call_id').eq('user_id',session.user.id)
    ]);
    if(directError){console.warn('Call history:',directError.message);return;}
    if(participantError){console.warn('Call participant history:',participantError.message);return;}
    const participantIds=[...new Set((participantRows||[]).map((row:any)=>row.call_id).filter(Boolean))];
    const directIds=new Set((directRows||[]).map((row:any)=>row.id));
    const missingGroupIds=participantIds.filter((id:string)=>!directIds.has(id));
    const {data:groupRows,error:groupError}=missingGroupIds.length
      ?await supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope,started_at,ended_at')
        .in('id',missingGroupIds).order('started_at',{ascending:false}).limit(100)
      :{data:[],error:null};
    if(groupError){console.warn('Group call history:',groupError.message);return;}
    const rows=[...(directRows||[]),...(groupRows||[])].sort((a:any,b:any)=>
      new Date(b.started_at||b.ended_at||0).getTime()-new Date(a.started_at||a.ended_at||0).getTime()
    ).slice(0,100) as any[];
    const peers=[...new Set(rows.filter(row=>row.call_scope!=='group').map(row=>row.caller_id===session.user.id?row.callee_id:row.caller_id).filter(Boolean))];
    const groupConversationIds=[...new Set(rows.filter(row=>row.call_scope==='group').map(row=>row.conversation_id).filter(Boolean))];
    const [{data:profiles},{data:groupConversations}]=await Promise.all([
      peers.length?supabase.from('kc_profiles').select('id,display_name,avatar_url').in('id',peers):Promise.resolve({data:[]}),
      groupConversationIds.length?supabase.from('kc_conversations').select('id,title').in('id',groupConversationIds):Promise.resolve({data:[]})
    ]);
    const profileMap=new Map((profiles||[]).map((p:any)=>[p.id,p]));
    const groupMap=new Map((groupConversations||[]).map((c:any)=>[c.id,c.title||'Group call']));
    setCallHistory(rows.map(row=>{
      const peerId=row.caller_id===session.user.id?row.callee_id:row.caller_id;
      const peer:any=profileMap.get(peerId);
      const peerName=row.call_scope==='group'?(groupMap.get(row.conversation_id)||'Group call'):(peer?.display_name||'Guftin member');
      return {...row,peer_name:peerName,outgoing:row.caller_id===session.user.id};
    }));
  },[session]);

  useEffect(()=>{
    if(session&&tab==='Calls')void loadCallHistory();
  },[session?.user?.id,tab,loadCallHistory]);

  const resolveMessage=useCallback(async(raw:any,cached?:Message):Promise<Message>=>{
    let attachment_url=raw.attachment_url||null;
    if(attachment_url){
      attachment_url=await getSignedMediaUrl(attachment_url);
    }
    let body=raw.body||null;
    const cachedPlaintextIsValid=!!cached&&cached.id===raw.id&&cached.created_at===raw.created_at&&
      cached.message_type===raw.message_type&&!cached.pending&&!raw.deleted_at&&
      typeof cached.body==='string'&&cached.body.length>0&&
      !cached.body.startsWith(E2EE_PREFIX)&&!cached.body.startsWith(E2EE_MEDIA_PREFIX)&&
      !cached.body.startsWith(E2EE_MEDIA_V2_PREFIX)&&!cached.body.startsWith('🔒');
    if(typeof body==='string'&&body.startsWith(E2EE_MEDIA_V2_PREFIX)){
      try{
        if(!attachment_url||!deviceIdentity)throw new Error('The local encryption key is not available.');
        const envelope=JSON.parse(body.slice(E2EE_MEDIA_V2_PREFIX.length));
        const ext=(String(envelope.fileName||'attachment').split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'')||'bin';
        const encryptedFile=new File(Paths.cache,'guftin-download-'+raw.id+'.enc');
        if(encryptedFile.exists)encryptedFile.delete();
        await File.downloadFileAsync(attachment_url,encryptedFile);
        const localFile=new File(Paths.document,'kc_'+raw.id+'.'+ext);
        const decrypted=await decryptMediaFileForDevice(encryptedFile,localFile,body,deviceIdentity);
        if(encryptedFile.exists)encryptedFile.delete();
        attachment_url=localFile.uri;body=decrypted.fileName;
      }catch(e:any){attachment_url=null;body='Media is unavailable on this device.';}
    }else if(typeof body==='string'&&body.startsWith(E2EE_MEDIA_PREFIX)){
      try{
        if(!attachment_url||!deviceIdentity)throw new Error('The local encryption key is not available.');
        const response=await fetch(attachment_url);
        if(!response.ok)throw new Error('Encrypted media could not be downloaded.');
        const encryptedBytes=new Uint8Array(await response.arrayBuffer());
        const decrypted=decryptMediaForDevice(encryptedBytes,body,deviceIdentity);
        const safeExtension=(decrypted.fileName.split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'')||'bin';
        const localFile=new File(Paths.document,'kc_'+raw.id+'.'+safeExtension);
        if(localFile.exists)localFile.delete();
        localFile.create();
        await localFile.write(decrypted.bytes);
        attachment_url=localFile.uri;
        body=decrypted.fileName;
      }catch(e:any){
        attachment_url=null;
        body='Media is unavailable on this device.';
      }
    }else if(typeof body==='string'&&body.startsWith(E2EE_PREFIX)){
      try{
        if(!deviceIdentity)throw new Error('The local device key is not ready.');
        body=decryptMessageForDevice(body,deviceIdentity);
      }catch(e:any){
        body=cachedPlaintextIsValid?cached!.body:'This message is unavailable on this device.';
      }
    }
    return {...raw,body,attachment_url,mine:raw.sender_id===session?.user?.id,deleted_at:raw.deleted_at||null};
  },[session,deviceIdentity,getSignedMediaUrl]);

  useEffect(()=>{
    let mounted=true;
    let registering=false;
    const registerPreviouslyAllowedDevice=async()=>{
      if(!mounted||!session?.user?.id||!pushPermissionReady||registering)return;
      registering=true;
      try{
        await registerExpoPushToken(session.user.id);
        if(mounted)setPushEnabled(true);
      }catch(error:any){
        if(mounted)setPushEnabled(false);
        console.warn('Push token registration:',error?.message||error);
      }finally{
        registering=false;
      }
    };
    void registerPreviouslyAllowedDevice();
    const tokenSubscription=Notifications.addPushTokenListener(()=>{
      void registerPreviouslyAllowedDevice();
    });
    const appStateSubscription=AppState.addEventListener('change',state=>{
      if(state==='active')void registerPreviouslyAllowedDevice();
    });
    return ()=>{
      mounted=false;
      tokenSubscription.remove();
      appStateSubscription.remove();
    };
  },[session?.user?.id,pushPermissionReady]);

  const enablePushNotifications=async()=>{
    if(!session||pushBusy)return;
    setPushBusy(true);
    try{
      await configureGuftinNotificationChannels();
      let permission=await Notifications.getPermissionsAsync();
      if(!permission.granted)permission=await Notifications.requestPermissionsAsync();
      if(!permission.granted)throw new Error('Notification permission was not granted.');
      await registerExpoPushToken(session.user.id);
      setPushEnabled(true);
      Alert.alert('Notifications enabled','This phone is registered with Guftin. Send a test notification to confirm delivery.');
    }catch(e:any){
      setPushEnabled(false);
      Alert.alert('Notifications not enabled',e?.message||'Please check Android permission and Expo/Firebase FCM V1 credentials.');
    }finally{setPushBusy(false);}
  };

  const testPushNotifications=async()=>{
    if(!session||pushBusy)return;
    setPushBusy(true);
    let registered=false;
    try{
      await registerExpoPushToken(session.user.id);
      registered=true;
      setPushEnabled(true);
      const {data,error}=await supabase.functions.invoke('guftin-push',{body:{kind:'test'}});
      if(error)throw error;
      if(!data?.sent){
        const details=Array.isArray(data?.warnings)?data.warnings.join(', '):'';
        throw new Error(details||data?.reason||'The push service did not accept this test notification.');
      }
      Alert.alert('Test notification queued','Expo accepted the test push for this phone. Check the notification shade; delivery is still subject to Android and Firebase availability.');
    }catch(e:any){
      if(!registered)setPushEnabled(false);
      Alert.alert('Test notification failed',e?.message||'Check the Expo FCM V1 credentials and Android notification permission.');
    }finally{setPushBusy(false);}
  };

  const disablePushNotifications=async()=>{
    if(!session||pushBusy)return;
    setPushBusy(true);
    try{
      const projectId=getExpoProjectId();
      if(projectId){
        const token=(await Notifications.getExpoPushTokenAsync({projectId})).data;
        const {error}=await supabase.from('kc_device_tokens').delete().eq('user_id',session.user.id).eq('token',token);
        if(error)throw error;
      }
      setPushEnabled(false);
    }catch(e:any){Alert.alert('Could not turn notifications off',e?.message||'Please try again.');}
    finally{setPushBusy(false);}
  };

  const finishPermissionSetup=async()=>{
    if(!session?.user?.id)return;
    try{await AsyncStorage.setItem('guftin-permission-setup-v1:'+session.user.id,'completed');}
    catch(error:any){console.warn('Could not save permission setup completion:',error?.message||error);}
    setPermissionSetupVisible(false);
    setPermissionSetupNotice('');
  };

  const skipPermissionSetupStep=async()=>finishPermissionSetup();

  const requestPermissionSetupStep=async()=>{
    if(!session||permissionSetupBusy)return;
    setPermissionSetupBusy(true);
    setPermissionSetupNotice('');
    try{
      await configureGuftinNotificationChannels();
      let permission=await Notifications.getPermissionsAsync();
      if(!permission.granted&&permission.canAskAgain!==false)permission=await Notifications.requestPermissionsAsync();
      if(!permission.granted)throw new Error('Notification permission was not granted. You can enable it later in Android Settings.');
      await registerExpoPushToken(session.user.id);
      setPushEnabled(true);
      setPermissionSetupNotice('Notifications are enabled for this phone.');
    }catch(error:any){
      setPushEnabled(false);
      setPermissionSetupNotice(error?.message||'Could not enable notifications.');
    }finally{setPermissionSetupBusy(false);}
  };

  const dispatchPush=async(kind:'message'|'official_broadcast'|'call'|'status'|'status_like'|'status_view',id:string)=>{
    try{
      const payload=kind==='message'||kind==='official_broadcast'?{kind,message_id:id}:kind==='call'?{kind,call_id:id}:{kind,status_id:id};
      const {data,error}=await supabase.functions.invoke('guftin-push',{body:payload});
      if(error)console.warn('Push dispatch:',error.message);
      else if(kind==='call'&&(!data?.sent||data.sent<1))console.warn('Incoming call push was not queued:',data?.reason||data?.warnings||'No push ticket was accepted.');
      else if(kind==='call')console.log('Incoming call push queued:',data.sent,'of',data.attempted);
    }catch(error:any){console.warn('Push dispatch unavailable:',error?.message||error);}
  };

    const hideChat=async(chat:Chat)=>{
    if(!session)return;
    if(chat.isOfficial){
      Alert.alert('Guftin Official stays in your inbox','The verified official chat is kept visible so you do not miss important announcements.');
      return;
    }
    const {error}=await supabase.from('kc_conversation_members')
      .update({hidden_at:new Date().toISOString()})
      .eq('conversation_id',chat.id).eq('user_id',session.user.id);
    if(error){Alert.alert('Chat not deleted',error.message);return;}
    setChats(prev=>{
      const next=prev.filter(item=>item.id!==chat.id);
      void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(next)).catch(()=>{});
      return next;
    });
    if(active?.id===chat.id)setActive(null);
  };

  const clearChatForMe=async(chat:Chat)=>{
    if(!session)return;
    if(sending||mediaPreparing){Alert.alert('Please wait','Finish the current message or media upload before clearing this chat.');return;}
    const conversationId=chat.id;
    if(clearingConversationIds.current.has(conversationId))return;
    clearGenerationByConversation.current.set(conversationId,(clearGenerationByConversation.current.get(conversationId)||0)+1);
    clearingConversationIds.current.add(conversationId);
    try{
      let attempts=0;
      while((flushingPendingMessages.current||flushingPendingMedia.current)&&attempts<200){
        await new Promise<void>(resolve=>setTimeout(resolve,50));
        attempts++;
      }
      if(flushingPendingMessages.current||flushingPendingMedia.current){
        throw new Error('A message is still syncing. Close this chat and try Clear Chat again.');
      }
      const messageIds:string[]=[];
      for(let from=0;;from+=500){
        const {data,error}=await supabase.from('kc_messages').select('id')
          .eq('conversation_id',conversationId)
          .order('created_at',{ascending:true}).order('id',{ascending:true})
          .range(from,from+499);
        if(error)throw error;
        const batch=data||[];
        messageIds.push(...batch.map((row:any)=>row.id));
        if(batch.length<500)break;
      }
      for(let offset=0;offset<messageIds.length;offset+=250){
        const rows=messageIds.slice(offset,offset+250).map(message_id=>({message_id,user_id:session.user.id}));
        const {error}=await supabase.from('kc_message_hidden')
          .upsert(rows,{onConflict:'message_id,user_id',ignoreDuplicates:true});
        if(error)throw error;
      }
      messageIds.forEach(id=>hiddenMessageIds.current.add(id));
      const removeLocalFile=(uri:any)=>{
        if(typeof uri!=='string'||!uri.startsWith('file://'))return;
        try{const file=new File(uri);if(file.exists)file.delete();}catch{}
      };
      const cacheKey='guftin-cache-messages:'+session.user.id+':'+conversationId;
      try{
        const cachedRaw=await AsyncStorage.getItem(cacheKey);
        const cachedItems=cachedRaw?JSON.parse(cachedRaw):[];
        if(Array.isArray(cachedItems))cachedItems.forEach((item:any)=>removeLocalFile(item.attachment_url));
      }catch{}
      const textQueueKey='guftin-pending-messages:'+session.user.id;
      const mediaQueueKey='guftin-pending-media:'+session.user.id;
      const textQueueRaw=await AsyncStorage.getItem(textQueueKey);
      if(textQueueRaw){
        const textQueue=JSON.parse(textQueueRaw);
        if(!Array.isArray(textQueue))throw new Error('The pending message queue could not be read.');
        await AsyncStorage.setItem(textQueueKey,JSON.stringify(textQueue.filter((item:any)=>item.conversation_id!==conversationId)));
      }
      const mediaQueueRaw=await AsyncStorage.getItem(mediaQueueKey);
      if(mediaQueueRaw){
        const mediaQueue=JSON.parse(mediaQueueRaw);
        if(!Array.isArray(mediaQueue))throw new Error('The pending media queue could not be read.');
        mediaQueue.filter((item:any)=>item.conversation_id===conversationId).forEach((item:any)=>{
          removeLocalFile(item.localFileUri);
          removeLocalFile(item.outboundFileUri);
        });
        await AsyncStorage.setItem(mediaQueueKey,JSON.stringify(mediaQueue.filter((item:any)=>item.conversation_id!==conversationId)));
      }
      await AsyncStorage.removeItem(cacheKey);
      setMessages(prev=>({...prev,[conversationId]:[]}));
      setChats(prev=>{
        const next=prev.map(item=>item.id===conversationId?{...item,last:'No messages yet',time:'',unread:0,lastAt:0,hasPendingActivity:false,hasConversationActivity:false,hasCallActivity:false}:item);
        void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(next)).catch(()=>{});
        return next;
      });
      setPeerLastReadAt(null);
      if(activeConversationIdRef.current===conversationId)setDraft('');
      void loadInbox();
      Alert.alert('Chat cleared','Messages are cleared on this phone. The other person still has their chat history.');
    }catch(error:any){
      Alert.alert('Could not clear chat',error?.message||'Please try again.');
    }finally{
      clearingConversationIds.current.delete(conversationId);
    }
  };

  const loadSavedItems=async()=>{
    if(!session?.user?.id)return;
    setSavedItemsLoading(true);
    try{
      const {data,error}=await supabase.from('kc_saved_items')
        .select('id,created_at,message:kc_messages!inner(id,conversation_id,body,message_type,created_at),conversation:kc_conversations!inner(id,title,kind)')
        .eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(200);
      if(error)throw error;
      const mapped=(data||[]).map((row:any)=>{
        const message=Array.isArray(row.message)?row.message[0]:row.message;
        const conversation=Array.isArray(row.conversation)?row.conversation[0]:row.conversation;
        let preview='Saved item';
        if(message?.message_type==='image')preview='Photo';
        else if(message?.message_type==='video')preview='Video';
        else if(message?.message_type==='audio')preview='Voice message';
        else if(message?.message_type==='file')preview='Document';
        else if(typeof message?.body==='string'){
          try{preview=message.body.startsWith(E2EE_PREFIX)&&deviceIdentity?decryptMessageForDevice(message.body,deviceIdentity):message.body.startsWith(E2EE_PREFIX)?'Encrypted message':message.body;}
          catch{preview='Encrypted message';}
        }
        return {id:row.id,created_at:row.created_at,conversationTitle:conversation?.title||'Saved chat',kind:message?.message_type||'text',preview};
      });
      setSavedItems(mapped);
    }catch(error:any){Alert.alert('Saved Items unavailable',error?.message||'Please try again.');}
    finally{setSavedItemsLoading(false);}
  };

  const loadScheduledMessages=async()=>{
    setScheduledMessagesLoading(true);
    try{const rows:any[]=(await upgrade20.listScheduledMessages()) as any[];setScheduledMessages(rows);}
    catch(error:any){Alert.alert('Scheduled messages unavailable',error?.message||'Could not load your scheduled messages.');}
    finally{setScheduledMessagesLoading(false);}
  };

  const cancelScheduledMessage=async(id:string)=>{
    try{const result=await upgrade20.cancelQueuedMessage(id);if(!result){Alert.alert('Message already processing','This message may already be in delivery. Refresh the list to check its status.');}await loadScheduledMessages();}
    catch(error:any){Alert.alert('Could not cancel message',error?.message||'Please try again.');}
  };

  const openScheduleComposer=()=>{
    setScheduleDraft(draft);
    setScheduleMode('at');
    setScheduleDelayAmount('10');
    setScheduleDelayUnit('minutes');
    const local=new Date(Date.now()+10*60*1000);
    const pad=(value:number)=>String(value).padStart(2,'0');
    setScheduleAtInput(local.getFullYear()+'-'+pad(local.getMonth()+1)+'-'+pad(local.getDate())+' '+pad(local.getHours())+':'+pad(local.getMinutes()));
    setScheduleComposerOpen(true);
  };

  const submitScheduledMessage=async()=>{
    if(!active||active.kind==='channel'||active.kind==='announcement'||!session?.user?.id||scheduleBusy)return;
    const body=scheduleDraft.trim();
    let scheduledAt:Date;
    if(scheduleMode==='after'){
      const amount=Number(scheduleDelayAmount);
      const multiplier=scheduleDelayUnit==='minutes'?60_000:scheduleDelayUnit==='hours'?3_600_000:86_400_000;
      if(!Number.isInteger(amount)||amount<1||amount>365) {Alert.alert('Invalid delay','Enter a whole number between 1 and 365.');return;}
      scheduledAt=new Date(Date.now()+amount*multiplier);
    }else{
      scheduledAt=new Date(scheduleAtInput.trim().replace(' ','T'));
    }
    if(!body){Alert.alert('Message is empty','Enter the message you want Guftin to send later.');return;}
    if(!Number.isFinite(scheduledAt.getTime())||scheduledAt.getTime()<=Date.now()+5000){Alert.alert('Choose a future time','Select a date and time at least a few seconds from now.');return;}
    setScheduleBusy(true);
    try{
      const envelope=await encryptConversationText(active.id,body);
      await upgrade20.createScheduledMessage({conversation_id:active.id,body_envelope:envelope,message_type:'text',scheduled_at:scheduledAt.toISOString()});
      setScheduleComposerOpen(false);setScheduleDraft('');setScheduleAtInput('');setDraft('');
      Alert.alert('Message scheduled','Your encrypted message is saved on Guftin servers. It will be sent automatically at the selected time, even if this phone is offline or you sign out.');
      if(scheduledMessagesOpen)void loadScheduledMessages();
    }catch(error:any){Alert.alert('Message not scheduled',error?.message||'Please try again.');}
    finally{setScheduleBusy(false);}
  };

  const loadAdvancedFeatureCenter=async()=>{
    if(!session?.user?.id)return;
    setAdvancedCenterLoading(true);
    const checks:Array<{label:string;detail:string;load:()=>Promise<any>}>=[
      {label:'Encrypted backups',detail:'Encrypted backup records',load:()=>upgrade20.listEncryptedBackups()},
      {label:'Scheduled messages',detail:'Queued and scheduled messages',load:()=>upgrade20.listScheduledMessages()},
      {label:'Chat folders',detail:'Your saved chat folders',load:()=>upgrade20.listChatFolders()},
      {label:'Communities',detail:'Communities available to your account',load:()=>upgrade20.listCommunities()},
      {label:'Business quick replies',detail:'Your saved quick replies',load:()=>upgrade20.listQuickReplies()},
      {label:'Linked encryption devices',detail:'Registered encryption devices',load:()=>upgrade20.listEncryptionDevices()},
      {label:'Blocked accounts',detail:'Accounts you have blocked',load:()=>upgrade20.listBlockedUsers()},
      {label:'Your reports',detail:'Reports submitted from your account',load:()=>upgrade20.listMyReports()},
      {label:'Your appeals',detail:'Appeals submitted from your account',load:()=>upgrade20.listMyAppeals()}
    ];
    const results=await Promise.all(checks.map(async item=>{try{const data=await item.load();return {label:item.label,detail:item.detail,count:Array.isArray(data)?data.length:(data?1:0),ok:true};}catch(error:any){return {label:item.label,detail:error?.message||'This feature is not available for this account yet.',count:0,ok:false};}}));
    setAdvancedCenterRows(results);
    setAdvancedCenterLoading(false);
  };

  const savePrivacyPreferences=async(patch:any)=>{
    if(!session?.user?.id)return false;
    const payload={
      user_id:session.user.id,
      last_seen_visibility:lastSeenVisibility,
      online_visibility:onlineVisibility?'everyone':'nobody',
      profile_photo_visibility:profilePhotoVisibility,
      about_visibility:aboutVisibility,
      read_receipts_enabled:showReadReceipts,
      group_invites_visibility:'contacts',
      ...patch,
      updated_at:new Date().toISOString()
    };
    const cacheKey='guftin-cache-privacy-settings:'+session.user.id;
    try{await AsyncStorage.setItem(cacheKey,JSON.stringify(payload));}
    catch(error:any){Alert.alert('Privacy setting not saved locally',error?.message||'Phone storage is unavailable.');return false;}
    if(!onlineRef.current){
      await AsyncStorage.setItem('guftin-pending-privacy-settings:'+session.user.id,'1').catch(()=>{});
      return true;
    }
    const {error}=await supabase.from('kc_user_privacy_settings').upsert(payload,{onConflict:'user_id'});
    if(error){
      await AsyncStorage.setItem('guftin-pending-privacy-settings:'+session.user.id,'1').catch(()=>{});
      if(!isConnectivityFailure(error))Alert.alert('Privacy setting saved on this phone; server sync will retry when online.',error.message);
      return true;
    }
    await AsyncStorage.removeItem('guftin-pending-privacy-settings:'+session.user.id).catch(()=>{});
    return true;
  };

  const choosePrivacyVisibility=(setting:'last_seen_visibility'|'profile_photo_visibility'|'about_visibility',label:string,current:string,setValue:(v:any)=>void)=>{
    const options=['everyone','contacts','nobody','selected'];
    Alert.alert(label,'Who can see this information?',[
      ...options.map(value=>({text:(value===current?'✓ ':'')+value[0].toUpperCase()+value.slice(1),onPress:()=>void (async()=>{
        const updated=await savePrivacyPreferences({[setting]:value});
        if(updated)setValue(value);
      })()})),
      {text:'Cancel',style:'cancel'}
    ]);
  };

  useEffect(()=>{
    let mounted=true;
    if(!session?.user?.id){setPrivacySettingsLoaded(false);return;}
    const cacheKey='guftin-cache-privacy-settings:'+session.user.id;
    void (async()=>{
      try{
        const cachedRaw=await AsyncStorage.getItem(cacheKey);
        if(cachedRaw){
          const cached=JSON.parse(cachedRaw);
          if(cached&&mounted){
            setLastSeenVisibility(cached.last_seen_visibility||'contacts');
            setOnlineVisibility(cached.online_visibility!=='nobody');
            setProfilePhotoVisibility(cached.profile_photo_visibility||'everyone');
            setAboutVisibility(cached.about_visibility||'everyone');
            setShowReadReceipts(cached.read_receipts_enabled!==false);
            setPrivacySettingsLoaded(true);
          }
        }
      }catch(error:any){console.warn('Privacy settings cache could not be read:',error?.message||error);}
      if(!onlineRef.current){if(mounted)setPrivacySettingsLoaded(true);return;}
      const {data,error}=await supabase.from('kc_user_privacy_settings')
        .select('last_seen_visibility,online_visibility,profile_photo_visibility,about_visibility,read_receipts_enabled')
        .eq('user_id',session.user.id).maybeSingle();
      if(error){
        console.warn('Privacy settings could not be refreshed:',error.message);
        if(mounted)setPrivacySettingsLoaded(true);
        return;
      }
      if(data){
        if(mounted){
          setLastSeenVisibility(data.last_seen_visibility||'contacts');
          setOnlineVisibility(data.online_visibility!=='nobody');
          setProfilePhotoVisibility(data.profile_photo_visibility||'everyone');
          setAboutVisibility(data.about_visibility||'everyone');
          setShowReadReceipts(data.read_receipts_enabled!==false);
          void AsyncStorage.setItem(cacheKey,JSON.stringify(data)).catch(()=>{});
        }
      }else{
        const {error:insertError}=await supabase.from('kc_user_privacy_settings').insert({user_id:session.user.id});
        if(insertError)console.warn('Default privacy settings could not be created:',insertError.message);
      }
      if(mounted)setPrivacySettingsLoaded(true);
    })();
    return ()=>{mounted=false;};
  },[session?.user?.id]);

  useEffect(()=>{
    if(!session?.user?.id||!isOnline)return;
    let active=true;
    const syncPendingPrivacy=async()=>{
      const pendingKey='guftin-pending-privacy-settings:'+session.user.id;
      try{
        if(await AsyncStorage.getItem(pendingKey)!=='1')return;
        const raw=await AsyncStorage.getItem('guftin-cache-privacy-settings:'+session.user.id);
        if(!raw)return;
        const cached=JSON.parse(raw);
        const {error}=await supabase.from('kc_user_privacy_settings')
          .upsert({...cached,user_id:session.user.id,updated_at:new Date().toISOString()},{onConflict:'user_id'});
        if(!error&&active)await AsyncStorage.removeItem(pendingKey);
        else if(error&&!isConnectivityFailure(error))console.warn('Offline privacy settings sync:',error.message);
      }catch(error:any){console.warn('Offline privacy settings remain queued:',error?.message||error);}
    };
    void syncPendingPrivacy();
    return()=>{active=false;};
  },[isOnline,session?.user?.id]);

  const removeSavedItem=async(id:string)=>{
    if(!session?.user?.id)return;
    const {error}=await supabase.from('kc_saved_items').delete().eq('id',id).eq('user_id',session.user.id);
    if(error){Alert.alert('Could not remove saved item',error.message);return;}
    setSavedItems((items:any[])=>items.filter(item=>item.id!==id));
  };

  const loadRegisteredDevices=async()=>{
    if(!session?.user?.id)return;
    setDevicesLoading(true);
    try{
      const {data,error}=await supabase.from('kc_e2ee_devices')
        .select('id,device_label,platform,created_at,last_active_at,revoked_at')
        .eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(50);
      if(error)throw error;
      setRegisteredDevices(data||[]);
    }catch(error:any){Alert.alert('Devices unavailable',error?.message||'Could not load registered devices.');}
    finally{setDevicesLoading(false);}
  };

  const revokeEncryptionDevice=async(device:any)=>{
    if(!session?.user?.id||!device?.id||device.id===deviceIdentity?.deviceId)return;
    Alert.alert('Revoke encryption device?','This device will stop receiving newly encrypted messages. It will not erase its local chat history or remotely sign out its Supabase session.',[
      {text:'Cancel',style:'cancel'},
      {text:'Revoke device',style:'destructive',onPress:()=>void (async()=>{
        const {error}=await supabase.from('kc_e2ee_devices')
          .update({revoked_at:new Date().toISOString()})
          .eq('id',device.id).eq('user_id',session.user.id).is('revoked_at',null);
        if(error){Alert.alert('Device not revoked',error.message);return;}
        conversationE2eeRosterCache.current.clear();
        conversationE2eeRosterRequests.current.clear();
        await loadRegisteredDevices();
      })()}
    ]);
  };

  const loadChatFolders=async()=>{
    if(!session?.user?.id)return;
    // Keep the standard folders present for every account; users only need to
    // add chats, while still being free to create their own extra folders.
    const defaults=[
      {user_id:session.user.id,title:'Unread',color:'#64748b',sort_order:0},
      {user_id:session.user.id,title:'Friends',color:'#0ea5e9',sort_order:1},
      {user_id:session.user.id,title:'Groups',color:'#8b5cf6',sort_order:2},
      {user_id:session.user.id,title:'Important',color:'#f59e0b',sort_order:3}
    ];
    const {error:seedError}=await supabase.from('kc_chat_folders').upsert(defaults,{onConflict:'user_id,title',ignoreDuplicates:true});
    if(seedError)console.warn('Default chat folders could not be ensured:',seedError.message);
    const {data,error}=await supabase.from('kc_chat_folders')
      .select('id,title,color,sort_order,items:kc_chat_folder_items(conversation_id)')
      .eq('user_id',session.user.id).order('sort_order',{ascending:true});
    if(error){console.warn('Chat folders could not load:',error.message);return;}
    setChatFolders((data||[]).map((folder:any)=>({...folder,conversation_ids:(folder.items||[]).map((item:any)=>item.conversation_id)})));
  };

  const saveChatInFolder=async(folderId:string,chat:Chat)=>{
    if(!session?.user?.id)return;
    const {error}=await supabase.from('kc_chat_folder_items').upsert(
      {folder_id:folderId,user_id:session.user.id,conversation_id:chat.id},
      {onConflict:'folder_id,conversation_id'}
    );
    if(error){Alert.alert('Could not add chat to folder',error.message);return;}
    await loadChatFolders();
  };

  const chooseChatFolder=(chat:Chat)=>{
    const choices:any[]=chatFolders.map((folder:any)=>({
      text:folder.title,
      onPress:()=>void saveChatInFolder(folder.id,chat)
    }));
    choices.push({text:'＋ Create new folder',onPress:()=>{setFolderTargetChat(chat);setFolderTitle('');setFolderModalVisible(true);}});
    choices.push({text:'Cancel',style:'cancel'});
    Alert.alert('Add chat to folder',chat.name,choices);
  };

  const toggleChatShortcut=async(chat:Chat)=>{
    if(!session?.user?.id)return;
    const existed=chatShortcutIds.includes(chat.id);
    const next=existed?chatShortcutIds.filter(id=>id!==chat.id):[...chatShortcutIds,chat.id];
    setChatShortcutIds(next);
    try{await AsyncStorage.setItem('guftin-chat-shortcuts:'+session.user.id,JSON.stringify(next));}
    catch(error:any){setChatShortcutIds(chatShortcutIds);Alert.alert('Shortcut not saved',error?.message||'Please try again.');return;}
    Alert.alert(existed?'Shortcut removed':'Shortcut added',existed?'This chat was removed from Quick shortcuts.':'This chat is now available in Quick shortcuts at the top of your chat list.');
  };

  const createChatFolder=async()=>{
    const title=folderTitle.trim();
    if(!session?.user?.id||!title)return;
    if(title.length>40){Alert.alert('Folder name too long','Use up to 40 characters.');return;}
    const {data,error}=await supabase.from('kc_chat_folders')
      .insert({user_id:session.user.id,title,color:'emerald',sort_order:chatFolders.length})
      .select('id').single();
    if(error){Alert.alert('Could not create folder',error.message);return;}
    if(folderTargetChat)await saveChatInFolder(data.id,folderTargetChat);
    else await loadChatFolders();
    setFolderModalVisible(false);setFolderTitle('');setFolderTargetChat(null);
  };

  const reportMessage=async(
    item:Message,
    reason:'spam'|'scam'|'harassment'|'impersonation'|'suspicious_link'|'other',
    evidenceSnapshot:any[]=[]
  )=>{
    if(!session?.user?.id||!item.sender_id||item.mine)return;
    const safeSnapshot=(Array.isArray(evidenceSnapshot)?evidenceSnapshot:[]).slice(-10).map((entry:any)=>({
      id:String(entry.id||'').slice(0,80),
      sender_id:typeof entry.sender_id==='string'?entry.sender_id:null,
      body:typeof entry.body==='string'?(entry.body.startsWith(E2EE_PREFIX)?'Encrypted message (content unavailable on this device)':entry.body.slice(0,1600)):null,
      message_type:String(entry.message_type||'text').slice(0,24),
      created_at:entry.created_at||null,
      mine:entry.mine===true
    })).filter((entry:any)=>entry.id);
    if(!safeSnapshot.some((entry:any)=>entry.id===item.id))safeSnapshot.push({
      id:item.id,sender_id:item.sender_id,
      body:typeof item.body==='string'?(item.body.startsWith(E2EE_PREFIX)?'Encrypted message (content unavailable on this device)':item.body.slice(0,1600)):null,
      message_type:item.message_type||'text',created_at:item.created_at||null,mine:false
    });
    Alert.alert('Submit report for review?','Your report will include the selected message and up to 9 recent messages from this chat. Only the Guftin Official review team can view this evidence.',[
      {text:'Cancel',style:'cancel'},
      {text:'Submit report',onPress:()=>void (async()=>{
        const {error}=await supabase.from('kc_spam_reports').insert({
          reporter_id:session.user.id,target_user_id:item.sender_id,message_id:item.id,reason,evidence_snapshot:safeSnapshot
        });
        if(error){Alert.alert('Report not sent',error.message||'Please try again.');return;}
        Alert.alert('Report submitted','Your report and the selected chat context have been sent for review.');
      })()}
    ]);
  };

  const reportCurrentChat=async(chat:Chat)=>{
    if(!session?.user?.id||!isGuftinUuid(chat.id)){Alert.alert('Report unavailable','Open this conversation while connected to the internet, then try again.');return;}
    try{
      const {data,error}=await supabase.from('kc_messages')
        .select('id,conversation_id,sender_id,body,message_type,attachment_url,created_at,edited_at,deleted_at')
        .eq('conversation_id',chat.id).neq('sender_id',session.user.id).is('deleted_at',null)
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1);
      if(error)throw error;
      const latest=(data||[])[0];
      if(!latest?.id||!latest.sender_id){Alert.alert('Nothing to report','There is no recent message from another participant to attach to this report.');return;}
      const visibleMessages=messages[chat.id]||[];
      const evidenceSnapshot=visibleMessages.slice(-10).map((entry:any)=>({
        id:entry.id,sender_id:entry.sender_id,body:entry.body,message_type:entry.message_type,
        created_at:entry.created_at,mine:entry.mine===true
      }));
      const visibleReportedMessage=visibleMessages.find((entry:any)=>entry.id===latest.id);
      const reportTarget=(visibleReportedMessage||latest) as Message;
      const reasons:any[]=[
        {text:'Spam',onPress:()=>void reportMessage({...reportTarget,mine:false},'spam',evidenceSnapshot)},
        {text:'Scam or fraud',onPress:()=>void reportMessage({...reportTarget,mine:false},'scam',evidenceSnapshot)},
        {text:'Harassment',onPress:()=>void reportMessage({...reportTarget,mine:false},'harassment',evidenceSnapshot)},
        {text:'Impersonation',onPress:()=>void reportMessage({...reportTarget,mine:false},'impersonation',evidenceSnapshot)},
        {text:'Suspicious link',onPress:()=>void reportMessage({...reportTarget,mine:false},'suspicious_link',evidenceSnapshot)},
        {text:'Other',onPress:()=>void reportMessage({...reportTarget,mine:false},'other',evidenceSnapshot)},
        {text:'Cancel',style:'cancel'}
      ];
      Alert.alert('Report conversation','Choose a reason. The selected message and recent chat context are sent only after you confirm.',reasons);
    }catch(error:any){Alert.alert('Report unavailable',error?.message||'Please try again.');}
  };

  const loadOfficialReports=async()=>{
    if(!canManageOfficialBadges||!officialOwnerId||session?.user?.id!==officialOwnerId)return;
    setOfficialReportsLoading(true);setOfficialReportsError('');
    try{
      const {data,error}=await supabase.from('kc_spam_reports')
        .select('id,reporter_id,target_user_id,message_id,reason,details,status,evidence_snapshot,created_at')
        .order('created_at',{ascending:false}).limit(100);
      if(error)throw error;
      const rows=(data||[]) as any[];
      const profileIds=[...new Set(rows.flatMap((row:any)=>[
        row.reporter_id,row.target_user_id,
        ...(Array.isArray(row.evidence_snapshot)?row.evidence_snapshot.map((entry:any)=>entry?.sender_id):[])
      ]).filter((id:any)=>typeof id==='string'))] as string[];
      const profileResult=profileIds.length
        ?await supabase.rpc('kc_official_report_profiles',{p_user_ids:profileIds})
        :{data:[],error:null};
      if(profileResult.error)throw profileResult.error;
      const profileMap:Record<string,any>={};
      (profileResult.data||[]).forEach((row:any)=>{profileMap[row.id]=row;});
      setOfficialReportProfiles(profileMap);setOfficialReports(rows);
    }catch(error:any){setOfficialReportsError(error?.message||'Could not load reports.');setOfficialReports([]);}
    finally{setOfficialReportsLoading(false);}
  };

  const openOfficialReportsGate=()=>{
    if(!canManageOfficialBadges||!officialOwnerId||session?.user?.id!==officialOwnerId){
      Alert.alert('Official access only','Only the verified Guftin Official owner can open this report center.');return;
    }
    setOfficialReportsPassword('');setOfficialReportsError('');setOfficialReportsPasswordOpen(true);
  };

  const unlockOfficialReports=async()=>{
    if(!canManageOfficialBadges||!officialOwnerId||session?.user?.id!==officialOwnerId){
      setOfficialReportsError('This setting is only available to the verified Guftin Official owner.');return;
    }
    if(!officialReportsPassword){setOfficialReportsError('Enter the Guftin Official account password.');return;}
    if(officialReportsPasswordBusy)return;
    setOfficialReportsPasswordBusy(true);setOfficialReportsError('');
    const isolatedAuth=createIsolatedAuthClient();
    try{
      const {data,error}=await isolatedAuth.auth.signInWithPassword({email:'guftinofficle@gmail.com',password:officialReportsPassword});
      if(error||data?.user?.id!==session.user.id||!data?.session?.access_token)throw new Error('The Guftin Official account password did not match.');
      try{await isolatedAuth.auth.signOut();}catch{}
      setOfficialReportsPasswordOpen(false);setOfficialReportsPassword('');setOfficialReportsError('');
      setOfficialReportsOpen(true);await loadOfficialReports();
    }catch(error:any){setOfficialReportsError(error?.message||'Could not verify the Official account password.');}
    finally{try{await isolatedAuth.auth.signOut();}catch{}setOfficialReportsPasswordBusy(false);}
  };

  const updateOfficialReportStatus=async(reportId:string,status:'reviewing'|'resolved'|'dismissed')=>{
    if(!canManageOfficialBadges||!officialOwnerId||session?.user?.id!==officialOwnerId)return;
    try{
      const {error}=await supabase.from('kc_spam_reports').update({status}).eq('id',reportId);
      if(error)throw error;
      setOfficialReports(rows=>rows.map(row=>row.id===reportId?{...row,status}:row));
    }catch(error:any){Alert.alert('Report status not saved',error?.message||'Please try again.');}
  };

  const formatOfficialReportText=(report:any)=>{
    const reporter=officialReportProfiles[report.reporter_id],target=officialReportProfiles[report.target_user_id];
    const evidence=Array.isArray(report.evidence_snapshot)?report.evidence_snapshot:[];
    return [
      'GUFTIN OFFICIAL REPORT','Report: '+report.id,
      'Reported by: '+(reporter?.username?'@'+reporter.username:report.reporter_id),
      'Reported account: '+(target?.username?'@'+target.username:(report.target_user_id||'Unknown')),
      'Reason: '+report.reason,'Status: '+report.status,
      ...evidence.map((entry:any)=>{
        const sender=officialReportProfiles[entry.sender_id];
        return (sender?.username?'@'+sender.username:(entry.mine?'Reporter':'Chat participant'))+': '+(entry.body||'['+(entry.message_type||'message')+']');
      })
    ].join('\n');
  };

  const copyOfficialReport=async(report:any)=>{
    try{
      await Clipboard.setStringAsync(formatOfficialReportText(report));
      Alert.alert('Report copied','Report details and available chat evidence were copied to the clipboard.');
    }catch(error:any){
      Alert.alert('Could not copy report',error?.message||'Please try again.');
    }
  };

  const shareOfficialReport=async(report:any)=>{
    try{await Share.share({title:'Guftin report details',message:formatOfficialReportText(report)});}
    catch(error:any){Alert.alert('Could not share report',error?.message||'Please try again.');}
  };

  const startEditMessage=(item:Message)=>{
    if(active?.kind==='channel'||active?.kind==='announcement'||!item.mine||item.message_type!=='text'||item.deleted_at||item.pending)return;
    if(Date.now()-new Date(item.created_at).getTime()>15*60*1000){Alert.alert('Edit time expired','Messages can only be edited for 15 minutes after sending.');return;}
    setEditingMessage(item);setEditDraft(item.body||'');setEditModalVisible(true);
  };

  const saveEditedMessage=async()=>{
    const item=editingMessage;
    const body=editDraft.trim();
    if(!item||!session?.user?.id||!deviceIdentity||editBusy)return;
    if(!body){Alert.alert('Message is empty','Enter the updated message text.');return;}
    if(Date.now()-new Date(item.created_at).getTime()>15*60*1000){Alert.alert('Edit time expired','Messages can only be edited for 15 minutes after sending.');return;}
    setEditBusy(true);
    try{
      const {data:members,error:membersError}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',item.conversation_id);
      if(membersError)throw membersError;
      const memberIds=[...new Set((members||[]).map((row:any)=>row.user_id))] as string[];
      if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');
      const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices').select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
      if(devicesError)throw devicesError;
      const registeredUsers=new Set((devices||[]).map((device:any)=>device.user_id));
      if(memberIds.some(id=>!registeredUsers.has(id)))throw new Error('Every conversation member must have a registered encryption device before this message can be edited.');
      const encryptedBody=encryptMessageForDevices(body,devices||[],deviceIdentity);
      const {data,error}=await supabase.rpc('kc_edit_message',{p_message_id:item.id,p_new_body_envelope:encryptedBody});
      if(error)throw error;
      const editedAt=typeof data==='string'?data:new Date().toISOString();
      setMessages(prev=>({...prev,[item.conversation_id]:(prev[item.conversation_id]||[]).map(message=>message.id===item.id?{...message,body,edited_at:editedAt}:message)}));
      const currentConversationMessages=messages[item.conversation_id]||[];
      if(currentConversationMessages[currentConversationMessages.length-1]?.id===item.id)setChats(prev=>prev.map(chat=>chat.id===item.conversation_id?{...chat,last:body}:chat));
      setEditModalVisible(false);setEditingMessage(null);setEditDraft('');
      Alert.alert('Message edited','Your encrypted message was updated. Previous versions are retained in edit history.');
    }catch(error:any){Alert.alert('Message not edited',error?.message||'Please try again.');}
    finally{setEditBusy(false);}
  };

  const loadMessageEditHistory=async(item:Message)=>{
    if(!deviceIdentity){Alert.alert('Secure device unavailable','Your local encryption key is not ready.');return;}
    setEditHistoryLoading(true);
    try{
      const rows:any[]=(await upgrade20.listMessageEditHistory(item.id)) as any[];
      const mapped=rows.map((row:any)=>{
        const open=(value:string)=>{try{return value?.startsWith(E2EE_PREFIX)?decryptMessageForDevice(value,deviceIdentity):'Encrypted history entry';}catch{return 'Could not decrypt this history entry on this device.';}};
        return {id:row.id,edited_at:row.edited_at,previous:open(row.previous_body_envelope),updated:open(row.new_body_envelope)};
      });
      setEditHistoryRows(mapped);setEditHistoryVisible(true);
    }catch(error:any){Alert.alert('Edit history unavailable',error?.message||'Please try again.');}
    finally{setEditHistoryLoading(false);}
  };

  const encryptConversationText=async(conversationId:string,plainText:string)=>{
    if(!session?.user?.id||!deviceIdentity)throw new Error('Secure chat is not ready.');
    const {data:members,error:membersError}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',conversationId);
    if(membersError)throw membersError;
    const memberRows:any[]=(members||[]) as any[];
    const memberIds=[...new Set(memberRows.map((row:any)=>row.user_id))] as string[];
    if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this group.');
    const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices').select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
    if(devicesError)throw devicesError;
    const registeredUsers=new Set((devices||[]).map((device:any)=>device.user_id));
    if(memberIds.some(id=>!registeredUsers.has(id)))throw new Error('Every group member must register a secure device before creating an encrypted poll.');
    return encryptMessageForDevices(plainText,devices||[],deviceIdentity);
  };

  const loadGroupPolls=async(conversationId:string)=>{
    if(!session?.user?.id||!deviceIdentity)return;
    setGroupCollabLoading(true);
    try{
      const rows:any[]=(await upgrade20.listPolls(conversationId)) as any[];
      const mapped=rows.map((poll:any)=>{
        const open=(value:string)=>{try{return value?.startsWith(E2EE_PREFIX)?decryptMessageForDevice(value,deviceIdentity):'Encrypted poll';}catch{return 'Could not decrypt poll on this device.';}};
        const votes=Array.isArray(poll.kc_poll_votes)?poll.kc_poll_votes:[];
        const options=(poll.kc_poll_options||[]).slice().sort((a:any,b:any)=>a.sort_order-b.sort_order).map((option:any)=>({id:option.id,label:open(option.option_envelope),voteCount:votes.filter((vote:any)=>vote.option_id===option.id).length}));
        return {...poll,question:open(poll.question_envelope),options,myVoteOptionIds:votes.filter((vote:any)=>vote.user_id===session.user.id).map((vote:any)=>vote.option_id)};
      });
      setGroupPolls(mapped);
    }catch(error:any){console.warn('Group polls could not load:',error?.message||error);setGroupPolls([]);}
    finally{setGroupCollabLoading(false);}
  };

  const loadGroupEvents=async(conversationId:string)=>{
    if(!session?.user?.id||!deviceIdentity)return;
    try{
      const rows:any[]=(await upgrade20.listGroupEvents(conversationId)) as any[];
      const open=(value:string)=>{try{return value?.startsWith(E2EE_PREFIX)?decryptMessageForDevice(value,deviceIdentity):'Encrypted event';}catch{return 'Could not decrypt event on this device.';}};
      setGroupEvents(rows.map((event:any)=>({...event,title:open(event.title_envelope),details:event.details_envelope?open(event.details_envelope):''})));
    }catch(error:any){console.warn('Group events could not load:',error?.message||error);setGroupEvents([]);}
  };

  const createGroupEvent=async()=>{
    if(!active||active.kind!=='group'||eventBusy)return;
    const title=eventTitle.trim();
    const startsAt=new Date(eventStartsAt.trim().replace(' ','T'));
    if(!title||!Number.isFinite(startsAt.getTime())||startsAt.getTime()<=Date.now()){Alert.alert('Check event details','Enter a title and a future local date/time, for example 2026-11-25 18:30.');return;}
    setEventBusy(true);
    try{
      const titleEnvelope=await encryptConversationText(active.id,title);
      const detailsEnvelope=eventDetails.trim()?await encryptConversationText(active.id,eventDetails.trim()):null;
      await upgrade20.createGroupEvent({conversation_id:active.id,title_envelope:titleEnvelope,details_envelope:detailsEnvelope,starts_at:startsAt.toISOString(),reminder_minutes:eventReminderMinutes});
      setEventTitle('');setEventDetails('');setEventStartsAt('');setEventReminderMinutes(15);setEventCreateVisible(false);
      await loadGroupEvents(active.id);
      Alert.alert('Event created','Your encrypted group event has been added.');
    }catch(error:any){Alert.alert('Event not created',error?.message||'Please try again.');}
    finally{setEventBusy(false);}
  };

  const respondToGroupEvent=async(eventId:string,response:'going'|'maybe'|'not_going')=>{
    if(!active||active.kind!=='group')return;
    try{await upgrade20.respondToGroupEvent(eventId,response);await loadGroupEvents(active.id);}
    catch(error:any){Alert.alert('Response not saved',error?.message||'Please try again.');}
  };

  const cancelGroupEvent=async(eventId:string)=>{
    if(!active||active.kind!=='group')return;
    Alert.alert('Cancel group event?','Members will no longer see this event as active.',[{text:'Keep event',style:'cancel'},{text:'Cancel event',style:'destructive',onPress:()=>void (async()=>{try{await upgrade20.cancelGroupEvent(eventId);await loadGroupEvents(active.id);}catch(error:any){Alert.alert('Event not cancelled',error?.message||'Please try again.');}})()}]);
  };

  const createGroupPoll=async()=>{
    if(!active||active.kind!=='group'||pollBusy)return;
    const question=pollQuestion.trim();
    const options=pollOptionsText.split('\n').map(value=>value.trim()).filter(Boolean);
    if(!question||options.length<2||options.length>12){Alert.alert('Poll needs more information','Enter a question and between 2 and 12 options, one per line.');return;}
    setPollBusy(true);
    try{
      const questionEnvelope=await encryptConversationText(active.id,question);
      const optionEnvelopes=await Promise.all(options.map(option=>encryptConversationText(active.id,option)));
      await upgrade20.createPoll({conversation_id:active.id,question_envelope:questionEnvelope,options:optionEnvelopes,allows_multiple:pollAllowsMultiple});
      setPollQuestion('');setPollOptionsText('');setPollAllowsMultiple(false);setPollCreateVisible(false);
      await loadGroupPolls(active.id);
      Alert.alert('Poll created','Your encrypted group poll is now available to group members.');
    }catch(error:any){Alert.alert('Poll not created',error?.message||'Please try again.');}
    finally{setPollBusy(false);}
  };

  const voteInGroupPoll=async(pollId:string,optionId:string)=>{
    if(!active||active.kind!=='group')return;
    try{await upgrade20.castPollVote(pollId,optionId);await loadGroupPolls(active.id);}
    catch(error:any){Alert.alert('Vote not saved',error?.message||'This poll may be closed or you may have already voted.');}
  };

  useEffect(()=>{
    if(active?.kind==='group'&&deviceIdentity){void loadGroupPolls(active.id);void loadGroupEvents(active.id);}
    else{setGroupPolls([]);setGroupEvents([]);}
  },[active?.id,active?.kind,deviceIdentity?.deviceId,session?.user?.id]);

  const MESSAGE_REACTION_CHOICES=['❤️','😂','👍','😮','🔥','👏','🎉','✨','🥳','💯'];
  useEffect(()=>{
    if(!active?.id||!session?.user?.id)return;
    const ids=(messages[active.id]||[]).filter(m=>!m.pending&&!m.deleted_at).map(m=>m.id);
    if(!ids.length){setMessageReactions({});return;}
    let mounted=true;
    const refresh=async()=>{const {data,error}=await supabase.from('kc_message_reactions').select('id,message_id,user_id,reaction').in('message_id',ids);if(!mounted||error)return;const grouped:Record<string,any[]>={};for(const row of data||[])(grouped[row.message_id]??=[]).push(row);setMessageReactions(grouped);};
    void refresh();
    const realtime=supabase.channel('guftin-message-reactions-'+active.id).on('postgres_changes',{event:'*',schema:'public',table:'kc_message_reactions',filter:'conversation_id=eq.'+active.id},()=>void refresh()).subscribe();
    return()=>{mounted=false;void supabase.removeChannel(realtime);};
  },[active?.id,session?.user?.id,(messages[active?.id||'']||[]).map(m=>m.id).join('|')]);
  const toggleMessageReaction=async(item:Message,reaction:string)=>{
    if(!session?.user?.id||!item?.id||item.pending||item.deleted_at)return;
    const existing=(messageReactions[item.id]||[]).find(row=>row.user_id===session.user.id&&row.reaction===reaction);
    if(existing){const {error}=await supabase.from('kc_message_reactions').delete().eq('id',existing.id).eq('user_id',session.user.id);if(error){Alert.alert('Reaction not removed',error.message);return;}setMessageReactions(prev=>({...prev,[item.id]:(prev[item.id]||[]).filter(row=>row.id!==existing.id)}));}
    else{const {data,error}=await supabase.from('kc_message_reactions').insert({conversation_id:item.conversation_id,message_id:item.id,user_id:session.user.id,reaction}).select('id,message_id,user_id,reaction').single();if(error){Alert.alert('Reaction not sent',error.message);return;}setMessageReactions(prev=>({...prev,[item.id]:[...(prev[item.id]||[]),data]}));}
  };
  const shareSelectedMessage=async(label:string)=>{if(!selectedMessage)return;try{await Share.share({message:selectedMessage.body||selectedMessage.message_type||'Guftin message'});}catch(error:any){Alert.alert(label+' unavailable',error?.message||'Please try again.');}};
  const openForwardPicker=(item:Message)=>{
    if(item.message_type!=='text'){
      Alert.alert('Forward media unavailable','In-chat forwarding currently supports text messages. Media forwarding needs a separate encrypted upload to the selected conversation.');
      return;
    }
    setForwardingMessage(item);
    setForwardSearch('');
    setSelectedMessage(null);
    setForwardPickerOpen(true);
  };
  const forwardMessageToChat=async(target:Chat)=>{
    const source=forwardingMessage;
    if(!source||!session?.user?.id)return;
    try{
      if(!['direct','group'].includes(target.kind))throw new Error('Choose a direct chat or group to forward this message.');
      if(target.isOfficialDirect&&session.user.id!==officialOwnerId&&!target.officialApiEnabled)throw new Error('Replies are OFF for this Guftin Official chat.');
      const destination=target.kind==='direct'?await ensureActiveDirectConversation(target):target;
      if(!isGuftinUuid(destination.id))throw new Error('This chat is not ready to receive messages yet.');
      if(destination.kind==='direct')await assertDirectConversationAllowed(destination.id);
      else{
        const {data:members,error}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',destination.id);
        if(error)throw error;
        if(!(members||[]).some((member:any)=>member.user_id===session.user.id))throw new Error('You are no longer a member of this group.');
      }
      const sourceChat=chats.find(chat=>chat.id===source.conversation_id);
      const forwarded='Forwarded from '+(sourceChat?.name||'a Guftin chat')+':\n'+(source.body||'');
      await queueOfflineTextMessage(destination.id,forwarded,destination);
      setForwardPickerOpen(false);
      setForwardingMessage(null);
      Alert.alert('Message forwarded','Your message was added to '+destination.name+'.');
      void flushPendingMessagesRef.current?.();
    }catch(error:any){Alert.alert('Forward failed',error?.message||'Please try again.');}
  };

  const deleteMessage=async(item:Message)=>{
    if(!session)return;
    const hideForMe=async()=>{
      const {error}=await supabase.from('kc_message_hidden').insert({message_id:item.id,user_id:session.user.id});
      if(error&&error.code!=='23505'){Alert.alert('Message not deleted',error.message);return;}
      hiddenMessageIds.current.add(item.id);
      setMessages(prev=>({...prev,[item.conversation_id]:(prev[item.conversation_id]||[]).filter(m=>m.id!==item.id)}));
    };
    const deleteForEveryone=async()=>{
      const {data:storedMessage,error:lookupError}=await supabase.from('kc_messages').select('attachment_url').eq('id',item.id).eq('sender_id',session.user.id).maybeSingle();
      if(lookupError){Alert.alert('Message not deleted',lookupError.message);return;}
      const {error}=await supabase.rpc('kc_delete_message_for_everyone',{p_message_id:item.id});
      if(error){Alert.alert('Message not deleted',error.message);return;}
      setMessages(prev=>({...prev,[item.conversation_id]:(prev[item.conversation_id]||[]).filter(m=>m.id!==item.id)}));
      const attachmentPath=String(storedMessage?.attachment_url||'');
      if(attachmentPath&&attachmentPath.startsWith(session.user.id+'/')){
        const {error:storageError}=await supabase.storage.from('chat-media').remove([attachmentPath]);
        if(storageError)console.warn('Message removed but its stored media cleanup failed:',storageError.message);
      }
    };
    const options:any[]=[];
    if(active?.kind!=='channel'&&item.mine&&item.message_type==='text'&&!item.deleted_at&&!item.pending&&Date.now()-new Date(item.created_at).getTime()<=15*60*1000)options.push({text:'Edit message',onPress:()=>startEditMessage(item)});
    if(active?.kind!=='channel'&&item.mine&&item.edited_at)options.push({text:'View edit history',onPress:()=>void loadMessageEditHistory(item)});
    options.push({text:'Save to Saved Items',onPress:()=>void (async()=>{const {error}=await supabase.from('kc_saved_items').upsert({user_id:session.user.id,message_id:item.id,conversation_id:item.conversation_id},{onConflict:'user_id,message_id'});if(error){Alert.alert('Could not save message',error.message);return;}Alert.alert('Saved','This message is now in Saved Items.');})()});
    options.push({text:'Delete for me',onPress:()=>void hideForMe()});
    if(item.mine&&!item.deleted_at)options.push({text:'Delete for everyone',style:'destructive',onPress:()=>void deleteForEveryone()});
    if(!item.mine&&item.sender_id){
      options.push({text:'Report message',style:'destructive',onPress:()=>{
        const reasons:any[]=[
          {text:'Spam',onPress:()=>void reportMessage(item,'spam')},
          {text:'Scam or fraud',onPress:()=>void reportMessage(item,'scam')},
          {text:'Harassment',onPress:()=>void reportMessage(item,'harassment')},
          {text:'Impersonation',onPress:()=>void reportMessage(item,'impersonation')},
          {text:'Suspicious link',onPress:()=>void reportMessage(item,'suspicious_link')},
          {text:'Other',onPress:()=>void reportMessage(item,'other')},
          {text:'Cancel',style:'cancel'}
        ];
        Alert.alert('Report message','Choose the reason for your report.',reasons);
      }});
    }
    options.push({text:'Cancel',style:'cancel'});
    Alert.alert('Message options','Save, delete, or report this message.',options);
  };

  const joinCall=useCallback(async(call:any)=>{
    if(!call?.id||joiningCallIds.current.has(call.id))return;
    joiningCallIds.current.add(call.id);
    try{
      if(!session?.user?.id)throw new Error('Sign in to Guftin before joining this call.');
      const callIdentity=await ensureDeviceIdentity();
      const {data:callRecord,error:callRecordError}=await supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope,e2ee_key_envelopes')
        .eq('id',call.id).maybeSingle();
      if(callRecordError)throw callRecordError;
      if(!callRecord||callRecord.status!=='accepted')throw new Error('The call is no longer accepted.');
      const callScope=callRecord.call_scope||'direct';
      let nativeIncomingCall=false;
      if(callScope==='group'){
        const {data:participant,error:participantError}=await supabase.from('kc_call_participants')
          .select('status,role').eq('call_id',call.id).eq('user_id',session.user.id).maybeSingle();
        if(participantError)throw participantError;
        if(!participant||participant.status!=='accepted')throw new Error('Accept this group call before joining.');
        nativeIncomingCall=participant.role==='invitee';
      }else{
        nativeIncomingCall=callRecord.callee_id===session.user.id;
      }
      const e2eeKey=decryptCallKeyForDevice(callRecord.e2ee_key_envelopes,callIdentity);
      const {data,error}=await supabase.functions.invoke('livekit-token',{body:{call_id:call.id}});
      if(error)throw error;
      if(!data?.server_url||!data?.participant_token)throw new Error(data?.error||'The LiveKit token endpoint is not ready.');
      setLiveCall({id:call.id,callType:callRecord.call_type,callScope,serverUrl:data.server_url,token:data.participant_token,e2eeKey,nativeIncomingCall});
      // Mark Android Telecom active only after the secure media room connects.
      setIncomingCall(null);
      setOutgoingCall(null);
    }catch(e:any){
      let details=e?.message||'LiveKit credentials are missing or the call is no longer active.';
      try{
        const response=e?.context;
        if(response&&typeof response.clone==='function'){
          const body=await response.clone().json();
          if(typeof body?.error==='string'&&body.error.trim())details=body.error;
          if(Array.isArray(body?.missing)&&body.missing.length){
            details+=' Missing secrets: '+body.missing.filter((name:any)=>typeof name==='string').join(', ')+'.';
          }
        }
      }catch{}
      Alert.alert('Call could not connect',details);
      await supabase.from('kc_call_logs').update({status:'ended',ended_at:new Date().toISOString()}).eq('id',call.id);
      setIncomingCall(null);
      setOutgoingCall(null);
    }finally{
      joiningCallIds.current.delete(call.id);
    }
  },[session?.user?.id,ensureDeviceIdentity]);

  const syncNativeIncomingCallAction=(callId:string,status:'accepted'|'declined')=>{
    if(Platform.OS!=='android')return;
    try{
      if(status==='accepted')RNCallKeep.answerIncomingCall(callId);
      else RNCallKeep.rejectCall(callId);
    }catch(error:any){
      console.warn('Android Telecom call action sync:',error?.message||error);
    }
  };

  const respondToCall=useCallback(async(call:any,status:'accepted'|'declined')=>{
    if(!session||!call?.id)return;
    if((call.call_scope||'direct')==='group'){
      const {error}=await supabase.rpc('kc_answer_group_call',{p_call_id:call.id,p_status:status});
      if(error){Alert.alert('Group call action failed',error.message);return;}
      void dismissIncomingCallNotification(call.id);
      syncNativeIncomingCallAction(call.id,status);
      setIncomingCall(null);
      if(status==='accepted')await joinCall({...call,status:'accepted'});
      else setOutgoingCall(null);
      return;
    }
    const update:any={status};
    if(status==='accepted')update.started_at=new Date().toISOString();
    else update.ended_at=new Date().toISOString();
    const {error}=await supabase.from('kc_call_logs').update(update).eq('id',call.id);
    if(error){Alert.alert('Call action failed',error.message);return;}
    void dismissIncomingCallNotification(call.id);
    syncNativeIncomingCallAction(call.id,status);
    setIncomingCall(null);
    if(status==='accepted')await joinCall({...call,status:'accepted'});
    else setOutgoingCall(null);
  },[session?.user?.id,joinCall]);

  const acceptCallWhenReady=useCallback(async(call:any)=>{
    if(!session?.user?.id||!call?.id)return;
    setPendingCallAccept(call);
    try{
      await ensureDeviceIdentity();
      await respondToCall(call,'accepted');
    }catch(error:any){
      setIncomingCall(call);
      Alert.alert('Secure calling setup failed',error?.message||'This phone could not prepare its encrypted call keys. Check the connection and try again.');
    }finally{
      setPendingCallAccept(null);
    }
  },[session?.user?.id,ensureDeviceIdentity,respondToCall]);

  useEffect(()=>{
    if(!session){
      setLoading(false);setChats([]);setProfile(null);setProfileReady(false);setActive(null);return;
    }
    setProfileReady(false);
    void loadProfile();
    void loadInbox();
    if(onlineRef.current)void supabase.from('kc_profiles').update({is_online:true,last_seen_at:new Date().toISOString()}).eq('id',session.user.id);
    let realtimeConnected=false;
    const appState=AppState.addEventListener('change',(state)=>{
      if(onlineRef.current)void supabase.from('kc_profiles').update({is_online:onlineVisibility&&state==='active',last_seen_at:new Date().toISOString()}).eq('id',session.user.id);
      if(state==='active'){
        void loadInbox();
        if(activeConversationIdRef.current)void loadMessagesRef.current?.(activeConversationIdRef.current);
        void loadProfile();
        if(onlineRef.current){
          void flushPendingMessagesRef.current?.();
          void flushPendingMediaRef.current?.();
        }
      }
    });
    const channel=supabase.channel('kingchat-user-'+session.user.id)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'kc_messages'},async payload=>{
        const m=payload.new as any;
        // Channel posts are deliberately history-only for followers: do not
        // deliver new channel posts into the live inbox or download their media.
        const {data:channelPost}=await supabase.from('kc_channels').select('conversation_id').eq('conversation_id',m.conversation_id).maybeSingle();
        if(channelPost)return;
        const item=await resolveMessage(m);
        if(clearingConversationIds.current.has(m.conversation_id)||hiddenMessageIds.current.has(m.id))return;
        setMessages(prev=>{
          const old=prev[m.conversation_id]||[];
          return {...prev,[m.conversation_id]:old.some(x=>x.id===m.id)?old:[...old,item]};
        });
        if(m.sender_id!==session.user.id){
          void supabase.from('kc_conversation_members').update({hidden_at:null})
            .eq('conversation_id',m.conversation_id).eq('user_id',session.user.id);
          void supabase.from('kc_message_receipts').insert({message_id:m.id,user_id:session.user.id});
          if(showReadReceipts&&activeConversationIdRef.current===m.conversation_id){
            void supabase.rpc('kc_mark_conversation_read',{p_conversation_id:m.conversation_id});
          }
          if(mediaAutoDownload&&['image','video'].includes(m.message_type)){
            void saveMediaToGallery(item,false);
          }
        }
        scheduleInboxRefresh();
      })
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'kc_message_receipts'},payload=>{
        const receipt=payload.new as any;
        if(!receipt?.message_id||receipt.user_id===session.user.id)return;
        setDeliveredByMessage(prev=>({...prev,[receipt.message_id]:receipt.delivered_at||new Date().toISOString()}));
      })
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'kc_messages'},payload=>{
        const updated=payload.new as any;
        if(updated.deleted_at){
          setMessages(prev=>({...prev,[updated.conversation_id]:(prev[updated.conversation_id]||[]).map(item=>item.id===updated.id?{...item,deleted_at:updated.deleted_at,body:null,attachment_url:null}:item)}));
          scheduleInboxRefresh();
        }
      })
      .on('postgres_changes',{event:'DELETE',schema:'public',table:'kc_messages'},payload=>{
        const removed=payload.old as any;
        if(removed?.id){
          setMessages(prev=>Object.fromEntries(Object.entries(prev).map(([conversationId,items]:any)=>[conversationId,items.filter((item:any)=>item.id!==removed.id)])));
          scheduleInboxRefresh();
        }
      })
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'kc_conversation_members'},payload=>{
        const member=payload.new as any;
        if(member.conversation_id===activeConversationIdRef.current && member.user_id!==session.user.id){
          setPeerLastReadAt(member.last_read_at||null);
        }
        scheduleInboxRefresh();
      })
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'kc_profiles'},()=>{
        // Refresh names and signed avatar URLs immediately after a contact edits a profile.
        scheduleInboxRefresh();
      })
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_call_logs'},payload=>{
        const call=(payload.new||payload.old) as any;
        if(!call?.id)return;
        if(activeTabRef.current==='Calls')void loadCallHistory();
        const groupCall=(call.call_scope||'direct')==='group';
        const incoming=groupCall
          ?call.caller_id!==session.user.id&&call.status==='ringing'
          :call.callee_id===session.user.id&&call.status==='ringing';
        if(incoming){
          void (async()=>{
            let callerName='Guftin contact';
            try{
              const {data:callerProfile}=await supabase.from('kc_profiles')
                .select('display_name').eq('id',call.caller_id).maybeSingle();
              if(callerProfile?.display_name)callerName=callerProfile.display_name;
            }catch{}
            const incomingWithName={...call,caller_name:callerName};
            setIncomingCall(incomingWithName);
            await presentNativeIncomingCall({
              call_id:call.id,
              caller_id:call.caller_id,
              caller_name:callerName,
              call_type:call.call_type,
              call_scope:call.call_scope||'direct'
            });
          })();
        }
        if(call.caller_id===session.user.id&&call.status==='accepted'){
          void joinCall(call);
        }
        if(['declined','ended','missed','cancelled'].includes(call.status)){
          if(Platform.OS==='android'){
            void dismissIncomingCallNotification(call.id);
            RNCallKeep.endCall(call.id);
          }
          setIncomingCall((old:any)=>old?.id===call.id?null:old);
          setOutgoingCall((old:any)=>old?.id===call.id?null:old);
          setPendingCallAccept((old:any)=>old?.id===call.id?null:old);
          setLiveCall((old:any)=>old?.id===call.id?null:old);
        }
      }).subscribe((status,error)=>{
        if(status==='SUBSCRIBED'){
          realtimeConnected=true;
          console.log('Guftin realtime connected');
          if(onlineRef.current){
            void flushPendingMessagesRef.current?.();
            void flushPendingMediaRef.current?.();
          }
        }else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){
          realtimeConnected=false;
          console.warn('Guftin realtime unavailable; automatic sync will use polling.',error?.message||status);
        }
      });
    // Realtime is the fast path. Polling is a recovery path for devices or
    // projects where Postgres Changes is not enabled or the socket drops.
    const syncTimer=setInterval(()=>{
      if(AppState.currentState==='active'&&onlineRef.current){
        // Realtime already delivers changes immediately. Poll only when the
        // socket is unavailable, avoiding repeated full inbox queries on fast devices.
        if(autoSync&&!realtimeConnected){
          scheduleInboxRefresh();
          const conversationId=activeConversationIdRef.current;
          if(conversationId)void loadMessagesRef.current?.(conversationId);
        }
        void flushPendingMessagesRef.current?.();
        void flushPendingMediaRef.current?.();
      }
    },Math.max(15,syncIntervalSeconds)*1000);
    return ()=>{
      clearInterval(syncTimer);
      if(inboxRefreshTimer.current){clearTimeout(inboxRefreshTimer.current);inboxRefreshTimer.current=null;}
      appState.remove();
      void supabase.removeChannel(channel);
      setIncomingCall(null);setOutgoingCall(null);setLiveCall(null);
      void supabase.from('kc_profiles').update({is_online:false,last_seen_at:new Date().toISOString()}).eq('id',session.user.id);
    };
  },[session,loadProfile,loadInbox,loadCallHistory,resolveMessage,joinCall,respondToCall,acceptCallWhenReady,onlineVisibility,autoSync,syncIntervalSeconds,showReadReceipts,mediaAutoDownload,scheduleInboxRefresh]);

  useEffect(()=>{
    let mounted=true;
    const applyNetworkState=(state:any)=>{
      const online=state?.isConnected===true&&state?.isInternetReachable!==false;
      const wasOnline=onlineRef.current;
      onlineRef.current=online;
      if(mounted)setIsOnline(online);
      if(online&&mounted){
        void flushPendingMessagesRef.current?.();
        void flushPendingMediaRef.current?.();
        if(!wasOnline){
          void loadProfile();
          void loadInbox();
          if(activeConversationIdRef.current)void loadMessagesRef.current?.(activeConversationIdRef.current);
        }
      }
    };
    void NetInfo.fetch().then(applyNetworkState).catch(()=>{});
    const unsubscribe=NetInfo.addEventListener(applyNetworkState);
    return ()=>{
      mounted=false;
      unsubscribe();
    };
  },[loadProfile,loadInbox]);

  useEffect(()=>{
    let mounted=true;
    // Keep ads non-personalized and apply a conservative content rating.
    mobileAds().setRequestConfiguration({
      maxAdContentRating: MaxAdContentRating.G
    }).then(()=>mobileAds().initialize()).then(()=>{
      if(mounted)setAdsReady(true);
    }).catch(error=>console.warn('AdMob initialization failed:',error?.message||error));
    return ()=>{mounted=false;};
  },[]);

  useEffect(()=>{
    if(!session)return;
    const handleNotificationResponse=(response:any)=>{
      const responseId=response.notification?.request?.identifier;
      if(responseId&&handledNotificationResponses.current.has(responseId))return;
      if(responseId)handledNotificationResponses.current.add(responseId);
      const data=response.notification.request.content.data as any;
      const action=response.actionIdentifier;
      if(data?.type==='incoming_call'&&typeof data.call_id==='string'){
        void supabase.from('kc_call_logs').select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope')
          .eq('id',data.call_id).maybeSingle().then(async({data:call})=>{
            if(!call)return;
            const isGroup=(call.call_scope||data.call_scope)==='group';
            let participant:any=null;
            if(isGroup){
              const result=await supabase.from('kc_call_participants').select('status,role')
                .eq('call_id',call.id).eq('user_id',session.user.id).maybeSingle();
              if(result.error||!result.data)return;
              participant=result.data;
              if(!['ringing','invited','accepted'].includes(participant.status))return;
              if(!['ringing','accepted'].includes(call.status))return;
            }else if(call.status!=='ringing')return;
            setTab('Calls');
            if(action==='accept_call'){
              if(isGroup&&participant.status==='accepted')void joinCall(call);
              else void acceptCallWhenReady(call);
              return;
            }
            if(action==='decline_call'){
              if(isGroup&&participant.status==='accepted')return;
              void respondToCall(call,'declined');
              return;
            }
            const incomingCallData={...call,caller_name:data.caller_name||'Guftin contact'};
            setIncomingCall(incomingCallData);
            if(isGroup&&participant.status==='accepted'){
              Alert.alert('You were invited to a group call', 'The group call is ready to join.', [
                {text:'Later',style:'cancel'},
                {text:'Join',onPress:()=>void joinCall(call)}
              ], {cancelable:false});
            }else{
              Alert.alert(
                call.call_type==='video'?'Incoming video call':'Incoming voice call',
                (data.caller_name||'Guftin contact')+' is calling you.',
                [
                  {text:'Decline',style:'destructive',onPress:()=>void respondToCall(call,'declined')},
                  {text:'Accept',onPress:()=>void acceptCallWhenReady(call)}
                ],
                {cancelable:false}
              );
            }
          });
      }else if(data?.type==='message'){
        setTab('Chats');
        if(typeof data.conversation_id==='string'){
          setPendingNotificationConversation(data.conversation_id);
          void loadInbox();
        }
      }else if(['status','status_like','status_view'].includes(data?.type)){
        setTab('Updates');
      }
    };
    const foregroundPushSubscription=Notifications.addNotificationReceivedListener((notification:any)=>{
      const data=notification?.request?.content?.data as any;
      if(data?.__guftin_local_incoming_call)return;
      if(!backgroundCallsEnabled||data?.type!=='incoming_call'||typeof data.call_id!=='string')return;
      void supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope')
        .eq('id',data.call_id).maybeSingle().then(async({data:call,error})=>{
          if(error||!call||call.status!=='ringing')return;
          if((call.call_scope||data.call_scope)==='group'){
            const {data:participant,error:participantError}=await supabase.from('kc_call_participants')
              .select('status,role').eq('call_id',call.id).eq('user_id',session.user.id).maybeSingle();
            if(participantError||!participant||!['invited','ringing'].includes(participant.status))return;
          }else if(call.callee_id!==session.user.id)return;
          const callerName=data.caller_name||'Guftin contact';
          setIncomingCall({...call,caller_name:callerName});
          await presentNativeIncomingCall({
            call_id:call.id,
            caller_id:call.caller_id,
            caller_name:callerName,
            call_type:call.call_type,
            call_scope:call.call_scope||'direct'
          });
        });
    });
    const subscription=Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
    void Notifications.getLastNotificationResponseAsync().then(response=>{
      if(response)handleNotificationResponse(response);
    });
    return ()=>{
      subscription.remove();
      foregroundPushSubscription.remove();
    };
  },[session,respondToCall,acceptCallWhenReady,loadInbox,joinCall,backgroundCallsEnabled]);

  const getConversationE2eeRoster=useCallback(async(conversationId:string):Promise<{memberIds:string[];devices:any[]}>=>{
    if(!session?.user?.id||!deviceIdentity)throw new Error('Secure chat is not ready.');
    const cacheKey=session.user.id+':'+deviceIdentity.deviceId+':'+conversationId;
    const cached=conversationE2eeRosterCache.current.get(cacheKey);
    if(cached&&cached.expiresAt>Date.now())return {memberIds:cached.memberIds,devices:cached.devices};
    const inFlight=conversationE2eeRosterRequests.current.get(cacheKey);
    if(inFlight)return inFlight;
    const request=(async()=>{
      const {data,error}=await supabase.rpc('kc_get_conversation_e2ee_devices',{p_conversation_id:conversationId});
      if(error)throw error;
      const rows:any[]=Array.isArray(data)?data:[];
      const memberIds=[...new Set(rows.map((row:any)=>row.member_user_id).filter(Boolean))] as string[];
      if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');
      const devices=rows.filter((row:any)=>row.device_id&&row.public_key).map((row:any)=>({
        id:row.device_id,user_id:row.member_user_id,public_key:row.public_key
      }));
      const registeredUsers=new Set(devices.map((device:any)=>device.user_id));
      if(memberIds.some(id=>!registeredUsers.has(id)))throw new Error('A conversation member has not registered a secure device yet.');
      if(!devices.some((device:any)=>device.id===deviceIdentity.deviceId&&device.user_id===session.user.id))
        throw new Error('This phone is not in the conversation encryption roster. Reopen Guftin and retry secure-device setup.');
      conversationE2eeRosterCache.current.set(cacheKey,{expiresAt:Date.now()+10000,memberIds,devices});
      return {memberIds,devices};
    })();
    conversationE2eeRosterRequests.current.set(cacheKey,request);
    try{return await request;}
    finally{if(conversationE2eeRosterRequests.current.get(cacheKey)===request)conversationE2eeRosterRequests.current.delete(cacheKey);}
  },[session?.user?.id,deviceIdentity]);

  const loadMessages=useCallback(async(conversationId:string)=>{
    // Local pending IDs are not Postgres UUIDs; never query message history with them.
    if(!session||!isGuftinUuid(conversationId)||clearingConversationIds.current.has(conversationId))return;
    if(onlineRef.current&&deviceIdentity)void getConversationE2eeRoster(conversationId).catch(()=>{});
    const loadGeneration=clearGenerationByConversation.current.get(conversationId)||0;
    const messageCacheKey='guftin-cache-messages:'+session.user.id+':'+conversationId;
    let cachedMessages:Message[]=[];
    try{
      const cached=await AsyncStorage.getItem(messageCacheKey);
      if(cached){const parsed=JSON.parse(cached);if(Array.isArray(parsed)){cachedMessages=parsed.filter((item:any)=>!item.expires_at||new Date(item.expires_at).getTime()>Date.now());if(!clearingConversationIds.current.has(conversationId)&&(clearGenerationByConversation.current.get(conversationId)||0)===loadGeneration)setMessages(prev=>({...prev,[conversationId]:cachedMessages}));}}
    }catch{ /* Ignore a damaged message cache and continue with the server request. */ }
    // Restore text messages waiting for delivery, even if the app was restarted.
    let pendingTextItems:Message[]=[];
    try{
      const queueRaw=await AsyncStorage.getItem('guftin-pending-messages:'+session.user.id);
      const queue=queueRaw?JSON.parse(queueRaw):[];
      if(Array.isArray(queue)){
        pendingTextItems=queue.filter((item:any)=>item.conversation_id===conversationId).map((item:any)=>({
          id:item.localId,conversation_id:conversationId,sender_id:session.user.id,
          body:item.text,message_type:'text',created_at:item.created_at,mine:true,pending:true
        }));
      }
    }catch(error:any){console.warn('Could not restore queued text messages:',error?.message||error);}
    // Rehydrate locally encrypted media that is still waiting for network access.
    let pendingMediaItems:Message[]=[];
    if(deviceIdentity){
      try{
        const queueRaw=await AsyncStorage.getItem('guftin-pending-media:'+session.user.id);
        const queue=queueRaw?JSON.parse(queueRaw):[];
        if(Array.isArray(queue)){
          for(const pending of queue.filter((item:any)=>item.conversation_id===conversationId)){
            try{
              const encryptedFile=new File(pending.localFileUri);
              if(!encryptedFile.exists)continue;
              if(typeof pending.localBody==='string'&&pending.localBody.startsWith(E2EE_MEDIA_V2_PREFIX)){
                const envelope=JSON.parse(pending.localBody.slice(E2EE_MEDIA_V2_PREFIX.length));
                const fileName=String(envelope.fileName||pending.fileName||'attachment');
                const ext=(fileName.split('.').pop()||'mp4').toLowerCase().replace(/[^a-z0-9]/g,'')||'mp4';
                const previewFile=new File(Paths.document,'guftin_media_'+pending.id+'.'+ext);
                if(!previewFile.exists)await decryptMediaFileForDevice(encryptedFile,previewFile,pending.localBody,deviceIdentity);
                pendingMediaItems.push({id:pending.localId,conversation_id:conversationId,sender_id:session.user.id,body:pending.message_type==='video'?'Video':pending.message_type==='image'?'Photo':(pending.fileName||'Document'),message_type:pending.message_type,attachment_url:previewFile.uri,created_at:pending.created_at,mine:true,pending:true});
                continue;
              }
              const cipher=new Uint8Array(await encryptedFile.arrayBuffer());
              const opened=decryptMediaForDevice(cipher,pending.localBody,deviceIdentity);
              cipher.fill(0);
              const extension=(opened.fileName.split('.').pop()||'mp4').toLowerCase().replace(/[^a-z0-9]/g,'')||'mp4';
              const previewFile=new File(Paths.document,'guftin_media_'+pending.id+'.'+extension);
              if(!previewFile.exists){previewFile.create();await previewFile.write(opened.bytes);}
              opened.bytes.fill(0);
              pendingMediaItems.push({
                id:pending.localId,conversation_id:conversationId,sender_id:session.user.id,
                body:pending.message_type==='video'?'Video':pending.message_type==='image'?'Photo':(pending.fileName||'Document'),
                message_type:pending.message_type,attachment_url:previewFile.uri,
                created_at:pending.created_at,mine:true,pending:true
              });
            }catch(error:any){console.warn('Could not restore queued media preview:',error?.message||error);}
          }
        }
      }catch(error:any){console.warn('Could not read queued media:',error?.message||error);}
    }
    const offlinePendingItems=[...pendingTextItems,...pendingMediaItems];
    if(offlinePendingItems.length){
      setMessages(prev=>{
        const current=prev[conversationId]||[];
        const merged=[...current.filter(item=>!offlinePendingItems.some(pending=>pending.id===item.id)),...offlinePendingItems];
        return {...prev,[conversationId]:merged.sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime())};
      });
    }
    const channelHistoryKey='guftin-channel-history-loaded:'+session.user.id+':'+conversationId;
    const isChannelHistory=activeConversationIdRef.current===conversationId&&activeConversationKindRef.current==='channel';
    if(isChannelHistory){
      try{
        if(await AsyncStorage.getItem(channelHistoryKey)==='1'){scrollChatToLatest();return;}
      }catch{}
    }
    if(!onlineRef.current){scrollChatToLatest();return;}
    let data:any[]=[];
    if(isChannelHistory){
      // First visit: archive the channel's existing text history locally in pages.
      // Later visits stay on this local snapshot and do not fetch newly published posts.
      let offset=0;
      while(true){
        const page=await supabase.from('kc_messages')
          .select('id,conversation_id,sender_id,body,message_type,attachment_url,created_at,edited_at,deleted_at,expires_at')
          .eq('conversation_id',conversationId)
          .order('created_at',{ascending:true}).range(offset,offset+199);
        if(page.error){if(!isConnectivityFailure(page.error))Alert.alert('Channel history could not load',page.error.message);return;}
        const pageRows=page.data||[];
        data.push(...pageRows);
        if(pageRows.length<200)break;
        offset+=200;
      }
    }else{
      // Fetch the newest 200 messages, then reverse them for chronological rendering.
      const result=await supabase.from('kc_messages')
        .select('id,conversation_id,sender_id,body,message_type,attachment_url,created_at,edited_at,deleted_at,expires_at')
        .eq('conversation_id',conversationId)
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(200);
      if(result.error){if(!isConnectivityFailure(result.error))Alert.alert('Messages could not load',result.error.message);scrollChatToLatest();return;}
      data=(result.data||[]).slice().reverse();
    }
    const {data:hiddenRows}=await supabase.from('kc_message_hidden').select('message_id').eq('user_id',session.user.id);
    const hidden=new Set((hiddenRows||[]).map((row:any)=>row.message_id));
    const visibleRows=(data||[]).filter((message:any)=>!hidden.has(message.id)&&(!message.expires_at||new Date(message.expires_at).getTime()>Date.now()));
    const cachedById=new Map<string,Message>();
    [...cachedMessages,...(messages[conversationId]||[])].forEach(item=>cachedById.set(item.id,item));
    const resolved=await Promise.all(visibleRows.map(async(m:any)=>{
      const cachedItem=cachedById.get(m.id);
      if(cachedItem?.attachment_url){
        try{
          const localFile=new File(cachedItem.attachment_url);
          if(cachedItem.attachment_url.startsWith('file://')&&localFile.exists)return cachedItem;
        }catch{ /* Resolve from Supabase if the local media cache has expired. */ }
      }
      // Channel history is text-first: retain previously cached local media,
      // but do not fetch/download channel photos or videos during history sync.
      if(isChannelHistory&&['image','video','file'].includes(m.message_type)){
        return {...m,body:m.message_type==='video'?'Video':m.message_type==='image'?'Photo':'Document',attachment_url:null,mine:m.sender_id===session.user.id};
      }
      return resolveMessage(m,cachedItem);
    }));
    const combined=[...resolved,...offlinePendingItems.filter(pending=>!resolved.some(item=>item.id===pending.id))]
      .sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime());
    if(clearingConversationIds.current.has(conversationId)||(clearGenerationByConversation.current.get(conversationId)||0)!==loadGeneration)return;
    setMessages(prev=>({...prev,[conversationId]:combined}));
    scrollChatToLatest();
    void AsyncStorage.setItem(messageCacheKey,JSON.stringify(combined)).catch(()=>{});
    if(isChannelHistory)void AsyncStorage.setItem(channelHistoryKey,'1').catch(()=>{});
    const ownMessageIds=visibleRows.filter((m:any)=>m.sender_id===session.user.id&&!m.deleted_at).map((m:any)=>m.id);
    const {data:memberList}=await supabase.from('kc_conversation_members').select('user_id,last_read_at').eq('conversation_id',conversationId);
    const peerMember=(memberList||[]).find((member:any)=>member.user_id!==session.user.id);
    if(peerMember&&ownMessageIds.length){
      const {data:receipts}=await supabase.from('kc_message_receipts').select('message_id,delivered_at').eq('user_id',peerMember.user_id).in('message_id',ownMessageIds);
      const receiptMap:Record<string,string>={};
      (receipts||[]).forEach((row:any)=>{receiptMap[row.message_id]=row.delivered_at;});
      setDeliveredByMessage(prev=>({...prev,...receiptMap}));
    }
    const [{data:memberRows,error:memberError},{error:readError}]=await Promise.all([
      supabase.from('kc_conversation_members')
        .select('user_id,last_read_at')
        .eq('conversation_id',conversationId),
      showReadReceipts?supabase.rpc('kc_mark_conversation_read',{p_conversation_id:conversationId}):Promise.resolve({error:null})
    ]);
    if(memberError)console.warn('Read receipt roster:',memberError.message);
    if(readError)console.warn('Could not mark conversation as read:',readError.message);
    const peer=(memberRows||[]).find((member:any)=>member.user_id!==session.user.id);
    setPeerLastReadAt(peer?.last_read_at||null);
    if(!readError)void loadInbox();
  },[session,deviceIdentity,resolveMessage,loadInbox,showReadReceipts,getConversationE2eeRoster,scrollChatToLatest]);
  loadMessagesRef.current=loadMessages;

  useEffect(()=>{
    if(session&&active&&!active.pendingContactId&&isGuftinUuid(active.id))void loadMessages(active.id);
  },[session?.user?.id,deviceIdentity?.deviceId,active?.id,loadMessages]);

  const refresh=async()=>{
    setRefreshing(true);
    await Promise.all([loadInbox(),loadProfile()]);
    setRefreshing(false);
  };

  const pinStorageKey=(scope:string,id?:string)=>'guftin-pin-'+scope+(id?'-'+id:'');
  const hashPin=async(value:string)=>ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256,'guftin-pin-v1:'+value);
  const startPinFlow=(mode:any,chat?:Chat|null)=>{setPinMode(mode);setPinTargetChat(chat||null);setPinEntry('');setPinConfirm('');setPinModalVisible(true);};
  const savePin=async()=>{
    if(!/^\d{4,8}$/.test(pinEntry)){Alert.alert('Invalid PIN','Enter a PIN with 4 to 8 digits.');return;}
    if(pinEntry!==pinConfirm){Alert.alert('PIN mismatch','The PIN entries do not match.');return;}
    const scope=pinMode==='set-app'?'app':'chat';
    const key=pinStorageKey(scope,scope==='chat'?pinTargetChat?.id:undefined);
    await SecureStore.setItemAsync(key,await hashPin(pinEntry));
    if(scope==='app'){await AsyncStorage.setItem('guftin-app-lock-enabled','1');setAppLockEnabled(true);setAppLocked(false);}
    setPinModalVisible(false);setPinEntry('');setPinConfirm('');
    if(scope==='chat'&&pinTargetChat){setActive(pinTargetChat);setPeerLastReadAt(null);}
  };
  const unlockPin=async()=>{
    const scope=pinMode==='unlock-app'?'app':'chat';
    const key=pinStorageKey(scope,scope==='chat'?pinTargetChat?.id:undefined);
    const stored=await SecureStore.getItemAsync(key);
    if(stored&&stored===await hashPin(pinEntry)){
      if(pinMode==='remove-chat-lock'&&pinTargetChat){await SecureStore.deleteItemAsync(key);await AsyncStorage.removeItem('guftin-chat-lock-disabled:'+pinTargetChat.id);}
      setPinModalVisible(false);setPinEntry('');
      if(scope==='app')setAppLocked(false);
      else if(pinTargetChat){setActive(pinTargetChat);setPeerLastReadAt(null);}
      return;
    }
    Alert.alert('Incorrect PIN','Please try again or use Reset PIN.');
  };
  const resetPinByEmail=async()=>{
    const emailAddress=String(session?.user?.email||'');
    if(!emailAddress){Alert.alert('Email unavailable','Sign in again to reset your PIN.');return;}
    try{
      setPinBusy(true);
      const {error}=await supabase.auth.resetPasswordForEmail(emailAddress);
      if(error)throw error;
      setPinResetEmail(emailAddress);setPinResetCode('');setPinEntry('');setPinConfirm('');
      setPinMode(pinMode==='unlock-app'?'reset-app':'reset-chat');
    }catch(e:any){Alert.alert('Could not send reset code',e?.message||'Please try again.');}
    finally{setPinBusy(false);}
  };
  const confirmPinReset=async()=>{
    if(!/^\d{6}$/.test(pinResetCode)){Alert.alert('Verification code required','Enter the 6-digit code sent to your email.');return;}
    if(!/^\d{4,8}$/.test(pinEntry)){Alert.alert('Invalid PIN','Enter a new PIN with 4 to 8 digits.');return;}
    if(pinEntry!==pinConfirm){Alert.alert('PIN mismatch','The new PIN and confirmation do not match.');return;}
    const {error}=await supabase.auth.verifyOtp({email:pinResetEmail,token:pinResetCode,type:'recovery'});
    if(error){Alert.alert('Code not accepted',error.message);return;}
    const scope=pinMode==='reset-app'?'app':'chat';
    const key=pinStorageKey(scope,scope==='chat'?pinTargetChat?.id:undefined);
    await SecureStore.setItemAsync(key,await hashPin(pinEntry));
    setPinModalVisible(false);setPinEntry('');setPinConfirm('');setPinResetCode('');
    if(scope==='app'){setAppLockEnabled(true);setAppLocked(false);await AsyncStorage.setItem('guftin-app-lock-enabled','1');}
    else if(pinTargetChat){setActive(pinTargetChat);setPeerLastReadAt(null);}
    Alert.alert('PIN reset','Your new PIN has been saved.');
  };
  useEffect(()=>{if(!session?.user?.id)return;let live=true;(async()=>{const enabled=await AsyncStorage.getItem('guftin-app-lock-enabled');const biometric=await AsyncStorage.getItem('guftin-biometric-lock-enabled');const hasPin=!!(await SecureStore.getItemAsync(pinStorageKey('app')));const hardware=await LocalAuthentication.hasHardwareAsync().catch(()=>false);const enrolled=await LocalAuthentication.isEnrolledAsync().catch(()=>false);if(!live)return;setAppLockEnabled(enabled==='1'&&hasPin);setBiometricAvailable(hardware&&enrolled);setBiometricLockEnabled(biometric==='1'&&enabled==='1'&&hasPin&&hardware&&enrolled);if(enabled==='1'&&hasPin)setAppLocked(true);})();return()=>{live=false;};},[session?.user?.id]);

  const runBiometricUnlock=async()=>{try{setBiometricBusy(true);const hardware=await LocalAuthentication.hasHardwareAsync();const enrolled=await LocalAuthentication.isEnrolledAsync();if(!hardware||!enrolled){setBiometricAvailable(false);Alert.alert('Biometrics unavailable','Set up fingerprint or face unlock in your phone settings, or use your Guftin PIN.');return;}const result=await LocalAuthentication.authenticateAsync({promptMessage:'Unlock Guftin',cancelLabel:'Use PIN',disableDeviceFallback:true,biometricsSecurityLevel:'strong'});if(result.success){setAppLocked(false);setPinModalVisible(false);setPinEntry('');}else if(result.error!=='user_cancel'&&result.error!=='system_cancel'&&result.error!=='app_cancel'){Alert.alert('Biometric unlock not completed','Use your Guftin PIN to unlock the app.');}}catch(error:any){Alert.alert('Biometric unlock unavailable',error?.message||'Use your Guftin PIN.');}finally{setBiometricBusy(false);}};

  const setBiometricLock=async(enabled:boolean)=>{if(!enabled){await AsyncStorage.removeItem('guftin-biometric-lock-enabled');setBiometricLockEnabled(false);return;}try{const hasPin=!!(await SecureStore.getItemAsync(pinStorageKey('app')));if(!hasPin){Alert.alert('Set App Lock PIN first','Create your Guftin App PIN before enabling fingerprint or face unlock.');return;}const hardware=await LocalAuthentication.hasHardwareAsync();const enrolled=await LocalAuthentication.isEnrolledAsync();if(!hardware||!enrolled){Alert.alert('Biometrics not set up','Set up fingerprint or face unlock in your phone settings first.');return;}const check=await LocalAuthentication.authenticateAsync({promptMessage:'Confirm biometric unlock for Guftin',cancelLabel:'Cancel',disableDeviceFallback:true,biometricsSecurityLevel:'strong'});if(!check.success)return;await AsyncStorage.setItem('guftin-biometric-lock-enabled','1');setBiometricAvailable(true);setBiometricLockEnabled(true);}catch(error:any){Alert.alert('Could not enable biometric lock',error?.message||'Please try again.');}};


  const getEdgeFunctionErrorMessage=async(error:any,fallback:string)=>{
    try{const payload=await error?.context?.json?.();if(payload?.error)return String(payload.error);}catch{}
    return error?.message||fallback;
  };

  const loadMyOfficialBadgeStatus=async()=>{
    if(!session?.user?.id||!onlineRef.current)return;
    try{
      const {data,error}=await supabase.functions.invoke('official-badge-control',{body:{action:'my_status'}});
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Could not refresh your Official badge status.'));
      setProfileIsOfficialBadge(data?.hasBadge===true||session.user.id===officialOwnerId);
      setMyOfficialBadgeApplication(data?.application||null);
      void AsyncStorage.setItem('guftin-cache-official-badge:'+session.user.id,data?.hasBadge?'1':'0').catch(()=>{});
    }catch(error:any){
      if(!isConnectivityFailure(error))console.warn('Official badge status:',error?.message||error);
    }
  };

  const loadOfficialBadgeApplications=async()=>{
    if(!canManageOfficialBadges)return;
    setOfficialBadgeApplicationsLoading(true);
    try{
      const {data,error}=await supabase.functions.invoke('official-badge-control',{body:{action:'list'}});
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Could not load Official badge requests.'));
      const rows=await Promise.all((data?.applications||[]).map(async(row:any)=>({
        ...row,
        avatar_signed_url:row.avatar_path?await getSignedMediaUrl(row.avatar_path):null
      })));
      setOfficialBadgeApplications(rows);
    }catch(error:any){
      Alert.alert('Requests could not load',error?.message||'Please try again.');
    }finally{setOfficialBadgeApplicationsLoading(false);}
  };

  const openOfficialBadgeRequests=()=>{
    if(!canManageOfficialBadges)return;
    setSettingsOpen(false);
    setOfficialBadgeApplicationsOpen(true);
    void loadOfficialBadgeApplications();
  };

  const openOfficialBadgeApplication=()=>{
    if(!session?.user?.id)return;
    if(canManageOfficialBadges){
      Alert.alert('Official account','Use Official badge requests to review member applications.');
      return;
    }
    if(!session.user.email_confirmed_at){
      Alert.alert('Verify your email','Verify the email address linked to your Guftin account before applying.');
      return;
    }
    if(!String(profile?.display_name||profileName||'').trim()||!profile?.avatar_url){
      Alert.alert('Complete your profile first','Add your profile name and profile photo or brand logo, then open the Official badge request again.');
      setTab('You');
      return;
    }
    setOfficialBadgeRequestCategory('YouTuber / Content Creator');
    setOfficialBadgeRequestOther('');
    setOfficialBadgeRequestPhone(profilePhone||'');
    setOfficialBadgeRequestReference('');
    setOfficialBadgeRequestError('');
    setOfficialBadgeRequestModalOpen(true);
    void loadMyOfficialBadgeStatus();
  };

  const submitOfficialBadgeApplication=async()=>{
    if(!session?.user?.id||officialBadgeRequestBusy)return;
    if(officialBadgeRequestCategory==='Other'&&officialBadgeRequestOther.trim().length<2){
      setOfficialBadgeRequestError('Please describe your account category.');return;
    }
    setOfficialBadgeRequestBusy(true);setOfficialBadgeRequestError('');
    try{
      const {data,error}=await supabase.functions.invoke('official-badge-control',{
        body:{
          action:'submit',
          application_action:profileIsOfficialBadge?'revoke':'grant',
          category:officialBadgeRequestCategory,
          other_category:officialBadgeRequestOther.trim(),
          optional_phone:officialBadgeRequestPhone.trim(),
          verification_reference:officialBadgeRequestReference.trim()
        }
      });
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Your Official badge request could not be submitted.'));
      if(!data?.success)throw new Error(data?.error||'Your request could not be submitted.');
      setMyOfficialBadgeApplication(data.application||null);
      setOfficialBadgeRequestModalOpen(false);
      Alert.alert('Request submitted','Your request has been sent to Guftin Official. You can check its review status in your profile.');
    }catch(error:any){setOfficialBadgeRequestError(error?.message||'Your request could not be submitted.');}
    finally{setOfficialBadgeRequestBusy(false);}
  };

  const requestOfficialBadgeCode=async(target:Chat,mode:'grant'|'revoke',applicationId?:string|null)=>{
    if(!target.peerId||!isGuftinUuid(target.peerId)){setOfficialBadgeError('This chat is not linked to a registered Guftin member.');return;}
    setOfficialBadgeBusy(true);setOfficialBadgeError('');
    setOfficialBadgeMessage('Sending a 6-digit verification code to Guftin Official email…');
    try{
      const {data,error}=await supabase.functions.invoke('official-badge-control',{
        body:{action:'request',target_user_id:target.peerId,mode,application_id:applicationId||undefined}
      });
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Could not request the email code.'));
      if(!data?.challenge_id)throw new Error(data?.error||'The verification request could not be started.');
      setOfficialBadgeChallengeId(data.challenge_id);
      setOfficialBadgeMessage(`A 6-digit code was sent to ${data.email_hint||'Guftin Official email'} for ${data.mode==='grant'?'granting':'removing'} the badge for ${data.target_name||target.name}. The email identifies the account being changed. The code expires in 10 minutes.`);
    }catch(error:any){
      setOfficialBadgeChallengeId(null);setOfficialBadgeMessage('');
      setOfficialBadgeError(error?.message||'Could not send the verification code.');
    }finally{setOfficialBadgeBusy(false);}
  };


  const requestOfficialOwnerBadgeCode=async()=>{
    if(!session?.user?.id||!canManageOfficialBadges){setOfficialBadgeError('Only the verified Guftin Official owner can verify this account.');return;}
    setOfficialBadgeBusy(true);setOfficialBadgeError('');
    setOfficialBadgeMessage('Preparing the Official Tick verification email…');
    const isolatedAuth=createIsolatedAuthClient();
    try{
      if(!session.access_token||!session.refresh_token)throw new Error('Your secure sign-in session needs to be refreshed. Sign in again and retry.');
      const {data,error}=await supabase.functions.invoke('official-badge-control',{body:{action:'owner_self_request'}});
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Could not prepare the Official account verification.'));
      if(!data?.challenge_id)throw new Error(data?.error||'The Official account verification could not be started.');
      const {error:sessionError}=await isolatedAuth.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token});
      if(sessionError)throw new Error(sessionError.message||'Could not refresh the secure verification session.');
      const {error:reauthError}=await isolatedAuth.auth.reauthenticate();
      if(reauthError)throw new Error(reauthError.message||'Could not send the Official Tick verification code.');
      setOfficialBadgeChallengeId(data.challenge_id);
      setOfficialBadgeMessage('A 6-digit Official Tick code was sent to the Guftin Official email. This code is for identity verification only; it does not reset or change your password. Enter it with the account password below. The code expires in 10 minutes.');
    }catch(error:any){
      setOfficialBadgeChallengeId(null);setOfficialBadgeMessage('');
      setOfficialBadgeError(error?.message||'Could not send the verification code.');
    }finally{
      try{await isolatedAuth.auth.signOut();}catch{}
      setOfficialBadgeBusy(false);
    }
  };

  const openOfficialOwnerVerification=()=>{
    if(!canManageOfficialBadges||!session?.user?.id){
      Alert.alert('Official verification unavailable','Only the verified Guftin Official account can open this setting.');return;
    }
    if(profileIsOfficialBadge){
      Alert.alert('Official tick already active','The Guftin Official account already has its Official tick.');
      return;
    }
    const ownerTarget:Chat={
      id:'official-owner-verification',name:'Guftin Official',avatar:'G',color:C.green,
      last:'Official account verification',time:'',unread:0,online:false,kind:'direct',
      lastAt:Date.now(),peerId:session.user.id
    };
    setOfficialBadgeTarget(ownerTarget);setOfficialBadgeMode('grant');setOfficialBadgeApplicationId(null);
    setOfficialBadgeIsSelfVerification(true);
    setOfficialBadgeChallengeId(null);setOfficialBadgeCode('');setOfficialBadgePassword('');
    setOfficialBadgeError('');setOfficialBadgeMessage('');setOfficialBadgeModalOpen(true);
    void requestOfficialOwnerBadgeCode();
  };

  const openOfficialBadgePage=(target:Chat,mode:'grant'|'revoke',applicationId?:string|null)=>{
    if(!canManageOfficialBadges||target.kind!=='direct'||!target.peerId){
      Alert.alert('Official badge unavailable','Only Guftin Official can change the badge of a registered member.');return;
    }
    setOfficialBadgeTarget(target);setOfficialBadgeMode(mode);setOfficialBadgeApplicationId(applicationId||null);
    setOfficialBadgeChallengeId(null);setOfficialBadgeCode('');setOfficialBadgePassword('');
    setOfficialBadgeError('');setOfficialBadgeMessage('');setOfficialBadgeModalOpen(true);
    void requestOfficialBadgeCode(target,mode,applicationId);
  };

  const ensureOfficialApplicantChat=async(application:any):Promise<Chat>=>{
    if(!session?.user?.id||!isGuftinUuid(application?.user_id))throw new Error('The applicant account is not available.');
    const {error:contactError}=await supabase.from('kc_contacts').upsert(
      {owner_id:session.user.id,contact_id:application.user_id},
      {onConflict:'owner_id,contact_id'}
    );
    if(contactError&&contactError.code!=='23505')throw contactError;
    const {data:conversationId,error}=await supabase.rpc('kc_start_direct_conversation',{p_contact_id:application.user_id});
    if(error)throw error;
    if(!isGuftinUuid(conversationId))throw new Error('Could not open the applicant chat.');
    const chat:Chat={
      id:conversationId,name:application.display_name||application.username||'Guftin member',
      avatar:initials(application.display_name||application.username||'G'),
      avatarUrl:application.avatar_signed_url||undefined,color:colorFor(application.display_name||'G'),
      last:'Official badge application',time:'',unread:0,online:false,kind:'direct',
      lastAt:Date.now(),peerId:application.user_id,isOfficialBadge:false
    };
    return chat;
  };

  const openOfficialApplicantChat=async(application:any)=>{
    try{
      const chat=await ensureOfficialApplicantChat(application);
      setOfficialBadgeApplicationDetailOpen(false);setOfficialBadgeApplicationsOpen(false);
      await loadInbox();
      await openChat(chat);
    }catch(error:any){Alert.alert('Applicant chat could not open',error?.message||'Please try again.');}
  };

  const sendOfficialBadgeDecisionMessage=async(targetUserId:string,targetName:string,message:string)=>{
    try{
      const chat=await ensureOfficialApplicantChat({user_id:targetUserId,display_name:targetName});
      await queueOfflineTextMessage(chat.id,message,chat);
      void flushPendingMessagesRef.current?.();
    }catch(error:any){
      console.warn('Official badge decision message could not be queued:',error?.message||error);
    }
  };

  const reviewOfficialBadgeApplication=async(application:any,decision:'verify'|'reject')=>{
    if(!canManageOfficialBadges||officialBadgeApplicationBusy)return;
    setOfficialBadgeApplicationBusy(true);
    try{
      const {data,error}=await supabase.functions.invoke('official-badge-control',{
        body:{action:'review',application_id:application.id,decision}
      });
      if(error)throw new Error(await getEdgeFunctionErrorMessage(error,'Could not save the application review.'));
      if(!data?.success)throw new Error(data?.error||'The review was not saved.');
      if(decision==='reject'){
        setOfficialBadgeApplicationDetailOpen(false);
        await loadOfficialBadgeApplications();
        await sendOfficialBadgeDecisionMessage(application.user_id,application.display_name,
          'Your Official badge application could not be approved at this time. You may update your public profile information and submit a new request.');
        Alert.alert('Request declined','The applicant can see the decision in their Guftin profile.');
      }else{
        const target:Chat={
          id:'pending:'+application.user_id,name:application.display_name||application.username||'Guftin member',
          avatar:initials(application.display_name||'G'),avatarUrl:application.avatar_signed_url||undefined,
          color:colorFor(application.display_name||'G'),last:'Official badge application',time:'',
          unread:0,online:false,kind:'direct',lastAt:Date.now(),peerId:application.user_id
        };
        setOfficialBadgeApplicationDetail({...application,status:'verified_pending_badge'});
        setOfficialBadgeApplicationDetailOpen(false);
        openOfficialBadgePage(target,application.application_action,application.id);
      }
    }catch(error:any){Alert.alert('Review not saved',error?.message||'Please try again.');}
    finally{setOfficialBadgeApplicationBusy(false);}
  };

  // Owner self-verification uses Supabase's dedicated Reauthentication email template; member badge changes use the Magic Link OTP template.
  const completeOfficialBadgeVerification=async()=>{
    const completingOwnerSelfVerification=officialBadgeIsSelfVerification;
    if(!officialBadgeTarget||!officialBadgeChallengeId){setOfficialBadgeError('Request a verification code first.');return;}
    if(!/^\d{6}$/.test(officialBadgeCode.trim())){setOfficialBadgeError('Enter the 6-digit email verification code.');return;}
    if(!officialBadgePassword){setOfficialBadgeError('Enter the Guftin Official account password.');return;}
    setOfficialBadgeBusy(true);setOfficialBadgeError('');
    const isolatedAuth=createIsolatedAuthClient();
    try{
      if(completingOwnerSelfVerification){
        if(!session?.access_token||!session?.refresh_token)throw new Error('Your secure sign-in session needs to be refreshed. Sign in again and retry.');
        const {error:sessionError}=await isolatedAuth.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token});
        if(sessionError)throw new Error(sessionError.message||'Could not refresh the secure verification session.');
      }
      const {data:otpData,error:otpError}=await isolatedAuth.auth.verifyOtp({
        email:'guftinofficle@gmail.com',
        token:officialBadgeCode.trim(),
        type:completingOwnerSelfVerification?'reauthentication':'email'
      });
      if(otpError||otpData?.user?.id!==session?.user?.id||!otpData?.session?.access_token){
        throw new Error(otpError?.message||'The email code is incorrect or does not belong to Guftin Official.');
      }
      const {data:passwordData,error:passwordError}=await isolatedAuth.auth.signInWithPassword({
        email:'guftinofficle@gmail.com',
        password:officialBadgePassword
      });
      if(passwordError||passwordData?.user?.id!==session?.user?.id||!passwordData?.session?.access_token){
        throw new Error('The email code was accepted, but the Guftin Official password did not match. Request a new code.');
      }
      const {data:completeData,error:completeError}=await supabase.functions.invoke('official-badge-control',{
        body:{
          action:'complete',
          challenge_id:officialBadgeChallengeId,
          otp_access_token:otpData.session.access_token,
          password_access_token:passwordData.session.access_token
        }
      });
      if(completeError)throw new Error(await getEdgeFunctionErrorMessage(completeError,'Could not save the Official badge change.'));
      if(!completeData?.success)throw new Error(completeData?.error||'The Official badge change was not completed.');
      setOfficialBadgeModalOpen(false);setOfficialBadgeChallengeId(null);setOfficialBadgeCode('');setOfficialBadgePassword('');setOfficialBadgeIsSelfVerification(false);
      if(completeData.application_id){
        await sendOfficialBadgeDecisionMessage(completeData.target_user_id,completeData.target_name,
          completeData.message||'Your Official badge application has been approved.');
      }
      await Promise.all([loadOfficialBadgeApplications(),loadMyOfficialBadgeStatus(),loadProfile(),loadInbox()]);
      if(completingOwnerSelfVerification){
        Alert.alert('Guftin Official verified','The Official tick has been activated for your verified owner account.');
      }else{
        Alert.alert('Official badge updated',completeData.action==='grant'
          ?`The Official badge has been given to ${completeData.target_name}.`
          :`The Official badge has been removed from ${completeData.target_name}.`);
      }
    }catch(error:any){setOfficialBadgeError(error?.message||'Verification failed. Please try again.');}
    finally{
      try{await isolatedAuth.auth.signOut();}catch{}
      setOfficialBadgeBusy(false);
    }
  };

  useEffect(()=>{
    if(!session?.user?.id||!isOnline)return;
    void loadMyOfficialBadgeStatus();
    if(canManageOfficialBadges)void loadOfficialBadgeApplications();
  },[session?.user?.id,canManageOfficialBadges,officialOwnerId,isOnline]);

  const toggleOfficialApiCommunication=async(chat:Chat,silent=false)=>{
    if(!session?.user?.id||session.user.id!==officialOwnerId||!chat.isOfficialDirect)return;
    const enabled=!chat.officialApiEnabled;
    try{
      const {data,error}=await supabase.rpc('kc_set_official_api_communication',{
        p_conversation_id:chat.id,p_enabled:enabled
      });
      if(error)throw error;
      const nextEnabled=data===true;
      setChats(previous=>previous.map(item=>item.id===chat.id?{...item,officialApiEnabled:nextEnabled}:item));
      if(!silent)Alert.alert('API Communication',nextEnabled
        ?'ON — This member can now reply to Guftin Official. You can always send messages to them.'
        :'OFF — This member cannot reply to Guftin Official. You can still send messages to them.');
    }catch(error:any){
      Alert.alert('API Communication not changed',error?.message||'This member may need to follow Guftin Official first.');
    }
  };

  const openChatPinSettings=(chat:Chat)=>{
    void (async()=>{
      const key=pinStorageKey('chat',chat.id);
      const stored=await SecureStore.getItemAsync(key);
      const disabled=await AsyncStorage.getItem('guftin-chat-lock-disabled:'+chat.id);
      Alert.alert('Chat Lock',chat.name,stored&&disabled!=='1'?[
        {text:'Unlock Chat',onPress:()=>startPinFlow('unlock-chat',chat)},
        {text:'Permanently Unlock',style:'destructive',onPress:()=>startPinFlow('remove-chat-lock',chat)},
        {text:'Cancel',style:'cancel'}
      ]:[
        {text:'Lock Chat',onPress:()=>void (async()=>{await AsyncStorage.removeItem('guftin-chat-lock-disabled:'+chat.id);startPinFlow('set-chat',chat);})()},
        {text:'Cancel',style:'cancel'}
      ]);
    })();
  };

  const shareChatLink=async(chat:Chat)=>{
    const base='https://guftin-official.pages.dev';
    let message='';
    if(chat.kind==='channel'&&chat.inviteCode){
      message='Follow '+chat.name+' on Guftin:\n'+base+'/channel/'+encodeURIComponent(chat.inviteCode);
    }else if(chat.kind==='community_hub'&&chat.inviteCode){
      message='Join '+chat.name+' on Guftin:\n'+base+'/community/'+encodeURIComponent(chat.inviteCode);
    }else{
      const identity=chat.peerUsername?'@'+chat.peerUsername:chat.name;
      message='Connect with '+identity+' on Guftin. Open Guftin and search this username or chat name.\n'+base;
    }
    try{await Share.share({message});}
    catch(error:any){Alert.alert('Could not share chat link',error?.message||'Please try again.');}
  };

  const exportChatHistory=async(chat:Chat)=>{
    if(!session?.user?.id)return;
    try{
      let rows:any[]=[];
      if(isOnline&&isGuftinUuid(chat.id)){
        for(let offset=0;;offset+=200){
          const {data,error}=await supabase.from('kc_messages')
            .select('id,conversation_id,sender_id,body,message_type,created_at,deleted_at,expires_at')
            .eq('conversation_id',chat.id).order('created_at',{ascending:true}).order('id',{ascending:true})
            .range(offset,offset+199);
          if(error)throw error;
          const page=data||[];rows.push(...page);if(page.length<200)break;
        }
        const {data:hiddenRows,error:hiddenError}=await supabase.from('kc_message_hidden')
          .select('message_id').eq('user_id',session.user.id);
        if(hiddenError)throw hiddenError;
        const hidden=new Set((hiddenRows||[]).map((item:any)=>item.message_id));
        rows=rows.filter((item:any)=>!hidden.has(item.id)&&!item.deleted_at&&(!item.expires_at||new Date(item.expires_at).getTime()>Date.now()));
      }else{
        rows=(messages[chat.id]||[]).filter((item:Message)=>!item.deleted_at&&!item.pending);
      }
      if(!rows.length){Alert.alert('Nothing to export','This chat has no available messages to export on this device.');return;}
      const memberNames=new Map<string,string>();
      if(isOnline&&isGuftinUuid(chat.id)){
        const {data:memberRows}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',chat.id);
        const ids=(memberRows||[]).map((item:any)=>item.user_id).filter(Boolean);
        if(ids.length){
          const {data:profiles}=await supabase.from('kc_profiles').select('id,display_name,username').in('id',ids);
          (profiles||[]).forEach((profile:any)=>memberNames.set(profile.id,profile.display_name||profile.username||'Guftin member'));
        }
      }
      const lines=[`Guftin chat export: ${chat.name}`,`Exported: ${new Date().toLocaleString()}`,`Messages: ${rows.length}`,''];
      for(const row of rows){
        let body=String(row.body||'');
        if(body.startsWith(E2EE_PREFIX)){
          try{body=deviceIdentity?decryptMessageForDevice(body,deviceIdentity):'[Encrypted message unavailable]';}
          catch{body='[Encrypted message unavailable on this device]';}
        }else if(body.startsWith(E2EE_MEDIA_V2_PREFIX)||body.startsWith(E2EE_MEDIA_PREFIX)){
          try{const prefix=body.startsWith(E2EE_MEDIA_V2_PREFIX)?E2EE_MEDIA_V2_PREFIX:E2EE_MEDIA_PREFIX;const meta=JSON.parse(body.slice(prefix.length));body=String(meta.fileName||(row.message_type==='image'?'Photo':row.message_type==='video'?'Video':'Attachment'));}
          catch{body=row.message_type==='image'?'Photo':row.message_type==='video'?'Video':'Attachment';}
        }
        if(!body)body=row.message_type==='image'?'Photo':row.message_type==='video'?'Video':row.message_type==='audio'?'Voice message':row.message_type==='file'?'Document':'Attachment';
        const sender=row.sender_id===session.user.id?'You':memberNames.get(row.sender_id)||'Guftin member';
        const stamp=row.created_at?new Date(row.created_at).toLocaleString():'';
        lines.push(`[${stamp}] ${sender}: ${body}`);
      }
      const safeName=chat.name.replace(/[^a-z0-9-_]+/gi,'_').slice(0,48)||'chat';
      const file=new File(Paths.cache,`guftin-chat-${safeName}-${Date.now()}.txt`);
      if(file.exists)file.delete();file.create();await file.write(lines.join('\n'));
      const available=await Sharing.isAvailableAsync();
      if(!available){Alert.alert('Export unavailable','The Android sharing service is not available on this device.');return;}
      await Sharing.shareAsync(file.uri,{mimeType:'text/plain',dialogTitle:`Export ${chat.name}`});
    }catch(error:any){Alert.alert('Could not export chat',error?.message||'Please try again.');}
  };

  const openChatToolsSection=(section:'Search'|'Library'|'Settings')=>{
    setChatOptionsOpen(false);
    setChatOptionsTarget(null);
    setChatOptionsAnchor(null);
    setChatToolsInitialSection(section);
    setChatToolsOpen(true);
  };

  const toggleChatNotifications=async(chat:Chat)=>{
    if(!isGuftinUuid(chat.id)){Alert.alert('Notifications','Open this conversation online before changing its notification settings.');return;}
    try{
      const currentPreferences:any=await upgrade20.getChatPreferences(chat.id);
      const nextEnabled=currentPreferences?.notifications_enabled===false;
      await upgrade20.saveChatPreferences(chat.id,{notifications_enabled:nextEnabled});
      setChatNotificationsMuted(!nextEnabled);
      Alert.alert(nextEnabled?'Notifications enabled':'Notifications muted',
        nextEnabled?'You will receive new message notifications from this chat.':'New message push notifications from this chat are now muted.');
    }catch(error:any){
      Alert.alert('Notification setting not saved',error?.message||'Please try again.');
    }
  };

  const openDisappearingSettings=async(chat:Chat)=>{
    if(!isGuftinUuid(chat.id)){Alert.alert('Disappearing messages','Open this conversation online before changing this setting.');return;}
    if(chat.kind==='channel'){Alert.alert('Not available','Disappearing messages are available in direct and group chats, not channels.');return;}
    setDisappearingChat(chat);
    try{
      const {data,error}=await supabase.from('kc_conversation_settings')
        .select('disappearing_seconds').eq('conversation_id',chat.id).maybeSingle();
      if(error)throw error;
      setDisappearingSeconds(Number(data?.disappearing_seconds)||0);
      setDisappearingSettingsOpen(true);
    }catch(error:any){
      Alert.alert('Disappearing messages unavailable',error?.message||'Please try again.');
    }
  };

  const saveDisappearingSettings=async()=>{
    if(!disappearingChat||!session?.user?.id||disappearingBusy)return;
    setDisappearingBusy(true);
    try{
      const {error}=await supabase.from('kc_conversation_settings').upsert({
        conversation_id:disappearingChat.id,
        disappearing_seconds:disappearingSeconds,
        updated_by:session.user.id,
        updated_at:new Date().toISOString()
      },{onConflict:'conversation_id'});
      if(error)throw error;
      setDisappearingSettingsOpen(false);
      Alert.alert(
        disappearingSeconds===0?'Disappearing messages off':'Disappearing messages updated',
        disappearingSeconds===0
          ?'New messages in this chat will remain until they are deleted normally.'
          :'New messages will automatically expire for everyone in this conversation. Existing messages are not changed.'
      );
    }catch(error:any){
      Alert.alert('Setting not saved',error?.message||'Please try again.');
    }finally{setDisappearingBusy(false);}
  };

  const applyChatTheme=async(key:keyof typeof CHAT_THEME_PRESETS)=>{
    if(!active||!session?.user?.id)return;
    setChatThemeKey(key);
    setChatThemeOpen(false);
    try{await AsyncStorage.setItem('guftin-chat-theme:'+session.user.id+':'+active.id,key);}
    catch(error:any){Alert.alert('Theme not saved',error?.message||'The theme is active until you leave this chat.');}
  };

  const openChatActions=(item:Chat,event?:any)=>{
    const native=event?.nativeEvent||{};
    setChatOptionsAnchor({
      x:Number.isFinite(native.pageX)?native.pageX:24,
      y:Number.isFinite(native.pageY)?native.pageY:insets.top+100
    });
    setChatOptionsMode('longPress');
    setChatOptionsTarget(item);
    setChatOptionsOpen(true);
  };

  const openChat=async(chat:Chat)=>{
    if(chat.kind==='community_hub'&&chat.communityId){
      setTab('Chats');
      void loadCommunityDetails({id:chat.communityId,title:chat.last,owner_id:chat.ownerId,role:(chat as any).communityRole,logo_signed_url:chat.avatarUrl});
      return;
    }
    const permanentlyUnlocked=await AsyncStorage.getItem('guftin-chat-lock-disabled:'+chat.id);
    const chatPin=await SecureStore.getItemAsync(pinStorageKey('chat',chat.id));
    if(chatPin&&permanentlyUnlocked!=='1'){startPinFlow('unlock-chat',chat);return;}
    setPeerLastReadAt(null);
    setActive(chat);
    // A username-added contact has a local-only pending:<user UUID> placeholder,
    // not a persisted conversation UUID. Never send that placeholder to Postgres.
    // The real conversation is created by ensureActiveDirectConversation() on send/call.
    if(chat.pendingContactId || chat.id.startsWith('pending:'))return;
    // The active-chat effect performs the single initial load; do not fetch twice.
    if(onlineRef.current){
      void supabase.from('kc_conversation_members').update({hidden_at:null})
        .eq('conversation_id',chat.id).eq('user_id',session.user.id);
    }
  };

  const openSelfChat=async()=>{
    if(!session?.user?.id)return;
    try{
      const {data,error}=await supabase.rpc('kc_start_self_conversation');
      if(error)throw error;
      const conversationId=typeof data==='string'?data:Array.isArray(data)?data[0]:data?.conversation_id;
      if(!isGuftinUuid(conversationId))throw new Error('Guftin could not open your personal chat. Please try again.');
      const selfChat:Chat={
        id:conversationId,name:'You',avatar:initials(profile?.display_name||'You'),avatarUrl:profileAvatarUrl||undefined,
        color:C.green,last:'Message yourself',time:'',unread:0,online:false,kind:'direct',lastAt:Date.now(),
        peerId:session.user.id,isSelfChat:true,isOfficialBadge:session.user.id===officialOwnerId
      };
      setChats(previous=>{
        const next=sortInboxChats([...previous.filter(item=>item.id!==conversationId),selfChat]);
        void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(next)).catch(()=>{});
        return next;
      });
      await openChat(selfChat);
    }catch(error:any){Alert.alert('Your chat could not open',error?.message||'Please try again.');}
  };

  const ensureActiveDirectConversation=async(chat:Chat):Promise<Chat>=>{
    // Older cached contacts may contain only the local pending:<user UUID> id.
    // Resolve that placeholder before any message, media, or call flow reaches Postgres.
    const pendingContactId=chat.pendingContactId||(chat.id.startsWith('pending:')?chat.id.slice('pending:'.length):undefined);
    if(!pendingContactId){
      if(!isGuftinUuid(chat.id))throw new Error('This chat has an outdated temporary ID. Reopen the contact and try again.');
      return chat;
    }
    if(!isGuftinUuid(pendingContactId))throw new Error('This contact reference is invalid. Reopen the contact and try again.');
    if(!session?.user?.id)throw new Error('Sign in required to start this conversation.');
    const {data,error}=await supabase.rpc('kc_start_direct_conversation',{p_contact_id:pendingContactId});
    if(error)throw error;
    const conversationId=typeof data==='string'?data:Array.isArray(data)?data[0]:data?.conversation_id;
    if(!isGuftinUuid(conversationId))throw new Error('Guftin could not create a valid conversation. Please try again.');
    const ready:Chat={
      ...chat,id:conversationId,pendingContactId:undefined,
      last:'No messages yet',time:'',lastAt:Date.now(),
      hasConversationActivity:false,hasCallActivity:false,hasPendingActivity:false
    };
    setActive(ready);
    return ready;
  };

  const openChannelChat=(channel:any)=>{
    if(!channel||!session)return;
    const title=channel.title||'Guftin channel';
    const chat:Chat={
      id:channel.conversation_id,name:title,avatar:initials(title),avatarUrl:channel.logo_signed_url||undefined,color:colorFor(title),
      last:'Channel updates',time:'',unread:0,online:false,kind:'channel',lastAt:Date.now(),
      isOfficial:!!channel.is_official&&channel.owner_id===officialOwnerId,isVerified:!!channel.is_verified,
      isChannelOwner:channel.owner_id===session.user.id,inviteCode:channel.invite_code,
      isPublic:channel.is_public!==false,ownerId:channel.owner_id,description:channel.description||''
    };
    void openChat(chat);
    void recordChannelAnalyticsEvent(supabase,channel.conversation_id,session.user.id,'view').catch(error=>console.warn('Channel view analytics unavailable:',error?.message||error));
  };

  const loadUpdatesHub=useCallback(async()=>{
    if(!session?.user?.id)return;
    const hubCacheKey='guftin-cache-updates-hub:'+session.user.id;
    try{
      const cachedRaw=await AsyncStorage.getItem(hubCacheKey);
      if(cachedRaw){
        const cached=JSON.parse(cachedRaw);
        if(cached&&Array.isArray(cached.communities)&&Array.isArray(cached.products)&&Array.isArray(cached.stores)){
          setHubCommunities(cached.communities);
          setHubBusinessProducts(cached.products);
          setMyBusinessProfile(cached.myProfile||null);
          setHubLoading(false);
        }
      }
    }catch(error:any){console.warn('Updates hub cache could not be read:',error?.message||error);}
    if(!onlineRef.current){setHubLoading(false);return;}
    setHubLoading(true);
    try{
      const [cm,pr,bp,stores]=await Promise.all([
        supabase.from('kc_community_members').select('community_id,role,joined_at,kc_communities!inner(id,title,owner_id,created_at,logo_path)').eq('user_id',session.user.id).order('joined_at',{ascending:false}).limit(60),
        supabase.from('kc_business_products').select('id,owner_id,title,description,price,currency_code,availability,is_published,image_path,created_at').eq('is_published',true).order('created_at',{ascending:false}).limit(40),
        supabase.from('kc_business_profiles').select('user_id,store_name,description,contact_email,contact_phone,contact_username,currency_code,logo_path,tagline').eq('user_id',session.user.id).maybeSingle(),
        supabase.from('kc_business_profiles').select('user_id,store_name,description,contact_email,contact_phone,contact_username,currency_code,logo_path,tagline,created_at').order('created_at',{ascending:false}).limit(100)
      ]);
      if(cm.error)throw cm.error;if(pr.error)throw pr.error;if(bp.error)throw bp.error;if(stores.error)throw stores.error;
      const communityRows=await Promise.all((cm.data||[]).map(async(r:any)=>{
        const community=(Array.isArray(r.kc_communities)?r.kc_communities[0]:r.kc_communities)||{};
        if(!community.id)return null;
        const logoSigned=community.logo_path?await getSignedMediaUrl(community.logo_path)||undefined:undefined;
        return {...community,role:r.role,logo_signed_url:logoSigned};
      }));
      const communities=communityRows.filter(Boolean);
      setHubCommunities(communities);
      const storesWithLogos=await Promise.all((stores.data||[]).map(async(row:any)=>({...row,logo_signed_url:row.logo_path?await cacheBusinessImage(row.logo_path,'store-'+row.user_id+'-'+row.logo_path.split('/').pop()):null})));
      const sellerProfilesById=new Map(storesWithLogos.map((row:any)=>[row.user_id,row]));
      const productsWithImages=await Promise.all((pr.data||[]).map(async(row:any)=>({...row,seller_profile:sellerProfilesById.get(row.owner_id)||null,image_signed_url:row.image_path?await cacheBusinessImage(row.image_path,'product-'+row.id+'-'+row.image_path.split('/').pop()):null})));
      const myProfile=bp.data?{...bp.data,logo_signed_url:bp.data.logo_path?await cacheBusinessImage(bp.data.logo_path,'store-'+bp.data.user_id+'-'+bp.data.logo_path.split('/').pop()):null}:null;
      setHubBusinessProducts(productsWithImages);setMyBusinessProfile(myProfile);
      void AsyncStorage.setItem(hubCacheKey,JSON.stringify({communities,products:productsWithImages,stores:storesWithLogos.filter((store:any)=>store.user_id!==officialOwnerId),myProfile})).catch(()=>{});
    }catch(e:any){console.warn('Updates hub load:',e?.message||e);}finally{setHubLoading(false);}
  },[session?.user?.id,cacheBusinessImage]);
  const loadCommunityDetails=async(community:any)=>{
    if(!community?.id||!session?.user?.id)return;
    const communityCacheKey='guftin-cache-community:'+session.user.id+':'+community.id;
    setSelectedCommunity(community);setCommunityDetailsLoading(true);setCommunityInviteCode('');setCommunityMembers([]);
    try{
      const cachedRaw=await AsyncStorage.getItem(communityCacheKey);
      if(cachedRaw){
        const cached=JSON.parse(cachedRaw);
        if(cached&&Array.isArray(cached.members)&&Array.isArray(cached.groups)){
          setCommunityMembers(community.role==='owner'?cached.members:[]);
          setCommunityGroups(cached.groups);
          setCommunityAnnouncementConversationId(cached.announcementConversationId||null);
          if((community.role==='owner'||community.role==='admin')&&cached.inviteCode)setCommunityInviteCode(cached.inviteCode);
          if(community.role!=='owner'){
            void AsyncStorage.setItem(communityCacheKey,JSON.stringify({...cached,members:[]})).catch(()=>{});
          }
          setCommunityDetailsLoading(false);
        }
      }
    }catch(error:any){console.warn('Community cache could not be read:',error?.message||error);}
    if(!onlineRef.current){setCommunityDetailsLoading(false);return;}
    try{
      const [membersResult,groupsResult,announcementResult]=await Promise.all([
        community.role==='owner'?supabase.rpc('kc_list_community_members',{p_community_id:community.id}):Promise.resolve({data:[],error:null}),
        supabase.from('kc_community_groups').select('conversation_id,kc_conversations!inner(id,kind,title,photo_url,created_by)').eq('community_id',community.id).order('created_at',{ascending:false}),
        supabase.from('kc_community_announcements').select('conversation_id').eq('community_id',community.id).maybeSingle()
      ]);
      if(membersResult.error)throw membersResult.error;
      if(groupsResult.error)throw groupsResult.error;
      if(announcementResult.error)throw announcementResult.error;
      const members=community.role==='owner'?(membersResult.data||[]):[];
      const groups=(groupsResult.data||[]).map((row:any)=>Array.isArray(row.kc_conversations)?row.kc_conversations[0]:row.kc_conversations).filter(Boolean);
      setCommunityMembers(members);
      setCommunityGroups(groups);
      const announcementConversationId=announcementResult.data?.conversation_id||null;
      setCommunityAnnouncementConversationId(announcementConversationId);
      let inviteCodeToCache='';
      if(community.role==='owner'||community.role==='admin'){
        const {data:existing,error:inviteReadError}=await supabase.from('kc_community_invites').select('invite_code').eq('community_id',community.id).is('revoked_at',null).order('created_at',{ascending:false}).limit(1).maybeSingle();
        if(inviteReadError)throw inviteReadError;
        if(existing?.invite_code)inviteCodeToCache=existing.invite_code;
        else{
          const {data:created,error:createError}=await supabase.from('kc_community_invites').insert({community_id:community.id,created_by:session.user.id}).select('invite_code').single();
          if(createError)throw createError;
          inviteCodeToCache=created.invite_code;
        }
        setCommunityInviteCode(inviteCodeToCache);
      }
      void AsyncStorage.setItem(communityCacheKey,JSON.stringify({members:community.role==='owner'?members:[],groups,announcementConversationId,inviteCode:inviteCodeToCache})).catch(()=>{});
    }catch(error:any){if(!isConnectivityFailure(error))Alert.alert('Community could not open',error?.message||'Please try again.');}
    finally{setCommunityDetailsLoading(false);}
  };
  const chooseCommunityLogo=async()=>{
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose your community logo.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.88});
    if(!result.canceled&&result.assets?.[0])setCommunityLogoAsset(result.assets[0]);
  };
  const saveCommunityBranding=async()=>{
    const community=selectedCommunity,title=communityEditTitle.trim();
    if(!community?.id||community.role!=='owner'||!session?.user?.id||communityEditBusy)return;
    if(title.length<2||title.length>80){Alert.alert('Community name not valid','Use a name between 2 and 80 characters.');return;}
    setCommunityEditBusy(true);let uploadedPath:string|null=null;
    try{
      if(communityLogoAsset){
        const file=new File(communityLogoAsset.uri);
        if(file.size>10*1024*1024)throw new Error('Community logo must be under 10 MB.');
        const bytes=new Uint8Array(await file.arrayBuffer());
        uploadedPath=session.user.id+'/'+community.id+'/community-logo/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.jpg';
        const {error:uploadError}=await supabase.storage.from('chat-media').upload(uploadedPath,bytes,{contentType:'image/jpeg',upsert:false});
        bytes.fill(0);if(uploadError)throw uploadError;
      }
      const {error}=await supabase.rpc('kc_update_community_branding',{p_community_id:community.id,p_title:title,p_logo_path:uploadedPath});
      if(error)throw error;
      const logoPath=uploadedPath||community.logo_path||null;
      const logoSigned=logoPath?(await getSignedMediaUrl(logoPath))||undefined:undefined;
      const updated={...community,title,logo_path:logoPath,logo_signed_url:logoSigned};
      setSelectedCommunity(updated);setHubCommunities(current=>current.map(item=>item.id===community.id?{...item,...updated}:item));
      setCommunityEditOpen(false);setCommunityLogoAsset(null);
      await loadUpdatesHub();
      Alert.alert('Community updated','The community name and logo have been saved.');
    }catch(error:any){
      if(uploadedPath)await supabase.storage.from('chat-media').remove([uploadedPath]);
      Alert.alert('Community not updated',error?.message||'Please try again.');
    }finally{setCommunityEditBusy(false);}
  };
  const shareCommunityInvite=async()=>{
    setCommunityMenuOpen(false);
    if(!selectedCommunity?.id||!communityInviteCode)return;
    const inviteUrl='https://guftin-official.pages.dev/community/'+encodeURIComponent(communityInviteCode);
    try{await Share.share({message:'Join my Guftin community “'+selectedCommunity.title+'”:\n'+inviteUrl});}
    catch(error:any){Alert.alert('Invite could not be shared',error?.message||'Please try again.');}
  };
  const addCommunityMember=async()=>{
    const username=communityMemberUsername.trim().replace(/^@/,'');
    if(!selectedCommunity?.id||!username||communityMemberBusy)return;
    setCommunityMemberBusy(true);
    try{
      const {error}=await supabase.rpc('kc_add_community_member_by_username',{p_community_id:selectedCommunity.id,p_username:username});
      if(error)throw error;
      setCommunityMemberUsername('');
      await loadCommunityDetails(selectedCommunity);
      Alert.alert('Member added','The Guftin account has been added to this community.');
    }catch(error:any){Alert.alert('Member not added',error?.message||'Check the username and try again.');}
    finally{setCommunityMemberBusy(false);}
  };
  const openCommunityAnnouncement=async()=>{
    if(!selectedCommunity?.id||!communityAnnouncementConversationId)return;
    const canPost=selectedCommunity.role==='owner';
    const title=(selectedCommunity.title||'Community')+' · Announcements';
    const chat:Chat={id:communityAnnouncementConversationId,name:title,avatar:'📢',color:C.green,last:'Community announcements',time:'',unread:0,online:false,kind:'announcement',lastAt:Date.now(),communityId:selectedCommunity.id,isCommunityAdmin:canPost,isChannelOwner:canPost,isOfficialBadge:!!officialOwnerId&&selectedCommunity.owner_id===officialOwnerId};
    setSelectedCommunity(null);setTab('Chats');
    try{await openChat(chat);}catch(error:any){Alert.alert('Announcements could not open',error?.message||'Please try again.');}
  };
  const openCommunityGroup=async(group:any)=>{
    if(!group?.id)return;
    const title=group.title||'Community group';
    const chat:Chat={id:group.id,name:title,avatar:initials(title),avatarUrl:group.photo_url||undefined,color:colorFor(title),last:'Community group',time:'',unread:0,online:false,kind:'group',lastAt:Date.now(),isOfficialBadge:!!officialOwnerId&&group.created_by===officialOwnerId};
    setSelectedCommunity(null);setTab('Chats');
    try{await openChat(chat);}catch(error:any){Alert.alert('Group could not open',error?.message||'Please try again.');}
  };
  const loadOfficialUserMetrics=async()=>{
    if((session?.user?.email||'').toLowerCase()!=='guftinofficle@gmail.com')return;
    setOfficialMetricsLoading(true);setOfficialMetricsError('');
    try{
      const {data,error}=await supabase.rpc('kc_official_user_metrics');
      if(error)throw error;
      setOfficialMetrics(data||null);
    }catch(error:any){setOfficialMetricsError(error?.message||'Could not load account metrics.');}
    finally{setOfficialMetricsLoading(false);}
  };
  const openBusinessStore=async(ownerId:string)=>{
    if(!ownerId)return;
    // Legacy individual-store links resolve to the single Guftin Official marketplace.
    if(officialOwnerId)ownerId=officialOwnerId;
    const cacheKey='guftin-cache-business-store-v2:'+session?.user?.id+':'+ownerId;
    setSelectedBusinessStore({user_id:ownerId,store_name:ownerId===officialOwnerId?'Guftin Official Store':'Business store'});setBusinessStoreLoading(true);setBusinessStoreProducts([]);
    try{
      const cachedRaw=await AsyncStorage.getItem(cacheKey);
      if(cachedRaw){
        const cached=JSON.parse(cachedRaw);
        if(cached?.profile&&Array.isArray(cached.products)){
          setSelectedBusinessStore(cached.profile);setBusinessStoreProducts(cached.products);setBusinessStoreLoading(false);
        }
      }
    }catch(error:any){console.warn('Store offline cache could not be read:',error?.message||error);}
    if(!onlineRef.current){setBusinessStoreLoading(false);return;}
    try{
      const productQuery=supabase.from('kc_business_products').select('id,owner_id,title,description,price,currency_code,availability,image_path,is_published,created_at,updated_at').order('created_at',{ascending:false}).limit(100);
      if(ownerId!==officialOwnerId)productQuery.eq('owner_id',ownerId);
      if(ownerId===officialOwnerId||ownerId!==session?.user?.id)productQuery.eq('is_published',true);
      const [profileResult,productsResult]=await Promise.all([
        supabase.from('kc_business_profiles').select('user_id,store_name,description,contact_email,contact_phone,contact_username,currency_code,logo_path,tagline').eq('user_id',ownerId).maybeSingle(),productQuery
      ]);
      if(profileResult.error)throw profileResult.error;if(productsResult.error)throw productsResult.error;
      const profile:any=profileResult.data||{user_id:ownerId,store_name:ownerId===officialOwnerId?'Guftin Official Store':'Business store',description:'No public store profile has been added yet.',logo_path:null,contact_phone:null,contact_email:null};
      const logoUrl=profile.logo_path?await cacheBusinessImage(profile.logo_path,'store-'+ownerId+'-'+profile.logo_path.split('/').pop()):null;
      const profileWithLogo={...profile,logo_signed_url:logoUrl};setSelectedBusinessStore(profileWithLogo);
      const sellerIds=[...new Set((productsResult.data||[]).map((row:any)=>row.owner_id).filter(Boolean))];
      const {data:sellerRows,error:sellerError}=sellerIds.length
        ?await supabase.from('kc_business_profiles').select('user_id,store_name,description,contact_email,contact_phone,contact_username,currency_code,logo_path,tagline').in('user_id',sellerIds)
        :{data:[],error:null};
      if(sellerError)throw sellerError;
      const sellerProfiles=await Promise.all((sellerRows||[]).map(async(row:any)=>({...row,logo_signed_url:row.logo_path?await cacheBusinessImage(row.logo_path,'store-'+row.user_id+'-'+row.logo_path.split('/').pop()):null})));
      const sellerMap=new Map(sellerProfiles.map((row:any)=>[row.user_id,row]));
      const products=await Promise.all((productsResult.data||[]).map(async(row:any)=>({...row,seller_profile:sellerMap.get(row.owner_id)||null,image_signed_url:row.image_path?await cacheBusinessImage(row.image_path,'product-'+row.id+'-'+row.image_path.split('/').pop()):null})));
      setBusinessStoreProducts(products);void AsyncStorage.setItem(cacheKey,JSON.stringify({profile:profileWithLogo,products})).catch(()=>{});
    }catch(error:any){
      if(!businessStoreProducts.length)Alert.alert('Business store could not open',error?.message||'Please try again.');
      else console.warn('Could not refresh cached business store:',error?.message||error);
    }finally{setBusinessStoreLoading(false);}
  };
  useEffect(()=>{
    if(!session?.user?.id||!pendingBusinessStoreOwner)return;
    const ownerId=pendingBusinessStoreOwner;setPendingBusinessStoreOwner(null);setTab('Hub');
    void openBusinessStore(ownerId);
  },[session?.user?.id,pendingBusinessStoreOwner]);
  const shareBusinessStore=async()=>{
    const ownerId=selectedBusinessStore?.user_id;
    if(!ownerId)return;
    const url='https://guftin-official.pages.dev/business/'+ownerId;
    try{await Share.share({message:'Visit this Guftin business store:\n'+url});}
    catch(error:any){Alert.alert('Store link could not be shared',error?.message||'Please try again.');}
  };
  const createHubCommunity=async()=>{
    if(!communityDraftTitle.trim()||communityBusy)return;setCommunityBusy(true);
    try{
      const created:any=await upgrade20.createCommunity(communityDraftTitle.trim());
      const usernames=[...new Set(communityDraftMembers.split(/[\n,; ]+/).map(value=>value.trim().replace(/^@/, '').toLowerCase()).filter(Boolean))].slice(0,50);
      const addResults=await Promise.all(usernames.map(async username=>{
        const {error}=await supabase.rpc('kc_add_community_member_by_username',{p_community_id:created.id,p_username:username});
        return {username,error:error?.message||null};
      }));
      const failed=addResults.filter(result=>result.error);
      setCommunityDraftTitle('');setCommunityDraftMembers('');setCommunityCreateOpen(false);await loadUpdatesHub();
      await loadCommunityDetails({...created,role:'owner'});
      if(failed.length)Alert.alert('Community created',`Community is ready. ${addResults.length-failed.length} member(s) added; check these usernames: ${failed.map(item=>item.username).join(', ')}. You can share the invite link from the community page.`);
      else Alert.alert('Community created','Your community is ready. Selected Guftin users have been added. Share the invitation link from the community page.');
    }catch(e:any){Alert.alert('Community not created',e?.message||'Please try again.');}finally{setCommunityBusy(false);}
  };
  const chooseBusinessLogo=async()=>{
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose your store logo.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.88});
    if(!result.canceled&&result.assets?.[0])setBusinessLogoAsset(result.assets[0]);
  };
  const chooseProductImage=async()=>{
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose a product photo.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[4,3],quality:0.88});
    if(!result.canceled&&result.assets?.[0])setProductImageAsset(result.assets[0]);
  };
  const uploadBusinessStoreImage=async(asset:any,folder:'store'|'products')=>{
    if(!session?.user?.id||!asset?.uri)throw new Error('Choose an image first.');
    const file=new File(asset.uri);
    if(file.size>8*1024*1024)throw new Error('Store images must be under 8 MB.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const mime=['image/jpeg','image/png','image/webp'].includes(asset.mimeType)?asset.mimeType:'image/jpeg';
    const extension=mime==='image/png'?'png':mime==='image/webp'?'webp':'jpg';
    const path=session.user.id+'/'+folder+'/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.'+extension;
    const {error}=await supabase.storage.from('business-store-media').upload(path,bytes,{contentType:mime,upsert:false});
    bytes.fill(0);
    if(error)throw error;
    return path;
  };
  const saveBusinessProfile=async()=>{
    if(!session?.user?.id||!businessDraftName.trim()||businessBusy)return;setBusinessBusy(true);
    try{
      let logoPath=myBusinessProfile?.logo_path||null;
      if(businessLogoAsset)logoPath=await uploadBusinessStoreImage(businessLogoAsset,'store');
      const contactValue=businessDraftPhone.trim();
      const usernameCandidate=contactValue.replace(/^@/,'').toLowerCase();
      const isUsername=!!contactValue&&/^[a-z0-9_]{3,24}$/.test(usernameCandidate)&&!/[+ ()-]/.test(contactValue)&&!/^\d{7,}$/.test(contactValue);
      const rawContactPhone=contactValue&&!isUsername?contactValue:null;
      const contactPhone=rawContactPhone?normalizeGuftinPhone(rawContactPhone):null;
      const contactUsername=isUsername?usernameCandidate:null;
      if(rawContactPhone&&!contactPhone)throw new Error('Enter a valid Pakistan mobile number (03… or +92…) or a Guftin username.');
      const {data,error}=await supabase.from('kc_business_profiles').upsert({
        user_id:session.user.id,store_name:businessDraftName.trim().slice(0,100),
        description:businessDraftDescription.trim().slice(0,1200)||null,
        contact_email:businessDraftEmail.trim()||null,contact_phone:contactPhone,contact_username:contactUsername,
        logo_path:logoPath,currency_code:'PKR',updated_at:new Date().toISOString()
      },{onConflict:'user_id'}).select().single();
      if(error)throw error;
      const logoUrl=logoPath?await getSignedBusinessMediaUrl(logoPath):null;
      setMyBusinessProfile({...data,logo_signed_url:logoUrl});setBusinessLogoAsset(null);setBusinessSetupOpen(false);
      await loadUpdatesHub();
      if(officialOwnerId&&selectedBusinessStore?.user_id===officialOwnerId)await openBusinessStore(officialOwnerId);
      Alert.alert('Business profile saved','Your Guftin business profile is now saved.');
    }catch(e:any){Alert.alert('Business profile not saved',e?.message||'Please try again.');}finally{setBusinessBusy(false);}
  };
  const openProductEditor=(product?:any)=>{
    setProductEditing(product||null);
    setProductDraftTitle(product?.title||'');
    setProductDraftDescription(product?.description||'');
    setProductDraftPrice(product?.price==null?'':String(product.price));
    setProductDraftAvailability(product?.availability||'available');
    setProductDraftPublished(product?.is_published!==false);
    setProductImageAsset(null);setProductEditorOpen(true);
  };
  const saveBusinessProduct=async()=>{
    if(!session?.user?.id||productBusy)return;
    const title=productDraftTitle.trim(),price=Number(productDraftPrice);
    if(!title||!productDraftPrice.trim()||!Number.isFinite(price)||price<0){Alert.alert('Product details needed','Enter a product name and a valid price.');return;}
    setProductBusy(true);
    try{
      let imagePath=productEditing?.image_path||undefined;
      if(productImageAsset)imagePath=await uploadBusinessStoreImage(productImageAsset,'products');
      const patch={title,description:productDraftDescription.trim().slice(0,2000)||undefined,price,currency_code:'PKR',availability:productDraftAvailability,image_path:imagePath,is_published:productDraftPublished};
      if(productEditing?.id)await upgrade20.updateBusinessProduct(productEditing.id,patch);
      else await upgrade20.saveBusinessProduct(patch);
      setProductEditorOpen(false);setProductEditing(null);setProductImageAsset(null);
      await loadUpdatesHub();await openBusinessStore(selectedBusinessStore?.user_id===officialOwnerId?officialOwnerId:session.user.id);
      Alert.alert('Product saved',productDraftPublished?'Your product is now published in your store.':'Your product is saved as a draft.');
    }catch(e:any){Alert.alert('Product not saved',e?.message||'Please try again.');}
    finally{setProductBusy(false);}
  };
  const deleteBusinessProduct=async(product:any)=>{
    if(!product?.id||product.owner_id!==session?.user?.id)return;
    Alert.alert('Delete this product?','This product will be removed from your Guftin store.',[
      {text:'Cancel',style:'cancel'},
      {text:'Delete product',style:'destructive',onPress:()=>void (async()=>{
        try{await upgrade20.deleteBusinessProduct(product.id);setSelectedBusinessProduct(null);await loadUpdatesHub();await openBusinessStore(selectedBusinessStore?.user_id===officialOwnerId?officialOwnerId:session.user.id);Alert.alert('Product deleted','The product has been removed from your store.');}
        catch(error:any){Alert.alert('Product not deleted',error?.message||'Please try again.');}
      })()}
    ]);
  };
  const placeBusinessOrder=async(product:any)=>{
    if(!isOnline||!onlineRef.current){Alert.alert('Internet required','Saved products can be browsed offline, but orders can only be placed online.');return;}
    if(!product?.id||product.owner_id===session?.user?.id||businessOrderBusy)return;
    const quantity=Number(businessOrderQuantity);
    if(!Number.isInteger(quantity)||quantity<1||quantity>99){Alert.alert('Quantity not valid','Choose a quantity between 1 and 99.');return;}
    setBusinessOrderBusy(true);
    try{
      const {data,error}=await supabase.rpc('kc_place_business_order',{p_product_id:product.id,p_quantity:quantity});
      if(error)throw error;
      const orderId=typeof data==='string'?data:(data?.order_id||data?.id||'');
      setSelectedBusinessProduct(null);Alert.alert('Order placed',`Your order has been recorded${orderId?' · '+String(orderId).slice(0,8):''}. The store owner can review it and contact you.`);
    }catch(error:any){Alert.alert('Order not placed',error?.message||'Please reconnect and try again.');}
    finally{setBusinessOrderBusy(false);}
  };

  const contactBusinessSeller=async(product?:any)=>{
    const sellerId=String(product?.owner_id||selectedBusinessProduct?.owner_id||'');
    const sellerProfile=product?.seller_profile||selectedBusinessProduct?.seller_profile||selectedBusinessStore||{};
    if(!sellerId||sellerId===session?.user?.id){Alert.alert('Seller unavailable','The seller account could not be identified for this product.');return;}
    try{
      const {data,error}=await supabase.rpc('kc_save_contact_by_user_id',{p_user_id:sellerId});
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      if(!row?.contact_id)throw new Error('The seller account could not be added to your Guftin contacts.');
      const name=row.display_name||sellerProfile.store_name||'Guftin seller';
      const avatarUrl=row.avatar_url?await getSignedMediaUrl(row.avatar_url):null;
      const chat:Chat={id:'pending:'+row.contact_id,pendingContactId:row.contact_id,name,avatar:initials(name),avatarUrl:avatarUrl||undefined,color:colorFor(name),last:'Product enquiry · '+(product?.title||'Guftin Store'),time:'',unread:0,online:false,kind:'direct',lastAt:0};
      setSelectedBusinessProduct(null);setSelectedBusinessStore(null);setPeerLastReadAt(null);await openChat(chat);
    }catch(e:any){Alert.alert('Could not open seller chat',e?.message||'Please try again.');}
  };
  useEffect(()=>{if(tab==='Hub'&&session?.user?.id)void loadUpdatesHub();},[tab,session?.user?.id,loadUpdatesHub]);
  useEffect(()=>{
    if(!session?.user?.id||!pendingCommunityInvite)return;
    let active=true;
    const preview=async()=>{
      setCommunityInvitePreviewLoading(true);
      try{
        const {data,error}=await supabase.rpc('kc_preview_community_invite',{p_invite_code:pendingCommunityInvite});
        if(error)throw error;
        const row=Array.isArray(data)?data[0]:data;
        if(!row?.community_id)throw new Error('This community invite link is invalid or expired.');
        if(active){setCommunityInvitePreview({...row,invite_code:pendingCommunityInvite});setTab('Hub');}
      }catch(error:any){if(active){setPendingCommunityInvite(null);Alert.alert('Community invite unavailable',error?.message||'This invite link may be invalid or expired.');}}
      finally{if(active)setCommunityInvitePreviewLoading(false);}
    };
    void preview();
    return()=>{active=false;};
  },[session?.user?.id,pendingCommunityInvite]);
  const joinCommunityFromInvite=async()=>{
    if(!communityInvitePreview?.invite_code||communityMemberBusy)return;
    setCommunityMemberBusy(true);
    try{
      const {data,error}=await supabase.rpc('kc_join_community_by_invite',{p_invite_code:communityInvitePreview.invite_code});
      if(error)throw error;
      const communityId=typeof data==='string'?data:data?.community_id||communityInvitePreview.community_id;
      const {data:community,error:communityError}=await supabase.from('kc_communities').select('id,title,owner_id,created_at').eq('id',communityId).single();
      if(communityError)throw communityError;
      setCommunityInvitePreview(null);setPendingCommunityInvite(null);await loadUpdatesHub();
      await loadCommunityDetails({...community,role:'member'});
      Alert.alert('Community joined','You are now a member of this Guftin community.');
    }catch(error:any){Alert.alert('Could not join community',error?.message||'Please try again.');}
    finally{setCommunityMemberBusy(false);}
  };

  const loadChannels=useCallback(async()=>{
    if(!session)return;
    const channelCacheKey='guftin-cache-channels:'+session.user.id;
    try{
      const cachedRaw=await AsyncStorage.getItem(channelCacheKey);
      if(cachedRaw){
        const cached=JSON.parse(cachedRaw);
        if(Array.isArray(cached)){setChannels(cached);setChannelsLoading(false);}
      }
    }catch(error:any){console.warn('Channel cache could not be read:',error?.message||error);}
    if(!onlineRef.current){setChannelsLoading(false);return;}
    setChannelsLoading(true);
    try{
      const {data,error}=await supabase.from('kc_channels')
        .select('conversation_id,owner_id,title,handle,description,logo_path,invite_code,is_public,is_official,is_verified,created_at')
        .order('created_at',{ascending:false}).limit(500);
      if(error)throw error;
      const rows=(data||[]) as any[];
      const rowsWithLogos=await Promise.all(rows.map(async row=>({ ...row, logo_signed_url:row.logo_path?(await getSignedMediaUrl(row.logo_path))||undefined:undefined })));
      const ids=rows.map(row=>row.conversation_id);
      const {data:following,error:followingError}=ids.length
        ?await supabase.from('kc_channel_members').select('conversation_id,role').eq('user_id',session.user.id).in('conversation_id',ids)
        :{data:[],error:null};
      if(followingError)throw followingError;
      const membershipMap=new Map((following||[]).map((row:any)=>[row.conversation_id,row.role]));
      const mappedChannels=rowsWithLogos.map(row=>({...row,isFollowing:membershipMap.has(row.conversation_id),myRole:membershipMap.get(row.conversation_id)||null}));
      setChannels(mappedChannels);
      void AsyncStorage.setItem(channelCacheKey,JSON.stringify(mappedChannels)).catch(()=>{});
    }catch(error:any){
      if(!isConnectivityFailure(error))Alert.alert('Channels could not load',error?.message||'Please refresh and try again.');
    }finally{setChannelsLoading(false);}
  },[session,getSignedMediaUrl]);

  useEffect(()=>{if(session&&tab==='Updates')void loadChannels();},[session?.user?.id,tab,loadChannels]);

  const openChannelEditor=(channel:any)=>{
    const target=channel||channels.find(row=>row.conversation_id===active?.id)||active;
    if(!target||target.owner_id!==session?.user?.id){Alert.alert('Owner access required','Only the channel owner can change its name, description or logo.');return;}
    setChannelEditTarget({...target,logo_signed_url:target.logo_signed_url||target.avatarUrl});
    setChannelEditTitle(target.title||target.name||'');
    setChannelEditDescription(target.description||'');
    setChannelLogoAsset(null);
    setChannelEditOpen(true);
  };

  const chooseChannelLogo=async()=>{
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose a channel logo.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.88});
    if(!result.canceled&&result.assets?.[0])setChannelLogoAsset(result.assets[0]);
  };

  const saveChannelBranding=async()=>{
    const target=channelEditTarget,title=channelEditTitle.trim(),description=channelEditDescription.trim();
    if(!session||!target||channelEditBusy)return;
    if(target.owner_id!==session.user.id){Alert.alert('Owner access required','This account no longer owns the selected channel.');return;}
    if(title.length<2||title.length>60){Alert.alert('Channel name not valid','Use a name between 2 and 60 characters.');return;}
    if(description.length>500){Alert.alert('Description too long','Use 500 characters or fewer.');return;}
    setChannelEditBusy(true);
    let uploadedPath:string|null=null;
    try{
      if(channelLogoAsset){
        const file=new File(channelLogoAsset.uri);
        if(file.size>10*1024*1024)throw new Error('Channel logo must be under 10 MB.');
        const bytes=new Uint8Array(await file.arrayBuffer());
        uploadedPath=session.user.id+'/'+target.conversation_id+'/channel-logo/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.jpg';
        const {error:uploadError}=await supabase.storage.from('chat-media').upload(uploadedPath,bytes,{contentType:'image/jpeg',upsert:false});
        bytes.fill(0);
        if(uploadError)throw uploadError;
      }
      const {data,error}=await supabase.rpc('kc_update_channel_branding',{p_conversation_id:target.conversation_id,p_title:title,p_description:description,p_logo_path:uploadedPath});
      if(error)throw error;
      const savedLogoPath=data?.logo_path||uploadedPath||target.logo_path||null;
      const signedLogo=savedLogoPath?(await getSignedMediaUrl(savedLogoPath))||undefined:undefined;
      const patch={title,description,logo_path:savedLogoPath,logo_signed_url:signedLogo,name:title,avatar:initials(title),avatarUrl:signedLogo,color:colorFor(title)};
      setChannels(current=>current.map(row=>row.conversation_id===target.conversation_id?{...row,...patch}:row));
      setChats(current=>current.map(chat=>chat.id===target.conversation_id?{...chat,...patch}:chat));
      setActive(current=>current&&current.id===target.conversation_id?({...current,...patch} as Chat):current);
      setChannelEditOpen(false);setChannelLogoAsset(null);
      await Promise.all([loadChannels(),loadInbox()]);
      Alert.alert('Channel updated','The channel name, description and logo are saved centrally. Followers will see the updated branding in Guftin.');
    }catch(error:any){
      if(uploadedPath)await supabase.storage.from('chat-media').remove([uploadedPath]);
      Alert.alert('Channel not updated',error?.message||'Please try again.');
    }finally{setChannelEditBusy(false);}
  };

  const createChannel=async()=>{
    const title=channelTitle.trim();
    if(!title||channelBusy)return;
    setChannelBusy(true);
    try{
      const {data,error}=await supabase.rpc('kc_create_channel',{
        p_title:title,p_description:channelDescription.trim(),p_is_public:channelPublic
      });
      if(error)throw error;
      setChannelCreateOpen(false);setChannelTitle('');setChannelDescription('');setChannelPublic(true);
      await Promise.all([loadChannels(),loadInbox()]);
      const {data:created,error:channelError}=await supabase.from('kc_channels')
        .select('conversation_id,owner_id,title,description,logo_path,invite_code,is_public,is_official,is_verified')
        .eq('conversation_id',data).single();
      if(channelError)throw channelError;
      openChannelChat(created);
      Alert.alert('Channel created','Your channel is ready. Share its invite link so people can follow it.');
    }catch(error:any){Alert.alert('Channel not created',error?.message||'Please try again.');}
    finally{setChannelBusy(false);}
  };

  const joinChannelByInvite=useCallback(async(code:string,showMessage=true)=>{
    const invite=code.trim();
    if(!invite||!session||channelBusy)return;
    setChannelBusy(true);
    try{
      const {data,error}=await supabase.rpc('kc_join_channel',{p_channel_id:null,p_invite_code:invite});
      if(error)throw error;
      if(typeof data==='string')void recordChannelAnalyticsEvent(supabase,data,session.user.id,'follow').catch(()=>{});
      await Promise.all([loadChannels(),loadInbox()]);
      const {data:channel,error:channelError}=await supabase.from('kc_channels')
        .select('conversation_id,owner_id,title,description,logo_path,invite_code,is_public,is_official,is_verified')
        .eq('conversation_id',data).single();
      if(channelError)throw channelError;
      openChannelChat(channel);
      setChannelJoinOpen(false);setChannelInviteCode('');
      if(showMessage)Alert.alert('Channel followed','You are now following '+(channel.title||'this channel')+'.');
    }catch(error:any){Alert.alert('Could not join channel',error?.message||'Check the invite link or code.');}
    finally{setChannelBusy(false);}
  },[session,channelBusy,loadChannels,loadInbox]);

  useEffect(()=>{
    if(!session?.user?.id||!pendingChannelInvite||channelBusy)return;
    const inviteCode=pendingChannelInvite;
    setPendingChannelInvite(null);
    setTab('Updates');
    void joinChannelByInvite(inviteCode,false);
  },[session?.user?.id,pendingChannelInvite,channelBusy,joinChannelByInvite]);

  const followPublicChannel=async(channel:any)=>{
    if(!channel?.conversation_id||channelBusy)return;
    setChannelBusy(true);
    try{
      const {error}=await supabase.rpc('kc_join_channel',{p_channel_id:channel.conversation_id,p_invite_code:null});
      if(error)throw error;
      void recordChannelAnalyticsEvent(supabase,channel.conversation_id,session!.user.id,'follow').catch(()=>{});
      await Promise.all([loadChannels(),loadInbox()]);
      Alert.alert('Following channel','You are now following '+(channel.title||'this channel')+'.');
    }catch(error:any){Alert.alert('Could not follow channel',error?.message||'Please try again.');}
    finally{setChannelBusy(false);}
  };

  const openGuftinSupport=async()=>{
    const url='mailto:guftinofficle@gmail.com?subject=Guftin%20Support%20or%20Complaint';
    try{await Linking.openURL(url);}catch{Alert.alert('Contact Guftin Official','Email: guftinofficle@gmail.com');}
  };

  const shareChannelInvite=async(channel:any)=>{
    if(!channel?.invite_code)return;
    const link='https://guftin-official.pages.dev/channel/'+encodeURIComponent(channel.invite_code);
    if(session?.user?.id)void recordChannelAnalyticsEvent(supabase,channel.conversation_id,session.user.id,'share').catch(()=>{});
    try{await Share.share({message:'Follow '+(channel.title||'this Guftin channel')+' on Guftin:\n'+link});}
    catch(error:any){Alert.alert('Could not share invite',error?.message||'Invite code: '+channel.invite_code);}
  };

  const showChannelAnalytics=async(channel:any)=>{
    if(!session||channel?.owner_id!==session.user.id){Alert.alert('Owner access required','Only the channel owner can view channel analytics.');return;}
    try{
      const stats=await getChannelAnalytics(supabase,channel.conversation_id);
      Alert.alert('Channel analytics',[
        'Followers: '+stats.followers,
        'Posts: '+stats.posts,
        'Views: '+stats.views,
        'Shares: '+stats.shares,
        'New follows: '+stats.follows
      ].join('\\n'));
    }catch(error:any){Alert.alert('Analytics unavailable',error?.message||'Please try again.');}
  };

  const showChannelOptions=()=>{
    if(!active||active.kind!=='channel')return;
    const channel=channels.find(row=>row.conversation_id===active.id)||active;
    const options:any[]=[];
    if(!active.isChannelOwner&&channel.is_public&&!channel.isFollowing)options.push({text:'Follow channel',onPress:()=>void followPublicChannel(channel)});
    options.push({text:'Share channel',onPress:()=>void shareChannelInvite(channel)});
    if(active.isChannelOwner){
      options.push({text:'Channel analytics',onPress:()=>void showChannelAnalytics(channel)});
      options.push({text:'Edit channel name and logo',onPress:()=>openChannelEditor(channel)});
      options.push({text:'Share invite code',onPress:()=>void Share.share({message:channel.invite_code||active.inviteCode||''})});
      if(!active.isOfficial){
        options.push({text:'Delete channel',style:'destructive',onPress:()=>Alert.alert('Delete channel?', 'This removes the channel, its followers and posts for everyone.',[
          {text:'Cancel',style:'cancel'},
          {text:'Delete channel',style:'destructive',onPress:()=>void (async()=>{
            const {error}=await supabase.rpc('kc_delete_channel',{p_conversation_id:active.id});
            if(error){Alert.alert('Channel not deleted',error.message);return;}
            setActive(null);await Promise.all([loadChannels(),loadInbox()]);
          })()}
        ])});
      }
    }else if(!active.isOfficial){
      options.push({text:'Leave channel',style:'destructive',onPress:()=>Alert.alert('Leave channel?', 'You will stop receiving this channel’s updates.',[
        {text:'Cancel',style:'cancel'},
        {text:'Leave channel',style:'destructive',onPress:()=>void (async()=>{
          const {error}=await supabase.rpc('kc_leave_channel',{p_conversation_id:active.id});
          if(error){Alert.alert('Could not leave channel',error.message);return;}
          setActive(null);await Promise.all([loadChannels(),loadInbox()]);
        })()}
      ])});
    }
    options.splice(Math.min(2,options.length),0,{text:'Chat tools',onPress:()=>setChatToolsOpen(true)});
    options.push({text:'Close',style:'cancel'});
    Alert.alert(active.isOfficial?'Guftin Official':'Channel options',active.description||'Channel updates are read-only for followers.',options);
  };

  const handleChannelDeepLink=useCallback(async(url:string)=>{
    const match=url.match(/channel[/:]([a-f0-9]{16,64})/i);
    if(match?.[1])await joinChannelByInvite(match[1],false);
  },[joinChannelByInvite]);

  useEffect(()=>{
    if(!session)return;
    let mounted=true;
    void Linking.getInitialURL().then(url=>{if(mounted&&url)void handleChannelDeepLink(url);}).catch(()=>{});
    const subscription=Linking.addEventListener('url',event=>void handleChannelDeepLink(event.url));
    return ()=>{mounted=false;subscription.remove();};
  },[session?.user?.id,handleChannelDeepLink]);

  useEffect(()=>{
    if(!session)return;
    const realtime=supabase.channel('guftin-channel-brand-sync-'+session.user.id)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'kc_channels'},payload=>{
        const row:any=payload.new;
        if(!row?.conversation_id)return;
        void (async()=>{
          const signedLogo=row.logo_path?(await getSignedMediaUrl(row.logo_path))||undefined:undefined;
          const name=row.title||'Guftin channel';
          const patch={name,avatar:initials(name),avatarUrl:signedLogo,color:colorFor(name),description:row.description||'',logo_path:row.logo_path||null,logo_signed_url:signedLogo};
          setChannels(current=>current.map(item=>item.conversation_id===row.conversation_id?{...item,...row,...patch}:item));
          setChats(current=>current.map(chat=>chat.id===row.conversation_id?{...chat,...patch}:chat));
          setActive(current=>current&&current.id===row.conversation_id?({...current,...patch} as Chat):current);
        })();
      })
      .subscribe();
    return ()=>{void supabase.removeChannel(realtime);};
  },[session?.user?.id,getSignedMediaUrl]);

  useEffect(()=>{
    if(!session||tab!=='Channels')return;
    void loadChannels();
    const realtime=supabase.channel('guftin-channels-'+session.user.id)
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_channels'},()=>void loadChannels())
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_channel_members'},()=>void loadChannels())
      .subscribe();
    return ()=>{void supabase.removeChannel(realtime);};
  },[session?.user?.id,tab,loadChannels]);

  useEffect(()=>{
    if(!pendingNotificationConversation)return;
    const chat=chats.find(item=>item.id===pendingNotificationConversation);
    if(chat){
      setPendingNotificationConversation(null);
      void openChat(chat);
    }
  },[pendingNotificationConversation,chats]);

  const queueOfflineTextMessage=async(conversationId:string,text:string,chatForInbox?:Chat,effectKey?:string|null)=>{
    if(!session)return;
    if(clearingConversationIds.current.has(conversationId))throw new Error('This chat is being cleared. Please try again in a moment.');
    const id=ExpoCrypto.randomUUID();
    const localId='pending:'+id;
    const queueKey='guftin-pending-messages:'+session.user.id;
    const createdAt=new Date().toISOString();
    const entry={id,localId,conversation_id:conversationId,text,created_at:createdAt,effect_key:effectKey||null};
    let queue:any[]=[];
    try{const raw=await AsyncStorage.getItem(queueKey);queue=raw?JSON.parse(raw):[];if(!Array.isArray(queue))queue=[];}catch{queue=[];}
    if(clearingConversationIds.current.has(conversationId))throw new Error('This chat is being cleared. Please try again in a moment.');
    queue.push(entry);
    await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
    const optimistic:Message={id:localId,conversation_id:conversationId,sender_id:session.user.id,body:text,message_type:'text',created_at:createdAt,mine:true,pending:true};
    setMessages(prev=>({...prev,[conversationId]:[...(prev[conversationId]||[]).filter(item=>item.id!==localId),optimistic]}));
    setChats(prev=>{
      const exists=prev.some(chat=>chat.id===conversationId);
      const next=exists
        ?prev.map(chat=>chat.id===conversationId?{...chat,last:text,time:timeLabel(createdAt),lastAt:Date.now(),hasPendingActivity:true}:chat)
        :chatForInbox?[{...chatForInbox,last:text,time:timeLabel(createdAt),lastAt:Date.now(),hasPendingActivity:true},...prev]:prev;
      const sorted=sortInboxChats(next);
      void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(sorted)).catch(()=>{});
      return sorted;
    });
    void AsyncStorage.setItem('guftin-cache-messages:'+session.user.id+':'+conversationId,
      JSON.stringify([...(messages[conversationId]||[]).filter(item=>item.id!==localId),optimistic])).catch(()=>{});
    setDraft('');
  };

  const assertDirectConversationAllowed=async(conversationId:string)=>{
    if(!session?.user?.id)throw new Error('Sign in required.');
    const {data:members,error:membersError}=await supabase.from('kc_conversation_members')
      .select('user_id').eq('conversation_id',conversationId);
    if(membersError)throw membersError;
    const ids=[...new Set((members||[]).map((row:any)=>row.user_id))] as string[];
    if(ids.length!==2)return;
    const peer=ids.find(id=>id!==session.user.id);
    if(!peer)return;
    const {data,error}=await supabase.rpc('kc_is_user_blocked',{p_other_user_id:peer});
    if(error)throw error;
    if(data===true)throw new Error('Messaging is unavailable because one of the participants has blocked the other.');
  };

  const sendMagicMomentInviteMessage=async(conversationId:string,cardBody:string)=>{
     if(!session?.user?.id)throw new Error('Sign in required.');
     const sourceChat=chats.find(chat=>chat.id===conversationId);
     if(!sourceChat||!['direct','group'].includes(sourceChat.kind)||sourceChat.isOfficialDirect||sourceChat.isSelfChat)throw new Error('This is not an eligible direct or group chat.');
     const chat=sourceChat.kind==='direct'?await ensureActiveDirectConversation(sourceChat):sourceChat;
     if(!isGuftinUuid(chat.id))throw new Error('This chat is not ready for secure message delivery.');
     const {data:members,error}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',chat.id);
     if(error)throw error;
     if(!(members||[]).some((row:any)=>row.user_id===session.user.id))throw new Error('You are no longer a member of this chat.');
     if(chat.kind==='direct')await assertDirectConversationAllowed(chat.id);
     await queueOfflineTextMessage(chat.id,cardBody,chat,null);
     void flushPendingMessagesRef.current?.();
   };

   const loadBlockedUsers=async()=>{
    if(!session?.user?.id)return;
    setBlockedUsersLoading(true);
    try{
      const {data,error}=await supabase.from('kc_user_blocks').select('blocked_user_id,created_at').eq('blocker_id',session.user.id).order('created_at',{ascending:false});
      if(error)throw error;
      setBlockedUsers(data||[]);
    }catch(error:any){Alert.alert('Blocked users unavailable',error?.message||'Please try again.');}
    finally{setBlockedUsersLoading(false);}
  };
  const unblockContact=async(userId:string)=>{
    try{
      const {error}=await supabase.from('kc_user_blocks').delete().eq('blocker_id',session.user.id).eq('blocked_user_id',userId);
      if(error)throw error;
      setBlockedUsers(prev=>prev.filter(item=>item.blocked_user_id!==userId));
      Alert.alert('Contact unblocked','This user is no longer on your blocked list.');
    }catch(error:any){Alert.alert('Could not unblock contact',error?.message||'Please try again.');}
  };

  const blockCurrentContact=async(chat:Chat)=>{
    if(!session?.user?.id||chat.kind!=='direct')return;
    try{
      const {data:members,error:membersError}=await supabase.from('kc_conversation_members')
        .select('user_id').eq('conversation_id',chat.id);
      if(membersError)throw membersError;
      const peer=(members||[]).map((row:any)=>row.user_id).find((id:string)=>id!==session.user.id);
      if(!peer)throw new Error('Could not identify the other participant.');
      const {error}=await supabase.from('kc_user_blocks').upsert(
        {blocker_id:session.user.id,blocked_user_id:peer},
        {onConflict:'blocker_id,blocked_user_id'}
      );
      if(error)throw error;
      Alert.alert('Contact blocked','This contact has been added to your blocked users. Existing chat history has not been deleted.');
    }catch(error:any){
      Alert.alert('Could not block contact',error?.message||'Please try again.');
    }
  };

  const sendMessage=async(bodyOverride?:unknown)=>{
    // TouchableOpacity.onPress passes a native press event. Only accept an explicit
    // string override (used by the Schedule composer); otherwise send the draft.
    const body=(typeof bodyOverride==='string'?bodyOverride:draft).trim();
    if(!body||!active||!session||sending||clearingConversationIds.current.has(active.id))return;
    if(active.isOfficialDirect&&session.user.id!==officialOwnerId&&!active.officialApiEnabled){
      Alert.alert('Replies are OFF','Guftin Official has not enabled replies for your account yet.');
      return;
    }
    if(active.kind==='channel'||active.kind==='announcement'){
      if(!active.isChannelOwner){Alert.alert(active.kind==='announcement'?'Announcements are read-only':'Channel is read-only',active.kind==='announcement'?'Only the community owner can post announcements.':'Only the channel owner can publish updates.');return;}
      setSending(true);
      try{
        const {data,error}=await supabase.from('kc_messages').insert({conversation_id:active.id,sender_id:session.user.id,body,message_type:'text'})
          .select('id,conversation_id,sender_id,body,message_type,created_at').single();
        if(error)throw error;
        const item:Message={...data,mine:true};
        setMessages(prev=>({...prev,[active.id]:[...(prev[active.id]||[]),item]}));
        if(pendingMessageEffect){
          try{await upgrade20.setMessageEffect(active.id,data.id,pendingMessageEffect);}catch(effectError:any){console.warn('Message send effect was not saved:',effectError?.message||effectError);}
          setPendingMessageEffect(null);
        }
        setDraft('');
        setChats(prev=>prev.map(chat=>chat.id===active.id?{...chat,last:body,time:timeLabel(data.created_at),lastAt:Date.now()}:chat));
        void dispatchPush(active.kind==='announcement'?'message':active.isOfficial?'official_broadcast':'message',data.id);
      }catch(error:any){Alert.alert(active.kind==='announcement'?'Announcement not posted':'Channel update not sent',error?.message||'Please try again.');}
      finally{setSending(false);}
      return;
    }
    // Text can be stored locally before the encryption roster is online.
    // The background sender waits for the device key and network before delivery.
    setSending(true);
    try{
      const chatToSend=await ensureActiveDirectConversation(active);
      // Save locally first. The composer clears as soon as the message is safely queued;
      // server encryption, upload, and push delivery happen in the background.
      await queueOfflineTextMessage(chatToSend.id,body,chatToSend,pendingMessageEffect);
      setPendingMessageEffect(null);
      setSending(false);
      void flushPendingMessagesRef.current?.();
    }catch(error:any){
      setSending(false);
      Alert.alert('Message could not be saved',error?.message||'Your draft is still available. Please try again.');
    }
  };

  const flushPendingMessages=useCallback(async(force=false)=>{
    if(!session||!deviceIdentity||e2eeStatus!=='ready'||!onlineRef.current)return;
    if(flushingPendingMessages.current){flushPendingMessagesAgain.current=true;return;}
    flushingPendingMessages.current=true;
    try{
      const queueKey='guftin-pending-messages:'+session.user.id;
      let queue:any[]=[];
      try{const raw=await AsyncStorage.getItem(queueKey);queue=raw?JSON.parse(raw):[];}catch{return;}
      if(!Array.isArray(queue)||queue.length===0)return;
      const remaining:any[]=[];
      for(let index=0;index<queue.length;index++){
        const pending=queue[index];
        if(clearingConversationIds.current.has(pending.conversation_id))continue;
        if(!force&&Number(pending.nextAttemptAt||0)>Date.now()){remaining.push(pending);continue;}
        try{
          const legacyConversationId=String(pending.conversation_id||'');
          if(legacyConversationId.startsWith('pending:')){
            const contactId=legacyConversationId.slice('pending:'.length);
            if(!isGuftinUuid(contactId))throw new Error('This saved message has an invalid temporary chat reference. Reopen the contact and resend it.');
            const {data:resolvedData,error:resolveError}=await supabase.rpc('kc_start_direct_conversation',{p_contact_id:contactId});
            if(resolveError)throw resolveError;
            const resolvedConversationId=typeof resolvedData==='string'?resolvedData:Array.isArray(resolvedData)?resolvedData[0]:resolvedData?.conversation_id;
            if(!isGuftinUuid(resolvedConversationId))throw new Error('The saved message could not be linked to a valid conversation.');
            for(const queued of queue){if(queued.conversation_id===legacyConversationId)queued.conversation_id=resolvedConversationId;}
            pending.conversation_id=resolvedConversationId;
            await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
            setMessages(prev=>{
              const migrated=(prev[legacyConversationId]||[]).map(item=>({...item,conversation_id:resolvedConversationId}));
              return {...prev,[resolvedConversationId]:[...(prev[resolvedConversationId]||[]),...migrated],[legacyConversationId]:[]};
            });
            setActive(prev=>prev?.id===legacyConversationId?{...prev,id:resolvedConversationId,pendingContactId:undefined}:prev);
            setChats(prev=>{
              const next=sortInboxChats(prev.map(chat=>chat.id===legacyConversationId?{...chat,id:resolvedConversationId,pendingContactId:undefined}:chat));
              void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(next)).catch(()=>{});
              return next;
            });
          }
          if(!isGuftinUuid(pending.conversation_id))throw new Error('This saved message does not have a valid conversation. Reopen the contact and resend it.');
          const {devices}=await getConversationE2eeRoster(pending.conversation_id);
          const encryptedBody=encryptMessageForDevices(pending.text,devices,deviceIdentity);
          if(clearingConversationIds.current.has(pending.conversation_id))continue;
          const inserted=await supabase.from('kc_messages').insert({
            id:pending.id,conversation_id:pending.conversation_id,sender_id:session.user.id,
            body:encryptedBody,message_type:'text'
          }).select('id,conversation_id,sender_id,message_type,created_at').single();
          let saved=inserted.data;
          if(inserted.error){
            if(inserted.error.code==='23505'){
              const existing=await supabase.from('kc_messages')
                .select('id,conversation_id,sender_id,message_type,created_at').eq('id',pending.id).maybeSingle();
              if(existing.error||!existing.data)throw inserted.error;
              saved=existing.data;
            }else throw inserted.error;
          }
          if(!saved)throw new Error('The queued message was not confirmed by the server.');
          if(pending.effect_key&&['confetti','hearts','sparkle','fireworks','reveal'].includes(pending.effect_key)){
            const {error:effectError}=await supabase.from('kc_message_effects').upsert({message_id:saved.id,conversation_id:pending.conversation_id,sender_id:session.user.id,effect_key:pending.effect_key},{onConflict:'message_id'});
            if(effectError)console.warn('Queued message effect was not saved:',effectError.message);
          }
          const sentItem:Message={...saved,body:pending.text,mine:true,pending:false};
          setMessages(prev=>({...prev,[pending.conversation_id]:[
            ...(prev[pending.conversation_id]||[]).filter(item=>item.id!==pending.localId&&item.id!==pending.id),sentItem
          ]}));
          void dispatchPush('message',saved.id);
        }catch(error:any){
          const attempts=(Number(pending.attempts)||0)+1;
          const transient=isConnectivityFailure(error);
          const delay=Math.min(transient?120000:900000,(transient?5000:30000)*Math.pow(2,Math.min(attempts-1,6)));
          remaining.push({...pending,attempts,nextAttemptAt:Date.now()+delay,lastError:String(error?.message||error||'Send failed').slice(0,180)});
          remaining.push(...queue.slice(index+1));
          if(!transient)console.warn('Pending message paused with backoff:',error?.message||error);
          break;
        }
      }
      // Preserve any messages appended while this batch was uploading.
      let concurrentItems:any[]=[];
      try{
        const latestRaw=await AsyncStorage.getItem(queueKey);
        const latest=latestRaw?JSON.parse(latestRaw):[];
        if(Array.isArray(latest)){
          const originalIds=new Set(queue.map((item:any)=>item.id));
          concurrentItems=latest.filter((item:any)=>!originalIds.has(item.id));
        }
      }catch{}
      await AsyncStorage.setItem(queueKey,JSON.stringify([...remaining,...concurrentItems])).catch(()=>{});
      if(remaining.length<queue.length)void loadInbox();
    }finally{
      flushingPendingMessages.current=false;
      if(flushPendingMessagesAgain.current){
        flushPendingMessagesAgain.current=false;
        if(onlineRef.current)void Promise.resolve().then(()=>flushPendingMessagesRef.current?.(false));
      }
    }
  },[session,deviceIdentity,e2eeStatus,loadInbox,getConversationE2eeRoster]);
  flushPendingMessagesRef.current=flushPendingMessages;

  const queueOfflineMedia=async(conversationId:string,asset:any,messageType:'image'|'video'|'file',contentType:string,id:string,localId:string)=>{
    if(!session||!deviceIdentity)throw new Error('Secure chat is not ready.');
    if(clearingConversationIds.current.has(conversationId))throw new Error('This chat is being cleared. Please try again in a moment.');
    const sourceFile=new File(asset.uri);
    const selfDevice={id:deviceIdentity.deviceId,user_id:session.user.id,public_key:deviceIdentity.publicKeyHex};
    const fileName=asset.fileName||('attachment.'+(messageType==='video'?'mp4':messageType==='image'?'jpg':'bin'));
    const localPath=new File(Paths.document,'guftin-pending-'+id+'.enc');
    try{
      const encrypted=await encryptMediaFileForDevices(sourceFile,localPath,[selfDevice],deviceIdentity,contentType,fileName,
        p=>setMediaTransferStatus(prev=>({...prev,[localId]:'Encrypting '+p+'%'})));
      const entry={id,localId,conversation_id:conversationId,message_type:messageType,contentType,fileName,localBody:encrypted.body,localFileUri:localPath.uri,created_at:new Date().toISOString()};
      if(clearingConversationIds.current.has(conversationId))throw new Error('This chat is being cleared. Please try again in a moment.');
      const queueKey='guftin-pending-media:'+session.user.id;
      let queue:any[]=[];
      try{const raw=await AsyncStorage.getItem(queueKey);queue=raw?JSON.parse(raw):[];if(!Array.isArray(queue))queue=[];}catch{queue=[];}
      if(clearingConversationIds.current.has(conversationId))throw new Error('This chat is being cleared. Please try again in a moment.');
      queue.push(entry);await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
      void AsyncStorage.setItem('guftin-cache-messages:'+session.user.id+':'+conversationId,JSON.stringify(messages[conversationId]||[])).catch(()=>{});
    }catch(error){if(localPath.exists)localPath.delete();throw error;}
  };

  const flushPendingMedia=useCallback(async(force=false)=>{
    if(!session||!deviceIdentity||e2eeStatus!=='ready'||!onlineRef.current||flushingPendingMedia.current)return;
    flushingPendingMedia.current=true;
    try{
      const queueKey='guftin-pending-media:'+session.user.id;
      let queue:any[]=[];
      try{const raw=await AsyncStorage.getItem(queueKey);queue=raw?JSON.parse(raw):[];}catch{return;}
      if(!Array.isArray(queue)||queue.length===0)return;
      const remaining:any[]=[];
      for(let index=0;index<queue.length;index++){
        const pending=queue[index];
        if(clearingConversationIds.current.has(pending.conversation_id))continue;
        if(!force&&Number(pending.nextAttemptAt||0)>Date.now()){remaining.push(pending);continue;}
        let plainBytes:Uint8Array|undefined;
        let outboundCipher:Uint8Array|undefined;
        try{
          const legacyConversationId=String(pending.conversation_id||'');
          if(legacyConversationId.startsWith('pending:')){
            const contactId=legacyConversationId.slice('pending:'.length);
            if(!isGuftinUuid(contactId))throw new Error('This saved attachment has an invalid temporary chat reference. Reopen the contact and resend it.');
            const {data:resolvedData,error:resolveError}=await supabase.rpc('kc_start_direct_conversation',{p_contact_id:contactId});
            if(resolveError)throw resolveError;
            const resolvedConversationId=typeof resolvedData==='string'?resolvedData:Array.isArray(resolvedData)?resolvedData[0]:resolvedData?.conversation_id;
            if(!isGuftinUuid(resolvedConversationId))throw new Error('The saved attachment could not be linked to a valid conversation.');
            for(const queued of queue){if(queued.conversation_id===legacyConversationId)queued.conversation_id=resolvedConversationId;}
            pending.conversation_id=resolvedConversationId;
            await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
            setActive(prev=>prev?.id===legacyConversationId?{...prev,id:resolvedConversationId,pendingContactId:undefined}:prev);
            setChats(prev=>{
              const next=sortInboxChats(prev.map(chat=>chat.id===legacyConversationId?{...chat,id:resolvedConversationId,pendingContactId:undefined}:chat));
              void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(next)).catch(()=>{});
              return next;
            });
          }
          if(!isGuftinUuid(pending.conversation_id))throw new Error('This saved attachment does not have a valid conversation. Reopen the contact and resend it.');
          if(typeof pending.localBody==='string'&&pending.localBody.startsWith(E2EE_MEDIA_V2_PREFIX)){
            const localEncrypted=new File(pending.localFileUri);
            if(!localEncrypted.exists)throw new Error('The saved offline media file is missing on this phone.');
            let outboundBody=pending.outboundBody as string|undefined;
            let outboundFileUri=pending.outboundFileUri as string|undefined;
            let objectPath=pending.objectPath as string|undefined;
            let outboundFile=outboundFileUri?new File(outboundFileUri):null;
            if(!outboundBody||!outboundFileUri||!objectPath||!outboundFile?.exists){
              const {memberIds,devices}=await getConversationE2eeRoster(pending.conversation_id);
              if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');
              const plaintextFile=new File(Paths.cache,'guftin-plain-'+pending.id+'.tmp');
              try{
                await decryptMediaFileForDevice(localEncrypted,plaintextFile,pending.localBody,deviceIdentity);
                objectPath=session.user.id+'/'+pending.conversation_id+'/queued_'+pending.id+'.enc';
                outboundFile=new File(Paths.document,'guftin-outbound-'+pending.id+'.enc');
                const outgoing=await encryptMediaFileForDevices(plaintextFile,outboundFile,devices,deviceIdentity,pending.contentType,pending.fileName);
                outboundBody=outgoing.body;outboundFileUri=outboundFile.uri;
                pending.outboundBody=outboundBody;pending.outboundFileUri=outboundFileUri;pending.objectPath=objectPath;pending.tusUploadUrl=undefined;
                queue[index]=pending;await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
              }finally{if(plaintextFile.exists)plaintextFile.delete();}
            }
            if(!outboundBody||!outboundFileUri||!objectPath||!outboundFile?.exists)throw new Error('The encrypted upload file could not be prepared.');
            const existing=await supabase.from('kc_messages').select('id,conversation_id,sender_id,message_type,attachment_url,created_at').eq('id',pending.id).maybeSingle();
            if(existing.error)throw existing.error;
            let saved=existing.data;
            if(!saved){
              if(clearingConversationIds.current.has(pending.conversation_id))continue;
              const {data:signed}=await supabase.storage.from('chat-media').createSignedUrl(objectPath,60);
              if(!signed?.signedUrl){
                await uploadResumableMediaFile(supabase,outboundFile,objectPath,'application/octet-stream',pending.tusUploadUrl,
                  async(url)=>{pending.tusUploadUrl=url;queue[index]=pending;await AsyncStorage.setItem(queueKey,JSON.stringify(queue));},
                  (uploaded,total)=>{const pct=Math.floor((uploaded/Math.max(1,total))*100);setMediaTransferStatus(prev=>({...prev,[pending.localId]:'Uploading '+pct+'%'}));}
                );
              }
              if(clearingConversationIds.current.has(pending.conversation_id))continue;
              const inserted=await supabase.from('kc_messages').insert({id:pending.id,conversation_id:pending.conversation_id,sender_id:session.user.id,body:outboundBody,message_type:pending.message_type,attachment_url:objectPath})
                .select('id,conversation_id,sender_id,message_type,attachment_url,created_at').single();
              saved=inserted.data;
              if(inserted.error){
                if(inserted.error.code==='23505'){
                  const duplicate=await supabase.from('kc_messages').select('id,conversation_id,sender_id,message_type,attachment_url,created_at').eq('id',pending.id).maybeSingle();
                  if(duplicate.error||!duplicate.data)throw inserted.error;
                  saved=duplicate.data;
                }else throw inserted.error;
              }
            }
            if(!saved)throw new Error('The media message was not confirmed by the server.');
            const meta=JSON.parse(pending.localBody.slice(E2EE_MEDIA_V2_PREFIX.length));
            const extension=(String(meta.fileName||pending.fileName||'mp4').split('.').pop()||'mp4').toLowerCase().replace(/[^a-z0-9]/g,'')||'mp4';
            const previewFile=new File(Paths.document,'guftin_media_'+pending.id+'.'+extension);
            await decryptMediaFileForDevice(localEncrypted,previewFile,pending.localBody,deviceIdentity);
            const sentItem:Message={...saved,body:pending.message_type==='video'?'Video':(pending.fileName||'Photo'),attachment_url:previewFile.uri,mine:true,pending:false};
            setMessages(prev=>({...prev,[pending.conversation_id]:[...(prev[pending.conversation_id]||[]).filter(item=>item.id!==pending.localId&&item.id!==pending.id),sentItem]}));
            void dispatchPush('message',saved.id);
            if(localEncrypted.exists)localEncrypted.delete();
            if(outboundFile.exists)outboundFile.delete();
            setMediaTransferStatus(prev=>{const next={...prev};delete next[pending.localId];return next;});
            continue;
          }
          let outboundBody=pending.outboundBody as string|undefined;
          let outboundFileUri=pending.outboundFileUri as string|undefined;
          let objectPath=pending.objectPath as string|undefined;
          if(!outboundBody||!outboundFileUri||!objectPath){
            const {data:members,error:membersError}=await supabase.from('kc_conversation_members')
              .select('user_id').eq('conversation_id',pending.conversation_id);
            if(membersError)throw membersError;
            const memberIds=[...new Set((members||[]).map((row:any)=>row.user_id))] as string[];
            if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');
            const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices')
              .select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
            if(devicesError)throw devicesError;
            const registeredUsers=new Set((devices||[]).map((device:any)=>device.user_id));
            if(memberIds.some(id=>!registeredUsers.has(id)))throw new Error('A chat member has not registered a secure device yet.');
            const encryptedLocal=new File(pending.localFileUri);
            if(!encryptedLocal.exists)throw new Error('The saved offline media file is missing on this phone.');
            const localCipher=new Uint8Array(await encryptedLocal.arrayBuffer());
            const opened=decryptMediaForDevice(localCipher,pending.localBody,deviceIdentity);
            localCipher.fill(0);
            plainBytes=opened.bytes;
            const outgoing=encryptMediaForDevices(plainBytes,devices||[],deviceIdentity,pending.contentType,pending.fileName);
            outboundBody=outgoing.body;
            objectPath=session.user.id+'/'+pending.conversation_id+'/queued_'+pending.id+'.enc';
            const outboundFile=new File(Paths.document,'guftin-outbound-'+pending.id+'.enc');
            if(outboundFile.exists)outboundFile.delete();
            outboundFile.create();
            await outboundFile.write(outgoing.ciphertext);
            outboundFileUri=outboundFile.uri;
            outgoing.ciphertext.fill(0);
            pending.outboundBody=outboundBody;
            pending.outboundFileUri=outboundFileUri;
            pending.objectPath=objectPath;
            queue[index]=pending;
            await AsyncStorage.setItem(queueKey,JSON.stringify(queue));
          }
          const outboundFile=new File(outboundFileUri);
          if(!outboundFile.exists)throw new Error('The encrypted upload file is missing on this phone.');
          outboundCipher=new Uint8Array(await outboundFile.arrayBuffer());
          const existing=await supabase.from('kc_messages')
            .select('id,conversation_id,sender_id,message_type,attachment_url,created_at')
            .eq('id',pending.id).maybeSingle();
          if(existing.error)throw existing.error;
          let saved=existing.data;
          if(!saved){
            if(clearingConversationIds.current.has(pending.conversation_id))continue;
            const {data:signed}=await supabase.storage.from('chat-media').createSignedUrl(objectPath,60);
            if(!signed?.signedUrl){
              const {error:uploadError}=await supabase.storage.from('chat-media').upload(objectPath,outboundCipher,{
                contentType:'application/octet-stream',cacheControl:'3600',upsert:false
              });
              if(uploadError&&String(uploadError.message||'').toLowerCase().includes('already exists')===false)throw uploadError;
            }
            if(clearingConversationIds.current.has(pending.conversation_id))continue;
            const inserted=await supabase.from('kc_messages').insert({
              id:pending.id,conversation_id:pending.conversation_id,sender_id:session.user.id,
              body:outboundBody,message_type:pending.message_type,attachment_url:objectPath
            }).select('id,conversation_id,sender_id,message_type,attachment_url,created_at').single();
            saved=inserted.data;
            if(inserted.error){
              if(inserted.error.code==='23505'){
                const duplicate=await supabase.from('kc_messages')
                  .select('id,conversation_id,sender_id,message_type,attachment_url,created_at')
                  .eq('id',pending.id).maybeSingle();
                if(duplicate.error||!duplicate.data)throw inserted.error;
                saved=duplicate.data;
              }else throw inserted.error;
            }
          }
          if(!saved)throw new Error('The media message was not confirmed by the server.');
          const localEncrypted=new File(pending.localFileUri);
          const localCipher=new Uint8Array(await localEncrypted.arrayBuffer());
          const opened=decryptMediaForDevice(localCipher,pending.localBody,deviceIdentity);
          localCipher.fill(0);
          const safeExtension=(opened.fileName.split('.').pop()|| (pending.message_type==='video'?'mp4':pending.message_type==='image'?'jpg':'bin')).toLowerCase().replace(/[^a-z0-9]/g,'')||'bin';
          const previewFile=new File(Paths.document,'guftin_media_'+pending.id+'.'+safeExtension);
          if(previewFile.exists)previewFile.delete();
          previewFile.create();
          await previewFile.write(opened.bytes);
          opened.bytes.fill(0);
          const sentItem:Message={
            ...saved,body:pending.message_type==='video'?'Video':(pending.fileName||'Photo'),
            attachment_url:previewFile.uri,mine:true,pending:false
          };
          setMessages(prev=>({...prev,[pending.conversation_id]:[
            ...(prev[pending.conversation_id]||[]).filter(item=>item.id!==pending.localId&&item.id!==pending.id),sentItem
          ]}));
          void dispatchPush('message',saved.id);
          try{if(localEncrypted.exists)localEncrypted.delete();}catch{}
          try{if(outboundFile.exists)outboundFile.delete();}catch{}
        }catch(error:any){
          const attempts=(Number(pending.attempts)||0)+1;
          const transient=isConnectivityFailure(error);
          const delay=Math.min(transient?120000:900000,(transient?5000:30000)*Math.pow(2,Math.min(attempts-1,6)));
          setMediaTransferStatus(prev=>({...prev,[pending.localId]:'Paused · will retry'}));
          remaining.push({...pending,attempts,nextAttemptAt:Date.now()+delay,lastError:String(error?.message||error||'Upload failed').slice(0,180)});
          remaining.push(...queue.slice(index+1));
          if(!transient)console.warn('Pending media paused with backoff:',error?.message||error);
          break;
        }finally{
          plainBytes?.fill(0);
          outboundCipher?.fill(0);
        }
      }
      // Preserve media added while this upload batch was running.
      let concurrentItems:any[]=[];
      try{
        const latestRaw=await AsyncStorage.getItem(queueKey);
        const latest=latestRaw?JSON.parse(latestRaw):[];
        if(Array.isArray(latest)){
          const originalIds=new Set(queue.map((item:any)=>item.id));
          concurrentItems=latest.filter((item:any)=>!originalIds.has(item.id));
        }
      }catch{}
      await AsyncStorage.setItem(queueKey,JSON.stringify([...remaining,...concurrentItems])).catch(()=>{});
      if(remaining.length<queue.length)void loadInbox();
    }finally{
      flushingPendingMedia.current=false;
    }
  },[session,deviceIdentity,e2eeStatus,loadInbox]);
  flushPendingMediaRef.current=flushPendingMedia;

  useEffect(()=>{
    if(session&&deviceIdentity&&e2eeStatus==='ready'){
      void flushPendingMessages();
      void flushPendingMedia();
    }
  },[session?.user?.id,deviceIdentity?.deviceId,e2eeStatus,flushPendingMessages,flushPendingMedia]);

  const uploadVoiceMessage=async(uri:string)=>{
    if(!active||!session||!deviceIdentity||e2eeStatus!=='ready')throw new Error('Secure chat is not ready.');
    const file=new File(uri);
    if(file.size>MAX_MEDIA_BYTES)throw new Error('This file is larger than the current 45 MB cloud-storage limit.');

    // A not-yet-started direct chat can validate its peer roster without first
    // persisting an empty conversation. Create the conversation only after
    // the media is encrypted and the upload is ready to become a message.
    let memberIds:string[];
    if(active.pendingContactId){
      memberIds=[session.user.id,active.pendingContactId];
    }else{
      const {data:members,error:membersError}=await supabase.from('kc_conversation_members')
        .select('user_id').eq('conversation_id',active.id);
      if(membersError)throw membersError;
      memberIds=[...new Set((members||[]).map((row:any)=>row.user_id))] as string[];
    }
    if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');

    const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices')
      .select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
    if(devicesError)throw devicesError;
    const registeredUsers=new Set((devices||[]).map((device:any)=>device.user_id));
    if(memberIds.some(id=>!registeredUsers.has(id)))throw new Error('All chat members must open the latest Guftin build first.');

    const plain=new Uint8Array(await file.arrayBuffer());
    const encrypted=encryptMediaForDevices(plain,devices||[],deviceIdentity,'audio/mp4','voice-message.m4a');
    plain.fill(0);

    const pathSegment=active.pendingContactId||active.id;
    const objectPath=session.user.id+'/'+pathSegment+'/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.enc';
    const {error:uploadError}=await supabase.storage.from('chat-media').upload(
      objectPath,encrypted.ciphertext,{contentType:'application/octet-stream',upsert:false}
    );
    encrypted.ciphertext.fill(0);
    if(uploadError)throw uploadError;

    try{
      const chatToSend=await ensureActiveDirectConversation(active);
      await assertDirectConversationAllowed(chatToSend.id);
      const conversationId=chatToSend.id;
      const {data,error}=await supabase.from('kc_messages').insert({
        conversation_id:conversationId,sender_id:session.user.id,body:encrypted.body,
        message_type:'audio',attachment_url:objectPath
      }).select('id,conversation_id,sender_id,message_type,attachment_url,created_at').single();
      if(error)throw error;
      void dispatchPush('message',data.id);
      const item=await resolveMessage({...data,body:encrypted.body});
      setMessages(prev=>({...prev,[conversationId]:[...(prev[conversationId]||[]),item]}));
      void loadInbox();
    }catch(error:any){
      await supabase.storage.from('chat-media').remove([objectPath]).catch(()=>{});
      throw error;
    }
  };

  const setVoiceComposerModeSafe=(mode:'idle'|'recording'|'locked'|'ready'|'cancelling')=>{
    voiceComposerModeRef.current=mode;
    setVoiceComposerMode(mode);
  };

  const startVoiceRecording=async()=>{
    if(voiceRecorderRef.current||recording||recordingBusy)return;
    try{
      const permission=await Audio.requestPermissionsAsync();
      if(!permission.granted)throw new Error('Microphone permission is required.');
      await Audio.setAudioModeAsync({allowsRecordingIOS:true,playsInSilentModeIOS:true,shouldDuckAndroid:true,playThroughEarpieceAndroid:false});
      const next=new Audio.Recording();
      await next.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      // The user may release or slide down while Android's permission prompt is open.
      // Do not start a recording after the gesture has already been cancelled.
      if(!['recording','locked'].includes(voiceComposerModeRef.current)){
        try{await next.stopAndUnloadAsync();}catch{}
        return;
      }
      await next.startAsync();
      voiceRecorderRef.current=next;
      setRecording(next);
      voiceStartedAtRef.current=Date.now();
    }catch(e:any){
      voiceRecorderRef.current=null;
      setRecording(null);
      setVoicePendingUri(null);
      setVoiceComposerModeSafe('idle');
      Alert.alert('Recording unavailable',e?.message||'Check microphone permission.');
      try{await Audio.setAudioModeAsync({allowsRecordingIOS:false,playsInSilentModeIOS:true,shouldDuckAndroid:false,playThroughEarpieceAndroid:false});}catch{}
    }
  };

  const stopVoiceRecording=async(mode:'send'|'save'|'discard'='send')=>{
    if(recordingBusy)return;
    const activeRecording=voiceRecorderRef.current||recording;
    let uri=voicePendingUri;
    if(!activeRecording&&!uri){
      setRecording(null);
      voiceRecorderRef.current=null;
      setVoicePendingUri(null);
      setVoiceComposerModeSafe('idle');
      setVoiceElapsedMs(0);
      return;
    }
    setRecordingBusy(true);
    try{
      if(activeRecording){
        await activeRecording.stopAndUnloadAsync();
        uri=activeRecording.getURI()||uri;
      }
      voiceRecorderRef.current=null;
      setRecording(null);
      if(mode==='discard'){
        if(uri){try{const file=new File(uri);if(file.exists)file.delete();}catch(error:any){console.warn('Voice draft cleanup:',error?.message||error);}}
        setVoicePendingUri(null);
        setVoiceElapsedMs(0);
        setVoiceComposerModeSafe('idle');
        return;
      }
      if(!uri)throw new Error('The recorded voice file could not be found.');
      setVoicePendingUri(uri);
      setVoiceComposerModeSafe('ready');
      if(mode==='save')return;
      await uploadVoiceMessage(uri);
      try{const file=new File(uri);if(file.exists)file.delete();}catch{}
      setVoicePendingUri(null);
      setVoiceElapsedMs(0);
      setVoiceComposerModeSafe('idle');
    }catch(e:any){
      if(uri)setVoicePendingUri(uri);
      setVoiceComposerModeSafe(uri?'ready':'idle');
      Alert.alert('Voice message not sent',e?.message||'Your recording is kept here. Tap Send to try again.');
    }finally{
      voiceRecorderRef.current=null;
      setRecording(null);
      // Restore normal media playback mode after send, stop or cancel.
      try{
        await Audio.setAudioModeAsync({
          allowsRecordingIOS:false,
          playsInSilentModeIOS:true,
          shouldDuckAndroid:false,
          playThroughEarpieceAndroid:false
        });
      }catch(audioModeError:any){
        console.warn('Guftin could not restore media mode after voice recording:',audioModeError?.message||audioModeError);
      }
      setRecordingBusy(false);
    }
  };

  voiceComposerActionsRef.current={
    start:startVoiceRecording,
    send:()=>stopVoiceRecording('send'),
    cancel:()=>stopVoiceRecording('discard')
  };

  const voiceMicResponder=useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponder:()=>true,
    onMoveShouldSetPanResponder:()=>true,
    onPanResponderTerminationRequest:()=>false,
    onPanResponderGrant:()=>{
      if(voiceComposerModeRef.current!=='idle'||recordingBusy||sending||draft.trim())return;
      setVoiceComposerModeSafe('recording');
      voiceStartedAtRef.current=Date.now();
      setVoiceElapsedMs(0);
      setVoiceDragOffset({x:0,y:0});
      void voiceComposerActionsRef.current.start();
    },
    onPanResponderMove:(_event,gesture)=>{
      setVoiceDragOffset({x:Math.max(-140,Math.min(140,gesture.dx)),y:Math.max(-140,Math.min(140,gesture.dy))});
      if(voiceComposerModeRef.current==='recording'){
        if(gesture.dy>82)setVoiceComposerModeSafe('cancelling');
        else if(gesture.dx>92)setVoiceComposerModeSafe('locked');
      }
    },
    onPanResponderRelease:()=>{
      const mode=voiceComposerModeRef.current;
      setVoiceDragOffset({x:0,y:0});
      if(mode==='recording')void voiceComposerActionsRef.current.send();
      else if(mode==='cancelling')void voiceComposerActionsRef.current.cancel();
      // A right-slide locks the recorder. Release alone must never send it.
    },
    onPanResponderTerminate:()=>{
      const mode=voiceComposerModeRef.current;
      setVoiceDragOffset({x:0,y:0});
      if(mode==='recording'||mode==='cancelling')void voiceComposerActionsRef.current.cancel();
    }
  }),[]);

  useEffect(()=>{
    if(voiceComposerMode!=='recording'&&voiceComposerMode!=='locked')return;
    const tick=()=>setVoiceElapsedMs(Math.max(0,Date.now()-voiceStartedAtRef.current));
    tick();
    const timer=setInterval(tick,250);
    return ()=>clearInterval(timer);
  },[voiceComposerMode]);

  const sendPhotosVideos=async(selectedAsset?:ImagePicker.ImagePickerAsset)=>{
    if(!active||!session||mediaPreparing)return;
    if(!deviceIdentity||e2eeStatus!=='ready'){
      Alert.alert('Secure media is not ready','Guftin is still setting up this device encryption key.');
      return;
    }
    try{
      let asset=selectedAsset;
      if(!asset){
        const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images','videos'],allowsEditing:false,quality:1});
        if(result.canceled||!result.assets?.length)return;
        asset=result.assets[0];
      }
      const messageType=asset.type==='video'?'video':'image';
      const file=new File(asset.uri);
      if(file.size>MAX_MEDIA_BYTES){
        Alert.alert('File too large','Encrypted photos and videos can be up to 45 MB with the current cloud-storage limit.');
        return;
      }
      const contentType=asset.mimeType||(messageType==='video'?'video/mp4':'image/jpeg');
      const allowed=['image/jpeg','image/png','image/webp','video/mp4'];
      if(!allowed.includes(contentType)){
        Alert.alert('Unsupported format','Please choose a JPG, PNG, WEBP image or MP4 video.');
        return;
      }
      const chatToSend=await ensureActiveDirectConversation(active);
      await assertDirectConversationAllowed(chatToSend.id);
      const conversationId=chatToSend.id;
      const id=ExpoCrypto.randomUUID();
      const localId='pending:'+id;
      const createdAt=new Date().toISOString();
      const optimistic:Message={
        id:localId,conversation_id:conversationId,sender_id:session.user.id,
        body:messageType==='video'?(asset.fileName||'Video'):(asset.fileName||'Photo'),
        message_type:messageType,attachment_url:asset.uri,created_at:createdAt,mine:true,pending:true
      };
      // Paint the media bubble immediately; encrypting and uploading are background work.
      setMessages(prev=>({...prev,[conversationId]:[...(prev[conversationId]||[]),optimistic]}));
      setMediaPreparing(true);
      try{
        await queueOfflineMedia(conversationId,asset,messageType,contentType,id,localId);
        setChats(prev=>{
          const exists=prev.some(chat=>chat.id===conversationId);
          const inboxChat={...chatToSend,last:messageType==='video'?'Video':'Photo',time:timeLabel(createdAt),lastAt:Date.now(),hasPendingActivity:true};
          const next=exists?prev.map(chat=>chat.id===conversationId?inboxChat:chat):[inboxChat,...prev];
          const sorted=sortInboxChats(next);
          void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(sorted)).catch(()=>{});
          return sorted;
        });
        setMediaPreparing(false);
        void flushPendingMediaRef.current?.();
      }catch(queueError:any){
        setMessages(prev=>({...prev,[conversationId]:(prev[conversationId]||[]).filter(item=>item.id!==localId)}));
        setMediaPreparing(false);
        Alert.alert('Media could not be saved',queueError?.message||'The media file could not be kept on this phone.');
      }
    }catch(e:any){
      setMediaPreparing(false);
      Alert.alert('Encrypted media not sent',e?.message||'Please try another image or video.');
    }
  };

  const sendDocument=async()=>{
    if(!active||!session||mediaPreparing)return;
    if(!deviceIdentity||e2eeStatus!=='ready'){
      Alert.alert('Secure document sharing not ready','Guftin is still setting up this device encryption key.');
      return;
    }
    try{
      const result=await DocumentPicker.getDocumentAsync({
        type:[
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'text/plain','text/csv'
        ],
        copyToCacheDirectory:true,
        multiple:false
      });
      if(result.canceled||!result.assets?.length)return;
      const asset=result.assets[0];
      const fileName=String(asset.name||'document');
      const extension=(fileName.split('.').pop()||'').toLowerCase();
      const allowedExtensions=['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv'];
      const contentType=asset.mimeType&&asset.mimeType!=='application/octet-stream'
        ?asset.mimeType:getDocumentMimeType(fileName);
      const allowedTypes=[
        'application/pdf','application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'text/plain','text/csv'
      ];
      if(!allowedExtensions.includes(extension)||!allowedTypes.includes(contentType)){
        Alert.alert('Unsupported document','Choose a PDF, Word, Excel, PowerPoint, TXT or CSV document.');
        return;
      }
      const sourceFile=new File(asset.uri);
      const byteSize=typeof asset.size==='number'?asset.size:sourceFile.size;
      if(byteSize>MAX_MEDIA_BYTES){
        Alert.alert('Document too large','Encrypted documents can be up to 45 MB with the current cloud-storage limit.');
        return;
      }
      const chatToSend=await ensureActiveDirectConversation(active);
      await assertDirectConversationAllowed(chatToSend.id);
      const conversationId=chatToSend.id;
      const id=ExpoCrypto.randomUUID();
      const localId='pending:'+id;
      const createdAt=new Date().toISOString();
      const optimistic:Message={
        id:localId,conversation_id:conversationId,sender_id:session.user.id,
        body:fileName,message_type:'file',attachment_url:asset.uri,
        created_at:createdAt,mine:true,pending:true
      };
      setMessages(prev=>({...prev,[conversationId]:[...(prev[conversationId]||[]),optimistic]}));
      setMediaPreparing(true);
      try{
        await queueOfflineMedia(conversationId,{...asset,fileName},'file',contentType,id,localId);
        setChats(prev=>{
          const exists=prev.some(chat=>chat.id===conversationId);
          const inboxChat={...chatToSend,last:'Document: '+fileName,time:timeLabel(createdAt),lastAt:Date.now(),hasPendingActivity:true};
          const next=exists?prev.map(chat=>chat.id===conversationId?inboxChat:chat):[inboxChat,...prev];
          const sorted=sortInboxChats(next);
          void AsyncStorage.setItem('guftin-cache-inbox:'+session.user.id,JSON.stringify(sorted)).catch(()=>{});
          return sorted;
        });
        setMediaPreparing(false);
        void flushPendingMediaRef.current?.();
      }catch(queueError:any){
        setMessages(prev=>({...prev,[conversationId]:(prev[conversationId]||[]).filter(item=>item.id!==localId)}));
        setMediaPreparing(false);
        Alert.alert('Document could not be saved',queueError?.message||'The document could not be kept on this phone.');
      }
    }catch(error:any){
      setMediaPreparing(false);
      Alert.alert('Document not shared',error?.message||'Please choose another document.');
    }
  };

  const sendChannelMedia=async()=>{
    if(!active||active.kind!=='channel'||!active.isChannelOwner||!session||mediaPreparing)return;
    try{
      const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images','videos'],allowsEditing:false,quality:0.9,videoMaxDuration:60});
      if(result.canceled||!result.assets?.length)return;
      const asset=result.assets[0];
      const messageType=asset.type==='video'?'video':'image';
      const contentType=asset.mimeType||(messageType==='video'?'video/mp4':'image/jpeg');
      if(!['image/jpeg','image/png','image/webp','video/mp4'].includes(contentType))throw new Error('Choose a JPG, PNG, WEBP image or MP4 video.');
      const source=new File(asset.uri);
      if(source.size>MAX_MEDIA_BYTES)throw new Error('Channel media is limited to 45 MB per photo or video.');
      setMediaPreparing(true);
      const bytes=new Uint8Array(await source.arrayBuffer());
      const extension=messageType==='video'?'mp4':contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
      const objectPath=session.user.id+'/'+active.id+'/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.'+extension;
      const {error:uploadError}=await supabase.storage.from('chat-media').upload(objectPath,bytes,{contentType,upsert:false});
      bytes.fill(0);
      if(uploadError)throw uploadError;
      const {data,error}=await supabase.from('kc_messages').insert({conversation_id:active.id,sender_id:session.user.id,body:asset.fileName||(messageType==='video'?'Video':'Photo'),message_type:messageType,attachment_url:objectPath})
        .select('id,conversation_id,sender_id,body,message_type,attachment_url,created_at').single();
      if(error){await supabase.storage.from('chat-media').remove([objectPath]);throw error;}
      const item=await resolveMessage({...data,mine:true});
      setMessages(prev=>({...prev,[active.id]:[...(prev[active.id]||[]),item]}));
      setChats(prev=>prev.map(chat=>chat.id===active.id?{...chat,last:messageType==='video'?'Video':'Photo',time:timeLabel(data.created_at),lastAt:Date.now()}:chat));
      void dispatchPush(active.isOfficial?'official_broadcast':'message',data.id);
    }catch(error:any){Alert.alert('Channel media not posted',error?.message||'Please try again.');}
    finally{setMediaPreparing(false);}
  };

  const sendMedia=()=>{
    if(active?.kind==='channel'){
      if(!active.isChannelOwner){Alert.alert('Channel is read-only','Only the channel owner can publish media.');return;}
      void sendChannelMedia();return;
    }
    Alert.alert('Attach to chat','Choose what you want to share.',[
      {text:'Photo or video',onPress:()=>void sendPhotosVideos()},
      {text:'PDF or document',onPress:()=>void sendDocument()},
      {text:'Cancel',style:'cancel'}
    ]);
  };

  const loadHoloSpaces=useCallback(async()=>{
    if(!session?.user?.id)return;
    setHoloLoading(true);
    try{
      const [rooms,invites]=await Promise.all([holoClient.listMyRooms(),holoClient.listInvitations()]);
      setHoloRooms(rooms);setHoloInvites(invites);
    }catch(error:any){Alert.alert('HoloSpace could not load',error?.message||'Please try again.');}
    finally{setHoloLoading(false);}
  },[session?.user?.id,holoClient]);
  useEffect(()=>{if(tab==='HoloSpace')void loadHoloSpaces();},[tab,loadHoloSpaces]);
  useEffect(()=>{
    const roomId=holoSelected?.id,userId=session?.user?.id;
    if(!roomId||!userId||holoView!=='room')return;
    let active=true;let channel:any=null;
    const refresh=async()=>{
      try{
        const [memories,gallery,events,members]=await Promise.all([holoClient.listMemories(roomId),holoClient.listGallery(roomId),holoClient.listEvents(roomId),holoClient.listMembers(roomId)]);
        if(!active)return;
        setHoloMemories(memories);
        setHoloGallery(await Promise.all(gallery.map(async(item:any)=>({...item,url:await holoClient.gallerySignedUrl(item.object_path)}))));
        setHoloEvents(events);setHoloMembers(members);await refreshHoloMemberProfiles(members);
      }catch(error:any){if(active)console.warn('HoloSpace realtime refresh failed:',error?.message||error);}
    };
    void holoClient.subscribeRoom(roomId,userId,()=>{void refresh();},state=>{
      if(active)setHoloOnlineMembers(Object.values(state).flat() as any[]);
    }).then(async joined=>{
      if(!active){await supabase.removeChannel(joined);return;}
      channel=joined;
      await holoClient.trackPresence(joined,userId,profile?.display_name||profile?.username||'Guftin member','orbit');
    }).catch((error:any)=>{if(active)console.warn('HoloSpace realtime connection unavailable:',error?.message||error);});
    return ()=>{active=false;setHoloOnlineMembers([]);if(channel)void supabase.removeChannel(channel);};
  },[holoSelected?.id,holoView,session?.user?.id,holoClient,profile?.display_name,profile?.username]);

  const refreshHoloMemberProfiles=async(members:any[])=>{
    const ids=[...new Set(members.map((member:any)=>member.user_id).filter(Boolean))];
    if(!ids.length){setHoloMemberProfiles({});return;}
    const {data,error}=await supabase.from('kc_profiles').select('id,display_name,username,avatar_url').in('id',ids);
    if(error){console.warn('HoloSpace member profile lookup:',error.message);return;}
    const mapped:Record<string,any>={};(data||[]).forEach((profile:any)=>{mapped[profile.id]=profile;});
    setHoloMemberProfiles(mapped);
  };
  const openHoloRoom=async(room:any)=>{
    setHoloSelected(room);setHoloRoomNameDraft(room.name||'');setHoloRoomDescriptionDraft(room.description||'');setHoloRoomPrivacyDraft(room.privacy||'private');setHoloView('room');setHoloLoading(true);
    try{
      const [memories,gallery,events,members]=await Promise.all([
        holoClient.listMemories(room.id),holoClient.listGallery(room.id),
        holoClient.listEvents(room.id),holoClient.listMembers(room.id)
      ]);
      setHoloMemories(memories);setHoloGallery(await Promise.all(gallery.map(async(item:any)=>({...item,url:await holoClient.gallerySignedUrl(item.object_path)}))));setHoloEvents(events);setHoloMembers(members);
    }catch(error:any){Alert.alert('Room could not open',error?.message||'Check your membership and try again.');}
    finally{setHoloLoading(false);}
  };
  const createHoloRoom=async()=>{
    if(!session?.user?.id||!holoName.trim())return;
    setHoloSaving(true);
    try{
      await holoClient.createRoom({name:holoName,description:holoDescription,privacy:holoPrivacy,ownerId:session.user.id,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',sourceChatId:holoSourceChat?.id||null,sourceChatKind:holoSourceChat?.kind==='group'?'group':holoSourceChat?'direct':null});
      setHoloName('');setHoloDescription('');setHoloPrivacy('private');setHoloSourceChat(null);setHoloView('mine');
      await loadHoloSpaces();Alert.alert('HoloSpace created','Your private room has been saved.');
    }catch(error:any){Alert.alert('Room not created',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const acceptHoloInvite=async(roomId:string)=>{
    try{await holoClient.acceptInvitation(roomId);await loadHoloSpaces();Alert.alert('Invitation accepted','The room is now in My HoloSpaces.');}
    catch(error:any){Alert.alert('Could not join room',error?.message||'Please try again.');}
  };
  const addHoloMemory=async()=>{
    if(!holoSelected||!session?.user?.id||!holoMemoryDraft.trim())return;
    setHoloSaving(true);
    try{await holoClient.addMemory({roomId:holoSelected.id,authorId:session.user.id,body:holoMemoryDraft});setHoloMemoryDraft('');setHoloMemories(await holoClient.listMemories(holoSelected.id));}
    catch(error:any){Alert.alert('Memory not saved',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const saveHoloMemoryEdit=async()=>{
    if(!holoSelected||!holoMemoryEditingId||!holoMemoryEditingBody.trim())return;
    setHoloSaving(true);
    try{await holoClient.editMemory(holoMemoryEditingId,holoMemoryEditingBody);setHoloMemories(await holoClient.listMemories(holoSelected.id));setHoloMemoryEditingId(null);setHoloMemoryEditingBody('');}
    catch(error:any){Alert.alert('Memory not updated',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const deleteHoloMemory=async(memory:any)=>{
    Alert.alert('Delete memory?','This removes the selected memory from the shared wall.',[
      {text:'Cancel',style:'cancel'},
      {text:'Delete',style:'destructive',onPress:async()=>{
        try{await holoClient.deleteMemory(memory.id);setHoloMemories(items=>items.filter((x:any)=>x.id!==memory.id));}
        catch(error:any){Alert.alert('Memory not deleted',error?.message||'Please try again.');}
      }}
    ]);
  };
  const saveHoloEventEdit=async()=>{
    if(!holoEventEditingId||!holoEventTitle.trim()||!holoEventDate.trim())return;
    const parsed=new Date(holoEventDate);if(!Number.isFinite(parsed.getTime())){Alert.alert('Date not valid','Enter a date and time such as 2026-12-31T20:00.');return;}
    setHoloSaving(true);
    try{
      const updated=await holoClient.updateEvent(holoEventEditingId,{title:holoEventTitle,startsAt:parsed.toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});
      setHoloEvents(items=>items.map((x:any)=>x.id===updated.id?updated:x).sort((a:any,b:any)=>a.starts_at.localeCompare(b.starts_at)));
      setHoloEventEditingId(null);setHoloEventTitle('');setHoloEventDate('');
    }catch(error:any){Alert.alert('Event not updated',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const chooseHoloTheme=async(themeKey:string)=>{
    if(!holoSelected||!session?.user?.id)return;
    try{await holoClient.saveTheme({roomId:holoSelected.id,userId:session.user.id,themeKey,accentColor:themeKey==='ocean'?'#2476D2':themeKey==='sunset'?'#D45B42':themeKey==='forest'?'#16845D':'#0B9B72'});Alert.alert('Theme saved','Room appearance has been updated.');}
    catch(error:any){Alert.alert('Theme not saved',error?.message||'Only the room owner can change the theme.');}
  };
  const joinHoloVoiceRoom=async()=>{
    if(!holoSelected||!session?.user?.id)return;
    setHoloSaving(true);
    try{
      const permission=await Audio.getPermissionsAsync();
      if(!permission.granted){
        const requested=await Audio.requestPermissionsAsync();
        if(!requested.granted)throw new Error('HoloSpace needs microphone permission to join a voice hangout.');
      }
      const {data,error}=await supabase.functions.invoke('holospace-livekit-token',{body:{room_id:holoSelected.id}});
      if(error)throw error;
      if(!data?.server_url||!data?.participant_token)throw new Error(data?.error||'The HoloSpace voice service is not configured.');
      setHoloVoiceSession({serverUrl:data.server_url,token:data.participant_token});
    }catch(error:any){Alert.alert('Voice room unavailable',error?.message||'Deploy the HoloSpace token function and configure LiveKit secrets.');}
    finally{setHoloSaving(false);}
  };
  const inviteHoloChatParticipants=async()=>{
    if(!holoSelected||!session?.user?.id||holoSelected.owner_id!==session.user.id){Alert.alert('Owner access required','Only the room owner can invite members.');return;}
    if(!holoSelected.source_chat_id){Alert.alert('No linked chat','This room was not created from a Guftin chat.');return;}
    setHoloSaving(true);
    try{
      const {data,error}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',holoSelected.source_chat_id);
      if(error)throw error;
      const invitees=[...new Set((data||[]).map((x:any)=>x.user_id).filter((id:string)=>id&&id!==session.user.id))];
      if(!invitees.length){Alert.alert('No invitees','No other members were found in the linked chat.');return;}
      for(const userId of invitees)await holoClient.invite(holoSelected.id,userId,session.user.id);
      setHoloMembers(await holoClient.listMembers(holoSelected.id));
      if(active?.id===holoSelected.source_chat_id){
        await sendMessage(HOLOSPACE_INVITE_PREFIX+JSON.stringify({room_id:holoSelected.id,name:holoSelected.name,creator:profile?.display_name||profile?.username||'A Guftin friend'}));
      }
      Alert.alert('Invitations sent',invitees.length+' linked chat participant(s) have been invited and the invitation card was posted in the chat.');
    }catch(error:any){Alert.alert('Invitations failed',error?.message||'Check room owner permissions and try again.');}
    finally{setHoloSaving(false);}
  };
  const createHoloEvent=async()=>{
    if(!holoSelected||!session?.user?.id||!holoEventTitle.trim()||!holoEventDate.trim())return;
    const parsed=new Date(holoEventDate);
    if(!Number.isFinite(parsed.getTime())){Alert.alert('Date not valid','Enter a date and time such as 2026-12-31T20:00.');return;}
    setHoloSaving(true);
    try{
      const event=await holoClient.createEvent({roomId:holoSelected.id,userId:session.user.id,title:holoEventTitle.trim(),type:'special_date',startsAt:parsed.toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});
      setHoloEvents(items=>[...items,event].sort((a:any,b:any)=>a.starts_at.localeCompare(b.starts_at)));
      setHoloEventTitle('');setHoloEventDate('');Alert.alert('Moment saved','Your room event and countdown date have been saved.');
    }catch(error:any){Alert.alert('Could not save event',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const saveHoloRoomSettings=async()=>{
    if(!holoSelected||holoSelected.owner_id!==session?.user?.id)return;
    setHoloSaving(true);
    try{
      const updated=await holoClient.updateRoom(holoSelected.id,{name:holoRoomNameDraft,description:holoRoomDescriptionDraft,privacy:holoRoomPrivacyDraft});
      setHoloSelected(updated);Alert.alert('Room settings saved','Your room details and privacy have been updated.');
    }catch(error:any){Alert.alert('Settings not saved',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const removeHoloMember=async(userId:string)=>{
    if(!holoSelected||holoSelected.owner_id!==session?.user?.id||userId===session.user.id)return;
    Alert.alert('Remove member?','This person will lose access to this private room.',[
      {text:'Cancel',style:'cancel'},
      {text:'Remove',style:'destructive',onPress:async()=>{
        try{await holoClient.removeMember(holoSelected.id,userId);const refreshedMembers=await holoClient.listMembers(holoSelected.id);setHoloMembers(refreshedMembers);await refreshHoloMemberProfiles(refreshedMembers);}
        catch(error:any){Alert.alert('Could not remove member',error?.message||'Please try again.');}
      }}
    ]);
  };
  const leaveOrDeleteHoloRoom=()=>{
    if(!holoSelected||!session?.user?.id)return;
    const isOwner=holoSelected.owner_id===session.user.id;
    Alert.alert(isOwner?'Delete HoloSpace?':'Leave HoloSpace?',isOwner?'This permanently deletes the room and its shared content.':'You will lose access until invited again.',[
      {text:'Cancel',style:'cancel'},
      {text:isOwner?'Delete':'Leave',style:'destructive',onPress:async()=>{
        try{
          if(isOwner){const gallery=await holoClient.listGallery(holoSelected.id);for(const item of gallery)await holoClient.deleteGalleryItem(item.id,item.object_path);await holoClient.deleteRoom(holoSelected.id);}else await holoClient.leaveRoom(holoSelected.id,session.user.id);
          setHoloSelected(null);setHoloView('mine');await loadHoloSpaces();
        }catch(error:any){Alert.alert('Action failed',error?.message||'Please try again.');}
      }}
    ]);
  };
  const addHoloGalleryMedia=async()=>{
    if(!holoSelected||!session?.user?.id||holoSaving)return;
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo and video access to add media to this private room.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images','videos'],allowsEditing:false,quality:0.85,videoMaxDuration:90});
    if(result.canceled||!result.assets?.[0])return;
    const asset=result.assets[0];setHoloSaving(true);
    try{
      const file=new File(asset.uri);const bytes=file.size||0;
      const mime=asset.mimeType||(asset.type==='video'?'video/mp4':'image/jpeg');
      const mediaType=asset.type==='video'?'video':'image';
      if(bytes>100*1024*1024)throw new Error('Choose a file smaller than 100 MB.');
      const blob=new Blob([await file.arrayBuffer()],{type:mime});
      await holoClient.uploadGallery({roomId:holoSelected.id,userId:session.user.id,fileName:asset.fileName||('moment.'+(mime.split('/')[1]||'jpg')),mimeType:mime,bytes,mediaType,body:blob,caption:''});
      const items=await holoClient.listGallery(holoSelected.id);
      const hydrated=await Promise.all(items.map(async(item:any)=>({...item,url:await holoClient.gallerySignedUrl(item.object_path)})));
      setHoloGallery(hydrated);Alert.alert('Media added','Your selected media is now available to authorized room members.');
    }catch(error:any){Alert.alert('Upload failed',error?.message||'Please try again.');}
    finally{setHoloSaving(false);}
  };
  const removeHoloGalleryMedia=async(item:any)=>{
    if(!holoSelected||!session?.user?.id)return;
    Alert.alert('Remove media?','This removes the selected item from the shared room.',[
      {text:'Cancel',style:'cancel'},
      {text:'Remove',style:'destructive',onPress:async()=>{
        try{await holoClient.deleteGalleryItem(item.id,item.object_path);setHoloGallery((items:any[])=>items.filter(x=>x.id!==item.id));}
        catch(error:any){Alert.alert('Could not remove media',error?.message||'Please try again.');}
      }}
    ]);
  };
  const saveHoloAvatar=async(avatarKey:string)=>{
    if(!holoSelected||!session?.user?.id)return;
    try{await holoClient.saveAvatar(holoSelected.id,session.user.id,avatarKey,'emerald');Alert.alert('Avatar saved','Your room avatar preference is saved.');}
    catch(error:any){Alert.alert('Avatar not saved',error?.message||'Please try again.');}
  };

  const startCall=async(callType:'voice'|'video')=>{
    if(!active||!session?.user?.id||callBusy)return;
    if(active.isSelfChat){Alert.alert('Calling unavailable','Your You chat is for personal notes, messages and files.');return;}
    if(!['direct','group'].includes(active.kind)){
      Alert.alert('Calling unavailable','Calls are available in direct chats and groups.');
      return;
    }
    setCallBusy(true);
    try{
      const callIdentity=await ensureDeviceIdentity();
      // Create a pending direct conversation first so RLS lets this caller
      // read the contact's public device keys before the encrypted key roster is built.
      const callChat=await ensureActiveDirectConversation(active);
      const {data:members,error:memberError}=await supabase.from('kc_conversation_members')
        .select('user_id').eq('conversation_id',callChat.id);
      if(memberError)throw memberError;
      const memberIds=[...new Set((members||[]).map((row:any)=>row.user_id))] as string[];
      if(!memberIds.includes(session.user.id))throw new Error('You are no longer a member of this conversation.');
      if(active.kind==='direct'&&(memberIds.length!==2||memberIds.filter(id=>id!==session.user.id).length!==1))
        throw new Error('This direct call needs exactly one other member.');
      if(active.kind==='group'&&(memberIds.length<2||memberIds.length>20))
        throw new Error('Group calls need 2–20 group members, including you.');
      const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices')
        .select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
      if(devicesError)throw devicesError;
      const registeredUsers=new Set((devices||[]).map((device:any)=>device.user_id));
      if(memberIds.some((id:string)=>!registeredUsers.has(id)))
        throw new Error('Every participant must open the latest Guftin version and register a secure device before this encrypted call can start.');
      if(!(devices||[]).some((device:any)=>device.id===callIdentity.deviceId))
        throw new Error('This phone is not in the conversation encryption roster. Reopen Guftin and retry secure-device setup.');
      const callKey=ExpoCrypto.getRandomBytes(32);
      let e2eeKeyEnvelopes:any;
      try{
        e2eeKeyEnvelopes=encryptCallKeyForDevices(callKey,devices||[],callIdentity);
      }finally{
        callKey.fill(0);
      }
      let call:any;
      if(callChat.kind==='group'){
        const {data,error}=await supabase.rpc('kc_create_group_call',{
          p_conversation_id:callChat.id,
          p_call_type:callType,
          p_e2ee_key_envelopes:e2eeKeyEnvelopes
        });
        if(error)throw error;
        const callId=typeof data==='string'?data:(Array.isArray(data)?data[0]:data);
        if(!callId)throw new Error('The group call was created but the call ID was not returned.');
        call={id:callId,conversation_id:callChat.id,caller_id:session.user.id,call_type:callType,status:'ringing',call_scope:'group'};
      }else{
        const peer=memberIds.find(id=>id!==session.user.id);
        const {data,error}=await supabase.from('kc_call_logs').insert({
          conversation_id:callChat.id,
          caller_id:session.user.id,
          callee_id:peer,
          call_type:callType,
          status:'ringing',
          call_scope:'direct',
          e2ee_key_envelopes:e2eeKeyEnvelopes
        }).select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope').single();
        if(error)throw error;
        call=data;
      }
      // Use Guftin's own full-screen outgoing call page. Calling
      // RNCallKeep.startCall here also launches the generic Android Telecom
      // outgoing flow and can cover the app's custom call screen.
      setIncomingCall(null);
      setOutgoingCall({...call,contact_name:callChat.name,contact_avatar:callChat.avatar,contact_avatar_url:callChat.avatarUrl});
      void dispatchPush('call',call.id);
      void loadInbox();
    }catch(e:any){
      Alert.alert('Call could not start',e?.message||'Please try again.');
    }finally{
      setCallBusy(false);
    }
  };

  const endCall=async(callId:string,fromNative=false)=>{
    if(!callId||endingCallIds.current.has(callId))return;
    endingCallIds.current.add(callId);

    const endingGroup=(liveCall?.id===callId&&liveCall?.callScope==='group')||(outgoingCall?.id===callId&&outgoingCall?.call_scope==='group');
    const hasNativeIncomingCall=!!(liveCall?.id===callId&&liveCall?.nativeIncomingCall);

    // Start recording finalization without waiting for LiveKit Egress. A slow
    // upload must never keep the call active or block the Hang up control.
    if(liveCall?.id===callId){
      const recordingController=activeGuftinCallRecordingController;
      if(recordingController?.callId===callId){
        try{void recordingController.stopAndSave();}
        catch(error:any){console.warn('Guftin recording stop before call end:',error?.message||error);}
      }
    }

    // Tear down the visible call immediately. Disconnect and audio-focus
    // release run independently with bounded waits, never waiting for storage.
    setLiveCall(null);
    setOutgoingCall(null);
    setIncomingCall(null);
    setPendingCallAccept((old:any)=>old?.id===callId?null:old);
    void dismissIncomingCallNotification(callId);
    if(liveCall?.id===callId){
      const roomController=activeGuftinCallRoom;
      if(roomController?.callId===callId&&!roomController.disconnected){
        try{await Promise.race([roomController.disconnect(),new Promise<void>(resolve=>setTimeout(resolve,1100))]);}
        catch(error:any){console.warn('Guftin forced call disconnect:',error?.message||error);}
      }
      try{await Promise.race([stopGuftinCallAudioSession(),new Promise<void>(resolve=>setTimeout(resolve,900))]);}
      catch(error:any){console.warn('Guftin call audio release:',error?.message||error);}
    }

    if(hasNativeIncomingCall&&Platform.OS==='android'){
      try{RNCallKeep.endCall(callId);}catch(error:any){console.warn('Could not end Android Telecom call:',error?.message||error);}
    }

    try{
      if(endingGroup){
        const {error}=await supabase.rpc('kc_leave_group_call',{p_call_id:callId});
        if(error)throw error;
      }else{
        const {error}=await supabase.from('kc_call_logs')
          .update({status:'ended',ended_at:new Date().toISOString()}).eq('id',callId);
        if(error)throw error;
      }
    }catch(error:any){
      console.warn('Guftin call-end server update failed:',error?.message||error);
      Alert.alert('Call disconnected','The phone audio has been restored, but the server could not update the call status. Reopen Calls when your internet connection is available.');
    }finally{
      // Avoid an unbounded per-session set while retaining short-term duplicate protection.
      if(endingCallIds.current.size>128){
        const oldest=endingCallIds.current.values().next().value;
        if(oldest)endingCallIds.current.delete(oldest);
      }
    }
  };

  const pendingNativeCallActions=useRef<Array<{callUUID:string;action:'answer'|'end'}>>([]);
  const processedNativeCallActions=useRef<Set<string>>(new Set());
  const handleNativeCallAction=useCallback(async(callUUID:string,action:'answer'|'end')=>{
    if(!callUUID)return;
    if(!session?.user?.id){
      pendingNativeCallActions.current.push({callUUID,action});
      return;
    }
    const actionKey=callUUID+':'+action;
    if(processedNativeCallActions.current.has(actionKey))return;
    if(action==='answer'&&Platform.OS==='android'){
      try{await RNCallKeep.backToForeground();}
      catch(foregroundError:any){console.warn('Could not bring Guftin to foreground after call answer:',foregroundError?.message||foregroundError);}
    }
    processedNativeCallActions.current.add(actionKey);
    try{
      const {data:call,error}=await supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope')
        .eq('id',callUUID).maybeSingle();
      if(error)throw error;
      if(!call)return;
      const groupCall=(call.call_scope||'direct')==='group';
      let groupParticipant:any=null;
      if(groupCall){
        const result=await supabase.from('kc_call_participants')
          .select('status,role').eq('call_id',call.id).eq('user_id',session.user.id).maybeSingle();
        if(result.error)throw result.error;
        groupParticipant=result.data;
        if(!groupParticipant)return;
      }else if(call.caller_id!==session.user.id&&call.callee_id!==session.user.id)return;

      if(action==='answer'){
        const canAnswer=groupCall
          ?groupParticipant.role==='invitee'&&['ringing','invited'].includes(groupParticipant.status)
          :call.callee_id===session.user.id&&call.status==='ringing';
        if(canAnswer){
          setTab('Calls');
          await acceptCallWhenReady(call);
        }else if(call.status==='accepted'&&(!groupCall||groupParticipant.status==='accepted')){
          setTab('Calls');
          if(!liveCall)void joinCall(call);
        }
      }else if(groupCall&&groupParticipant.role==='invitee'&&['ringing','invited'].includes(groupParticipant.status)&&['ringing','accepted'].includes(call.status)){
        await respondToCall(call,'declined');
      }else if(call.status==='ringing'&&!groupCall&&call.callee_id===session.user.id){
        await respondToCall(call,'declined');
      }else if(call.status==='ringing'&&groupCall&&groupParticipant.role==='caller'){
        await endCall(call.id,true);
      }else if(call.status==='ringing'&&!groupCall&&call.caller_id===session.user.id){
        await supabase.from('kc_call_logs').update({status:'cancelled',ended_at:new Date().toISOString()}).eq('id',call.id);
        setOutgoingCall(null);
      }else if(call.status==='accepted'){
        await endCall(call.id,true);
      }
    }catch(error:any){
      console.warn('Native call action failed:',error?.message||error);
    }
  },[session,acceptCallWhenReady,respondToCall,joinCall,liveCall,outgoingCall]);

  const nativeCallActionHandlerRef=useRef<any>(null);
  nativeCallActionHandlerRef.current=handleNativeCallAction;

  useEffect(()=>{
    if(Platform.OS!=='android')return;
    const answerSub=RNCallKeep.addEventListener('answerCall',({callUUID}:any)=>{
      void nativeCallActionHandlerRef.current?.(callUUID,'answer');
    });
    const endSub=RNCallKeep.addEventListener('endCall',({callUUID}:any)=>{
      void nativeCallActionHandlerRef.current?.(callUUID,'end');
    });
    const showUiSub=RNCallKeep.addEventListener('showIncomingCallUi',({callUUID}:any)=>{
      if(!session?.user?.id||!callUUID)return;
      try{RNCallKeep.backToForeground();}catch(foregroundError:any){
        console.warn('Could not foreground Guftin for incoming call:',foregroundError?.message||foregroundError);
      }
      void supabase.from('kc_call_logs')
        .select('id,conversation_id,caller_id,callee_id,call_type,status,call_scope')
        .eq('id',callUUID).maybeSingle().then(async({data:call,error})=>{
          if(error||!call||call.status!=='ringing')return;
          if((call.call_scope||'direct')==='group'){
            const {data:participant,error:participantError}=await supabase.from('kc_call_participants')
              .select('status,role').eq('call_id',call.id).eq('user_id',session.user.id).maybeSingle();
            if(participantError||!participant||!['invited','ringing'].includes(participant.status))return;
          }else if(call.callee_id!==session.user.id)return;
          setTab('Calls');
          setIncomingCall(call);
        });
    });

    return ()=>{
      answerSub.remove();
      endSub.remove();
      showUiSub.remove();
    };
  },[session?.user?.id]);

  useEffect(()=>{
    if(!session?.user?.id||Platform.OS!=='android')return;
    const queued=pendingNativeCallActions.current.splice(0);
    for(const action of queued)void handleNativeCallAction(action.callUUID,action.action);
    void RNCallKeep.getInitialEvents().then((events:any[])=>{
      for(const event of events||[]){
        const uuid=event?.data?.callUUID;
        if(!uuid)continue;
        if(String(event.name||'').toLowerCase().includes('answer')){
          void handleNativeCallAction(uuid,'answer');
        }else if(String(event.name||'').toLowerCase().includes('end')){
          void handleNativeCallAction(uuid,'end');
        }
      }
      RNCallKeep.clearInitialEvents();
    }).catch(error=>console.warn('Could not restore native call actions:',error?.message||error));
  },[session?.user?.id,handleNativeCallAction]);

  const chooseProfilePhoto=async()=>{
    if(profileIsOfficialBadge){Alert.alert('Official profile is locked','Your profile photo and name are locked while your Official badge is active. Request badge removal first.');return;}
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose a profile picture.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.85});
    if(result.canceled||!result.assets?.[0]||!session)return;
    setProfileUploading(true);
    try{
      const asset=result.assets[0],file=new File(asset.uri);
      if(file.size>10*1024*1024)throw new Error('Profile photo must be under 10 MB.');
      const bytes=new Uint8Array(await file.arrayBuffer()),objectPath=session.user.id+'/profile/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.jpg';
      const {error}=await supabase.storage.from('chat-media').upload(objectPath,bytes,{contentType:'image/jpeg',upsert:false});bytes.fill(0);
      if(error)throw error;
      const {error:profileError}=await supabase.rpc('kc_save_profile_avatar',{p_avatar_path:objectPath});
      if(profileError)throw profileError;
      const signedUrl=await getSignedMediaUrl(objectPath);
      setProfileAvatarPath(objectPath);
      setProfileAvatarUrl(signedUrl||asset.uri);
      setProfile((current:any)=>current?{...current,avatar_url:objectPath}:current);
    }catch(e:any){Alert.alert('Photo not saved',e?.message||'Please try again.');}
    finally{setProfileUploading(false);}
  };

  const chooseStatusMedia=async()=>{
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo/video access to share status media.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images','videos'],allowsEditing:false,quality:0.85,videoMaxDuration:60});
    if(!result.canceled&&result.assets?.[0])setStatusAsset(result.assets[0]);
  };

  const publishStatus=async()=>{
    const caption=statusText.trim();
    if(!session||publishingStatus)return;
    if((!caption&&!statusAsset)||caption.length>700){Alert.alert('Status required','Write a caption or choose a photo/video (maximum 700 characters).');return;}
    setPublishingStatus(true);
    let media_url:string|null=null;
    if(statusAsset){
      try{
        const file=new File(statusAsset.uri);if(file.size>MAX_MEDIA_BYTES)throw new Error('Status photo or video must be under 45 MB with the current cloud-storage limit.');
        const bytes=new Uint8Array(await file.arrayBuffer()),ext=statusAsset.type==='video'?'mp4':'jpg',path=session.user.id+'/status/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.'+ext;
        const mime=statusAsset.mimeType||(statusAsset.type==='video'?'video/mp4':'image/jpeg');
        const {error:uploadError}=await supabase.storage.from('chat-media').upload(path,bytes,{contentType:mime,upsert:false});bytes.fill(0);
        if(uploadError)throw uploadError;media_url=path;
      }catch(e:any){setPublishingStatus(false);Alert.alert('Status upload failed',e?.message||'Please try again.');return;}
    }
    const {data:postedStatus,error}=await supabase.from('kc_status_updates').insert({user_id:session.user.id,caption:caption||null,media_url}).select('id').single();
    setPublishingStatus(false);
    if(error){
      Alert.alert('Status not posted',error.message);
      return;
    }
    setStatusComposer(false);
    setStatusText('');setStatusAsset(null);
    if(postedStatus?.id)void dispatchPush('status',postedStatus.id);
    await loadStatuses();
  };

  const signUpEmail=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    const cleanUsername=username.trim().toLowerCase().replace(/^@/,'');
    const cleanName=fullName.trim();
    const normalizedPhone=profilePhone.trim()?normalizeGuftinPhone(profilePhone):null;
    if(cleanName.length<2||cleanName.length>40){setAuthError('Enter your full name (2-40 characters).');return;}
    if(!/^[a-z0-9_]{3,24}$/.test(cleanUsername)){setAuthError('Username must be 3-24 characters using letters, numbers or underscore.');return;}
    if(!/^\S+@\S+\.\S+$/.test(cleanEmail)){setAuthError('Enter a valid Gmail/email address.');return;}
    if(password.length<8){setAuthError('Password must be at least 8 characters.');return;}
    if(profilePhone.trim()&&!normalizedPhone){setAuthError('Enter a valid mobile number or leave the optional field empty.');return;}
    setAuthBusy(true);setAuthError('');
    try{
      const {data:usernameAvailable,error:usernameCheckError}=await supabase.rpc('kc_is_username_available',{p_username:cleanUsername});
      if(usernameCheckError)throw usernameCheckError;
      if(usernameAvailable!==true){setAuthError('This username is already taken. Please choose a different username.');return;}
      const {data,error}=await supabase.auth.signUp({
        email:cleanEmail,
        password,
        options:{data:{display_name:cleanName,username:cleanUsername}}
      });
      if(error){
        if(/already registered|already been registered|user already exists/i.test(error.message||'')){
          const {error:resendError}=await supabase.auth.resend({type:'signup',email:cleanEmail});
          if(resendError)throw resendError;
          setEmail(cleanEmail);setEmailOtp('');setOtpPurpose('signup');setEmailOtpPending(true);
          setAuthError('This email already has a pending Guftin signup. A fresh verification code has been requested. If the account was created earlier, sign in with your password.');
          return;
        }
        throw error;
      }
      if(data.user&&Array.isArray(data.user.identities)&&data.user.identities.length===0){
        setAuthMode('login');setEmail(cleanEmail);setEmailOtpPending(false);
        setAuthError('This email already has a Guftin account. Please sign in with your password, or use Forgot password if needed.');
        return;
      }
      if(data.session){
        void supabase.rpc('kc_set_email_discoverable',{p_enabled:true});
        if(normalizedPhone)await supabase.rpc('kc_set_optional_phone',{p_phone:normalizedPhone});
        setPassword('');setAuthError('');
        return;
      }
      if(!data.user)throw new Error('Guftin could not start email verification. Please try again.');
      setEmail(cleanEmail);setEmailOtp('');setOtpPurpose('signup');setEmailOtpPending(true);setAuthError('');
    }catch(e:any){
      setAuthError(e?.message||'Account creation failed. Please try again.');
    }finally{setAuthBusy(false);}
  };

  const verifyCurrentOtp=async()=>{
    if(otpPurpose==='recovery'){await verifyRecoveryOtp();return;}
    await verifySignupOtp();
  };

  const verifySignupOtp=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    const token=emailOtp.replace(/\D/g,'');
    if(token.length!==6){setAuthError('Enter the complete 6-digit code sent to your email.');return;}
    setOtpBusy(true);setAuthError('');
    try{
      const {data,error}=await supabase.auth.verifyOtp({email:cleanEmail,token,type:'signup'});
      if(error)throw error;
      if(!data.session)throw new Error('The code was accepted but Guftin did not receive a sign-in session. Please sign in with your email and password.');
      const {error:discoveryError}=await supabase.rpc('kc_set_email_discoverable',{p_enabled:true});
      if(discoveryError)console.warn('Email verified, but email discovery could not be enabled:',discoveryError.message);
      const optionalPhone=profilePhone.trim()?normalizeGuftinPhone(profilePhone):null;
      if(optionalPhone){const {error:phoneError}=await supabase.rpc('kc_set_optional_phone',{p_phone:optionalPhone});if(phoneError)console.warn('Optional phone could not be saved:',phoneError.message);}
      setEmailOtpPending(false);
      setEmailOtp('');
      setPassword('');
      setAuthError('');
    }catch(e:any){
      setAuthError(e?.message||'Verification failed. Check the code and try again.');
    }finally{
      setOtpBusy(false);
    }
  };

  const resendCurrentOtp=async()=>{
    if(otpPurpose==='recovery'){await resendRecoveryOtp();return;}
    await resendSignupOtp();
  };

  const resendSignupOtp=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    setOtpBusy(true);setAuthError('');
    try{
      const {error}=await supabase.auth.resend({type:'signup',email:cleanEmail});
      if(error)throw error;
      setEmailOtp('');
      setAuthError('A new verification code has been requested. Check your inbox and spam folder.');
    }catch(e:any){
      setAuthError(e?.message||'Could not resend the verification code. Please wait and try again.');
    }finally{
      setOtpBusy(false);
    }
  };

  const requestPasswordReset=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    if(!/^\S+@\S+\.\S+$/.test(cleanEmail)){setAuthError('Enter the email address linked to your Guftin account.');return;}
    setAuthBusy(true);setAuthError('');
    try{
      const {error}=await supabase.auth.resetPasswordForEmail(cleanEmail);
      if(error)throw error;
      setOtpPurpose('recovery');
      setEmailOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
      setEmailOtpPending(true);
    }catch(e:any){
      setAuthError(e?.message||'Could not send a password reset code. Please try again.');
    }finally{setAuthBusy(false);}
  };

  const verifyRecoveryOtp=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    const token=emailOtp.replace(/\D/g,'');
    if(token.length!==6){setAuthError('Enter the complete 6-digit reset code from your email.');return;}
    if(newPassword.length<8){setAuthError('Your new password must be at least 8 characters.');return;}
    if(newPassword!==confirmNewPassword){setAuthError('The new passwords do not match.');return;}
    setOtpBusy(true);setAuthError('');
    try{
      const {data,error}=await supabase.auth.verifyOtp({email:cleanEmail,token,type:'recovery'});
      if(error)throw error;
      if(!data.session)throw new Error('The reset code was accepted but no secure reset session was created. Please request a new code.');
      const {error:updateError}=await supabase.auth.updateUser({password:newPassword});
      if(updateError)throw updateError;
      setEmailOtpPending(false);
      setEmailOtp('');
      setPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setAuthMode('login');
      setAuthError('Password updated successfully. Sign in using your new password.');
    }catch(e:any){
      setAuthError(e?.message||'Password reset failed. Check the code and try again.');
    }finally{setOtpBusy(false);}
  };

  const resendRecoveryOtp=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    setOtpBusy(true);setAuthError('');
    try{
      const {error}=await supabase.auth.resetPasswordForEmail(cleanEmail);
      if(error)throw error;
      setEmailOtp('');
      setAuthError('A new password reset code has been requested. Check your inbox and spam folder.');
    }catch(e:any){
      setAuthError(e?.message||'Could not resend the password reset code. Please wait and try again.');
    }finally{setOtpBusy(false);}
  };

  const linkEmailToAccount=async()=>{
    const cleanEmail=accountEmailInput.trim().toLowerCase();
    if(!session){setAccountEmailNotice('Sign in before linking an email address.');return;}
    if(!/^\S+@\S+\.\S+$/.test(cleanEmail)){setAccountEmailNotice('Enter a valid email address.');return;}
    if(accountEmailPassword.length<8){setAccountEmailNotice('Create a password with at least 8 characters.');return;}
    setAccountEmailBusy(true);setAccountEmailNotice('');
    try{
      const {error}=await supabase.auth.updateUser({email:cleanEmail,password:accountEmailPassword});
      if(error)throw error;
      setAccountEmailPassword('');
      setAccountEmailNotice('A verification link has been sent to this email. Open it to link your email and password to this same Guftin account.');
    }catch(e:any){
      setAccountEmailNotice(e?.message||'Could not link this email. Please try again.');
    }finally{setAccountEmailBusy(false);}
  };

  const signInWithGoogle=async()=>{
    setAuthBusy(true);setAuthError('');
    try{
      // Supabase owns the Google OAuth exchange; this deep link returns control to Guftin.
      const redirectTo=Linking.createURL('auth/callback');
      const {data,error}=await supabase.auth.signInWithOAuth({
        provider:'google',
        options:{redirectTo,skipBrowserRedirect:true,queryParams:{prompt:'select_account'}}
      });
      if(error)throw error;
      if(!data?.url)throw new Error('Google sign-in could not start. Please try again.');
      const result=await WebBrowser.openAuthSessionAsync(data.url,redirectTo);
      if(result.type==='success'&&result.url){
        await completeAuthUrl(result.url);
        const {data:userData,error:userError}=await supabase.auth.getUser();
        if(userError)throw userError;
        const user=userData.user;
        if(user){
          const {data:existingProfile,error:profileError}=await supabase.from('kc_profiles').select('id,username').eq('id',user.id).maybeSingle();
          if(profileError)console.warn('Google profile lookup:',profileError.message);
          if(!existingProfile?.username){
            const meta=user.user_metadata||{};
            const displayName=String(meta.full_name||meta.name||[meta.given_name,meta.family_name].filter(Boolean).join(' ')||user.email?.split('@')[0]||'Guftin User').trim().slice(0,40);
            const rawBase=String(meta.username||meta.preferred_username||displayName||user.email?.split('@')[0]||'guftin').toLowerCase().normalize('NFKD').replace(/[^a-z0-9_]+/g,'_').replace(/^_+|_+$/g,'').slice(0,17);
            const base=rawBase.length>=3?rawBase:'guftin_user';
            let suggested=base;
            for(let attempt=0;attempt<6;attempt++){
              const {data:available,error:availabilityError}=await supabase.rpc('kc_is_username_available',{p_username:suggested});
              if(availabilityError)throw availabilityError;
              if(available===true)break;
              suggested=(base.slice(0,17)+'_'+String(Math.floor(Math.random()*9000)+1000)).slice(0,24);
            }
            setProfileName(displayName);
            setProfileUsername(suggested);
            const {error:metadataError}=await supabase.auth.updateUser({data:{display_name:displayName,username:suggested}});
            if(metadataError)console.warn('Google profile defaults could not be saved:',metadataError.message);
          }
        }
      }
    }catch(e:any){
      setAuthError(e?.message||'Google sign-in failed. Check your connection and try again.');
    }finally{
      setAuthBusy(false);
    }
  };

  const signInEmail=async()=>{
    const cleanEmail=email.trim().toLowerCase();
    if(!cleanEmail||!password){setAuthError('Enter your email and password.');return;}
    setAuthBusy(true);setAuthError('');
    const {error}=await supabase.auth.signInWithPassword({email:cleanEmail,password});
    setAuthBusy(false);
    if(error)setAuthError(error.message);
  };

  const finishProfile=async()=>{
    if(!session||savingProfile)return;
    const cleanUsername=profileUsername.trim().toLowerCase().replace(/^@/,'');
    const cleanName=profileName.trim();
    const normalizedPhone=profilePhone.trim()?normalizeGuftinPhone(profilePhone):null;
    if(!/^[a-z0-9_]{3,24}$/.test(cleanUsername)){Alert.alert('Username not valid','Use 3-24 lowercase letters, numbers or underscore.');return;}
    if(cleanName.length<2||cleanName.length>40){Alert.alert('Name required','Use a name between 2 and 40 characters.');return;}
    if(profilePhone.trim()&&!normalizedPhone){Alert.alert('Phone number not valid','Enter a valid mobile number or leave it blank.');return;}
    setSavingProfile(true);
    try{
      const {error}=await supabase.rpc('kc_finish_profile',{p_username:cleanUsername,p_display_name:cleanName});
      if(error)throw error;
      const {error:phoneError}=await supabase.rpc('kc_set_optional_phone',{p_phone:normalizedPhone});
      if(phoneError)throw phoneError;
      await loadProfile();
      setTab('Chats');setActive(null);
    }catch(error:any){Alert.alert('Profile not saved',error?.message||'Please try again.');}
    finally{setSavingProfile(false);}
  };

  const addContact=async()=>{
    if(!session||adding)return;
    const raw=contactUsername.trim();
    if(!raw){Alert.alert('Contact search','Enter a Guftin username, email address or mobile number.');return;}
    setAdding(true);
    try{
      let row:any=null;
      if(raw.includes('@')){
        const emailQuery=raw.toLowerCase();
        if(!/^\S+@\S+\.\S+$/.test(emailQuery))throw new Error('Enter a valid email address.');
        const {data,error}=await supabase.rpc('kc_lookup_email_contact',{p_email:emailQuery});
        if(error)throw error;
        row=Array.isArray(data)?data[0]:data;
        if(!row?.contact_id)throw new Error('No verified, discoverable Guftin account was found for that email address.');
      }else{
        const normalizedPhone=normalizeGuftinPhone(raw);
        if(normalizedPhone){
          const {data,error}=await supabase.rpc('kc_lookup_phone_contacts',{p_phone_numbers:[normalizedPhone]});
          if(error)throw error;
          row=Array.isArray(data)?data[0]:data;
          if(!row?.contact_id)throw new Error('No Guftin account was found with that optional mobile number.');
        }else{
          const cleanUsername=raw.toLowerCase().replace(/^@/,'');
          if(!/^[a-z0-9_]{3,24}$/.test(cleanUsername))throw new Error('Use a valid username, full email address or mobile number with country code.');
          const {data,error}=await supabase.rpc('kc_save_contact_by_username',{p_username:cleanUsername});
          if(error)throw error;
          row=Array.isArray(data)?data[0]:data;
          if(!row?.contact_id)throw new Error('No registered Guftin account uses this username yet.');
        }
      }
      const name=row.display_name||row.username||'Guftin member';
      const avatarUrl=row.avatar_url?await getSignedMediaUrl(row.avatar_url):null;
      const chat:Chat={
        id:'pending:'+row.contact_id,pendingContactId:row.contact_id,name,
        avatar:initials(name),avatarUrl:avatarUrl||undefined,color:colorFor(name),
        last:'Start a conversation',time:'',unread:0,online:false,kind:'direct',lastAt:0
      };
      setAddOpen(false);setContactUsername('');setPhoneContactMatches([]);setPeerLastReadAt(null);setActive(chat);
    }catch(e:any){
      Alert.alert('Could not find contact',e?.message||'Check the username, email or phone number and try again.');
    }finally{setAdding(false);}
  };

  const findPhoneContacts=async()=>{
    if(!session||phoneContactsLoading)return;
    setPhoneContactsLoading(true);
    setPhoneContactMatches([]);
    try{
      const permission=await ExpoContacts.requestPermissionsAsync();
      if(permission.status!=='granted'){
        Alert.alert('Contacts permission needed','Allow Guftin to read your phone contacts only when you choose Find Guftin accounts.');
        return;
      }
      const response=await ExpoContacts.getContactsAsync({
        fields:[ExpoContacts.Fields.Name,ExpoContacts.Fields.PhoneNumbers],
        pageSize:1000,
        pageOffset:0
      });
      const numberToContact=new Map<string,{name:string}>();
      for(const contact of response.data||[]){
        const savedName=(contact as any).name||[ (contact as any).firstName,(contact as any).lastName ].filter(Boolean).join(' ')||'Phone contact';
        for(const phone of (contact as any).phoneNumbers||[]){
          const normalized=normalizeGuftinPhone(String(phone.number||''));
          if(normalized&&!numberToContact.has(normalized))numberToContact.set(normalized,{name:savedName});
        }
      }
      const numbers=[...numberToContact.keys()].slice(0,1000);
      if(!numbers.length){
        Alert.alert('No phone numbers found','Save phone numbers with an international country code, or use Pakistan mobile format such as 03xxxxxxxxx.');
        return;
      }
      const allMatches:any[]=[];
      for(let offset=0;offset<numbers.length;offset+=250){
        const batch=numbers.slice(offset,offset+250);
        const {data,error}=await supabase.rpc('kc_lookup_phone_contacts',{p_phone_numbers:batch});
        if(error)throw error;
        for(const row of (data||[]) as any[]){
          if(allMatches.some(existing=>existing.contact_id===row.contact_id))continue;
          const local=numberToContact.get(row.matched_phone);
          const avatar=row.avatar_url?await getSignedMediaUrl(row.avatar_url):null;
          allMatches.push({
            ...row,
            local_contact_name:local?.name||row.display_name||'Phone contact',
            avatar_signed_url:avatar||undefined
          });
        }
      }
      setPhoneContactMatches(allMatches);
      if(!allMatches.length){
        Alert.alert('No Guftin accounts found','None of the checked phone contacts has an account discoverable by phone number yet. You can still add people by username.');
      }
    }catch(error:any){
      Alert.alert('Contacts could not be checked',error?.message||'Please try again.');
    }finally{
      setPhoneContactsLoading(false);
    }
  };

  const openPhoneContactChat=(item:any)=>{
    if(!item?.contact_id)return;
    const name=item.display_name||item.local_contact_name||'Guftin member';
    const chat:Chat={
      id:'pending:'+item.contact_id,
      pendingContactId:item.contact_id,
      name,
      avatar:initials(name),
      avatarUrl:item.avatar_signed_url||undefined,
      color:colorFor(name),
      last:'Start a conversation',
      time:'',
      unread:0,
      online:false,
      kind:'direct',
      lastAt:0
    };
    setAddOpen(false);
    setPhoneContactMatches([]);
    setPeerLastReadAt(null);
    setActive(chat);
  };

  const saveProfile=async()=>{
    if(!session||savingProfile)return;
    const cleanUsername=profileUsername.trim().toLowerCase().replace(/^@/,'');
    const cleanName=profileName.trim();
    if(profileIsOfficialBadge&&(cleanName!==(profile?.display_name||'')||cleanUsername!==(profile?.username||''))){Alert.alert('Official profile is locked','Your profile name, username and photo cannot be changed while your Official badge is active. Request badge removal first.');return;}
    if(cleanName.length<2||cleanName.length>40){Alert.alert('Name required','Use a name between 2 and 40 characters.');return;}
    if(!/^[a-z0-9_]{3,24}$/.test(cleanUsername)){Alert.alert('Username not valid','Use 3-24 lowercase letters, numbers or underscore.');return;}
    setSavingProfile(true);
    if(profile?.username&&cleanUsername!==profile.username){setSavingProfile(false);Alert.alert('Username is permanent','Your Guftin username cannot be changed after it is created.');return;}
    const {error}=await supabase.rpc('kc_finish_profile',{p_username:cleanUsername,p_display_name:cleanName});
    if(error){setSavingProfile(false);Alert.alert('Profile not saved',error.message);return;}
    const {error:aboutError}=await supabase.from('kc_profiles').update({about:about.trim().slice(0,160)}).eq('id',session.user.id);
    setSavingProfile(false);
    if(aboutError){Alert.alert('About text not saved',aboutError.message);return;}
    await loadProfile();
    Alert.alert('Saved','Your Guftin profile has been updated.');
  };

  const loadGroupContacts=async()=>{
    if(!session)return;
    setGroupContactsLoading(true);
    try{
      const {data:links,error}=await supabase.from('kc_contacts').select('contact_id').eq('owner_id',session.user.id);
      if(error)throw error;
      const ids=[...new Set((links||[]).map((row:any)=>row.contact_id).filter(Boolean))] as string[];
      if(!ids.length){setGroupContacts([]);return;}
      const {data:people,error:peopleError}=await supabase.from('kc_profiles')
        .select('id,display_name,username,avatar_url').in('id',ids).order('display_name');
      if(peopleError)throw peopleError;
      const contacts=await Promise.all((people||[]).map(async(person:any)=>{
        const avatar=person.avatar_url?(await getSignedMediaUrl(person.avatar_url))||undefined:undefined;
        return {...person,avatar_signed_url:avatar};
      }));
      setGroupContacts(contacts);
    }catch(e:any){
      Alert.alert('Contacts could not load',e?.message||'Please try again.');
    }finally{setGroupContactsLoading(false);}
  };

  const openGroupCreator=async(communityId?:string)=>{
    if(communityId)setCommunityGroupTarget(communityId);
    setGroupName('');
    setSelectedGroupIds([]);
    setGroupCreateOpen(true);
    if(communityId){
      await loadGroupContacts();
    }else{
      await loadGroupContacts();
    }
  };

  const toggleGroupMember=(id:string)=>{
    setSelectedGroupIds(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);
  };

  const createGroup=async()=>{
    const title=groupName.trim();
    if(!session||groupCreating)return;
    if(title.length<2||title.length>60){Alert.alert('Group name required','Enter a group name between 2 and 60 characters.');return;}
    if(selectedGroupIds.length<1){Alert.alert('Add members','Select at least one contact to create a group.');return;}
    setGroupCreating(true);
    try{
      const creatingCommunityGroup=!!communityGroupTarget;
      const result=creatingCommunityGroup
        ?await supabase.rpc('kc_create_community_group',{p_community_id:communityGroupTarget,p_title:title,p_member_ids:selectedGroupIds})
        :await supabase.rpc('kc_create_group',{p_title:title,p_member_ids:selectedGroupIds});
      if(result.error)throw result.error;
      const conversationId=typeof result.data==='string'?result.data:(Array.isArray(result.data)?result.data[0]:result.data);
      if(!conversationId)throw new Error('The group was created but its conversation ID was not returned.');
      if(creatingCommunityGroup){setCommunityGroupTarget(null);setTab('Chats');}
      const chat:Chat={id:conversationId,name:title,avatar:initials(title),color:colorFor(title),last:'Group created',time:timeLabel(new Date().toISOString()),unread:0,online:false,kind:'group',lastAt:Date.now()};
      setChats(current=>[chat,...current.filter(item=>item.id!==chat.id)]);
      setGroupCreateOpen(false);
      setActive(chat);
      void loadInbox();
    }catch(e:any){
      Alert.alert('Group could not be created',e?.message||'Please check your contacts and try again.');
    }finally{setGroupCreating(false);}
  };

  const openChatDetails=async(chatOverride?:Chat)=>{
    const target=chatOverride||active;
    if(!target||!session||chatDetailsLoading)return;
    setChatDetailsLoading(true);
    try{
      let canViewGroupRoster=true;
      let canManageGroup=false;
      if(target.kind==='group'){
        const [{data:communityLink,error:communityLinkError},{data:myGroupMembership,error:myGroupMembershipError}]=await Promise.all([
          supabase.from('kc_community_groups').select('community_id').eq('conversation_id',target.id).maybeSingle(),
          supabase.from('kc_conversation_members').select('role').eq('conversation_id',target.id).eq('user_id',session.user.id).maybeSingle()
        ]);
        if(communityLinkError)throw communityLinkError;
        if(myGroupMembershipError)throw myGroupMembershipError;
        canManageGroup=myGroupMembership?.role==='owner'||myGroupMembership?.role==='admin';
        if(communityLink?.community_id){
          const {data:communityOwner,error:communityOwnerError}=await supabase.from('kc_communities').select('owner_id').eq('id',communityLink.community_id).single();
          if(communityOwnerError)throw communityOwnerError;
          canViewGroupRoster=communityOwner?.owner_id===session.user.id;
        }
      }
      const {data:conversation,error:conversationError}=await supabase.from('kc_conversations')
        .select('id,kind,title,photo_url,created_at,created_by').eq('id',target.id).single();
      if(conversationError)throw conversationError;
      const isGuftinOfficialAnnouncements=target.kind==='group'
        &&conversation.created_by===officialOwnerId
        &&/^guftin official\s*[·•-]\s*announcements$/i.test((conversation.title||'').trim());
      if(isGuftinOfficialAnnouncements)canViewGroupRoster=session.user.id===officialOwnerId;
      const {data:members,error:membersError}=canViewGroupRoster
        ?await supabase.from('kc_conversation_members').select('user_id,role,joined_at').eq('conversation_id',target.id)
        :{data:[],error:null};
      if(conversationError)throw conversationError;
      if(membersError)throw membersError;
      const ids=[...new Set((members||[]).map((member:any)=>member.user_id))] as string[];
      const {data:people,error:peopleError}=await supabase.from('kc_profiles')
        .select('id,display_name,username,about,avatar_url,is_online,last_seen_at,created_at').in('id',ids);
      if(peopleError)throw peopleError;
      const peopleMap=new Map((people||[]).map((person:any)=>[person.id,person]));
      const details=await Promise.all((members||[]).map(async(member:any)=>{
        const person:any=peopleMap.get(member.user_id)||{};
        const avatar=person.avatar_url?(await getSignedMediaUrl(person.avatar_url))||null:null;
        return {...member,...person,avatar_signed_url:avatar,is_me:member.user_id===session.user.id};
      }));
      const groupPhotoSigned=conversation.photo_url?await getSignedMediaUrl(conversation.photo_url):null;
      setGroupEditTitle(conversation.title||'');
      setChatDetails({conversation:{...conversation,photo_signed_url:groupPhotoSigned},canViewRoster:canViewGroupRoster,canManageGroup:canManageGroup||conversation.created_by===session.user.id,members:details.map((m:any)=>({...m,role:m.user_id===conversation.created_by?'owner':m.role}))});
      setChatDetailsOpen(true);
    }catch(e:any){
      Alert.alert('Details could not load',e?.message||'Please try again.');
    }finally{setChatDetailsLoading(false);}
  };

  const saveGroupDetails=async()=>{
    if(!active||!chatDetails||groupAdminBusy)return;
    const title=groupEditTitle.trim();
    if(title.length<2||title.length>60){Alert.alert('Group name required','Use 2 to 60 characters.');return;}
    setGroupAdminBusy(true);
    try{
      const {error}=await supabase.rpc('kc_update_group_details',{p_conversation_id:active.id,p_title:title,p_photo_url:null});
      if(error)throw error;
      setChatDetails((prev:any)=>({...prev,conversation:{...prev.conversation,title}}));
      setActive((prev:any)=>prev?.id===active.id?{...prev,name:title,avatar:initials(title)}:prev);
      void loadInbox();
      Alert.alert('Group updated','The group name has been changed.');
    }catch(e:any){Alert.alert('Could not update group',e?.message||'Please try again.');}
    finally{setGroupAdminBusy(false);}
  };
  const chooseGroupPhoto=async()=>{
    if(!active||!session||!chatDetails)return;
    const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
    if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose a group photo.');return;}
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.85});
    if(result.canceled||!result.assets?.[0])return;
    setGroupAdminBusy(true);
    try{
      const asset=result.assets[0],file=new File(asset.uri);
      if(file.size>10*1024*1024)throw new Error('Group photo must be under 10 MB.');
      const bytes=new Uint8Array(await file.arrayBuffer()),path=session.user.id+'/'+active.id+'/groups/'+Date.now()+'_'+ExpoCrypto.randomUUID()+'.jpg';
      const {error:uploadError}=await supabase.storage.from('chat-media').upload(path,bytes,{contentType:'image/jpeg',upsert:false});bytes.fill(0);
      if(uploadError)throw uploadError;
      const {error}=await supabase.rpc('kc_update_group_details',{p_conversation_id:active.id,p_title:null,p_photo_url:path});
      if(error)throw error;
      const signed=await getSignedMediaUrl(path);
      setChatDetails((prev:any)=>({...prev,conversation:{...prev.conversation,photo_url:path,photo_signed_url:signed}}));
      setActive((prev:any)=>prev?.id===active.id?{...prev,avatarUrl:signed}:prev);
      void loadInbox();
      Alert.alert('Group photo updated','The new group photo is now saved.');
    }catch(e:any){Alert.alert('Could not update group photo',e?.message||'Please try again.');}
    finally{setGroupAdminBusy(false);}
  };
  const setGroupMemberAdmin=async(member:any,makeAdmin:boolean)=>{
    if(!active||groupAdminBusy)return;
    setGroupAdminBusy(true);
    try{
      const {error}=await supabase.rpc('kc_set_group_admin',{p_conversation_id:active.id,p_member_id:member.user_id,p_make_admin:makeAdmin});
      if(error)throw error;
      setChatDetails((prev:any)=>({...prev,members:prev.members.map((m:any)=>m.user_id===member.user_id?{...m,role:makeAdmin?'admin':'member'}:m)}));
    }catch(e:any){Alert.alert('Could not change admin',e?.message||'Please try again.');}
    finally{setGroupAdminBusy(false);}
  };
  const transferGroupOwnership=async(member:any,keepAdmin:boolean)=>{
    if(!active||groupAdminBusy)return;
    setGroupAdminBusy(true);
    try{
      const {error}=await supabase.rpc('kc_transfer_group_ownership',{p_conversation_id:active.id,p_new_owner_id:member.user_id,p_keep_old_owner_admin:keepAdmin});
      if(error)throw error;
      setChatDetails((prev:any)=>({...prev,conversation:{...prev.conversation,created_by:member.user_id},members:prev.members.map((m:any)=>m.user_id===member.user_id?{...m,role:'owner'}:m.user_id===session.user.id?{...m,role:keepAdmin?'admin':'member'}:m)}));
      Alert.alert('Ownership transferred',keepAdmin?'You are still an admin.':'Your role is now member.');
    }catch(e:any){Alert.alert('Could not transfer ownership',e?.message||'Please try again.');}
    finally{setGroupAdminBusy(false);}
  };

  const loadStatuses=useCallback(async()=>{
    if(!session)return;
    const statusCacheKey='guftin-cache-statuses:'+session.user.id;
    try{
      const cachedRaw=await AsyncStorage.getItem(statusCacheKey);
      if(cachedRaw){const cached=JSON.parse(cachedRaw);if(Array.isArray(cached))setStatuses(cached.filter((item:any)=>isStatusActive(item)));}
    }catch{}
    if(!onlineRef.current)return;
    const {data,error}=await supabase.from('kc_status_updates').select('id,user_id,caption,media_url,created_at,expires_at')
      .gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(100);
    if(error){if(!isConnectivityFailure(error))Alert.alert('Statuses could not load',error.message);return;}
    const rows=(data||[]) as any[];if(!rows.length){setStatuses([]);return;}
    const ids=rows.map(row=>row.id);
    const [peopleResult,viewsResult,likesResult,officialResult]=await Promise.all([
      supabase.from('kc_profiles').select('id,display_name,username,avatar_url').in('id',[...new Set(rows.map(row=>row.user_id))]),
      supabase.from('kc_status_views').select('status_id,viewer_id,viewed_at').in('status_id',ids),
      supabase.from('kc_status_likes').select('status_id,user_id,created_at').in('status_id',ids),
      supabase.from('kc_channels').select('owner_id').eq('is_official',true).maybeSingle()
    ]);
    const people=new Map((peopleResult.data||[]).map((p:any)=>[p.id,p]));
    const actorIds=[...new Set([...(viewsResult.data||[]).map((v:any)=>v.viewer_id),...(likesResult.data||[]).map((v:any)=>v.user_id)])];
    const {data:actors}=actorIds.length?await supabase.from('kc_profiles').select('id,display_name').in('id',actorIds):{data:[]};
    const actorMap=new Map((actors||[]).map((p:any)=>[p.id,p]));
    const mapped=await Promise.all(rows.map(async row=>{
      const person:any=people.get(row.user_id),avatarSigned=person?.avatar_url?await getSignedMediaUrl(person.avatar_url):null;
      const views=(viewsResult.data||[]).filter((v:any)=>v.status_id===row.id),likes=(likesResult.data||[]).filter((v:any)=>v.status_id===row.id);
      const ext=String(row.media_url||'').split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5)||'jpg';
      const local=row.media_url?new File(Paths.document,'guftin-status-'+row.id+'.'+ext):null;
      return {...row,display_name:row.user_id===officialResult.data?.owner_id?'Guftin Official':(person?.display_name||'Guftin member'),
        username:row.user_id===officialResult.data?.owner_id?'':(person?.username||''),is_verified:row.user_id===officialResult.data?.owner_id,
        avatar_signed_url:avatarSigned,status_count:rows.filter(x=>x.user_id===row.user_id).length,media_signed_url:local?.exists?local.uri:null,media_preview_url:local?.exists?local.uri:(row.media_url?(await getSignedMediaUrl(row.media_url))||null:null),
        viewed_by_me:row.user_id===session.user.id||views.some((v:any)=>v.viewer_id===session.user.id),view_count:views.length,
        viewer_names:views.map((v:any)=>(actorMap.get(v.viewer_id) as any)?.display_name||'Guftin member'),
        liker_names:likes.map((v:any)=>(actorMap.get(v.user_id) as any)?.display_name||'Guftin member'),
        like_count:likes.length,liked_by_me:likes.some((v:any)=>v.user_id===session.user.id)};
    }));
    setStatuses(mapped);void AsyncStorage.setItem(statusCacheKey,JSON.stringify(mapped)).catch(()=>{});
  },[session,getSignedMediaUrl]);

  const openStatus=async(status:any)=>{
    if(!session||statusOpening)return;setStatusOpening(true);
    try{
      let localMedia:string|null=null;
      if(status.media_url){
        const ext=String(status.media_url).split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5)||'jpg';
        const local=new File(Paths.document,'guftin-status-'+status.id+'.'+ext);
        if(!status.viewed_by_me&&!onlineRef.current)throw new Error('Connect to the internet to open a status you have not viewed yet.');
        if(status.viewed_by_me&&local.exists)localMedia=local.uri;
        else{
          if(!onlineRef.current)throw new Error('This status media is not saved on this phone. Connect to the internet and try again.');
          const signed=await getSignedMediaUrl(status.media_url);if(!signed)throw new Error('Could not create a secure status media link.');
          await File.downloadFileAsync(signed,local);if(!local.exists)throw new Error('Status media could not be saved for offline viewing.');localMedia=local.uri;
        }
      }
      setSelectedStatus({...status,media_signed_url:localMedia});
      if(!status.viewed_by_me&&status.user_id!==session.user.id){
        const {error}=await supabase.from('kc_status_views').upsert({status_id:status.id,viewer_id:session.user.id},{onConflict:'status_id,viewer_id',ignoreDuplicates:true});
        if(error)console.warn('Status view not recorded:',error.message);
        else{void dispatchPush('status_view',status.id);setStatuses(prev=>prev.map(x=>x.id===status.id?{...x,viewed_by_me:true,view_count:(x.view_count||0)+1}:x));}
      }
    }catch(error:any){Alert.alert('Status could not open',error?.message||'Please try again.');}
    finally{setStatusOpening(false);}
  };

  const toggleStatusLike=async(status:any)=>{
    if(!session||status.user_id===session.user.id)return;
    if(status.liked_by_me){
      const {error}=await supabase.from('kc_status_likes').delete()
        .eq('status_id',status.id).eq('user_id',session.user.id);
      if(error){Alert.alert('Could not remove like',error.message);return;}
    }else{
      const {error}=await supabase.from('kc_status_likes').insert({
        status_id:status.id,user_id:session.user.id
      });
      if(error&&error.code!=='23505'){Alert.alert('Could not like status',error.message);return;}
      if(!error)void dispatchPush('status_like',status.id);
    }
    await loadStatuses();
  };

  useEffect(()=>{
    if(!session||tab!=='Updates')return;
    void loadStatuses();
    const channel=supabase.channel('guftin-status-'+session.user.id)
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_status_updates'},()=>{void loadStatuses();})
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_status_views'},()=>{void loadStatuses();})
      .on('postgres_changes',{event:'*',schema:'public',table:'kc_status_likes'},()=>{void loadStatuses();})
      .subscribe((status,error)=>{
        if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){
          console.warn('Status realtime unavailable; automatic refresh will use polling.',error?.message||status);
        }
      });
    const timer=setInterval(()=>{
      if(AppState.currentState==='active')void loadStatuses();
    },30000);
    const appState=AppState.addEventListener('change',state=>{
      if(state==='active')void loadStatuses();
    });
    return ()=>{
      clearInterval(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  },[session,tab,loadStatuses]);

  useEffect(()=>{if(session?.user?.id)void loadChatFolders();else{setChatFolders([]);setActiveFolderId(null);}},[session?.user?.id]);

  const selfChatSearchQuery=search.trim().toLowerCase().replace(/^@/,'');
  const chatSearchQuery=search.trim().toLowerCase().replace(/^@/,'');
  const ownUsernameSearchMatches=!!selfChatSearchQuery&&!!profile?.username&&
    String(profile.username).toLowerCase().includes(selfChatSearchQuery);
  const showSelfChatSearchResult=ownUsernameSearchMatches;
  const visible=useMemo(()=>chats.filter(c=>{
    if(c.isSelfChat)return false;
    const searchableText=[c.name,c.peerUsername||''].join(' ').toLowerCase();
    if(!searchableText.includes(chatSearchQuery))return false;
    if(!activeFolderId)return true;
    const folder=chatFolders.find((item:any)=>item.id===activeFolderId);
    return shouldShowChatInFolder(c,folder);
  }),[chats,chatSearchQuery,activeFolderId,chatFolders]);
  const chatOptionsChat=(chatOptionsTarget||active) as Chat|null;
  const loadAIChats=async()=>{
    try{
      const chats=await loadKarabozHistory(session.user.id);
      setAiChats(chats);
      setAiHistoryOpen(true);
    }catch(error:any){Alert.alert('Karaboz AI',error?.message||'Could not load local AI history.');}
  };
  const openAIChat=async(chatId:string)=>{
    try{
      const chats=await loadKarabozHistory(session.user.id);
      const chat=chats.find((item:any)=>item.id===chatId);
      if(!chat)throw new Error('This local chat was not found.');
      setTab('AI');
      setAiChatId(chatId);
      setAiMessages(chat.messages||[]);
      setAiHistoryOpen(false);
    }catch(error:any){Alert.alert('Karaboz AI',error?.message||'Could not open this AI chat.');}
  };
  const speakKarabozReply=async(text:string)=>{
    try{
      const voices=await Speech.getAvailableVoicesAsync();
      const voice=voices.find((item:any)=>/^ur(-|_)/i.test(item.language||''))||
        voices.find((item:any)=>/^hi(-|_)/i.test(item.language||''))||
        voices.find((item:any)=>/^en(-|_)/i.test(item.language||''));
      await Speech.stop();
      Speech.speak(text,{language:voice?.language||'ur-PK',voice:voice?.identifier,rate:0.94,pitch:1.0});
    }catch(error:any){console.warn('Karaboz voice output unavailable:',error?.message||error);}
  };
  const sendAIMessage=async(voiceTranscript?:string)=>{
    const raw=(typeof voiceTranscript==='string'?voiceTranscript:aiDraft).trim();
    if(!raw||aiBusy)return;
    setAiDraft('');
    const outgoingMessages=[...aiMessages,{role:'user',content:raw}];
    setAiMessages(outgoingMessages);
    setAiBusy(true);
    try{
      const model=await ensureKarabozModel((status,progress)=>{
        setAiRuntimeStatus(status as any);
        setAiDownloadProgress(progress);
      });
      setAiRuntimeStatus('ready');
      const reply=await generateKarabozReply(model,outgoingMessages,aiMode);
      const completed=[...outgoingMessages,{role:'assistant',content:reply}];
      setAiMessages(completed);
      const chatId=aiChatId||String(Date.now());
      setAiChatId(chatId);
      const existing=await loadKarabozHistory(session.user.id);
      const current=existing.find((item:any)=>item.id===chatId);
      const savedChat={
        id:chatId,
        title:current?.title||(raw.replace(/\s+/g,' ').slice(0,72)||'New Karaboz chat'),
        updatedAt:Date.now(),
        messages:completed.slice(-80)
      };
      const next=[savedChat,...existing.filter((item:any)=>item.id!==chatId)].slice(0,30);
      await saveKarabozHistory(session.user.id,next);
      setAiChats(next);
      if(aiVoiceEnabled)void speakKarabozReply(reply);
    }catch(error:any){
      setAiRuntimeStatus('error');
      setAiMessages(previous=>[...previous,{role:'assistant',content:'Karaboz AI: '+(error?.message||'The local AI could not start. Please check available storage and try again.')}]);
    }finally{setAiBusy(false);}
  };
  const startNewAIChat=()=>{
    setTab('AI');
    setAiChatRowDismissed(false);
    setAiChatId(null);
    setAiMessages([]);
    setAiHistoryOpen(false);
    setAiMode('chat');
    void Speech.stop();
  };
  const stopKarabozSpeechListeners=()=>{
    aiSpeechListenersRef.current.forEach((listener:any)=>{try{listener.remove();}catch{}});
    aiSpeechListenersRef.current=[];
  };
  const startKarabozVoiceInput=async()=>{
    if(aiListening){try{ExpoSpeechRecognitionModule.stop();}catch{};setAiListening(false);return;}
    try{
      if(!ExpoSpeechRecognitionModule.isRecognitionAvailable()||!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()){
        Alert.alert('Karaboz Voice','اس فون پر آف لائن آواز پہچاننے کی سہولت دستیاب نہیں۔ آپ لکھ کر سوال پوچھ سکتے ہیں۔');
        return;
      }
      if(Platform.OS==='android'){
        const locales=await ExpoSpeechRecognitionModule.getSupportedLocales({androidRecognitionServicePackage:'com.google.android.as'});
        const urduLocale=locales.locales.find((locale:string)=>locale.toLowerCase().startsWith('ur'));
        if(!urduLocale){
          Alert.alert('Urdu voice pack','اس فون کے آف لائن Speech Engine میں اردو دستیاب نہیں۔ آپ لکھ کر سوال پوچھ سکتے ہیں۔');
          return;
        }
        const installed=locales.installedLocales.some((locale:string)=>locale.toLowerCase()===urduLocale.toLowerCase());
        if(!installed){
          const download=await ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({locale:urduLocale});
          Alert.alert('Urdu offline voice pack',download.status==='opened_dialog'?'اردو کی آف لائن آواز کی فائل انسٹال کریں، پھر Karaboz کا مائیک دوبارہ دبائیں.':'اردو کی آف لائن آواز کی فائل تیار ہو گئی ہے۔ مائیک دوبارہ دبائیں۔');
          return;
        }
      }
      const permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if(!permission.granted){Alert.alert('Microphone permission','Karaboz needs microphone and speech-recognition permission to hear your question.');return;}
      stopKarabozSpeechListeners();
      aiSpeechListenersRef.current=[
        ExpoSpeechRecognitionModule.addListener('start',()=>setAiListening(true)),
        ExpoSpeechRecognitionModule.addListener('end',()=>setAiListening(false)),
        ExpoSpeechRecognitionModule.addListener('result',(event:any)=>{
          const transcript=event?.results?.[0]?.transcript;
          if(event?.isFinal&&typeof transcript==='string'&&transcript.trim()){
            stopKarabozSpeechListeners();
            setAiListening(false);
            void sendAIMessage(transcript.trim());
          }
        }),
        ExpoSpeechRecognitionModule.addListener('error',(event:any)=>{
          stopKarabozSpeechListeners();
          setAiListening(false);
          if(event?.error!=='aborted')Alert.alert('Karaboz Voice',event?.message||'Offline speech recognition is not available for this language on this phone.');
        })
      ];
      ExpoSpeechRecognitionModule.start({lang:'ur-PK',interimResults:true,continuous:false,requiresOnDeviceRecognition:true});
    }catch(error:any){stopKarabozSpeechListeners();setAiListening(false);Alert.alert('Karaboz Voice',error?.message||'Could not start the microphone.');}
  };
  useEffect(()=>{
    if(!session?.user?.id)return;
    let alive=true;
    void loadKarabozHistory(session.user.id).then(chats=>{if(alive)setAiChats(chats);}).catch(error=>console.warn('Local Karaboz history unavailable',error));
    return()=>{alive=false;stopKarabozSpeechListeners();void Speech.stop();};
  },[session?.user?.id]);
  const openKarabozAI=()=>{setTab('AI');setAiChatRowDismissed(false);if(aiChats.length)void openAIChat(aiChats[0].id);else startNewAIChat();};
  const pageTitle=tab==='Chats'?'Guftin':tab==='Magic'?'Magic Moments':tab==='AI'?'Karaboz AI':tab==='Updates'?'Updates':tab==='Channels'?'Channels':tab==='Hub'?'Shopping Store':tab==='Calls'?'Calls':'My Profile';
  const totalUnread=chats.reduce((sum:any,item:any)=>sum+(Number(item.unread)||0),0);

  if(authRestoring){
    return <SafeAreaView style={{flex:1,backgroundColor:C.paper,alignItems:'center',justifyContent:'center'}}>
      <GuftinLoader color={C.green} size="large"/>
      <Text style={{color:C.muted,marginTop:12}}>Restoring your Guftin session…</Text>
    </SafeAreaView>;
  }

  if(!session&&emailOtpPending){
    return <SafeAreaView style={{flex:1,backgroundColor:C.paper,padding:25,justifyContent:'center'}}>
      <StatusBar barStyle="dark-content"/>
      <ScrollView contentContainerStyle={{flexGrow:1,justifyContent:'center'}}>
        <View style={{alignItems:'center',marginBottom:34}}>
          <AnimatedBrandLogo size={78}/>
          <Heading>{otpPurpose==='recovery'?'Reset your password':'Verify your email'}</Heading>
          <Text style={{color:C.muted,marginTop:10,textAlign:'center',lineHeight:22}}>We sent a 6-digit {otpPurpose==='recovery'?'password reset':'verification'} code to</Text>
          <Text style={{color:C.ink,fontWeight:'800',marginTop:4}}>{email}</Text>
        </View>
        <Text style={{fontSize:23,fontWeight:'900',color:C.ink,marginBottom:8}}>Enter verification code</Text>
        <Text style={{color:C.muted,marginBottom:18,lineHeight:20}}>Enter the code from your email. Do not share it with anyone.</Text>
        <TextInput value={emailOtp} onChangeText={v=>{setEmailOtp(v.replace(/\D/g,'').slice(0,6));setAuthError('');}} placeholder="6-digit code" keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={6} style={{backgroundColor:C.white,borderRadius:15,padding:18,marginBottom:12,color:C.ink,fontSize:25,fontWeight:'800',letterSpacing:8,textAlign:'center'}}/>
        {otpPurpose==='recovery'?<>
          <TextInput value={newPassword} onChangeText={setNewPassword} placeholder="New password (at least 8 characters)" secureTextEntry autoCapitalize="none" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={confirmNewPassword} onChangeText={setConfirmNewPassword} placeholder="Confirm new password" secureTextEntry autoCapitalize="none" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:12,color:C.ink}}/>
        </>:null}
        {authError?<Text style={{color:C.red,fontSize:12,lineHeight:18,marginBottom:12}}>{authError}</Text>:null}
        <Btn disabled={otpBusy||emailOtp.length!==6||(otpPurpose==='recovery'&&(newPassword.length<8||newPassword!==confirmNewPassword))} onPress={verifyCurrentOtp} style={{backgroundColor:C.green,padding:17,borderRadius:16,alignItems:'center'}}>{otpBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>{otpPurpose==='recovery'?'Verify code & reset password':'Verify email'}</Text>}</Btn>
        <Btn disabled={otpBusy} onPress={resendCurrentOtp} style={{padding:16,alignItems:'center'}}><Text style={{color:C.green,fontWeight:'800'}}>Resend code</Text></Btn>
        <Btn disabled={otpBusy} onPress={()=>{setEmailOtpPending(false);setEmailOtp('');setNewPassword('');setConfirmNewPassword('');setAuthError('');}} style={{padding:12,alignItems:'center'}}><Text style={{color:C.muted,fontWeight:'700'}}>Back to sign in</Text></Btn>
      </ScrollView>
    </SafeAreaView>;
  }

  if(!session){
    return <SafeAreaView style={{flex:1,backgroundColor:C.paper,padding:25,justifyContent:'center'}}>
      <StatusBar barStyle="dark-content"/>
      <ScrollView contentContainerStyle={{flexGrow:1,justifyContent:'center'}}>
        <View style={{alignItems:'center',marginBottom:34}}>
          <AnimatedBrandLogo size={78}/>
          <Heading>Guftin</Heading>
          <Text style={{color:C.muted,marginTop:8}}>Your world. Your people. One place.</Text>
        </View>
        <Text style={{fontSize:23,fontWeight:'900',color:C.ink,marginBottom:8}}>{authMode==='signup'?'Create your Guftin account':'Welcome back'}</Text>
        <Text style={{color:C.muted,marginBottom:14,lineHeight:20}}>{authMode==='signup'?'Create your account using Gmail/email and password. Mobile number is optional.':'Sign in using your email and password.'}</Text>
        {authMode==='signup'?<>
          <TextInput value={fullName} onChangeText={setFullName} placeholder="Full name" autoCapitalize="words" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={email} onChangeText={setEmail} placeholder="Gmail / email address" keyboardType="email-address" autoCapitalize="none" autoComplete="email" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={username} onChangeText={v=>setUsername(v.toLowerCase().replace(/[^a-z0-9_]/g,''))} placeholder="Choose permanent username" autoCapitalize="none" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={password} onChangeText={setPassword} placeholder="Password (at least 8 characters)" secureTextEntry autoCapitalize="none" autoComplete="new-password" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={profilePhone} onChangeText={setProfilePhone} placeholder="Mobile number (Optional)" keyboardType="phone-pad" autoComplete="tel" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
        </>:<>
          <TextInput value={email} onChangeText={setEmail} placeholder="Gmail / email address" keyboardType="email-address" autoCapitalize="none" autoComplete="email" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
          <TextInput value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry autoCapitalize="none" autoComplete="password" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
        </>}
        {authError?<Text style={{color:C.red,fontSize:12,lineHeight:18,marginBottom:12}}>{authError}</Text>:null}
        {authMode==='login'?<Btn disabled={authBusy} onPress={requestPasswordReset} style={{padding:10,alignItems:'center'}}><Text style={{color:C.green,fontWeight:'800'}}>Forgot password?</Text></Btn>:null}
        <Btn disabled={authBusy} onPress={()=>authMode==='signup'?void signUpEmail():void signInEmail()} style={{backgroundColor:C.green,padding:17,borderRadius:16,alignItems:'center'}}>{authBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>{authMode==='signup'?'Create account':'Sign in'}</Text>}</Btn>
        <View style={{flexDirection:'row',alignItems:'center',marginTop:18,marginBottom:4}}>
          <View style={{flex:1,height:1,backgroundColor:C.line}}/>
          <Text style={{color:C.muted,fontSize:11,fontWeight:'700',paddingHorizontal:12}}>OR CONTINUE WITH</Text>
          <View style={{flex:1,height:1,backgroundColor:C.line}}/>
        </View>
        <Btn disabled={authBusy} onPress={()=>void signInWithGoogle()} style={{backgroundColor:C.white,borderWidth:1,borderColor:C.line,padding:16,borderRadius:16,alignItems:'center',marginTop:10,flexDirection:'row',justifyContent:'center'}}>
          {authBusy?<GuftinLoader color={C.green}/>:<><Text style={{fontSize:18,fontWeight:'900',color:'#4285F4',marginRight:10}}>G</Text><Text style={{color:C.ink,fontWeight:'900'}}>Continue with Google</Text></>}
        </Btn>
        <Btn onPress={()=>{setAuthMode(authMode==='signup'?'login':'signup');setAuthError('');setEmailOtpPending(false);}} style={{padding:16,alignItems:'center'}}><Text style={{color:C.green,fontWeight:'800'}}>{authMode==='signup'?'Already have an account? Sign in':'New to Guftin? Create account'}</Text></Btn>
        {authMode==='signup'?<Text style={{color:C.muted,fontSize:10,textAlign:'center',marginTop:8,lineHeight:16}}>Email verification is required for email signup. A mobile number is optional and is never used to sign in.</Text>:null}

      </ScrollView>
    </SafeAreaView>;
  }

  if(!profileReady){
    return <SafeAreaView style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:C.paper}}><GuftinLoader color={C.green}/><Text style={{color:C.muted,marginTop:10}}>Loading your account…</Text></SafeAreaView>;
  }

  if(!profile?.username){
    return <SafeAreaView style={{flex:1,backgroundColor:C.paper,padding:24,justifyContent:'center'}}>
      <StatusBar barStyle="dark-content"/>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1,justifyContent:'center'}}>
        <View style={{alignItems:'center',marginBottom:26}}><AnimatedBrandLogo size={70}/><Heading>Complete your Guftin profile</Heading></View>
        <Text style={{fontSize:22,fontWeight:'900',color:C.ink,marginBottom:8}}>Your account details</Text>
        <Text style={{color:C.muted,lineHeight:20,marginBottom:18}}>Choose a permanent username. Your mobile number is optional and does not need verification.</Text>
        <TextInput value={profileName} onChangeText={setProfileName} placeholder="Full name" autoCapitalize="words" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
        <TextInput value={profileUsername} onChangeText={v=>setProfileUsername(v.toLowerCase().replace(/[^a-z0-9_]/g,''))} placeholder="Username (3-24 characters)" autoCapitalize="none" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:10,color:C.ink}}/>
        <Text style={{fontSize:11,color:C.muted,marginBottom:14}}>Allowed: lowercase letters, numbers and underscore.</Text>
        <TextInput value={profilePhone} onChangeText={setProfilePhone} placeholder="Mobile number (Optional)" keyboardType="phone-pad" autoComplete="tel" style={{backgroundColor:C.white,borderRadius:15,padding:16,marginBottom:14,color:C.ink}}/>
        <Btn disabled={savingProfile} onPress={()=>void finishProfile()} style={{backgroundColor:C.green,padding:17,borderRadius:16,alignItems:'center'}}>{savingProfile?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save and continue</Text>}</Btn>
        <Btn onPress={()=>supabase.auth.signOut()} style={{padding:12,alignItems:'center'}}><Text style={{color:C.red,fontWeight:'700'}}>Sign out</Text></Btn>
      </ScrollView>
    </SafeAreaView>;
  }

  if(permissionSetupVisible&&session){
    const step=PERMISSION_SETUP_STEPS[permissionSetupStep];
    return <SafeAreaView style={{flex:1,backgroundColor:C.paper,paddingHorizontal:22}}>
      <StatusBar barStyle="dark-content"/>
      <ScrollView contentContainerStyle={{flexGrow:1,justifyContent:'center',paddingVertical:28}}>
        <View style={{alignItems:'center',marginBottom:26}}>
          <BrandLogo size={70}/>
          <Heading>Guftin setup</Heading>
          <Text style={{color:C.muted,fontSize:12,marginTop:7,textAlign:'center'}}>Set your device permissions</Text>
        </View>
        <Text style={{fontSize:23,fontWeight:'900',color:C.ink,marginBottom:8}}>Allow the features you want</Text>
        <Text style={{color:C.muted,fontSize:13,lineHeight:20,marginBottom:18}}>Allow notifications for message and incoming-call alerts. Microphone and camera access are requested only when you use voice messages or calls.</Text>
        <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
          <Text style={{fontSize:11,color:C.green,fontWeight:'900'}}>STEP {permissionSetupStep+1} OF {PERMISSION_SETUP_STEPS.length}</Text>
          <Text style={{fontSize:11,color:C.muted}}>{Math.round(((permissionSetupStep+1)/PERMISSION_SETUP_STEPS.length)*100)}%</Text>
        </View>
        <View style={{height:7,backgroundColor:'#dcebe4',borderRadius:8,overflow:'hidden',marginBottom:20}}>
          <View style={{height:7,width:((((permissionSetupStep+1)/PERMISSION_SETUP_STEPS.length)*100)+'%') as any,backgroundColor:C.green,borderRadius:8}}/>
        </View>
        <View style={{backgroundColor:C.white,borderRadius:22,padding:22,borderWidth:1,borderColor:C.line}}>
          <Text style={{fontSize:39,marginBottom:12}}>{step.icon}</Text>
          <Text style={{fontSize:21,fontWeight:'900',color:C.ink,marginBottom:8}}>{step.title}</Text>
          <Text style={{fontSize:13,color:C.muted,lineHeight:20}}>{step.description}</Text>
          {permissionSetupNotice?<Text style={{fontSize:11,color:C.muted,lineHeight:17,marginTop:15}}>{permissionSetupNotice}</Text>:null}
        </View>
        <View style={{flexDirection:'row',gap:10,marginTop:22}}>
          <Btn disabled={permissionSetupBusy} onPress={()=>void skipPermissionSetupStep()} style={{flex:1,padding:15,borderRadius:14,alignItems:'center',backgroundColor:C.white,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.ink,fontWeight:'800'}}>Not now</Text>
          </Btn>
          <Btn disabled={permissionSetupBusy} onPress={()=>void requestPermissionSetupStep()} style={{flex:1,padding:15,borderRadius:14,alignItems:'center',backgroundColor:C.green}}>
            {permissionSetupBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Allow</Text>}
          </Btn>
        </View>
        <Btn disabled={permissionSetupBusy} onPress={()=>void finishPermissionSetup()} style={{paddingVertical:14,paddingHorizontal:12,alignItems:'center',marginTop:7}}>
          <Text style={{color:C.green,fontWeight:'900'}}>Skip setup for now</Text>
        </Btn>
        <Text style={{fontSize:10,color:C.muted,textAlign:'center',lineHeight:16,marginTop:8}}>Android controls permission grants. Guftin asks for microphone or camera access only when you start a feature that needs it.</Text>
      </ScrollView>
    </SafeAreaView>;
  }

  if(liveCall){
    return <SecureLiveKitRoom
      liveCall={liveCall}
      sessionUserId={session.user.id}
      onConnected={()=>{
        if(Platform.OS==='android'&&liveCall.nativeIncomingCall){
          try{RNCallKeep.setCurrentCallActive(liveCall.id);}
          catch(nativeStateError:any){console.warn('Android incoming call active-state sync:',nativeStateError?.message||nativeStateError);}
        }
      }}
      onDisconnected={()=>void endCall(liveCall.id)}
      onHangUp={()=>endCall(liveCall.id)}
    />;
  }

  if(incomingCall&&Platform.OS!=='android'){
    return <CallLobbyScreen
      call={incomingCall}
      mode="incoming"
      busy={!!pendingCallAccept&&pendingCallAccept.id===incomingCall.id}
      onAccept={()=>void acceptCallWhenReady(incomingCall)}
      onDecline={()=>void respondToCall(incomingCall,'declined')}
    />;
  }

  if(outgoingCall){
    return <CallLobbyScreen
      call={outgoingCall}
      mode="outgoing"
      onCancel={()=>void endCall(outgoingCall.id)}
    />;
  }

  if(active&&liveverseOpen){
    return <SafeAreaView edges={['top','left','right','bottom']} style={{flex:1,backgroundColor:'#07131f'}}>
      <StatusBar barStyle="light-content" backgroundColor="#07131f"/>
      <LiveverseScreen chatId={active.id} chatTitle={active.name} chatKind={active.kind}
        userId={session.user.id} onClose={()=>setLiveverseOpen(false)}/>
    </SafeAreaView>;
  }

  if(active){
    const list=messages[active.id]||[];
    const officialReadOnly=!!active.isOfficialDirect&&session.user.id!==officialOwnerId&&!active.officialApiEnabled;
    const officialApiNeedsEnable=false;
    return <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':'height'} keyboardVerticalOffset={Platform.OS==='ios'?insets.top:0}>
      <SafeAreaView edges={chatKeyboardVisible?['top','left','right']:['top','left','right','bottom']} style={{flex:1,backgroundColor:(CHAT_THEME_PRESETS[chatThemeKey]||CHAT_THEME_PRESETS.classic).background}}>
      <StatusBar barStyle="light-content" backgroundColor="#078b55"/>
      <View style={{minHeight:82,backgroundColor:'#079b5b',flexDirection:'row',alignItems:'center',gap:4,paddingHorizontal:8,paddingVertical:7,borderBottomLeftRadius:20,borderBottomRightRadius:20,elevation:8,shadowColor:'#075b3b',shadowOpacity:.22,shadowRadius:10,shadowOffset:{width:0,height:4}}}>
        {selectedMessage?<><Btn onPress={()=>setSelectedMessage(null)} style={{width:34,height:42,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:25,color:'#fff'}}>×</Text></Btn><Text style={{flex:1,color:'#fff',fontWeight:'900',fontSize:12}}>1 selected</Text><Btn onPress={()=>openForwardPicker(selectedMessage)} style={{paddingHorizontal:5,paddingVertical:7,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:18,color:'#fff'}}>➦</Text><Text style={{fontSize:8,color:'#fff',fontWeight:'900'}}>Forward</Text></Btn><Btn onPress={()=>{setSelectedMessage(null);void shareSelectedMessage('Share');}} style={{paddingHorizontal:5,paddingVertical:7,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:18,color:'#fff'}}>↗</Text><Text style={{fontSize:8,color:'#fff',fontWeight:'900'}}>Share</Text></Btn><Btn onPress={()=>{const target=selectedMessage;setSelectedMessage(null);void deleteMessage(target);}} style={{paddingHorizontal:5,paddingVertical:7,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:18,color:'#fff'}}>▤</Text><Text style={{fontSize:8,color:'#fff',fontWeight:'900'}}>Delete</Text></Btn></>:<>
        <Btn onPress={()=>{Keyboard.dismiss();setActive(null);}} style={{padding:0,width:36,height:40,alignItems:'center',justifyContent:'center',borderRadius:20,backgroundColor:'#ffffff24',borderWidth:1,borderColor:'#ffffff38'}}><Text style={{fontSize:21,lineHeight:25,color:'#fff',fontWeight:'700'}}>←</Text></Btn>
        <View style={{padding:2,borderRadius:25,borderWidth:2,borderColor:'#b8f1c6',marginLeft:5}}><Avatar label={active.avatar} color={active.color} size={42} online={active.online} uri={active.avatarUrl}/></View>
        <Btn onPress={()=>active.kind==='channel'?showChannelOptions():void openChatDetails()} style={{flex:1,minWidth:0,marginLeft:8,marginRight:4,alignItems:'flex-start',justifyContent:'center'}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:4,width:'100%'}}><Text numberOfLines={1} ellipsizeMode="tail" style={{fontWeight:'600',fontSize:16,lineHeight:20,color:'#fff',flex:1,flexShrink:1}}>{active.name}</Text>{active.isOfficial||active.isOfficialBadge?<OfficialTickBadge/>:active.isVerified?<VerifiedBadge label="Verified channel"/>:null}</View>
        </Btn>

        {['direct','group'].includes(active.kind)&&!active.isSelfChat?(outgoingCall?<Btn onPress={()=>void endCall(outgoingCall.id)} style={{backgroundColor:'#fde8e8',borderRadius:13,width:40,height:40,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#f3c6c6'}}><Text style={{fontSize:10,fontWeight:'900',color:C.red}}>End</Text></Btn>:<Btn accessibilityRole="button" accessibilityLabel="Call options" disabled={callBusy} onPress={()=>setCallMenuOpen(true)} style={{backgroundColor:'#c91738',borderRadius:22,width:44,height:44,alignItems:'center',justifyContent:'center',opacity:callBusy?0.5:1,borderWidth:1.5,borderColor:'#ffd27c',marginLeft:2,elevation:4,shadowColor:'#7f1028',shadowOpacity:.22,shadowRadius:5,shadowOffset:{width:0,height:2}}}><PremiumCallIcon type="voice" size={30}/></Btn>):null}
        <Btn onPress={()=>{if(active.kind==='channel')showChannelOptions();else{setChatOptionsMode('full');setChatOptionsTarget(active);setChatOptionsOpen(true);}}} style={{width:35,height:40,borderRadius:20,alignItems:'center',justifyContent:'center',backgroundColor:'#ffffff20',marginLeft:3}}><Text style={{fontSize:23,fontWeight:'800',color:'#fff'}}>⋮</Text></Btn>
        </>}
      </View>
      <DismissibleModal visible={callMenuOpen} transparent animationType="fade" onRequestClose={()=>setCallMenuOpen(false)}>
        <View style={{flex:1,backgroundColor:'#0003',alignItems:'flex-end',justifyContent:'flex-start',paddingTop:insets.top+112,paddingHorizontal:12}}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close call options" activeOpacity={1} onPress={()=>setCallMenuOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
          <View style={{width:238,maxWidth:'90%',backgroundColor:'#fffdf8',borderRadius:19,padding:12,borderWidth:1,borderColor:'#cdebd8',elevation:18,shadowColor:'#064b32',shadowOpacity:.25,shadowRadius:16,shadowOffset:{width:0,height:7}}}>
            <Text style={{fontSize:13,fontWeight:'900',color:C.ink,marginBottom:8}}>Choose call type</Text>
            <Btn disabled={callBusy} onPress={()=>{setCallMenuOpen(false);void startCall('voice');}} style={{flexDirection:'row',alignItems:'center',gap:11,padding:11,borderRadius:13,backgroundColor:'#fff1f3',marginBottom:7,opacity:callBusy?0.5:1}}>
              <PremiumCallIcon type="voice" size={38}/>
              <View style={{flex:1}}><Text style={{color:C.ink,fontSize:13,fontWeight:'900'}}>Voice call</Text><Text style={{color:C.muted,fontSize:10,marginTop:2}}>Start an audio-only call</Text></View>
            </Btn>
            <Btn disabled={callBusy} onPress={()=>{setCallMenuOpen(false);void startCall('video');}} style={{flexDirection:'row',alignItems:'center',gap:11,padding:11,borderRadius:13,backgroundColor:'#fff0f3',marginBottom:7,opacity:callBusy?0.5:1}}>
              <PremiumCallIcon type="video" size={38}/>
              <View style={{flex:1}}><Text style={{color:C.ink,fontSize:13,fontWeight:'900'}}>Video call</Text><Text style={{color:C.muted,fontSize:10,marginTop:2}}>Start a video conversation</Text></View>
            </Btn>
            <Btn disabled={callBusy} onPress={()=>{setCallMenuOpen(false);setLiveverseOpen(true);}} style={{flexDirection:'row',alignItems:'center',gap:11,padding:11,borderRadius:13,backgroundColor:'#e8f8f3',opacity:callBusy?0.5:1}}>
              <View style={{width:38,height:38,borderRadius:12,backgroundColor:'#c9f4e6',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:20,color:'#087f65'}}>♫</Text></View>
              <View style={{flex:1}}><Text style={{color:C.ink,fontSize:13,fontWeight:'900'}}>LIVEVERSE</Text><Text style={{color:C.muted,fontSize:10,marginTop:2}}>Open the live voice room</Text></View>
            </Btn>
          </View>
        </View>
      </DismissibleModal>
      {!isOnline?<View style={{backgroundColor:'#fff1d6',paddingHorizontal:14,paddingVertical:8}}><Text style={{color:'#815500',fontSize:11,fontWeight:'800',textAlign:'center'}}>You are offline · Showing saved messages. Sending is unavailable.</Text></View>:null}
      <View pointerEvents="none" style={{position:'absolute',left:0,right:0,top:92,bottom:70,opacity:.12,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:34,lineHeight:76,color:'#c8bda9',letterSpacing:12,textAlign:'center'}}>♡　✉　☻　⌁
　☆　◉　➤　♡
✉　☻　☆　⌁　◉
　♡　➤　✉　☻</Text></View>
      <FlatList ref={chatMessagesListRef} data={list} keyExtractor={m=>m.id} onContentSizeChange={()=>{if(chatInitialScrollPendingRef.current===active.id&&list.length){chatMessagesListRef.current?.scrollToEnd({animated:false});chatInitialScrollPendingRef.current=null;}}} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS==='ios'?'interactive':'on-drag'} style={{flex:1,backgroundColor:'transparent'}} contentContainerStyle={{padding:16,gap:13,flexGrow:1,justifyContent:list.length?'flex-end':'center'}}
        ListHeaderComponent={active.kind==='group'&&(groupPolls.length>0||groupEvents.length>0||groupCollabLoading)?<View style={{gap:10,marginBottom:10}}>{groupCollabLoading?<GuftinLoader color={C.green}/>:null}{groupPolls.map(poll=><View key={poll.id} style={{backgroundColor:C.white,borderWidth:1,borderColor:C.line,borderRadius:15,padding:13}}><Text style={{fontSize:13,fontWeight:'900',color:C.ink}}>{poll.question}</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>{poll.allows_multiple?'Multiple choices allowed':'Choose one option'} · {poll.kc_poll_votes?.length||0} votes</Text>{poll.options.map((option:any)=><Btn key={option.id} disabled={!!poll.closed_at||poll.myVoteOptionIds.includes(option.id)||!!poll.myVoteOptionIds.length&&!poll.allows_multiple} onPress={()=>void voteInGroupPoll(poll.id,option.id)} style={{backgroundColor:poll.myVoteOptionIds.includes(option.id)?C.mint:C.paper,borderRadius:10,padding:10,marginTop:7,alignItems:'flex-start'}}><Text style={{color:C.ink,fontSize:12,fontWeight:'800'}}>{option.label}　·　{option.voteCount}</Text></Btn>)}{poll.closed_at?<Text style={{fontSize:10,color:C.muted,marginTop:7}}>Poll closed</Text>:poll.creator_id===session?.user?.id?<Btn onPress={()=>Alert.alert('Close this poll?','Members will no longer be able to vote.',[{text:'Keep open',style:'cancel'},{text:'Close poll',style:'destructive',onPress:()=>void (async()=>{try{await upgrade20.closePoll(poll.id);await loadGroupPolls(active.id);}catch(error:any){Alert.alert('Poll not closed',error?.message||'Please try again.');}})()}])} style={{alignSelf:'flex-end',padding:7,marginTop:7}}><Text style={{fontSize:10,color:C.red,fontWeight:'900'}}>Close poll</Text></Btn>:null}</View>)}{groupEvents.map(event=><View key={event.id} style={{backgroundColor:C.white,borderWidth:1,borderColor:C.line,borderRadius:15,padding:13}}><Text style={{fontSize:13,fontWeight:'900',color:C.ink}}>{event.title}</Text><Text style={{fontSize:10,color:C.muted,marginTop:4}}>{new Date(event.starts_at).toLocaleString()} · Reminder {event.reminder_minutes} min before</Text>{event.details?<Text style={{fontSize:12,color:C.ink,marginTop:7}}>{event.details}</Text>:null}<Text style={{fontSize:10,color:C.muted,marginTop:7}}>{(event.kc_group_event_rsvps||[]).filter((r:any)=>r.response==='going').length} going · {(event.kc_group_event_rsvps||[]).filter((r:any)=>r.response==='maybe').length} maybe</Text><View style={{flexDirection:'row',gap:6,marginTop:9}}>{(['going','maybe','not_going'] as const).map(response=><Btn key={response} onPress={()=>void respondToGroupEvent(event.id,response)} style={{flex:1,padding:8,borderRadius:9,backgroundColor:(event.kc_group_event_rsvps||[]).some((r:any)=>r.user_id===session?.user?.id&&r.response===response)?C.mint:C.paper,alignItems:'center'}}><Text style={{fontSize:10,color:C.green,fontWeight:'900'}}>{response==='going'?'Going':response==='maybe'?'Maybe':'No'}</Text></Btn>)}</View>{event.creator_id===session?.user?.id?<Btn onPress={()=>cancelGroupEvent(event.id)} style={{marginTop:7,padding:7,alignSelf:'flex-end'}}><Text style={{fontSize:10,color:C.red,fontWeight:'900'}}>Cancel event</Text></Btn>:null}</View>)}</View>:null}
        ListEmptyComponent={<Text style={{textAlign:'center',color:C.muted}}>No messages yet. Send the first message.</Text>}
        renderItem={({item})=><TouchableOpacity activeOpacity={1} onLongPress={()=>{Keyboard.dismiss();setSelectedMessage(item);}} delayLongPress={420} style={{alignSelf:item.mine?'flex-end':'flex-start',maxWidth:'86%',backgroundColor:selectedMessage?.id===item.id?'#e4f7e9':item.mine?(CHAT_THEME_PRESETS[chatThemeKey]||CHAT_THEME_PRESETS.classic).outgoing:(CHAT_THEME_PRESETS[chatThemeKey]||CHAT_THEME_PRESETS.classic).incoming,paddingHorizontal:16,paddingVertical:13,borderRadius:23,borderBottomRightRadius:item.mine?6:23,borderTopLeftRadius:item.mine?23:6,borderWidth:selectedMessage?.id===item.id?1.5:1,borderColor:selectedMessage?.id===item.id?'#16a45c':item.mine?'#b7e9a2':'#eeeae3',elevation:2,shadowColor:'#8c806c',shadowOpacity:.10,shadowRadius:4,shadowOffset:{width:0,height:2}}}>
          {selectedMessage?.id===item.id&&!item.pending&&!item.deleted_at?<View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-around',gap:4,marginBottom:10,paddingHorizontal:7,paddingVertical:6,borderRadius:20,backgroundColor:'#c9f2d5',borderWidth:1,borderColor:'#9bdfb2'}}>{MESSAGE_REACTION_CHOICES.map(emoji=><Btn key={emoji} onPress={()=>{void toggleMessageReaction(item,emoji).then(()=>setSelectedMessage(null));}} style={{width:32,height:32,borderRadius:16,backgroundColor:'#e8faed',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:19}}>{emoji}</Text></Btn>)}</View>:null}
          {item.deleted_at?<Text style={{fontSize:12,color:C.muted,fontStyle:'italic'}}>This message was deleted</Text>:parseMagicMomentCard(item.body)?<View style={{width:255,maxWidth:'100%',backgroundColor:'#073d2d',borderRadius:18,borderWidth:1.5,borderColor:'#e3bd57',padding:13,overflow:'hidden'}}>
             <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{fontSize:9,color:'#f8dfa0',fontWeight:'900',letterSpacing:1}}>✦ GUFTIN MAGIC MOMENT</Text><Text style={{fontSize:19}}>{parseMagicMomentCard(item.body).kind==='wedding_anniversary'?'💍':'🎂'}</Text></View>
             <Text style={{fontSize:19,fontWeight:'900',color:'#fff7d8',marginTop:12}}>{parseMagicMomentCard(item.body).kind==='wedding_anniversary'?'Wedding Anniversary':'Birthday Surprise'}</Text>
             <Text style={{fontSize:16,fontWeight:'900',color:'#ffdc7e',marginTop:4}}>{parseMagicMomentCard(item.body).personName||parseMagicMomentCard(item.body).title}</Text>
             {parseMagicMomentCard(item.body).age?<Text style={{fontSize:12,color:'#fff7d8',marginTop:4}}>Turning {parseMagicMomentCard(item.body).age}</Text>:null}
             {parseMagicMomentCard(item.body).anniversaryYears?<Text style={{fontSize:12,color:'#fff7d8',marginTop:4}}>{parseMagicMomentCard(item.body).anniversaryYears} Years of Love</Text>:null}
             {parseMagicMomentCard(item.body).eventDate?<Text style={{fontSize:11,color:'#f6e8c3',marginTop:8}}>📅 {new Date(parseMagicMomentCard(item.body).eventDate+'T12:00:00').toLocaleDateString()}</Text>:null}
             {parseMagicMomentCard(item.body).revealAt?<Text style={{fontSize:11,color:'#f6e8c3',marginTop:4}}>⏰ Surprise at {new Date(parseMagicMomentCard(item.body).revealAt).toLocaleString()}</Text>:null}
             <Text style={{fontSize:11,color:'#fff7d8',lineHeight:17,marginTop:10}}>You are invited to help prepare a special surprise. Open the shared room to add wishes, photos and memories.</Text>
             <Btn onPress={()=>{setPendingMagicMomentId(parseMagicMomentCard(item.body).momentId);setTab('Magic');setActive(null);}} style={{marginTop:12,backgroundColor:'#f5cf64',borderRadius:13,paddingVertical:12,borderWidth:1,borderColor:'#fff0ba'}}><Text style={{color:'#123827',fontWeight:'900',fontSize:13}}>✨ Join Surprise →</Text></Btn>
           </View>:item.body?.startsWith(HOLOSPACE_INVITE_PREFIX)?<View style={{minWidth:220,maxWidth:260,backgroundColor:C.paper,borderRadius:13,padding:12,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:10,color:C.green,fontWeight:'900',letterSpacing:1}}>GUFTIN HOLOSPACE</Text>
            <Text style={{fontSize:16,color:C.ink,fontWeight:'900',marginTop:5}}>{(()=>{try{return JSON.parse((item.body||'').slice(HOLOSPACE_INVITE_PREFIX.length)).name||'Shared room';}catch{return 'Shared room';}})()}</Text>
            <Text style={{fontSize:10,color:C.muted,marginTop:4}}>A private room invitation from a Guftin chat</Text>
            <Btn onPress={()=>void (async()=>{try{const data=JSON.parse((item.body||'').slice(HOLOSPACE_INVITE_PREFIX.length));await holoClient.acceptInvitation(data.room_id);await loadHoloSpaces();setTab('HoloSpace');setHoloView('mine');Alert.alert('Joined HoloSpace','The room is now in your spaces.');}catch(error:any){Alert.alert('Could not join room',error?.message||'Please try again.');}})()} style={{backgroundColor:C.green,padding:10,borderRadius:9,alignItems:'center',marginTop:9}}><Text style={{color:'#fff',fontWeight:'900'}}>Join HoloSpace</Text></Btn>
          </View>:item.message_type==='image'&&item.attachment_url?<Image source={{uri:item.attachment_url}} style={{width:210,height:210,borderRadius:12}} resizeMode="cover"/>:item.message_type==='video'&&item.attachment_url?<VideoBubble uri={item.attachment_url}/>:item.message_type==='audio'&&item.attachment_url?<AudioBubble uri={item.attachment_url}/>:item.message_type==='file'&&item.attachment_url?<View style={{minWidth:225,maxWidth:270,backgroundColor:C.paper,borderRadius:13,padding:12}}>
            <Text style={{fontSize:25,color:C.green}}>▤</Text>
            <Text numberOfLines={2} style={{fontSize:13,fontWeight:'900',color:C.ink,marginTop:5}}>{item.body||'Document'}</Text>
            <Text style={{fontSize:10,color:C.muted,marginTop:3}}>{getDocumentMimeType(item.body||'').replace('application/','').replace('vnd.openxmlformats-officedocument.','')}</Text>
            <Btn onPress={()=>void Sharing.shareAsync(item.attachment_url!,{mimeType:getDocumentMimeType(item.body||''),dialogTitle:item.body||'Share document'})} style={{marginTop:10,padding:10,borderRadius:10,backgroundColor:C.mint,alignSelf:'flex-start'}}>
              <Text style={{color:C.green,fontWeight:'900',fontSize:11}}>Open / Share document</Text>
            </Btn>
          </View>:<Text style={{color:C.ink,fontSize:14,lineHeight:21}}>{item.body||'Attachment'}</Text>}
          {!item.deleted_at&&['image','video'].includes(item.message_type)&&item.attachment_url?<Btn onPress={()=>void saveMediaToGallery(item)} style={{marginTop:7,paddingVertical:6,paddingHorizontal:9,borderRadius:9,backgroundColor:C.paper,alignSelf:'flex-start'}}><Text style={{fontSize:11,color:C.green,fontWeight:'800'}}>↓ Save to gallery</Text></Btn>:null}
          <Text style={{textAlign:'right',fontSize:9,color:C.muted,marginTop:5}}>
            {timeLabel(item.created_at)}{item.edited_at?' · Edited':''}{item.pending?(mediaTransferStatus[item.id]?' · '+mediaTransferStatus[item.id]:isOnline?' · Sending…':' · Queued offline'):item.mine ? " · " + (showReadReceipts && peerLastReadAt && new Date(peerLastReadAt).getTime() >= new Date(item.created_at).getTime() ? "✓✓ Read" : deliveredByMessage[item.id] ? "✓✓ Delivered" : "✓ Sent") : ""}
          </Text>
          {item.pending?<Btn onPress={()=>{void flushPendingMessagesRef.current?.(true);void flushPendingMediaRef.current?.(true);}} style={{marginTop:6,alignSelf:'flex-end',paddingHorizontal:10,paddingVertical:5,borderRadius:9,backgroundColor:C.mint}}><Text style={{fontSize:10,color:C.green,fontWeight:'900'}}>↻ Retry sending</Text></Btn>:null}
          {!item.pending&&!item.deleted_at?<View style={{flexDirection:'row',flexWrap:'wrap',gap:5,marginTop:8,justifyContent:item.mine?'flex-end':'flex-start'}}>{Object.entries((messageReactions[item.id]||[]).reduce((acc:any,row:any)=>{acc[row.reaction]=(acc[row.reaction]||0)+1;return acc;},{})).map(([emoji,count]:any)=><Btn key={emoji} onPress={()=>void toggleMessageReaction(item,emoji)} style={{paddingHorizontal:8,paddingVertical:4,borderRadius:13,backgroundColor:(messageReactions[item.id]||[]).some(row=>row.user_id===session?.user?.id&&row.reaction===emoji)?'#d8f5e5':C.paper,borderWidth:1,borderColor:C.line}}><Text style={{fontSize:12}}>{emoji} {count}</Text></Btn>)}</View>:null}

        </TouchableOpacity>}/>
      <View style={{paddingHorizontal:10,paddingVertical:10,backgroundColor:'#fff',borderTopLeftRadius:24,borderTopRightRadius:24,borderTopWidth:1,borderColor:'#eee8df',elevation:6,shadowColor:'#8c806c',shadowOpacity:.12,shadowRadius:8,shadowOffset:{width:0,height:-3}}}>
        {officialReadOnly
          ?<Text style={{textAlign:'center',fontSize:12,color:C.muted,fontWeight:'800',paddingVertical:12}}>Replies are OFF for this account. Only Guftin Official can send messages here.</Text>
          :officialApiNeedsEnable
            ?<Text style={{textAlign:'center',fontSize:12,color:C.muted,fontWeight:'800',paddingVertical:12}}>Message sending is only available from Guftin Official after API Communication is turned ON.</Text>
            :(active.kind==='channel'||active.kind==='announcement')&&!active.isChannelOwner
              ?<Text style={{textAlign:'center',fontSize:12,color:C.muted,fontWeight:'800',paddingVertical:12}}>{active.kind==='announcement'?'Only the community owner can post announcements.':'Only the channel owner can publish updates.'}</Text>
              :voiceComposerMode!=='idle'
                ?<View style={{minHeight:58,flexDirection:'row',alignItems:'center',gap:8,backgroundColor:voiceComposerMode==='cancelling'?'#fff0f0':'#f5fbf7',borderRadius:29,paddingHorizontal:12,borderWidth:1,borderColor:voiceComposerMode==='cancelling'?'#f3b9b9':'#cfe9d9'}}>
                  <View style={{width:38,height:38,borderRadius:20,backgroundColor:voiceComposerMode==='cancelling'?'#ffe0e0':voiceComposerMode==='ready'?'#e2f2e8':'#087e55',alignItems:'center',justifyContent:'center'}}>
                    <Text style={{fontSize:18,color:voiceComposerMode==='cancelling'?C.red:voiceComposerMode==='ready'?C.green:'#fff'}}>{voiceComposerMode==='cancelling'?'🗑':voiceComposerMode==='ready'?'♫':voiceComposerMode==='locked'?'🔒':'●'}</Text>
                  </View>
                  <View style={{flex:1,minWidth:0}}>
                    <Text numberOfLines={1} style={{fontSize:12,fontWeight:'900',color:voiceComposerMode==='cancelling'?C.red:C.ink}}>
                      {voiceComposerMode==='cancelling'?'Release to discard voice message':voiceComposerMode==='ready'?'Voice message ready to send':voiceComposerMode==='locked'?'Recording locked':'Recording voice message'}
                    </Text>
                    <Text style={{fontSize:10,color:C.muted,marginTop:3}}>
                      {voiceComposerMode==='cancelling'?'This recording will be deleted, not sent':voiceComposerMode==='ready'?'You can send it or delete it':String(Math.floor(voiceElapsedMs/60000)).padStart(2,'0')+':'+String(Math.floor((voiceElapsedMs%60000)/1000)).padStart(2,'0')+(voiceComposerMode==='locked'?' · Locked · Stop or Send':' · Slide right to lock · slide down to cancel')}
                    </Text>
                  </View>
                  {voiceComposerMode==='locked'?<>
                    <Btn disabled={recordingBusy} onPress={()=>void stopVoiceRecording('save')} style={{paddingHorizontal:10,paddingVertical:10,borderRadius:18,backgroundColor:'#e8f1eb'}}><Text style={{fontSize:11,color:C.ink,fontWeight:'900'}}>■ Stop</Text></Btn>
                    <Btn disabled={recordingBusy} onPress={()=>void stopVoiceRecording('send')} style={{width:42,height:42,borderRadius:22,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}>{recordingBusy?<GuftinLoader color="#fff"/>:<Text style={{fontSize:18,color:'#fff'}}>➤</Text>}</Btn>
                    <Btn disabled={recordingBusy} onPress={()=>void stopVoiceRecording('discard')} style={{width:38,height:38,borderRadius:20,backgroundColor:'#ffeded',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:17,color:C.red}}>🗑</Text></Btn>
                  </>:null}
                  {voiceComposerMode==='ready'?<>
                    <Btn disabled={recordingBusy||!voicePendingUri} onPress={()=>void stopVoiceRecording('send')} style={{width:44,height:44,borderRadius:22,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}>{recordingBusy?<GuftinLoader color="#fff"/>:<Text style={{fontSize:18,color:'#fff'}}>➤</Text>}</Btn>
                    <Btn disabled={recordingBusy} onPress={()=>void stopVoiceRecording('discard')} style={{width:40,height:40,borderRadius:21,backgroundColor:'#ffeded',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:18,color:C.red}}>🗑</Text></Btn>
                  </>:null}
                </View>
                :<View style={{flexDirection:'row',alignItems:'center',gap:8}}>
                  <View style={{flex:1,minHeight:54,flexDirection:'row',alignItems:'center',backgroundColor:'#fff',borderRadius:29,paddingHorizontal:10,borderWidth:1,borderColor:'#e9e9e9',elevation:1}}>
                    <Btn onPress={()=>setChatToolsOpen(true)} style={{width:34,height:40,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:23,color:'#69736d'}}>☻</Text></Btn>
                    <TextInput editable={true} value={draft} onChangeText={setDraft} onFocus={()=>{requestAnimationFrame(()=>chatMessagesListRef.current?.scrollToEnd({animated:true}));}} placeholder={!isOnline?'Offline · message will send when connected':active.kind==='channel'?'Write a channel update…':active.kind==='announcement'?'Write a community announcement…':'Message'} multiline maxLength={4000} style={{flex:1,minHeight:42,maxHeight:105,paddingHorizontal:7,paddingVertical:9,color:C.ink,fontSize:15,textAlignVertical:'center'}}/>
                    {active.kind!=='announcement'?<Btn disabled={mediaPreparing} onPress={()=>setAttachmentTrayOpen(v=>!v)} style={{width:34,height:42,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:22,color:'#69736d'}}>📎</Text></Btn>:null}
                    {active.kind!=='announcement'?<Btn disabled={mediaPreparing} onPress={()=>void (async()=>{
                      const permission=await ImagePicker.requestCameraPermissionsAsync();
                      if(!permission.granted){Alert.alert('Permission needed','Allow camera access to take a photo.');return;}
                      const result=await ImagePicker.launchCameraAsync({mediaTypes:['images'],quality:.9});
                      if(!result.canceled&&result.assets?.[0])await sendPhotosVideos(result.assets[0]);
                    })()} style={{width:34,height:42,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:22,color:'#69736d'}}>📷</Text></Btn>:null}
                    {active.kind!=='channel'&&active.kind!=='announcement'?<Btn disabled={scheduleBusy||sending} onPress={openScheduleComposer} style={{width:32,height:40,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:21,color:C.green}}>◷</Text></Btn>:null}
                  </View>
                  {active.kind!=='channel'&&active.kind!=='announcement'&&!draft.trim()
                    ?<View {...voiceMicResponder.panHandlers} accessible accessibilityRole="button" accessibilityLabel="Hold to record a voice message. Slide right to lock or slide down to cancel." style={{width:56,height:56,borderRadius:29,backgroundColor:C.green,alignItems:'center',justifyContent:'center',elevation:3,borderWidth:1,borderColor:'#5cc99a'}}>
                      <Text style={{fontSize:25,color:'#fff'}}>🎙</Text>
                    </View>
                    :<Btn disabled={!draft.trim()||sending} onPress={()=>{void sendMessage();}} style={{backgroundColor:draft.trim()?'#08a96b':'#d8e5dc',width:56,height:56,borderRadius:29,alignItems:'center',justifyContent:'center',elevation:3}}>
                      {sending&&(active.kind==='channel'||active.kind==='announcement')?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontSize:22}}>➤</Text>}
                    </Btn>}
                </View>}
      </View>
      {attachmentTrayOpen&&active.kind!=='channel'&&active.kind!=='announcement'&&!officialReadOnly&&!officialApiNeedsEnable?<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:'row',alignItems:'center',gap:8,paddingVertical:13,paddingHorizontal:9}} style={{backgroundColor:'#fff',borderTopWidth:1,borderColor:'#f0eee9',borderBottomLeftRadius:24,borderBottomRightRadius:24}}>{[{label:'Gallery',icon:'▧',color:'#7650d8',action:()=>void sendPhotosVideos()},{label:'Camera',icon:'◉',color:'#1878d8',action:()=>void (async()=>{const p=await ImagePicker.requestCameraPermissionsAsync();if(!p.granted){Alert.alert('Permission needed','Allow camera access to take a photo.');return;}const r=await ImagePicker.launchCameraAsync({mediaTypes:['images'],quality:.85});if(!r.canceled&&r.assets?.[0])await sendPhotosVideos(r.assets[0]);})()},{label:'Video',icon:'▶',color:'#dc4773',action:()=>void (async()=>{const p=await ImagePicker.requestCameraPermissionsAsync();if(!p.granted){Alert.alert('Permission needed','Allow camera access to record video.');return;}const r=await ImagePicker.launchCameraAsync({mediaTypes:['videos'],videoMaxDuration:60});if(!r.canceled&&r.assets?.[0])await sendPhotosVideos(r.assets[0]);})()},{label:'Voice',icon:'♩',color:'#12936b',action:()=>{setAttachmentTrayOpen(false);setVoiceComposerModeSafe('locked');voiceStartedAtRef.current=Date.now();setVoiceElapsedMs(0);void startVoiceRecording();}},{label:'Stickers',icon:'☻',color:'#e88b16',action:()=>Alert.alert('Stickers','Choose an emoji sticker to send.',[{text:'😊',onPress:()=>{setDraft(v=>v+'😊');setAttachmentTrayOpen(false);}},{text:'❤️',onPress:()=>{setDraft(v=>v+'❤️');setAttachmentTrayOpen(false);}},{text:'😂',onPress:()=>{setDraft(v=>v+'😂');setAttachmentTrayOpen(false);}},{text:'Cancel',style:'cancel'}])},{label:'Magic Moments',icon:'✦',color:'#087e55',action:()=>setTab('Magic')}].map(item=><Btn key={item.label} onPress={()=>{setAttachmentTrayOpen(false);item.action();}} style={{alignItems:'center',minWidth:item.label==='Magic Moments'?66:55}}><View style={{width:48,height:48,borderRadius:17,backgroundColor:item.color+'18',alignItems:'center',justifyContent:'center',marginBottom:5}}><Text style={{fontSize:23,color:item.color}}>{item.icon}</Text></View><Text numberOfLines={2} style={{fontSize:item.label==='Magic Moments'?9:11,color:C.ink,fontWeight:'700',textAlign:'center',maxWidth:67}}>{item.label}</Text></Btn>)}</ScrollView>:null}
    <ChatExperiencePanel visible={chatToolsOpen&&!officialReadOnly&&!officialApiNeedsEnable} initialSection={chatToolsInitialSection} conversationId={active?.id||''} conversationTitle={active?.name||''} conversationKind={active?.kind||'direct'} userId={session?.user?.id||''} messages={active?(messages[active.id]||[]):[]} onClose={()=>{setChatToolsOpen(false);if(active?.id)void upgrade20.getChatPreferences(active.id).then((prefs:any)=>setChatNotificationsMuted(prefs?.notifications_enabled===false)).catch(()=>{});}} onChooseEffect={effect=>setPendingMessageEffect(effect)} onSendSticker={sticker=>{
      if(sticker.emoji){setDraft(value=>value+sticker.emoji);setChatToolsOpen(false);return;}
      if(!sticker.url)return;
      void (async()=>{try{const response=await fetch(sticker.url!);if(!response.ok)throw new Error('Sticker download failed.');const bytes=new Uint8Array(await response.arrayBuffer());const file=new File(Paths.document,'guftin-sticker-'+ExpoCrypto.randomUUID()+'.png');if(!file.exists)file.create();await file.write(bytes);bytes.fill(0);await sendPhotosVideos({uri:file.uri,type:'image',mimeType:'image/png',fileName:sticker.name+'.png'} as any);setChatToolsOpen(false);}catch(error:any){Alert.alert('Sticker not sent',error?.message||'Please try again.');}})();
    }}/>
    {chatDetailsOpen?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1200,elevation:30,backgroundColor:C.paper}}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <StatusBar barStyle="dark-content"/>
        <View style={{height:58,backgroundColor:C.white,flexDirection:'row',alignItems:'center',paddingHorizontal:14,borderBottomWidth:1,borderColor:C.line}}>
          <Btn onPress={()=>setChatDetailsOpen(false)} style={{padding:10}}><Text style={{fontSize:25,color:C.ink}}>‹</Text></Btn>
          <Text style={{fontSize:18,fontWeight:'900',color:C.ink,marginLeft:8}}>Contact info</Text>
        </View>
        {chatDetailsLoading?<View style={{flex:1,alignItems:'center',justifyContent:'center'}}><GuftinLoader color={C.green}/><Text style={{color:C.muted,marginTop:10}}>Loading contact information…</Text></View>:chatDetails?<ScrollView contentContainerStyle={{padding:18,paddingBottom:34}}>
          <View style={{alignItems:'center',backgroundColor:C.white,borderRadius:22,padding:24,marginBottom:16}}>
            {chatDetails.conversation.kind==='group'&&chatDetails.conversation.created_by===officialOwnerId&&/^guftin official\s*[·•-]\s*announcements$/i.test((chatDetails.conversation.title||'').trim())
              ?<Image source={require('./assets/guftin-official-logo.webp')} style={{width:112,height:112,borderRadius:56}} resizeMode="cover"/>
              :<Avatar label={initials(chatDetails.conversation.kind==='group'?chatDetails.conversation.title:(chatDetails.members.find((member:any)=>member.user_id!==session.user.id)?.display_name||active.name||'G'))}
                color={C.green} size={112} uri={chatDetails.conversation.kind==='group'?(chatDetails.conversation.photo_signed_url||undefined):(chatDetails.members.find((member:any)=>member.user_id!==session.user.id)?.avatar_signed_url||undefined)}/>}
            <Text style={{fontSize:22,fontWeight:'900',color:C.ink,marginTop:15}}>{chatDetails.conversation.kind==='group'?chatDetails.conversation.title:(chatDetails.members.find((member:any)=>member.user_id!==session.user.id)?.display_name||active.name)}</Text>
            {chatDetails.conversation.kind==='group'?<Text style={{fontSize:12,color:C.muted,marginTop:5}}>{chatDetails.canViewRoster===false?'Community group · Members private':'Group conversation · '+chatDetails.members.length+' participants'}</Text>:(()=>{
              const person=chatDetails.members.find((member:any)=>member.user_id!==session.user.id)||{};
              return <><Text style={{fontSize:13,color:C.green,fontWeight:'800',marginTop:5}}>@{person.username||'—'}</Text><Text style={{fontSize:12,color:C.muted,marginTop:5}}>{person.is_online?'● Online now':person.last_seen_at?'Last seen '+timeLabel(person.last_seen_at):'Offline'}</Text></>;
            })()}
          </View>
          {chatDetails.conversation.kind==='group'?<>
            <View style={{backgroundColor:C.white,borderRadius:18,padding:16,marginBottom:12}}>
              <Text style={{fontSize:14,fontWeight:'900',color:C.ink,marginBottom:10}}>Group management</Text>
              {chatDetails.canManageGroup?<><TextInput value={groupEditTitle} onChangeText={setGroupEditTitle} maxLength={60} placeholder="Group name" style={{backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink}}/><Btn disabled={groupAdminBusy} onPress={()=>void saveGroupDetails()} style={{backgroundColor:C.green,padding:11,borderRadius:11,marginTop:8,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>Save group name</Text></Btn><Btn disabled={groupAdminBusy} onPress={()=>void chooseGroupPhoto()} style={{backgroundColor:C.mint,padding:11,borderRadius:11,marginTop:8,alignItems:'center'}}><Text style={{color:C.green,fontWeight:'900'}}>Change group logo / photo</Text></Btn></>:<Text style={{fontSize:11,color:C.muted}}>Only the group owner or an admin can change its name or photo.</Text>}
            </View>
            {chatDetails.canViewRoster===false?<View style={{backgroundColor:C.white,borderRadius:18,padding:16}}><Text style={{fontSize:12,color:C.muted}}>This community group’s member list is private and can only be viewed by the community owner.</Text></View>:<View style={{backgroundColor:C.white,borderRadius:18,padding:16}}>
              <Text style={{fontSize:14,fontWeight:'900',color:C.ink,marginBottom:8}}>Participants · {chatDetails.members.length}</Text>
              {chatDetails.members.map((member:any)=><View key={member.user_id} style={{flexDirection:'row',alignItems:'center',gap:11,paddingVertical:11,borderBottomWidth:1,borderColor:C.line}}>
                <Avatar label={initials(member.display_name||member.username||'G')} color={colorFor(member.user_id)} size={44} uri={member.avatar_signed_url}/>
                <View style={{flex:1}}><Text style={{fontWeight:'800',color:C.ink}}>{member.display_name||'Guftin member'}{member.is_me?' (You)':''}</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>@{member.username||'member'}</Text></View>
                <View style={{alignItems:'flex-end',gap:5}}>
                  <Text style={{fontSize:10,color:C.green,fontWeight:'800'}}>{member.role||'member'}</Text>
                  {chatDetails.conversation.created_by===session.user.id&&!member.is_me&&member.role!=='owner'?<><Btn disabled={groupAdminBusy} onPress={()=>void setGroupMemberAdmin(member,member.role!=='admin')} style={{paddingHorizontal:9,paddingVertical:6,borderRadius:9,backgroundColor:C.mint}}><Text style={{fontSize:9,color:C.green,fontWeight:'900'}}>{member.role==='admin'?'Remove admin':'Make admin'}</Text></Btn><Btn disabled={groupAdminBusy} onPress={()=>Alert.alert('Transfer group ownership?', 'You can keep your admin role or transfer ownership and become a regular member.',[{text:'Cancel',style:'cancel'},{text:'Transfer and remain admin',onPress:()=>void transferGroupOwnership(member,true)},{text:'Transfer and become member',style:'destructive',onPress:()=>void transferGroupOwnership(member,false)}])} style={{paddingHorizontal:9,paddingVertical:6,borderRadius:9,backgroundColor:C.paper}}><Text style={{fontSize:9,color:C.ink,fontWeight:'900'}}>Make owner</Text></Btn></>:null}
                </View>
              </View>)}
            </View>}
          </>:(()=>{
            const person=chatDetails.members.find((member:any)=>member.user_id!==session.user.id)||{};
            return <View style={{gap:12}}>
              <View style={{backgroundColor:C.white,borderRadius:16,padding:16}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900',letterSpacing:1}}>NAME</Text>
                <Text style={{fontSize:15,color:C.ink,fontWeight:'800',marginTop:5}}>{person.display_name||'Guftin member'}</Text>
              </View>
              <View style={{backgroundColor:C.white,borderRadius:16,padding:16}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900',letterSpacing:1}}>USERNAME / GUFTIN ID</Text>
                <Text style={{fontSize:15,color:C.ink,fontWeight:'900',marginTop:5}}>@{person.username||'—'}</Text>
              </View>
              <View style={{backgroundColor:C.white,borderRadius:16,padding:16}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900',letterSpacing:1}}>ABOUT</Text>
                <Text style={{fontSize:14,color:C.ink,lineHeight:21,marginTop:5}}>{person.about||'No about information added.'}</Text>
              </View>
              <View style={{backgroundColor:C.white,borderRadius:16,padding:16}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900',letterSpacing:1}}>ACTIVITY</Text>
                <Text style={{fontSize:14,color:C.ink,marginTop:5}}>{person.is_online?'Online now':person.last_seen_at?'Last seen '+timeLabel(person.last_seen_at):'Offline'}</Text>
              </View>
              <View style={{backgroundColor:C.white,borderRadius:16,padding:16}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900',letterSpacing:1}}>MEMBER SINCE</Text>
                <Text style={{fontSize:14,color:C.ink,marginTop:5}}>{person.created_at?new Date(person.created_at).toLocaleDateString([],{month:'long',year:'numeric'}):'Not available'}</Text>
              </View>
            </View>;
          })()}
        </ScrollView>:<View style={{flex:1,alignItems:'center',justifyContent:'center',padding:30}}><Text style={{color:C.muted}}>No contact information available.</Text></View>}
      </SafeAreaView>
    </View>:null}

      <ChatOptionsPopover visible={chatOptionsOpen} onClose={()=>{setChatOptionsOpen(false);setChatOptionsTarget(null);setChatOptionsAnchor(null);setChatOptionsMode('full');}} topInset={insets.top} anchor={chatOptionsAnchor}>
        <View style={{width:280,maxWidth:'94%',backgroundColor:'#fbfdfb',borderRadius:16,overflow:'hidden',borderWidth:1,borderColor:'#cfe9d9',elevation:26,shadowColor:'#064b32',shadowOpacity:.28,shadowRadius:18,shadowOffset:{width:0,height:8}}}>
          <ScrollView style={{maxHeight:chatOptionsMode==='more'?500:260}} contentContainerStyle={{paddingHorizontal:8,paddingVertical:8}} showsVerticalScrollIndicator={chatOptionsMode==='more'} keyboardShouldPersistTaps="handled">
            {(chatOptionsMode==='longPress'?[
              ...(!chatOptionsChat?.isOfficial&&chatOptionsChat?.kind!=='community_hub'?[{label:'Delete Chat',icon:'▤',run:()=>chatOptionsChat&&Alert.alert('Delete this chat?','This hides the conversation from your chat list. It does not delete the other participant’s copy.',[{text:'Cancel',style:'cancel'},{text:'Delete Chat',style:'destructive',onPress:()=>void hideChat(chatOptionsChat)}])}]:[]),
              ...(chatOptionsChat?.kind!=='community_hub'?[{label:'Lock Chat',icon:'▣',run:()=>chatOptionsChat&&openChatPinSettings(chatOptionsChat)}]:[]),
              ...(canManageOfficialBadges&&chatOptionsChat?.kind==='direct'&&!chatOptionsChat?.isSelfChat&&chatOptionsChat?.peerId?[{label:(chatOptionsChat.isOfficialBadge?'Remove Official Tick':'Give Official Tick')+' · Official',icon:'✓',run:()=>openOfficialBadgePage(chatOptionsChat,chatOptionsChat.isOfficialBadge?'revoke':'grant')}]:[]),
              ...(canManageOfficialBadges?[{label:'Who can message me?',icon:'✉',run:()=>setOfficialMessageAccessOpen(true)}]:[])
            ]:chatOptionsMode==='more'?[
              {label:'Back to chat menu',icon:'‹',keepOpen:true,run:()=>setChatOptionsMode('full')},
              {label:'New group',icon:'＋',run:()=>void openGroupCreator()},
              {label:chatNotificationsMuted?'Unmute notifications':'Mute notifications',icon:'◖',run:()=>chatOptionsChat&&void toggleChatNotifications(chatOptionsChat)},
              ...(chatOptionsChat?.kind!=='channel'?[{label:'Disappearing messages',icon:'◷',run:()=>chatOptionsChat&&void openDisappearingSettings(chatOptionsChat)}]:[]),
              {label:'Chat theme',icon:'◐',run:()=>setChatThemeOpen(true)},
              ...((chatOptionsChat?.kind==='direct'&&!chatOptionsChat?.isSelfChat)||chatOptionsChat?.kind==='group'?[{label:'Report',icon:'⚑',run:()=>chatOptionsChat&&void reportCurrentChat(chatOptionsChat)}]:[]),
              ...(canManageOfficialBadges&&session?.user?.id===officialOwnerId?[{label:'Official Reports',icon:'🛡',run:()=>openOfficialReportsGate()}]:[]),
              ...(chatOptionsChat?.kind==='direct'&&!chatOptionsChat?.isOfficialDirect&&!chatOptionsChat?.isSelfChat?[{label:'Block',icon:'⊘',run:()=>chatOptionsChat&&Alert.alert('Block contact?',chatOptionsChat.name+' will be added to your blocked users. Existing chat history will remain.',[{text:'Cancel',style:'cancel'},{text:'Block',style:'destructive',onPress:()=>void blockCurrentContact(chatOptionsChat)}])}]:[]),
              ...(['direct','group'].includes(chatOptionsChat?.kind||'')?[{label:'Clear chat',icon:'⌫',run:()=>chatOptionsChat&&Alert.alert('Clear chat?','This clears messages from your Guftin account on this device. Other participants keep their chat history.',[{text:'Cancel',style:'cancel'},{text:'Clear chat',style:'destructive',onPress:()=>void clearChatForMe(chatOptionsChat)}])}]:[]),
              ...(['direct','group'].includes(chatOptionsChat?.kind||'')?[{label:'Export chat',icon:'⇧',run:()=>chatOptionsChat&&void exportChatHistory(chatOptionsChat)}]:[]),
              ...(['direct','group'].includes(chatOptionsChat?.kind||'')?[{label:chatShortcutIds.includes(chatOptionsChat?.id||'')?'Remove shortcut':'Add shortcut',icon:'⌂',run:()=>chatOptionsChat&&void toggleChatShortcut(chatOptionsChat)}]:[]),
              ...(chatOptionsChat&&['direct','group'].includes(chatOptionsChat.kind)?[{label:'Add to list',icon:'☷',run:()=>chooseChatFolder(chatOptionsChat)}]:[]),
              {label:'Chat info',icon:'ⓘ',run:()=>chatOptionsChat?.kind==='community_hub'?void openChat(chatOptionsChat):void openChatDetails(chatOptionsChat||undefined)},
              ...(chatOptionsChat?.kind!=='channel'&&!chatOptionsChat?.isOfficialDirect || (chatOptionsChat?.isOfficialDirect&&session?.user?.id===officialOwnerId&&chatOptionsChat?.officialApiEnabled)?[{label:'Schedule message',icon:'◷',run:()=>{setScheduleDraft(draft);const d=new Date(Date.now()+60*60*1000);const pad=(v:number)=>String(v).padStart(2,'0');setScheduleAtInput(`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`);setScheduleComposerOpen(true);}}]:[]),
              ...(chatOptionsChat?.isOfficialDirect&&(session?.user?.id!==officialOwnerId||!chatOptionsChat?.officialApiEnabled)?[]:[{label:'Chat tools',icon:'▦',run:()=>openChatToolsSection('Search')}]),
              ...(chatOptionsChat?.kind==='group'?[{label:'Create group poll',icon:'☷',run:()=>{setPollQuestion('');setPollOptionsText('');setPollCreateVisible(true);}},{label:'Create group event',icon:'▦',run:()=>{setEventTitle('');setEventDetails('');setEventStartsAt('');setEventCreateVisible(true);}}]:[]),
              ...(chatOptionsChat?.isOfficialDirect&&session?.user?.id===officialOwnerId?[{label:'Official Chat Replies · '+(chatOptionsChat.officialApiEnabled?'ON':'OFF'),icon:'✓',run:()=>void toggleOfficialApiCommunication(chatOptionsChat as Chat)}]:[]),
              ...(chatOptionsChat?.kind!=='community_hub'?[
                {label:'Chat Lock',icon:'▣',run:()=>openChatPinSettings(chatOptionsChat as Chat)},
                ...(!chatOptionsChat?.isOfficial?[{label:'Delete Chat',icon:'▤',run:()=>Alert.alert('Delete this chat?','This hides the conversation from your chat list. The other participant keeps their chat history.',[{text:'Cancel',style:'cancel'},{text:'Delete Chat',style:'destructive',onPress:()=>void hideChat(chatOptionsChat as Chat)}])}]:[])
              ]:[]),
              ...(canManageOfficialBadges&&chatOptionsChat?.kind==='direct'&&!chatOptionsChat?.isSelfChat&&chatOptionsChat?.peerId?[{label:chatOptionsChat.isOfficialBadge?'Remove Official Tick':'Give Official Tick',icon:'✓',run:()=>openOfficialBadgePage(chatOptionsChat,chatOptionsChat.isOfficialBadge?'revoke':'grant')}]:[])
            ]:[
              {label:chatOptionsChat?.kind==='group'?'Group info':'View contact',icon:'ⓘ',run:()=>chatOptionsChat?.kind==='community_hub'?void openChat(chatOptionsChat):void openChatDetails(chatOptionsChat||undefined)},
              {label:'Search',icon:'⌕',run:()=>openChatToolsSection('Search')},
              {label:'Media, links and docs',icon:'▧',run:()=>openChatToolsSection('Library')},
              {label:'More',icon:'›',keepOpen:true,run:()=>setChatOptionsMode('more')}
            ]).map((item:any,index:number)=>{
              const descriptions:any={
                'New group':'Start a group conversation with your contacts',
                'View contact':'Profile details, username and contact information',
                'Group info':'Group details, participants and management',
                'Search':'Find messages in this conversation',
                'Media, links and docs':'Browse shared photos, videos, files and links',
                'Mute notifications':'Silence notifications for this conversation',
                'Unmute notifications':'Turn conversation notifications back on',
                'Disappearing messages':'Choose when new messages automatically expire',
                'Chat theme':'Personalize the look of this conversation',
                'More':'More controls, scheduling and chat tools',
                'Back to chat menu':'Return to the main chat menu',
                'Report':'Send the latest received message for Guftin review',
                'Official Reports':'Private moderation inbox for the verified Guftin Official owner',
                'Block':'Block this contact from messaging you',
                'Clear chat':'Clear message history from this device only',
                'Export chat':'Create a shareable text file of chat messages',
                'Add shortcut':'Pin this chat to Quick shortcuts in your Chats tab',
                'Remove shortcut':'Remove this chat from Quick shortcuts',
                'Add to list':'Add this conversation to a chat list or folder',
                'Chat info':'Open conversation information',
                'Schedule message':'Prepare a message to send later',
                'Chat tools':'Open additional conversation tools',
                'Chat Lock':'Protect this conversation with your PIN',
                'Clear Chat':'Remove this conversation history from this device',
                'Delete Chat':'Hide this conversation from your chat list',
                'Add to folder':'Organize this chat in a folder',
                'Create group poll':'Ask the group and collect votes',
                'Create group event':'Plan an event with group members',
                'Block contact':'Stop messages from this contact'
              };
              return <Btn key={item.label} onPress={()=>{
                const target=chatOptionsChat;
                if(item.keepOpen){item.run();return;}
                setChatOptionsOpen(false);setChatOptionsTarget(null);setChatOptionsAnchor(null);
                // A chat-list long-press is a contextual action only: do not change the active
                // conversation or navigate into it before executing the selected action.
                if(chatOptionsMode!=='longPress'&&target&&target.kind!=='community_hub'&&item.label!=='Chat Lock')setActive(target);
                setChatOptionsMode('full');
                item.run();
              }} style={{minHeight:46,flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:10,paddingVertical:7,borderRadius:11,backgroundColor:index%2===0?'#f2f8f4':'#ffffff',marginBottom:5,borderWidth:1,borderColor:'#e8f1eb'}}>
                <View style={{width:30,height:30,borderRadius:9,backgroundColor:'#e0f3e7',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#cce8d6'}}>
                  <Text style={{fontSize:17,color:'#087d50',fontWeight:'900'}}>{item.icon}</Text>
                </View>
                <View style={{flex:1,minWidth:0}}>
                  <Text numberOfLines={1} style={{fontSize:14,color:'#17392d',fontWeight:'800'}}>{item.label}</Text>
                </View>
                {item.label==='More'?<Text style={{fontSize:18,color:'#16865a',fontWeight:'700'}}>›</Text>:null}
              </Btn>;
            })}
          </ScrollView>
        </View>
      </ChatOptionsPopover>
      <DismissibleModal visible={chatThemeOpen} transparent animationType="fade" onRequestClose={()=>setChatThemeOpen(false)}>
        <View style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:20}}>
          <TouchableOpacity activeOpacity={1} onPress={()=>setChatThemeOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
          <View style={{backgroundColor:'#fffdf8',borderRadius:24,padding:18,borderWidth:1,borderColor:'#d9eee2'}}>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:5}}>
              <Text style={{fontSize:19,fontWeight:'900',color:C.ink}}>Chat theme</Text>
              <Btn onPress={()=>setChatThemeOpen(false)} style={{padding:6}}><Text style={{fontSize:23,color:C.muted}}>×</Text></Btn>
            </View>
            <Text style={{fontSize:11,color:C.muted,marginBottom:13}}>Choose a look for this conversation. Your theme is saved on this device.</Text>
            {Object.entries(CHAT_THEME_PRESETS).map(([key,theme])=><Btn key={key} onPress={()=>void applyChatTheme(key as keyof typeof CHAT_THEME_PRESETS)} style={{flexDirection:'row',alignItems:'center',gap:12,padding:10,borderRadius:14,backgroundColor:chatThemeKey===key?'#e8f7ee':'#f7f8f5',borderWidth:chatThemeKey===key?1.5:1,borderColor:chatThemeKey===key?C.green:C.line,marginBottom:8}}>
              <View style={{width:55,height:42,borderRadius:11,backgroundColor:theme.background,padding:5,justifyContent:'space-between'}}>
                <View style={{width:24,height:8,borderRadius:6,backgroundColor:theme.incoming}}/>
                <View style={{width:27,height:8,borderRadius:6,backgroundColor:theme.outgoing,alignSelf:'flex-end'}}/>
              </View>
              <Text style={{flex:1,color:C.ink,fontWeight:'800'}}>{theme.label}</Text>
              <Text style={{fontSize:16,color:chatThemeKey===key?C.green:C.muted,fontWeight:'900'}}>{chatThemeKey===key?'✓':'›'}</Text>
            </Btn>)}
          </View>
        </View>
      </DismissibleModal>
      <DismissibleModal visible={disappearingSettingsOpen} transparent animationType="fade" onRequestClose={()=>setDisappearingSettingsOpen(false)}>
        <View style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:20}}>
          <TouchableOpacity activeOpacity={1} onPress={()=>setDisappearingSettingsOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
          <View style={{backgroundColor:'#fffdf8',borderRadius:24,padding:19,borderWidth:1,borderColor:'#d9eee2'}}>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:5}}>
              <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Disappearing messages</Text>
              <Btn onPress={()=>setDisappearingSettingsOpen(false)} style={{padding:6}}><Text style={{fontSize:23,color:C.muted}}>×</Text></Btn>
            </View>
            <Text style={{fontSize:11,color:C.muted,lineHeight:17,marginBottom:13}}>Choose when new messages should disappear for everyone in {disappearingChat?.name||'this chat'}. Existing messages will not be changed.</Text>
            {([{label:'Off',value:0,detail:'Messages stay in the chat'},{label:'24 hours',value:86400,detail:'Delete after one day'},{label:'7 days',value:604800,detail:'Delete after one week'},{label:'90 days',value:7776000,detail:'Delete after three months'}] as const).map(option=><Btn key={option.value} onPress={()=>setDisappearingSeconds(option.value)} style={{flexDirection:'row',alignItems:'center',padding:12,borderRadius:13,backgroundColor:disappearingSeconds===option.value?'#e8f7ee':'#f7f8f5',borderWidth:disappearingSeconds===option.value?1.5:1,borderColor:disappearingSeconds===option.value?C.green:C.line,marginBottom:8}}>
              <View style={{flex:1}}><Text style={{fontWeight:'900',color:C.ink,fontSize:13}}>{option.label}</Text><Text style={{color:C.muted,fontSize:10,marginTop:3}}>{option.detail}</Text></View>
              <Text style={{color:disappearingSeconds===option.value?C.green:C.muted,fontWeight:'900',fontSize:17}}>{disappearingSeconds===option.value?'●':'○'}</Text>
            </Btn>)}
            <Text style={{fontSize:10,color:C.muted,lineHeight:15,marginTop:3,marginBottom:11}}>The database applies the timer when a new message is sent, then removes expired messages automatically for all participants.</Text>
            <View style={{flexDirection:'row',justifyContent:'flex-end',gap:9}}>
              <Btn disabled={disappearingBusy} onPress={()=>setDisappearingSettingsOpen(false)} style={{padding:12}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn>
              <Btn disabled={disappearingBusy} onPress={()=>void saveDisappearingSettings()} style={{backgroundColor:C.green,paddingHorizontal:17,paddingVertical:12,borderRadius:12}}>
                {disappearingBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save</Text>}
              </Btn>
            </View>
          </View>
        </View>
      </DismissibleModal>
      <DismissibleModal visible={officialMessageAccessOpen} transparent animationType="fade" onRequestClose={()=>setOfficialMessageAccessOpen(false)}>
        <View style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:18}}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close Official message permissions" activeOpacity={1} onPress={()=>setOfficialMessageAccessOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
          <View style={{backgroundColor:C.white,borderRadius:22,padding:16,maxHeight:'78%',borderWidth:1,borderColor:C.line,elevation:20}}>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:7}}>
              <Text style={{fontSize:16,fontWeight:'900',color:C.ink,flex:1}}>Who can message Guftin Official?</Text>
              <Btn onPress={()=>setOfficialMessageAccessOpen(false)} style={{paddingHorizontal:10,paddingVertical:5}}><Text style={{fontSize:20,color:C.muted}}>×</Text></Btn>
            </View>
            <Text style={{fontSize:11,color:C.muted,lineHeight:17,marginBottom:10}}>Turn replies ON for people who are allowed to send messages in their Guftin Official chat. OFF keeps their reply permission disabled. Guftin Official can still send messages.</Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              {chats.filter((item:any)=>item.isOfficialDirect).length?chats.filter((item:any)=>item.isOfficialDirect).map((item:any)=>(
                <View key={item.id} style={{flexDirection:'row',alignItems:'center',gap:10,paddingVertical:10,borderBottomWidth:1,borderColor:C.line}}>
                  <Avatar label={item.avatar||initials(item.name||'G')} color={item.color||C.green} size={42} uri={item.avatarUrl}/>
                  <View style={{flex:1,minWidth:0}}>
                    <Text numberOfLines={1} style={{fontSize:12,fontWeight:'900',color:C.ink}}>{item.name||'Guftin member'}</Text>
                    <Text style={{fontSize:10,color:C.muted,marginTop:3}}>{item.officialApiEnabled?'Can reply to Guftin Official':'Reply permission is OFF'}</Text>
                  </View>
                  <Btn disabled={!isOnline} onPress={()=>void toggleOfficialApiCommunication(item,true)} style={{paddingHorizontal:12,paddingVertical:8,borderRadius:12,backgroundColor:item.officialApiEnabled?C.mint:C.paper,borderWidth:1,borderColor:item.officialApiEnabled?'#a8dfbf':C.line}}>
                    <Text style={{fontSize:10,fontWeight:'900',color:item.officialApiEnabled?C.green:C.ink}}>{item.officialApiEnabled?'ON':'OFF'}</Text>
                  </Btn>
                </View>
              )):<View style={{padding:22,alignItems:'center'}}><Text style={{fontSize:12,color:C.muted,textAlign:'center'}}>No Guftin Official member chats are available yet.</Text></View>}
            </ScrollView>
          </View>
        </View>
      </DismissibleModal>
      <DismissibleModal visible={forwardPickerOpen} transparent animationType="fade" onRequestClose={()=>{setForwardPickerOpen(false);setForwardingMessage(null);}}>
        <View style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:18}}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close forward picker" onPress={()=>{setForwardPickerOpen(false);setForwardingMessage(null);}} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
          <View style={{backgroundColor:C.white,borderRadius:22,padding:16,maxHeight:'78%',borderWidth:1,borderColor:C.line,elevation:20}}>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:10}}>
              <View><Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Forward to</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Choose a Guftin chat or group</Text></View>
              <Btn onPress={()=>{setForwardPickerOpen(false);setForwardingMessage(null);}}><Text style={{fontSize:24,color:C.muted}}>×</Text></Btn>
            </View>
            <TextInput value={forwardSearch} onChangeText={setForwardSearch} placeholder="Search chats..." placeholderTextColor={C.muted} style={{backgroundColor:C.paper,borderRadius:13,paddingHorizontal:13,paddingVertical:11,color:C.ink,marginBottom:10}}/>
            <ScrollView keyboardShouldPersistTaps="handled">
              {chats.filter(chat=>['direct','group'].includes(chat.kind)&&(!forwardSearch.trim()||chat.name.toLowerCase().includes(forwardSearch.trim().toLowerCase()))).map(chat=><Btn key={chat.id} onPress={()=>void forwardMessageToChat(chat)} style={{flexDirection:'row',alignItems:'center',gap:11,paddingVertical:11,borderBottomWidth:1,borderBottomColor:C.line}}>
                <Avatar label={chat.avatar} color={chat.color} size={42} uri={chat.avatarUrl}/>
                <View style={{flex:1}}><Text style={{fontSize:13,fontWeight:'800',color:C.ink}}>{chat.name}</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>{chat.kind==='group'?'Group':'Direct chat'}</Text></View>
                <Text style={{fontSize:20,color:C.green}}>›</Text>
              </Btn>)}
              {chats.filter(chat=>['direct','group'].includes(chat.kind)&&(!forwardSearch.trim()||chat.name.toLowerCase().includes(forwardSearch.trim().toLowerCase()))).length===0?<Text style={{padding:18,textAlign:'center',color:C.muted}}>No matching chats found.</Text>:null}
            </ScrollView>
          </View>
        </View>
      </DismissibleModal>
      {scheduleComposerOpen?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1000,elevation:30,backgroundColor:'#0009',justifyContent:'center',padding:18}}>
        <View style={{backgroundColor:C.white,borderRadius:22,padding:18,maxHeight:'88%'}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
            <View><Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Schedule message</Text><Text style={{fontSize:11,color:C.muted,marginTop:4}}>This chat · Encrypted · Server scheduled</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>Tap ➤ in the composer to send now, or schedule below.</Text></View>
            <Btn onPress={()=>{if(!scheduleBusy)setScheduleComposerOpen(false);}} style={{padding:7}}><Text style={{fontSize:24,color:C.muted}}>×</Text></Btn>
          </View>
          <TextInput value={scheduleDraft} onChangeText={setScheduleDraft} placeholder="Write your message…" multiline maxLength={4000} style={{minHeight:105,maxHeight:180,backgroundColor:C.paper,borderRadius:13,padding:12,color:C.ink,textAlignVertical:'top',marginTop:14}}/>
          <Text style={{color:C.ink,fontWeight:'900',marginTop:16,marginBottom:8}}>When should it be sent?</Text>
          <View style={{flexDirection:'row',gap:8}}>
            <Btn onPress={()=>setScheduleMode('at')} style={{flex:1,alignItems:'center',padding:11,borderRadius:11,backgroundColor:scheduleMode==='at'?C.mint:C.paper,borderWidth:1,borderColor:scheduleMode==='at'?C.green:C.line}}><Text style={{fontSize:12,fontWeight:'900',color:scheduleMode==='at'?C.green:C.muted}}>Date & time</Text></Btn>
            <Btn onPress={()=>setScheduleMode('after')} style={{flex:1,alignItems:'center',padding:11,borderRadius:11,backgroundColor:scheduleMode==='after'?C.mint:C.paper,borderWidth:1,borderColor:scheduleMode==='after'?C.green:C.line}}><Text style={{fontSize:12,fontWeight:'900',color:scheduleMode==='after'?C.green:C.muted}}>After duration</Text></Btn>
          </View>
          {scheduleMode==='at'?<TextInput value={scheduleAtInput} onChangeText={setScheduleAtInput} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none" style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,borderWidth:1,borderColor:C.line,marginTop:12}}/>:<View style={{flexDirection:'row',gap:8,alignItems:'center',marginTop:12}}>
            <TextInput value={scheduleDelayAmount} onChangeText={setScheduleDelayAmount} keyboardType="number-pad" placeholder="10" style={{flex:1,backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,borderWidth:1,borderColor:C.line}}/>
            {(['minutes','hours','days'] as const).map(unit=><Btn key={unit} onPress={()=>setScheduleDelayUnit(unit)} style={{paddingHorizontal:10,paddingVertical:12,borderRadius:10,backgroundColor:scheduleDelayUnit===unit?C.mint:C.paper,borderWidth:1,borderColor:scheduleDelayUnit===unit?C.green:C.line}}><Text style={{fontSize:11,fontWeight:'900',color:scheduleDelayUnit===unit?C.green:C.muted}}>{unit}</Text></Btn>)}
          </View>}
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:16}}>
            <Btn onPress={()=>{setScheduleComposerOpen(false);setScheduledMessagesOpen(true);void loadScheduledMessages();}} disabled={scheduleBusy} style={{paddingVertical:10,paddingRight:8}}><Text style={{color:C.green,fontSize:11,fontWeight:'900'}}>View scheduled</Text></Btn>
            <View style={{flexDirection:'row',gap:8,alignItems:'center'}}>
              <Btn disabled={scheduleBusy||!scheduleDraft.trim()||sending} onPress={()=>{const body=scheduleDraft.trim();setScheduleComposerOpen(false);void sendMessage(body);}} style={{padding:11}}><Text style={{color:C.green,fontWeight:'900'}}>Send now</Text></Btn><Btn disabled={scheduleBusy} onPress={()=>setScheduleComposerOpen(false)} style={{padding:11}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn>
              <Btn disabled={scheduleBusy||!scheduleDraft.trim()||(scheduleMode==='at'&&!scheduleAtInput.trim())||(scheduleMode==='after'&&!scheduleDelayAmount.trim())} onPress={()=>void submitScheduledMessage()} style={{backgroundColor:C.green,paddingHorizontal:17,paddingVertical:12,borderRadius:12}}>{scheduleBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Schedule & send</Text>}</Btn>
            </View>
          </View>
        </View>
      </View>:null}
      </SafeAreaView>
    </KeyboardAvoidingView>;
  }

  const channelQuery=channelSearch.trim().toLowerCase();
  const matchesChannelQuery=(channel:any)=>!channelQuery||[channel.title,channel.handle,channel.description].some(value=>String(value||'').toLowerCase().includes(channelQuery));
  const ownChannels=channels.filter(channel=>channel.owner_id===session?.user?.id&&matchesChannelQuery(channel));
  const followedChannels=channels.filter(channel=>channel.owner_id!==session?.user?.id&&channel.isFollowing&&matchesChannelQuery(channel));
  const publicChannels=channels.filter(channel=>channel.owner_id!==session?.user?.id&&channel.is_public===true&&!channel.isFollowing&&matchesChannelQuery(channel));
  const discoverChannels=channelQuery?publicChannels:publicChannels.slice(0,6);

  return <SafeAreaView edges={tab==='Magic'?['top','left','right','bottom']:['top','left','right']} style={{flex:1,backgroundColor:C.paper}}>
    <StatusBar barStyle={tab==='Chats'?'light-content':'dark-content'} backgroundColor={tab==='Chats'?'#087e55':C.paper}/>
    {tab!=='Magic'?<View style={{backgroundColor:tab==='Chats'?'#078653':C.white,borderBottomLeftRadius:28,borderBottomRightRadius:28,overflow:'hidden',paddingHorizontal:18,paddingTop:13,paddingBottom:17}}>
      {tab==='Chats'?<View pointerEvents="none" style={{position:'absolute',right:-28,top:-54,width:190,height:190,borderRadius:100,backgroundColor:'#16a765',opacity:.42}}/>:null}
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:11,flex:1}}>
          {tab==='Chats'?<BrandLogo size={62}/>:tab==='You'?<Btn onPress={()=>setTab('Chats')}><Text style={{fontSize:27,color:C.green,fontWeight:'900'}}>‹</Text></Btn>:<BrandLogo size={42}/>}
          <View style={{flex:1}}>
            <Text style={{fontSize:29,fontWeight:'900',letterSpacing:-.8,color:tab==='Chats'?'#fff':C.ink}}>{pageTitle}</Text>
            <Text style={{color:tab==='Chats'?'#e4fff1':C.muted,fontSize:12,marginTop:2}}>{tab==='Chats'?'Your real conversations':tab==='AI'?'Ask, write, translate and summarize':tab==='You'?'Manage your Guftin profile':tab==='Hub'?'Stores, products and Guftin Communities':'Guftin'}</Text>
          </View>
        </View>
        <View style={{flexDirection:'row',gap:8}}>
          <Btn onPress={()=>setSettingsOpen(true)} style={{backgroundColor:tab==='Chats'?'#ffffff20':C.paper,width:43,height:43,borderRadius:22,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:tab==='Chats'?'#ffffff30':C.line}}><Text style={{fontSize:21,color:tab==='Chats'?'#fff':C.green}}>⚙</Text></Btn>
          {tab==='Chats'?<Btn onPress={()=>void openGroupCreator()} style={{backgroundColor:'#ffffff20',width:43,height:43,borderRadius:22,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#ffffff30'}}><Text style={{fontSize:19,color:'#fff'}}>👥</Text></Btn>:null}
          {tab==='Chats'?<Btn onPress={()=>setSearching(!searching)} style={{backgroundColor:'#ffffff20',width:43,height:43,borderRadius:22,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'#ffffff30'}}><Text style={{fontSize:22,color:'#fff'}}>⌕</Text></Btn>:null}
        </View>
      </View>
    </View>:null}
    {!isOnline?<View style={{backgroundColor:'#fff1d6',paddingHorizontal:16,paddingVertical:8}}><Text style={{color:'#815500',fontSize:11,fontWeight:'800',textAlign:'center'}}>Offline mode · Saved Guftin information is available. Messages and live updates need internet.</Text></View>:null}
    {tab==='Chats'?<>
      {searching?<TextInput value={search} onChangeText={setSearch} placeholder="Search your conversations..." autoFocus style={{marginHorizontal:20,marginBottom:12,padding:14,backgroundColor:C.paper,borderRadius:14,color:C.ink}}/>:null}
      {loading&&chats.length===0?<View style={{flex:1,alignItems:'center',justifyContent:'center'}}><GuftinLoader color={C.green}/><Text style={{color:C.muted,marginTop:10}}>Loading your conversations…</Text></View>:
        <FlatList data={[...visible,...(aiChats.length&&!aiChatRowDismissed?[{id:'__karaboz_ai__',name:'Karaboz AI',avatar:'✦',color:C.green,online:true,avatarUrl:null,last:aiChats[0]?.title||'Your Guftin AI assistant',time:'',unread:0,__karaboz:true} as any]:[])]} keyExtractor={x=>x.id} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.green}/>} contentContainerStyle={{paddingHorizontal:13,paddingTop:8,paddingBottom:24,flexGrow:1}}
          ListHeaderComponent={<View style={{paddingTop:4,paddingBottom:12}}>
            {chats.some((chat:any)=>chatShortcutIds.includes(chat.id))?<View style={{backgroundColor:C.white,borderRadius:17,padding:12,marginBottom:11,borderWidth:1,borderColor:C.line}}>
              <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:8}}><Text style={{fontSize:12,fontWeight:'900',color:C.ink}}>Quick shortcuts</Text><Text style={{fontSize:9,color:C.muted,fontWeight:'800'}}>YOUR PINNED CHATS</Text></View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>{chats.filter((chat:any)=>chatShortcutIds.includes(chat.id)).map((chat:any)=><Btn key={chat.id} onPress={()=>void openChat(chat)} style={{minWidth:76,maxWidth:104,alignItems:'center',padding:8,borderRadius:13,backgroundColor:C.mint,borderWidth:1,borderColor:'#d2ead9'}}><Avatar label={chat.avatar||initials(chat.name)} color={chat.color||C.green} size={40} uri={chat.avatarUrl}/><Text numberOfLines={1} style={{fontSize:10,fontWeight:'800',color:C.ink,marginTop:5,maxWidth:88}}>{chat.name}</Text></Btn>)}</ScrollView>
            </View>:null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8,paddingBottom:12}}>
              <Btn onPress={()=>setActiveFolderId(null)} style={{paddingHorizontal:14,paddingVertical:9,borderRadius:20,backgroundColor:activeFolderId===null?C.green:C.paper}}><Text style={{color:activeFolderId===null?'#fff':C.ink,fontWeight:'900',fontSize:11}}>All chats</Text></Btn>
              {chatFolders.map((folder:any)=><Btn key={folder.id} onPress={()=>setActiveFolderId(folder.id)} style={{paddingHorizontal:14,paddingVertical:9,borderRadius:20,backgroundColor:activeFolderId===folder.id?C.green:C.paper}}><Text style={{color:activeFolderId===folder.id?'#fff':C.ink,fontWeight:'900',fontSize:11}}>{folder.title}</Text></Btn>)}
              <Btn onPress={()=>{setFolderTargetChat(null);setFolderTitle('');setFolderModalVisible(true);}} style={{paddingHorizontal:14,paddingVertical:9,borderRadius:20,backgroundColor:C.mint}}><Text style={{color:C.green,fontWeight:'900',fontSize:11}}>＋ Folder</Text></Btn>
            </ScrollView>
            {showSelfChatSearchResult?<Btn onPress={()=>void openSelfChat()} style={{flexDirection:'row',alignItems:'center',gap:12,padding:12,borderRadius:16,backgroundColor:C.white,borderWidth:1,borderColor:C.line,marginBottom:9}}>
              <Avatar label={initials(profile?.display_name||'You')} color={C.green} size={44} uri={profileAvatarUrl}/>
              <View style={{flex:1}}><Text style={{fontSize:14,fontWeight:'900',color:C.ink}}>You</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Your personal chat · @{profile?.username||'username'}</Text></View>
              <Text style={{fontSize:22,color:C.green,fontWeight:'700'}}>›</Text>
            </Btn>:null}
          </View>}
          ListEmptyComponent={<View style={{alignItems:'center',padding:35,marginTop:34}}><BrandLogo size={64}/><Text style={{fontSize:17,fontWeight:'900',color:C.ink,marginTop:15}}>No conversations yet</Text><Text style={{color:C.muted,textAlign:'center',marginTop:7,lineHeight:20}}>Tap the ＋ Add Contact button to find people by username, verified email address or verified mobile number. Your chat appears when you send the first message or start a call.</Text></View>}
          ListFooterComponent={chats.length>0?<View style={{alignItems:'center',paddingTop:30,paddingBottom:8}}>
            <View style={{width:116,height:76,alignItems:'center',justifyContent:'center',marginBottom:7}}>
              <Text style={{fontSize:45,color:'#b9efd0'}}>▰</Text><Text style={{fontSize:25,color:'#a7e8c2',position:'absolute',right:9,bottom:0}}>▰</Text>
            </View>
            <Text style={{fontSize:18,color:'#28785b',fontWeight:'800',fontStyle:'italic'}}>Chat Freely · Connect Always</Text>
            <View style={{width:90,height:3,borderRadius:3,backgroundColor:'#8bd9ad',marginTop:10}}/>
          </View>:null}
          renderItem={({item})=>item.__karaboz?<Btn onPress={()=>openKarabozAI()} onLongPress={()=>Alert.alert('Karaboz AI', 'Remove Karaboz AI from this chat list? The floating AI shortcut will remain available.',[{text:'Cancel',style:'cancel'},{text:'Remove from list',style:'destructive',onPress:()=>setAiChatRowDismissed(true)}])} style={{flexDirection:'row',alignItems:'center',paddingHorizontal:12,paddingVertical:13,gap:12,borderRadius:22,backgroundColor:C.mint,marginBottom:9,borderWidth:1,borderColor:'#c8efd5'}}><View style={{width:48,height:48,borderRadius:24,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:26,color:'#fff',fontWeight:'900'}}>✦</Text></View><View style={{flex:1}}><Text style={{fontWeight:'900',color:C.ink,fontSize:14}}>Karaboz AI</Text><Text numberOfLines={1} style={{fontSize:12,color:C.muted,marginTop:5}}>{item.last}</Text></View><Text style={{fontSize:20,color:C.green,fontWeight:'900'}}>›</Text></Btn>:<Btn onPress={()=>openChat(item)} onLongPress={(event:any)=>openChatActions(item,event)} delayLongPress={item.isOfficialDirect&&session.user.id===officialOwnerId?1000:canManageOfficialBadges&&item.kind==='direct'?1000:420} style={{flexDirection:'row',alignItems:'center',paddingHorizontal:12,paddingVertical:13,gap:12,borderRadius:22,backgroundColor:item.unread>0?'#d9f8e3':C.white,marginBottom:9,borderWidth:1,borderColor:item.unread>0?'#c8efd5':C.line}}>
            <Avatar label={item.avatar} color={item.color} online={item.online} uri={item.avatarUrl}/>
            <View style={{flex:1,paddingBottom:2,paddingTop:2}}>
              <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}><View style={{flexDirection:'row',alignItems:'center',gap:4,flex:1}}><Text numberOfLines={1} style={{fontWeight:'800',color:C.ink,fontSize:14}}>{item.name}</Text>{<>{item.isOfficial||item.isOfficialBadge?<OfficialTickBadge/>:item.isVerified?<VerifiedBadge label="Verified channel"/>:null}</>}</View><Text style={{fontSize:10,color:C.muted}}>{item.time}</Text></View>
              <View style={{flexDirection:'row',alignItems:'center',gap:8,marginTop:6}}>
                <Text numberOfLines={1} style={{fontSize:12,color:C.muted,flex:1}}>{item.last}</Text>
                {item.unread>0?<View style={{minWidth:20,height:20,paddingHorizontal:6,borderRadius:10,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}>
                  <Text style={{fontSize:10,color:'#fff',fontWeight:'900'}}>{item.unread>99?'99+':item.unread}</Text>
                </View>:null}
              </View>
            </View>
          </Btn>}/>
      }
    </>:null}
    {tab==='Updates'?<ScrollView contentContainerStyle={{padding:20,paddingBottom:30}}>
      <View style={{backgroundColor:C.paper,borderRadius:20,padding:18,marginBottom:18}}>
        <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Your status</Text>
        <Text style={{color:C.muted,fontSize:12,marginTop:5}}>Share a photo, video or text. It expires after 24 hours.</Text>
        <Btn onPress={()=>setStatusComposer(true)} style={{backgroundColor:C.green,padding:14,borderRadius:14,alignItems:'center',marginTop:13}}>
          <Text style={{color:'#fff',fontWeight:'900'}}>＋ Add status</Text>
        </Btn>
      </View>
      <Text style={{fontSize:16,fontWeight:'900',color:C.ink,marginBottom:4}}>Recent updates</Text>
      <Text style={{fontSize:11,color:C.muted,marginBottom:12}}>{new Set(statuses.map((item:any)=>item.user_id)).size} people · {statuses.length} updates shared in the last 24 hours</Text>
      {statuses.length===0?<Text style={{color:C.muted,textAlign:'center',padding:24}}>No active statuses from your contacts yet.</Text>:<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{paddingRight:8,paddingBottom:8}}>
        {statuses.map((status:any)=><View key={status.id} style={{width:220,marginRight:10,padding:10,borderRadius:17,backgroundColor:C.white,borderWidth:1,borderColor:status.viewed_by_me?C.line:C.green}}>
          <Btn onPress={()=>void openStatus(status)} disabled={statusOpening} style={{flexDirection:'row',alignItems:'center',gap:9,padding:0,backgroundColor:'transparent'}}>
            <View style={{width:42,height:42,borderRadius:21,borderWidth:2,borderColor:status.viewed_by_me?C.line:C.green,padding:2}}>
              <Avatar label={initials(status.display_name)} color={colorFor(status.user_id)} size={36} uri={status.avatar_signed_url}/>
            </View>
            <View style={{flex:1}}>
              <Text numberOfLines={1} style={{fontSize:12,fontWeight:'900',color:C.ink}}>{status.user_id===session.user.id?'Your status':status.display_name}</Text>{status.user_id===officialOwnerId?<OfficialTickBadge/>:null}
              <Text style={{fontSize:9,color:C.muted,marginTop:3}}>{timeLabel(status.created_at)} · {status.media_url?(status.viewed_by_me?'Viewed':'New status'):'Text update'}</Text>
            </View>
          </Btn>
          <Btn onPress={()=>void openStatus(status)} disabled={statusOpening} style={{marginTop:8,padding:0,backgroundColor:'transparent',alignItems:'stretch'}}>
            {status.media_preview_url?<Image source={{uri:status.media_preview_url}} resizeMode="cover" style={{width:'100%',height:86,borderRadius:11,backgroundColor:C.paper}}/>:
              <View style={{height:64,borderRadius:11,backgroundColor:C.paper,justifyContent:'center',padding:10}}><Text numberOfLines={2} style={{fontSize:11,color:C.ink}}>{status.text_content||status.body||'Text status · Tap to view'}</Text></View>}
          </Btn>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:7}}>
            {status.user_id===session.user.id?<Text style={{fontSize:9,color:C.green,fontWeight:'900'}}>◉ {status.view_count||0} · ♥ {status.like_count||0}</Text>:<Btn onPress={()=>void toggleStatusLike(status)} style={{paddingHorizontal:9,paddingVertical:5,borderRadius:10,backgroundColor:status.liked_by_me?'#ffe8ed':C.mint}}><Text style={{fontSize:10,fontWeight:'900',color:status.liked_by_me?'#c74768':C.green}}>{status.liked_by_me?'♥ Liked':'♡ Like'}</Text></Btn>}
          </View>
        </View>)}
      </ScrollView>}
      <View style={{height:1,backgroundColor:C.line,marginTop:18,marginBottom:18}}/>
      <View style={{marginBottom:12,flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
        <View style={{flex:1,paddingRight:8}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Channels</Text>
          <Text style={{fontSize:11,color:C.muted,marginTop:3}}>Follow updates from Guftin Official and creators</Text>
        </View>
        <View style={{flexDirection:'row',gap:7}}>
          <Btn onPress={()=>setChannelJoinOpen(true)} style={{backgroundColor:C.mint,padding:10,borderRadius:11}}><Text style={{color:C.green,fontWeight:'900'}}>Join</Text></Btn>
          <Btn onPress={()=>setChannelCreateOpen(true)} style={{backgroundColor:C.green,padding:10,borderRadius:11}}><Text style={{color:'#fff',fontWeight:'900'}}>＋ Create</Text></Btn>
        </View>
      </View>
      <TextInput value={channelSearch} onChangeText={setChannelSearch} placeholder="Search all public channels..." autoCapitalize="none" style={{backgroundColor:C.paper,borderRadius:13,padding:13,color:C.ink,marginBottom:10}}/>
      {channelsLoading&&channels.length===0?<Text style={{color:C.muted,padding:8}}>Loading channels…</Text>:null}
      {ownChannels.length?<Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:8,marginBottom:8}}>Your channels</Text>:null}
      {ownChannels.map(channel=><Btn key={channel.conversation_id} onPress={()=>openChannelChat(channel)} style={{width:'100%',flexDirection:'row',alignItems:'center',gap:10,backgroundColor:C.white,padding:12,borderRadius:15,marginBottom:8,borderWidth:1,borderColor:C.line}}><Avatar label={initials(channel.title||'C')} color={C.green} size={43} uri={channel.logo_signed_url}/><View style={{flex:1,alignItems:'flex-start'}}><Text style={{fontWeight:'900',color:C.ink}}>{channel.title||'My channel'}</Text><Text style={{fontSize:10,color:C.muted}}>{channel.is_public?'Public':'Private'} · Owner</Text></View><Text style={{fontSize:21,color:C.green}}>›</Text></Btn>)}
      {followedChannels.length?<Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:12,marginBottom:8}}>Following</Text>:null}
      {followedChannels.map(channel=><Btn key={channel.conversation_id} onPress={()=>openChannelChat(channel)} style={{width:'100%',flexDirection:'row',alignItems:'center',gap:10,backgroundColor:C.white,padding:11,borderRadius:14,marginBottom:7}}><Avatar label={initials(channel.title||'C')} color={C.green} size={42} uri={channel.logo_signed_url}/><View style={{flex:1,alignItems:'flex-start'}}><Text style={{fontWeight:'900',color:C.ink}}>{channel.title||'Guftin channel'}</Text><Text numberOfLines={1} style={{fontSize:10,color:C.muted}}>{channel.description||'Following channel'}</Text></View><Text style={{fontSize:11,color:C.green,fontWeight:'900'}}>Following</Text></Btn>)}
      {discoverChannels.length?<Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:12,marginBottom:8}}>Discover public channels</Text>:null}
      {discoverChannels.map(channel=><Btn key={channel.conversation_id} onPress={()=>openChannelChat(channel)} style={{width:'100%',flexDirection:'row',alignItems:'center',gap:10,backgroundColor:C.white,padding:11,borderRadius:14,marginBottom:7}}><Avatar label={initials(channel.title||'C')} color={C.green} size={42} uri={channel.logo_signed_url}/><View style={{flex:1,alignItems:'flex-start'}}><Text style={{fontWeight:'900',color:C.ink}}>{channel.title||'Guftin channel'}</Text><Text numberOfLines={2} style={{fontSize:10,color:C.muted}}>{channel.description||'Public channel'}</Text></View><Text style={{fontSize:21,color:C.green}}>›</Text></Btn>)}
      {!channelsLoading&&!ownChannels.length&&!followedChannels.length&&!discoverChannels.length?<Text style={{color:C.muted,textAlign:'center',padding:24}}>No channels found yet. Create one or search for a public channel.</Text>:null}
      <Text style={{fontSize:10,color:C.muted,marginTop:6}}>Channel broadcasts are separate from private encrypted chats.</Text>
    </ScrollView>:null}
    {tab==='Hub'?<ScrollView contentContainerStyle={{padding:16,paddingBottom:30}}>
      <View style={{backgroundColor:C.paper,borderRadius:18,padding:16,marginBottom:13}}>
        <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Explore stores and communities</Text>
        <Text style={{fontSize:11,color:C.muted,marginTop:4}}>Browse stores, products and Guftin Communities in one place</Text>
      </View>
      <View style={{backgroundColor:C.white,borderRadius:16,padding:12,borderWidth:1,borderColor:C.line}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:9}}>
          <View style={{flex:1,paddingRight:8}}>
            <Text style={{fontSize:15,fontWeight:'900',color:C.ink}}>Guftin Official & Your Communities</Text>
            <Text style={{fontSize:10,color:C.muted,marginTop:3}}>Private communities · only invited members can join</Text>
          </View>
          <Btn onPress={()=>setCommunityCreateOpen(true)} style={{backgroundColor:C.green,borderRadius:11,paddingHorizontal:12,paddingVertical:10,flexDirection:'row',alignItems:'center',gap:5}}>
            <Text style={{fontSize:15,color:'#fff',fontWeight:'900'}}>＋</Text>
            <Text style={{fontSize:11,color:'#fff',fontWeight:'900'}}>Create</Text>
          </Btn>
        </View>
        {hubLoading?<Text style={{fontSize:10,color:C.muted,paddingVertical:8}}>Refreshing communities…</Text>:null}
        {hubCommunities.length?[...hubCommunities].sort((a:any,b:any)=>Number(b.owner_id===officialOwnerId)-Number(a.owner_id===officialOwnerId)).map(x=><Btn key={x.id} onPress={()=>void loadCommunityDetails(x)} style={{width:'100%',flexDirection:'row',alignItems:'center',gap:11,backgroundColor:x.owner_id===officialOwnerId?'#fffaf0':C.mint,padding:12,borderRadius:12,borderWidth:1,borderColor:x.owner_id===officialOwnerId?'#dfbd62':'#d5eee0',marginBottom:8}}>
          {x.owner_id===officialOwnerId?<BrandLogo size={42}/>:<Avatar label={initials(x.title||'G')} color={C.green} size={42} uri={x.logo_signed_url}/>}
          <View style={{flex:1,alignItems:'flex-start'}}><View style={{flexDirection:'row',alignItems:'center',gap:5}}><Text numberOfLines={1} style={{fontSize:13,fontWeight:'900',color:C.ink}}>{x.owner_id===officialOwnerId?'Guftin Official Community':x.title}</Text>{x.owner_id===officialOwnerId?<OfficialTickBadge/>:null}</View><Text style={{fontSize:10,color:C.muted,marginTop:4}}>{x.owner_id===officialOwnerId?'Available to every Guftin account':x.role==='owner'?'Your private community · Owner':x.role==='admin'?'Private community · Admin':'Private community · Member'}</Text></View>
          <Text style={{fontSize:21,color:C.green,fontWeight:'900'}}>›</Text>
        </Btn>):<Text style={{fontSize:11,color:C.muted,paddingVertical:9}}>No communities yet. Create one to start.</Text>}
      </View>
      <View style={{marginTop:20,marginBottom:13}}>
        <View style={{height:2,backgroundColor:C.green,borderRadius:2}}/>
        <View style={{alignSelf:'center',marginTop:-13,backgroundColor:C.paper,paddingHorizontal:14,paddingVertical:3,borderRadius:20,borderWidth:1,borderColor:'#ccebd9'}}><Text style={{fontSize:13,fontWeight:'900',color:C.green}}>SHOPPING STORE</Text></View>
        <Text style={{fontSize:10,color:C.muted,textAlign:'center',marginTop:9}}>A separate marketplace · one Guftin Official store · individual seller profiles</Text>
      </View>
      <Btn disabled={!officialOwnerId} onPress={()=>{if(officialOwnerId)void openBusinessStore(officialOwnerId);}} style={{backgroundColor:'#e8f5ef',borderWidth:1,borderColor:'#ccebd9',borderRadius:17,padding:15,alignItems:'stretch',opacity:officialOwnerId?1:0.55}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
          <View style={{width:48,height:48,borderRadius:15,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:26,color:'#fff'}}>🛍️</Text></View>
          <View style={{flex:1}}><Text style={{fontSize:17,fontWeight:'900',color:C.green}}>Guftin Official Shopping Store</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>One shared marketplace for all sellers and products</Text></View>
          <Text style={{fontSize:23,color:C.green,fontWeight:'900'}}>›</Text>
        </View>
        <Text style={{fontSize:10,color:C.muted,marginTop:9}}>Create your seller profile inside this store, upload products and discuss each deal in Guftin Chat.</Text>
      </Btn>
      <View style={{backgroundColor:C.white,borderRadius:14,padding:12,marginTop:12,borderWidth:1,borderColor:C.line}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:9}}>
          <Avatar label={initials(myBusinessProfile?.store_name||'S')} color={C.green} size={38} uri={myBusinessProfile?.logo_signed_url}/>
          <View style={{flex:1}}><Text style={{fontSize:12,fontWeight:'900',color:C.ink}}>Your seller profile</Text><Text numberOfLines={1} style={{fontSize:10,color:C.muted,marginTop:3}}>{myBusinessProfile?.store_name||'Not created yet'}</Text></View>
          <Btn onPress={()=>{setBusinessDraftName(myBusinessProfile?.store_name||'');setBusinessDraftDescription(myBusinessProfile?.description||'');setBusinessDraftEmail(myBusinessProfile?.contact_email||'');setBusinessDraftPhone(myBusinessProfile?.contact_username?'@'+myBusinessProfile.contact_username:(myBusinessProfile?.contact_phone||''));setBusinessLogoAsset(null);setBusinessSetupOpen(true);}} style={{backgroundColor:C.green,padding:10,borderRadius:10}}><Text style={{color:'#fff',fontWeight:'900',fontSize:10}}>{myBusinessProfile?'Edit profile':'＋ Create profile'}</Text></Btn>
        </View>
      </View>
    </ScrollView>:null}
    {tab==='HoloSpace'?<ScrollView contentContainerStyle={{padding:16,paddingBottom:30}}>
      <View style={{backgroundColor:C.mint,borderRadius:20,padding:17,marginBottom:14}}>
        <Text style={{fontSize:21,fontWeight:'900',color:C.green}}>◎ Guftin HoloSpace</Text>
        <Text style={{fontSize:12,color:C.ink,marginTop:5}}>Your Friends. Your Memories. Your Own Universe.</Text>
        <Text style={{fontSize:10,color:C.muted,marginTop:7}}>Create private rooms and keep shared memories together.</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7,paddingBottom:13}}>
        {([['home','Home'],['mine','My Spaces'],['invited','Invited'],['recent','Recent'],['create','＋ Create']] as const).map(([key,label])=><Btn key={key} onPress={()=>setHoloView(key)} style={{paddingHorizontal:13,paddingVertical:9,borderRadius:18,backgroundColor:holoView===key?C.green:C.white,borderWidth:1,borderColor:holoView===key?C.green:C.line}}><Text style={{fontSize:11,fontWeight:'900',color:holoView===key?'#fff':C.ink}}>{label}</Text></Btn>)}
      </ScrollView>
      {holoView==='create'?<View style={{backgroundColor:C.white,borderRadius:17,padding:15,borderWidth:1,borderColor:C.line}}>
        <Text style={{fontSize:17,fontWeight:'900',color:C.ink}}>Create a new HoloSpace</Text>
        {holoSourceChat?<Text style={{fontSize:11,color:C.green,fontWeight:'800',marginTop:7}}>Linked to {holoSourceChat.name} · {holoSourceChat.kind==='group'?'Group chat':'Direct chat'}</Text>:null}
        <TextInput value={holoName} onChangeText={setHoloName} placeholder="Room name" maxLength={80} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:12}}/>
        <TextInput value={holoDescription} onChangeText={setHoloDescription} placeholder="Description (optional)" maxLength={600} multiline style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9,minHeight:75,textAlignVertical:'top'}}/>
        <View style={{flexDirection:'row',gap:8,marginTop:12}}>
          {(['private','public'] as const).map(value=><Btn key={value} onPress={()=>setHoloPrivacy(value)} style={{flex:1,padding:12,borderRadius:12,backgroundColor:holoPrivacy===value?C.green:C.paper,alignItems:'center'}}><Text style={{color:holoPrivacy===value?'#fff':C.ink,fontWeight:'900'}}>{value==='private'?'Private':'Public'}</Text></Btn>)}
        </View>
        <Btn disabled={holoSaving||!holoName.trim()} onPress={()=>void createHoloRoom()} style={{backgroundColor:C.green,padding:14,borderRadius:13,alignItems:'center',marginTop:13}}>{holoSaving?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Create HoloSpace</Text>}</Btn>
      </View>:null}
      {holoView==='room'&&holoSelected?<View style={{backgroundColor:C.white,borderRadius:17,padding:15,borderWidth:1,borderColor:C.line}}>
        <Btn onPress={()=>{setHoloSelected(null);setHoloView('mine');}} style={{alignSelf:'flex-start',paddingVertical:7,paddingHorizontal:10,backgroundColor:C.paper,borderRadius:10}}><Text style={{color:C.green,fontWeight:'900'}}>‹ Back to spaces</Text></Btn>
        <Text style={{fontSize:20,fontWeight:'900',color:C.ink,marginTop:12}}>{holoSelected.name}</Text>
        <Text style={{fontSize:11,color:C.muted,marginTop:4}}>{holoSelected.privacy} room · {holoMembers.filter(x=>x.invitation_status==='active').length} members · {holoOnlineMembers.length} online</Text>
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:16}}>Members & invitations</Text>
        <Text style={{fontSize:10,color:C.muted,marginTop:4}}>Active: {holoMembers.filter((x:any)=>x.invitation_status==='active').length} · Pending: {holoMembers.filter((x:any)=>x.invitation_status==='invited').length}</Text>
        {holoSelected.owner_id===session?.user?.id?<Btn disabled={holoSaving} onPress={()=>void inviteHoloChatParticipants()} style={{backgroundColor:C.green,padding:10,borderRadius:10,alignItems:'center',marginTop:8}}><Text style={{color:'#fff',fontWeight:'900'}}>Invite linked chat participants</Text></Btn>:null}
        {holoMembers.map((member:any)=><View key={member.user_id} style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:7,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flex:1}}><Text style={{fontSize:11,color:C.ink,fontWeight:'800'}}>{member.user_id===session?.user?.id?'You':(holoMemberProfiles[member.user_id]?.display_name||holoMemberProfiles[member.user_id]?.username||member.user_id.slice(0,8)+'…')} · {member.role}</Text><Text style={{fontSize:9,color:C.muted}}>{member.invitation_status==='invited'?'Invitation pending':'Joined member'}</Text></View>
          {holoSelected.owner_id===session?.user?.id&&member.role!=='owner'?<Btn onPress={()=>void removeHoloMember(member.user_id)} style={{padding:7,backgroundColor:C.paper,borderRadius:8}}><Text style={{fontSize:10,color:C.red,fontWeight:'800'}}>Remove</Text></Btn>:null}
        </View>)}
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:16}}>Room settings</Text>
        {holoSelected.owner_id===session?.user?.id?<View style={{gap:7,marginTop:7}}>
          <TextInput value={holoRoomNameDraft} onChangeText={setHoloRoomNameDraft} placeholder="Room name" maxLength={80} style={{backgroundColor:C.paper,borderRadius:10,padding:10,color:C.ink}}/>
          <TextInput value={holoRoomDescriptionDraft} onChangeText={setHoloRoomDescriptionDraft} placeholder="Description" maxLength={600} multiline style={{backgroundColor:C.paper,borderRadius:10,padding:10,color:C.ink}}/>
          <View style={{flexDirection:'row',gap:8}}>{(['private','public'] as const).map(value=><Btn key={value} onPress={()=>setHoloRoomPrivacyDraft(value)} style={{padding:9,borderRadius:9,backgroundColor:holoRoomPrivacyDraft===value?C.green:C.paper}}><Text style={{fontSize:10,fontWeight:'900',color:holoRoomPrivacyDraft===value?'#fff':C.ink}}>{value.toUpperCase()}</Text></Btn>)}</View>
          <Btn disabled={holoSaving} onPress={()=>void saveHoloRoomSettings()} style={{backgroundColor:C.green,padding:10,borderRadius:10,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>Save room settings</Text></Btn>
        </View>:<Text style={{fontSize:10,color:C.muted,marginTop:5}}>Only the room owner can change room details and privacy.</Text>}
        <Btn onPress={leaveOrDeleteHoloRoom} style={{alignSelf:'flex-start',marginTop:12,padding:8,backgroundColor:C.paper,borderRadius:9}}><Text style={{fontSize:10,color:C.red,fontWeight:'900'}}>{holoSelected.owner_id===session?.user?.id?'Delete room':'Leave room'}</Text></Btn>
        <Btn disabled={holoSaving} onPress={()=>void joinHoloVoiceRoom()} style={{backgroundColor:'#17105c',padding:13,borderRadius:12,alignItems:'center',marginTop:12}}>
          <Text style={{color:'#fff',fontWeight:'900'}}>Join Live Voice Hangout</Text>
        </Btn>
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:18}}>Memory Wall</Text>
        <TextInput value={holoMemoryDraft} onChangeText={setHoloMemoryDraft} placeholder="Write a memory to share…" multiline maxLength={5000} style={{backgroundColor:C.paper,borderRadius:12,padding:12,minHeight:75,textAlignVertical:'top',color:C.ink,marginTop:8}}/>
        <Btn disabled={holoSaving||!holoMemoryDraft.trim()} onPress={()=>void addHoloMemory()} style={{backgroundColor:C.green,padding:11,borderRadius:11,alignItems:'center',marginTop:8}}><Text style={{color:'#fff',fontWeight:'900'}}>＋ Save memory</Text></Btn>
        {holoMemories.map(memory=><View key={memory.id} style={{padding:11,borderBottomWidth:1,borderColor:C.line}}>
          {holoMemoryEditingId===memory.id?<><TextInput value={holoMemoryEditingBody} onChangeText={setHoloMemoryEditingBody} multiline maxLength={5000} style={{backgroundColor:C.paper,borderRadius:9,padding:9,color:C.ink,minHeight:65}}/><View style={{flexDirection:'row',gap:8,marginTop:7}}><Btn disabled={holoSaving||!holoMemoryEditingBody.trim()} onPress={()=>void saveHoloMemoryEdit()} style={{padding:8,backgroundColor:C.green,borderRadius:8}}><Text style={{color:'#fff',fontSize:10,fontWeight:'900'}}>Save</Text></Btn><Btn onPress={()=>{setHoloMemoryEditingId(null);setHoloMemoryEditingBody('');}} style={{padding:8,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.ink,fontSize:10}}>Cancel</Text></Btn></View></>:<><Text style={{color:C.ink,lineHeight:20}}>{memory.body}</Text><Text style={{color:C.muted,fontSize:10,marginTop:5}}>{timeLabel(memory.created_at)}</Text>{memory.author_id===session?.user?.id?<View style={{flexDirection:'row',gap:8,marginTop:6}}><Btn onPress={()=>{setHoloMemoryEditingId(memory.id);setHoloMemoryEditingBody(memory.body);}} style={{padding:7,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.ink,fontSize:10,fontWeight:'800'}}>Edit</Text></Btn><Btn onPress={()=>void deleteHoloMemory(memory)} style={{padding:7,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.red,fontSize:10,fontWeight:'800'}}>Delete</Text></Btn></View>:null}</>}
        </View>)}
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:17}}>Room themes</Text>
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:7,marginTop:8}}>{['aurora','midnight','ocean','sunset','forest','starlight'].map(theme=><Btn key={theme} onPress={()=>void chooseHoloTheme(theme)} style={{padding:10,borderRadius:10,backgroundColor:C.mint}}><Text style={{color:C.green,fontWeight:'800',fontSize:10}}>{theme}</Text></Btn>)}</View>
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:17}}>Your room avatar</Text>
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:7,marginTop:8}}>{['orbit','comet','nova','planet','moon','star','nebula','rocket','flower','spark'].map(avatar=><Btn key={avatar} onPress={()=>void saveHoloAvatar(avatar)} style={{padding:10,borderRadius:10,backgroundColor:C.paper}}><Text style={{color:C.ink,fontWeight:'800',fontSize:10}}>{avatar}</Text></Btn>)}</View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:17}}>
          <Text style={{fontSize:15,fontWeight:'900',color:C.ink}}>Shared Gallery</Text>
          <Btn disabled={holoSaving} onPress={()=>void addHoloGalleryMedia()} style={{backgroundColor:C.green,paddingHorizontal:12,paddingVertical:8,borderRadius:10}}><Text style={{color:'#fff',fontSize:11,fontWeight:'900'}}>＋ Add media</Text></Btn>
        </View>
        {holoGallery.length===0?<Text style={{fontSize:11,color:C.muted,marginTop:7}}>No shared media yet. Add a photo or supported video for room members.</Text>:<View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:9}}>
          {holoGallery.map((item:any)=><View key={item.id} style={{width:'47%',backgroundColor:C.paper,borderRadius:12,padding:7}}>
            {item.media_type==='image'?<Image source={{uri:item.url}} resizeMode="cover" style={{height:112,borderRadius:9,backgroundColor:C.line}}/>:<VideoBubble uri={item.url}/>}
            <Text numberOfLines={1} style={{fontSize:10,color:C.muted,marginTop:5}}>{item.caption||item.mime_type}</Text>
            {item.uploaded_by===session?.user?.id||holoSelected.owner_id===session?.user?.id?<Btn onPress={()=>void removeHoloGalleryMedia(item)} style={{alignSelf:'flex-start',padding:5,backgroundColor:C.paper}}><Text style={{fontSize:10,color:C.red,fontWeight:'800'}}>Remove</Text></Btn>:null}
          </View>)}
        </View>}
        <Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:17}}>Special Moments & Countdowns</Text>
        <TextInput value={holoEventTitle} onChangeText={setHoloEventTitle} placeholder="Birthday or special occasion" maxLength={120} style={{backgroundColor:C.paper,borderRadius:10,padding:10,color:C.ink,marginTop:8}}/>
        <TextInput value={holoEventDate} onChangeText={setHoloEventDate} placeholder="Date and time (YYYY-MM-DDTHH:mm)" style={{backgroundColor:C.paper,borderRadius:10,padding:10,color:C.ink,marginTop:7}}/>
        <Btn disabled={holoSaving||!holoEventTitle.trim()||!holoEventDate.trim()} onPress={()=>void createHoloEvent()} style={{backgroundColor:C.green,padding:10,borderRadius:10,alignItems:'center',marginTop:7}}><Text style={{color:'#fff',fontWeight:'900'}}>＋ Save countdown</Text></Btn>
        {holoEvents.map(event=><View key={event.id} style={{paddingVertical:8,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:8}}><View style={{flex:1}}><Text style={{color:C.ink,fontSize:12,fontWeight:'800'}}>{event.title}</Text><Text style={{color:C.muted,fontSize:10,marginTop:3}}>{timeLabel(event.starts_at)} · {event.timezone}</Text></View>{event.created_by===session?.user?.id||holoSelected.owner_id===session?.user?.id?<View style={{flexDirection:'row',gap:6}}><Btn onPress={()=>{setHoloEventEditingId(event.id);setHoloEventTitle(event.title);setHoloEventDate(new Date(event.starts_at).toISOString().slice(0,16));}} style={{padding:7,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.ink,fontSize:10,fontWeight:'800'}}>Edit</Text></Btn><Btn onPress={()=>Alert.alert('Delete event?','Remove this room countdown?', [{text:'Cancel',style:'cancel'},{text:'Delete',style:'destructive',onPress:async()=>{try{await holoClient.deleteEvent(event.id);setHoloEvents(items=>items.filter((x:any)=>x.id!==event.id));}catch(error:any){Alert.alert('Could not delete event',error?.message||'Please try again.');}}}])} style={{padding:7,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.red,fontSize:10,fontWeight:'800'}}>Delete</Text></Btn></View>:null}</View>
          {holoEventEditingId===event.id?<View style={{gap:7,marginTop:8}}><TextInput value={holoEventTitle} onChangeText={setHoloEventTitle} maxLength={120} placeholder="Event title" style={{backgroundColor:C.paper,borderRadius:8,padding:9,color:C.ink}}/><TextInput value={holoEventDate} onChangeText={setHoloEventDate} placeholder="YYYY-MM-DDTHH:mm" style={{backgroundColor:C.paper,borderRadius:8,padding:9,color:C.ink}}/><View style={{flexDirection:'row',gap:7}}><Btn disabled={holoSaving} onPress={()=>void saveHoloEventEdit()} style={{padding:8,backgroundColor:C.green,borderRadius:8}}><Text style={{color:'#fff',fontSize:10,fontWeight:'900'}}>Save changes</Text></Btn><Btn onPress={()=>{setHoloEventEditingId(null);setHoloEventTitle('');setHoloEventDate('');}} style={{padding:8,backgroundColor:C.paper,borderRadius:8}}><Text style={{color:C.ink,fontSize:10}}>Cancel</Text></Btn></View></View>:null}
        </View>)}
        {holoLoading?<GuftinLoader color={C.green}/>:null}
      </View>:null}
      {holoView==='home'||holoView==='mine'||holoView==='recent'?<View>
        <Text style={{fontSize:16,fontWeight:'900',color:C.ink,marginBottom:9}}>{holoView==='recent'?'Recent HoloSpaces':holoView==='mine'?'My HoloSpaces':'Your HoloSpaces'}</Text>
        {holoLoading&&holoRooms.length===0?<GuftinLoader color={C.green}/>:holoRooms.length===0?<Text style={{color:C.muted,textAlign:'center',padding:22}}>No HoloSpaces yet. Create a room to start sharing memories.</Text>:holoRooms.map(room=><Btn key={room.id} onPress={()=>void openHoloRoom(room)} style={{backgroundColor:C.white,borderRadius:15,padding:14,marginBottom:9,borderWidth:1,borderColor:C.line,alignItems:'stretch'}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{fontSize:14,fontWeight:'900',color:C.ink,flex:1}}>{room.name}</Text><Text style={{fontSize:9,fontWeight:'900',color:C.green}}>{room.privacy.toUpperCase()}</Text></View>
          <Text numberOfLines={2} style={{fontSize:11,color:C.muted,marginTop:5}}>{room.description||'A shared Guftin room'}</Text>
          <Text style={{fontSize:10,color:C.green,fontWeight:'900',marginTop:8}}>Open room ›</Text>
        </Btn>)}
      </View>:null}
      {holoView==='invited'?<View>
        <Text style={{fontSize:16,fontWeight:'900',color:C.ink,marginBottom:9}}>Invited Spaces</Text>
        {holoInvites.length===0?<Text style={{color:C.muted,textAlign:'center',padding:22}}>You have no pending room invitations.</Text>:holoInvites.map((invite:any)=><View key={invite.room_id} style={{backgroundColor:C.white,borderRadius:14,padding:13,marginBottom:8,borderWidth:1,borderColor:C.line}}><Text style={{fontWeight:'900',color:C.ink}}>{invite.holospace_rooms?.name||'HoloSpace invitation'}</Text><Text style={{fontSize:10,color:C.muted,marginTop:4}}>Invited to join a shared room</Text><Btn onPress={()=>void acceptHoloInvite(invite.room_id)} style={{backgroundColor:C.green,padding:10,borderRadius:10,alignItems:'center',marginTop:9}}><Text style={{color:'#fff',fontWeight:'900'}}>Accept invitation</Text></Btn></View>)}
      </View>:null}
    </ScrollView>:null}
    <DismissibleModal visible={!!holoVoiceSession} animationType="slide" presentationStyle="fullScreen" onRequestClose={()=>setHoloVoiceSession(null)}>
      {holoVoiceSession?<LiveKitRoom serverUrl={holoVoiceSession.serverUrl} token={holoVoiceSession.token} connect={true} audio={true} video={false}
        onConnected={()=>console.info('HoloSpace voice connected')}
        onDisconnected={()=>{void stopGuftinCallAudioSession();setHoloVoiceSession(null);}}
        onError={(error:any)=>{Alert.alert('Voice connection failed',error?.message||'Could not connect to the room.');setHoloVoiceSession(null);}}>
        <HoloVoiceControls onLeave={()=>setHoloVoiceSession(null)}/>
      </LiveKitRoom>:null}
    </DismissibleModal>
    {tab==='Magic'?<MagicMomentsScreen userId={session.user.id} chats={chats} getDeviceIdentity={ensureDeviceIdentity} initialMomentId={pendingMagicMomentId} onInitialMomentHandled={()=>setPendingMagicMomentId(null)} onSendInvitationMessage={sendMagicMomentInviteMessage} onBack={()=>setTab('Chats')} onOpenProfile={()=>setTab('You')} onOpenChat={(chat:any)=>openChat(chat)}/>:null}
    {tab==='AI'?<KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':'height'} keyboardVerticalOffset={Platform.OS==='ios'?insets.top:0}><View style={{flex:1,paddingHorizontal:14,paddingTop:12,paddingBottom:aiKeyboardVisible?8:10}}>
      <View style={{backgroundColor:C.mint,borderRadius:20,padding:13,marginBottom:10,borderWidth:1,borderColor:'#d2ead9'}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:11}}>
          <View style={{width:44,height:44,borderRadius:15,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}>
            <Text style={{fontSize:25,color:'#fff',fontWeight:'900'}}>✦</Text>
          </View>
          <View style={{flex:1,minWidth:0}}>
            <Text style={{fontSize:18,fontWeight:'900',color:C.green}}>Karaboz</Text>
            <Text numberOfLines={1} style={{fontSize:11,color:C.ink,marginTop:3}}>Private on-device AI · Urdu, Hindi & English</Text>
          </View>
        </View>
        <View style={{flexDirection:'row',alignItems:'center',gap:8,marginTop:11}}>
          <Btn onPress={()=>setAiVoiceEnabled(value=>!value)} style={{flex:1,minWidth:0,backgroundColor:C.white,paddingHorizontal:10,paddingVertical:10,borderRadius:12,alignItems:'center'}}>
            <Text numberOfLines={1} style={{color:C.green,fontWeight:'900',fontSize:11}}>{aiVoiceEnabled?'🔊 Voice on':'🔇 Voice off'}</Text>
          </Btn>
          <Btn onPress={startNewAIChat} style={{backgroundColor:C.white,paddingHorizontal:13,paddingVertical:10,borderRadius:12}}>
            <Text style={{color:C.green,fontWeight:'900',fontSize:11}}>＋ New</Text>
          </Btn>
          <Btn onPress={()=>void loadAIChats()} style={{backgroundColor:C.white,paddingHorizontal:13,paddingVertical:10,borderRadius:12}}>
            <Text style={{color:C.green,fontWeight:'900',fontSize:11}}>History</Text>
          </Btn>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow:0,marginBottom:9}} contentContainerStyle={{gap:7,paddingRight:4}}>
        {([['chat','Ask AI'],['write','Write'],['translate','Translate'],['summarize','Summarize'],['reply','Suggest reply']] as Array<[typeof aiMode,string]>).map(([mode,label])=><Btn key={mode} onPress={()=>setAiMode(mode)} style={{paddingHorizontal:13,paddingVertical:9,borderRadius:18,backgroundColor:aiMode===mode?C.green:C.white,borderWidth:1,borderColor:aiMode===mode?C.green:C.line}}><Text style={{fontSize:11,fontWeight:'900',color:aiMode===mode?'#fff':C.ink}}>{label}</Text></Btn>)}
      </ScrollView>
      {aiHistoryOpen?<View style={{backgroundColor:C.white,borderRadius:15,padding:10,marginBottom:10,maxHeight:160}}>
        <Text style={{fontWeight:'900',color:C.ink,marginBottom:7}}>Recent AI chats</Text>
        <ScrollView>
          {aiChats.length?aiChats.map((chat:any)=><Btn key={chat.id} onPress={()=>void openAIChat(chat.id)} style={{paddingVertical:9,borderBottomWidth:1,borderColor:C.line,alignItems:'flex-start'}}><Text numberOfLines={1} style={{color:C.ink,fontWeight:'700'}}>{chat.title||'New chat'}</Text><Text style={{fontSize:10,color:C.muted}}>{chat.message_count||0} messages</Text></Btn>):<Text style={{color:C.muted,fontSize:11,padding:8}}>No saved AI chats yet.</Text>}
        </ScrollView>
      </View>:null}
      <ScrollView ref={aiMessagesScrollRef} style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled" onContentSizeChange={()=>aiMessagesScrollRef.current?.scrollToEnd({animated:true})} contentContainerStyle={{paddingBottom:12,gap:10}}>
        {aiMessages.length===0?<View style={{alignItems:'center',paddingHorizontal:18,paddingVertical:34}}>
          <View style={{width:66,height:66,borderRadius:23,backgroundColor:C.mint,alignItems:'center',justifyContent:'center',marginBottom:14}}><Text style={{fontSize:32,color:C.green}}>✦</Text></View>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>How can I help?</Text>
          <Text style={{fontSize:12,color:C.muted,textAlign:'center',lineHeight:18,marginTop:7}}>Ask a question, write a message, translate text or get help replying to someone.</Text>
          <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'center',gap:8,marginTop:18}}>
            {['Explain something simply','Write a polite message','Translate into Urdu','Suggest a friendly reply'].map((hint,i)=><Btn key={hint} onPress={()=>{setAiMode((['chat','write','translate','reply'] as any)[i]);setAiDraft(hint+': ');}} style={{backgroundColor:C.white,borderWidth:1,borderColor:C.line,borderRadius:13,padding:11}}><Text style={{fontSize:11,color:C.green,fontWeight:'800'}}>{hint}</Text></Btn>)}
          </View>
        </View>:aiMessages.map((item,index)=><View key={index} style={{alignSelf:item.role==='user'?'flex-end':'flex-start',maxWidth:'90%',backgroundColor:item.role==='user'?C.mint:C.white,borderRadius:16,padding:13,borderWidth:1,borderColor:C.line}}>
          <Text style={{fontSize:10,fontWeight:'900',color:C.green,marginBottom:5}}>{item.role==='user'?'You':'Karaboz AI'}</Text>
          <Text selectable style={{fontSize:13,color:C.ink,lineHeight:20}}>{item.content}</Text>
        </View>)}
        {aiBusy?<View style={{alignSelf:'flex-start',backgroundColor:C.white,borderRadius:14,padding:12}}><Text style={{fontSize:12,color:C.muted}}>Karaboz AI is thinking…</Text></View>:null}
      </ScrollView>
      {aiRuntimeStatus==='downloading'||aiRuntimeStatus==='loading'?<View style={{paddingHorizontal:4,paddingBottom:8}}><Text style={{fontSize:10,color:C.green,fontWeight:'800'}}>{aiRuntimeStatus==='downloading'?'Downloading the on-device AI model':'Preparing the local AI model'} · {Math.round(aiDownloadProgress)}%</Text><View style={{height:5,backgroundColor:C.line,borderRadius:4,overflow:'hidden',marginTop:5}}><View style={{height:5,width:(Math.max(2,Math.min(100,aiDownloadProgress))+'%') as any,backgroundColor:C.green}}/></View></View>:null}
      <View style={{backgroundColor:C.white,borderRadius:25,padding:7,borderWidth:1.5,borderColor:'#b8dfc9',flexDirection:'row',alignItems:'center',gap:8,minHeight:62,elevation:3,shadowColor:'#123d2d',shadowOpacity:.07,shadowRadius:8,shadowOffset:{width:0,height:2}}}>
        <Btn accessibilityLabel={aiListening?'Stop voice input':'Start voice input'} onPress={()=>void startKarabozVoiceInput()} disabled={aiBusy} style={{width:44,height:44,flexShrink:0,borderRadius:22,backgroundColor:aiListening?'#b94e48':C.mint,alignItems:'center',justifyContent:'center'}}>
          <Text style={{fontSize:19,color:aiListening?'#fff':C.green,fontWeight:'900'}}>{aiListening?'■':'🎙'}</Text>
        </Btn>
        <TextInput
          value={aiDraft}
          onChangeText={setAiDraft}
          placeholder={aiListening?'سن رہا ہوں…':aiMode==='translate'?'Text to translate…':aiMode==='write'?'What should I write for you?':aiMode==='reply'?'Paste a message to get reply ideas…':'Message Karaboz…'}
          multiline
          scrollEnabled
          blurOnSubmit={false}
          maxLength={4000}
          textAlignVertical="center"
          underlineColorAndroid="transparent"
          style={{flex:1,minWidth:0,minHeight:44,maxHeight:116,alignSelf:'center',paddingHorizontal:8,paddingTop:10,paddingBottom:10,color:C.ink,fontSize:15,lineHeight:21,includeFontPadding:false}}
        />
        <Btn accessibilityLabel="Send message to Karaboz" disabled={aiBusy||!aiDraft.trim()} onPress={()=>void sendAIMessage()} style={{width:46,height:46,flexShrink:0,borderRadius:23,backgroundColor:aiBusy||!aiDraft.trim()?C.line:C.green,alignItems:'center',justifyContent:'center'}}>
          <Text style={{fontSize:23,lineHeight:27,color:'#fff',fontWeight:'900'}}>↑</Text>
        </Btn>
      </View>
      <Text style={{fontSize:9,color:C.muted,textAlign:'center',marginTop:6}}>Your questions stay on this phone. Offline voice input needs a supported system language model. AI can make mistakes.</Text>
    </View></KeyboardAvoidingView>:null}
    {tab==='Calls'?<ScrollView contentContainerStyle={{padding:18,paddingBottom:30}}>
      <View style={{backgroundColor:C.paper,borderRadius:18,padding:16,marginBottom:16}}>
        <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Call history</Text>
        <Text style={{fontSize:11,color:C.muted,marginTop:5}}>Your recent voice and video calls</Text>
      </View>
      {callHistory.length===0?<Text style={{color:C.muted,textAlign:'center',padding:32}}>No calls yet. Start a call from any direct chat.</Text>:callHistory.map((call:any)=><View key={call.id} style={{flexDirection:'row',alignItems:'center',gap:12,padding:13,borderBottomWidth:1,borderColor:C.line}}>
        <PremiumCallIcon type={call.call_type==='video'?'video':'voice'} size={38}/>
        <View style={{flex:1}}>
          <Text style={{fontWeight:'900',color:C.ink}}>{call.peer_name}</Text>
          <Text style={{fontSize:11,color:C.muted,marginTop:3}}>{call.outgoing?'Outgoing':'Incoming'} {call.call_type==='video'?'video':'voice'} call · {call.status}</Text>
          <Text style={{fontSize:10,color:C.muted,marginTop:3}}>{timeLabel(call.started_at||call.ended_at||'')}</Text>
        </View>
        <Text style={{color:call.status==='accepted'||call.status==='ended'?C.green:C.muted,fontSize:11,fontWeight:'800'}}>{call.status==='missed'?'Missed':call.status==='declined'?'Declined':call.status==='ringing'?'Ringing':'Done'}</Text>
      </View>)}
      <Text style={{fontSize:10,color:C.muted,marginTop:15,lineHeight:16}}>Incoming calls can arrive as push alerts while Guftin is closed when notifications are enabled on this phone. Use Accept or Decline on the call notification. Full-screen continuous ringing still depends on native call-screen integration and platform credentials.</Text>
    </ScrollView>:null}
    {tab==='You'?<ScrollView contentContainerStyle={{padding:22}}>
      <View style={{alignItems:'center',padding:25,backgroundColor:C.paper,borderRadius:22}}>
        <Btn disabled={profileIsOfficialBadge} onPress={chooseProfilePhoto} style={{alignItems:'center',opacity:profileIsOfficialBadge?0.7:1}}><Avatar label={initials(profile?.display_name||session.user.email||'KC')} color={C.green} size={88} uri={profileAvatarUrl}/><Text style={{color:C.green,fontWeight:'800',fontSize:12,marginTop:8}}>{profileIsOfficialBadge?'Official profile photo · Locked':profileUploading?'Uploading…':'Change profile photo'}</Text></Btn>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:7,marginTop:12}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{profile?.display_name||'Your profile'}</Text>
          {(profileIsOfficialBadge||session.user.id===officialOwnerId)?<OfficialTickBadge/>:null}
        </View>
        <Text style={{color:C.muted,fontSize:12,marginTop:4}}>{session.user.email||'Verified account'}</Text>
        <Text style={{color:C.green,fontSize:13,fontWeight:'800',marginTop:6}}>@{profile?.username}</Text>
      </View>
      <Text style={{fontWeight:'800',color:C.ink,marginTop:25,marginBottom:8}}>Display name</Text>
      <TextInput editable={!profileIsOfficialBadge} value={profileName} onChangeText={setProfileName} placeholder="Your name" maxLength={40} style={{backgroundColor:C.paper,borderRadius:14,padding:15,color:C.ink,opacity:profileIsOfficialBadge?0.7:1}}/>
      <Text style={{fontWeight:'800',color:C.ink,marginTop:15,marginBottom:8}}>Username</Text>
      {<View style={{backgroundColor:C.paper,borderRadius:14,padding:15,borderWidth:1,borderColor:C.line}}>
          <Text style={{color:C.ink,fontWeight:'900'}}>@{profile?.username||'Not set'}</Text>
          <Text style={{color:C.muted,fontSize:11,marginTop:5}}>Your Guftin ID is permanent and cannot be changed.</Text>
        </View>}
      <Text style={{fontWeight:'800',color:C.ink,marginTop:15,marginBottom:8}}>About</Text>
      <TextInput value={about} onChangeText={setAbout} placeholder="A little about you" maxLength={160} multiline style={{backgroundColor:C.paper,borderRadius:14,padding:15,color:C.ink,minHeight:75,textAlignVertical:'top'}}/>
      <Btn disabled={savingProfile||profileUploading} onPress={saveProfile} style={{backgroundColor:C.green,padding:15,borderRadius:14,alignItems:'center',marginTop:10}}>{savingProfile?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'800'}}>Save profile</Text>}</Btn>

      {!canManageOfficialBadges?<View style={{padding:16,backgroundColor:C.white,borderRadius:19,borderWidth:1,borderColor:C.line,marginTop:20,elevation:5,shadowColor:'#12452f',shadowOpacity:.12,shadowRadius:12,shadowOffset:{width:0,height:5}}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
          <View style={{width:44,height:44,borderRadius:15,backgroundColor:C.mint,alignItems:'center',justifyContent:'center'}}>
            <Text style={{fontSize:23,color:C.green}}>✓</Text>
          </View>
          <View style={{flex:1}}>
            <Text style={{fontSize:16,fontWeight:'900',color:C.ink}}>Official badge</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:3}}>{profileIsOfficialBadge?'Your account has an Official badge':'Build trust with an Official badge on your Guftin profile'}</Text>
          </View>
        </View>
        {myOfficialBadgeApplication?.decision_message?<View style={{padding:12,borderRadius:12,backgroundColor:C.mint,marginTop:12}}>
          <Text style={{fontSize:11,color:C.green,fontWeight:'900'}}>GUFTIN OFFICIAL UPDATE</Text>
          <Text style={{fontSize:12,color:C.ink,lineHeight:18,marginTop:5}}>{myOfficialBadgeApplication.decision_message}</Text>
        </View>:null}
        {myOfficialBadgeApplication&&['pending','verified_pending_badge'].includes(myOfficialBadgeApplication.status)?<Text style={{color:C.muted,fontSize:11,marginTop:10}}>Request status: {myOfficialBadgeApplication.status==='pending'?'Under review':'Initial review passed · Final verification pending'}</Text>:null}
        {profileIsOfficialBadge?<Text style={{color:C.muted,fontSize:11,lineHeight:17,marginTop:10}}>Your profile photo, display name and username are locked while this badge is active. You can request badge removal below.</Text>:null}
        <Btn disabled={!!myOfficialBadgeApplication&&['pending','verified_pending_badge'].includes(myOfficialBadgeApplication.status)} onPress={openOfficialBadgeApplication} style={{backgroundColor:C.green,padding:14,borderRadius:13,alignItems:'center',marginTop:14,opacity:myOfficialBadgeApplication&&['pending','verified_pending_badge'].includes(myOfficialBadgeApplication.status)?0.55:1}}>
          <Text style={{color:'#fff',fontWeight:'900'}}>{profileIsOfficialBadge?'Request to remove Official badge':'Apply for Official badge'}</Text>
        </Btn>
        <Text style={{fontSize:10,color:C.muted,lineHeight:15,marginTop:9}}>Applications are reviewed manually. A public website or creator profile link may help verify your account.</Text>
      </View>:null}

      <View style={{padding:15,backgroundColor:C.mint,borderRadius:14,marginTop:18}}>
        <Text style={{fontWeight:'900',color:C.green}}>🔒 Message encryption</Text>
        <Text style={{color:C.ink,fontSize:12,lineHeight:18,marginTop:6}}>{e2eeStatus==='ready'?'This device has a private key stored locally. New text messages are encrypted for each registered conversation device before upload.':'This device encryption key is not available yet. Secure text sending is paused.'}</Text>
        <Text style={{color:C.muted,fontSize:10,lineHeight:15,marginTop:6}}>This is an early encryption implementation with no forward secrecy or verified safety numbers, and private keys cannot be recovered after reinstalling Android. New direct voice/video calls now use LiveKit media E2EE with a per-call key wrapped to each registered device. Status updates are not encrypted, and neither messaging nor calling has had an independent security audit.</Text>
      </View>
      <Btn onPress={()=>Alert.alert('Privacy','New text messages and photo/video attachments are encrypted on the sending device before upload. New direct voice/video calls use LiveKit media E2EE with a per-call key wrapped to each registered device. Public keys are not yet verified with safety numbers, forward secrecy is not implemented, status is not end-to-end encrypted, and this version has not had an independent security audit.')} style={{padding:18,borderBottomWidth:1,borderColor:C.line,marginTop:12}}><Text style={{color:C.ink,fontWeight:'700'}}>Privacy and security　›</Text></Btn>
      <Btn onPress={()=>void WebBrowser.openBrowserAsync(PRIVACY_POLICY_URL).catch((error:any)=>Alert.alert('Privacy Policy could not open',error?.message||'Please try again.'))} style={{padding:18,borderBottomWidth:1,borderColor:C.line}}>
        <Text style={{color:C.ink,fontWeight:'800'}}>Read full Privacy Policy　›</Text>
      </Btn>
            <View style={{padding:15,backgroundColor:C.mint,borderRadius:14,marginTop:18}}>
        <Text style={{fontWeight:'900',color:C.green}}>Contact Guftin Official</Text>
        <Text style={{color:C.ink,fontSize:12,lineHeight:18,marginTop:6}}>For complaints, feedback, feature requests or any question about Guftin, contact our official team directly.</Text>
        <Btn onPress={()=>void openGuftinSupport()} style={{backgroundColor:C.green,padding:13,borderRadius:12,alignItems:'center',marginTop:10}}><Text style={{color:'#fff',fontWeight:'900'}}>Email Guftin Official · guftinofficle@gmail.com</Text></Btn>
      </View>
<Btn onPress={()=>supabase.auth.signOut()} style={{padding:18}}><Text style={{color:C.red,fontWeight:'800'}}>Sign out</Text></Btn>
    </ScrollView>:null}
    {tab==='Chats'?<Btn onPress={()=>setAddOpen(true)} accessibilityLabel="Add Contact" style={{position:'absolute',right:14,bottom:Math.max(insets.bottom,5)+224,minWidth:122,height:48,paddingHorizontal:13,borderRadius:24,backgroundColor:C.white,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:7,borderWidth:1.5,borderColor:'#bdebd0',elevation:10,shadowColor:'#064b31',shadowOpacity:.18,shadowRadius:8,shadowOffset:{width:0,height:3}}}><View style={{width:25,height:25,borderRadius:13,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:20,lineHeight:23,color:'#fff',fontWeight:'900'}}>＋</Text></View><Text style={{fontSize:12,color:C.green,fontWeight:'900'}}>Add Contact</Text></Btn>:null}
    {tab==='Chats'?<Btn onPress={openKarabozAI} style={{position:'absolute',right:18,bottom:Math.max(insets.bottom,5)+158,width:58,height:58,borderRadius:29,backgroundColor:C.green,alignItems:'center',justifyContent:'center',elevation:12,shadowColor:'#064b31',shadowOpacity:.28,shadowRadius:9,shadowOffset:{width:0,height:4},borderWidth:3,borderColor:'#d8f8e5'}}><Text style={{fontSize:29,color:'#fff',fontWeight:'900'}}>✦</Text></Btn>:null}
    {adsReady&&tab!=='You'&&tab!=='Magic'&&!(tab==='AI'&&aiKeyboardVisible)?<View style={{alignItems:'center',justifyContent:'center',backgroundColor:C.white,minHeight:50,paddingTop:4}}>
      <BannerAd
        unitId={__DEV__?TestIds.BANNER:(process.env.EXPO_PUBLIC_ADMOB_BANNER_UNIT_ID||'ca-app-pub-3116820002792089/9054692427')}
        size={BannerAdSize.BANNER}
        requestOptions={{requestNonPersonalizedAdsOnly:true}}
        onAdFailedToLoad={error=>console.warn('AdMob banner failed:',error?.message||error)}
      />
    </View>:null}
    {tab!=='Magic'&&!(tab==='AI'&&aiKeyboardVisible)?<View style={{marginHorizontal:7,marginBottom:Math.max(insets.bottom,5),height:66,paddingTop:5,paddingBottom:5,borderRadius:27,borderWidth:1,borderColor:C.line,flexDirection:'row',alignItems:'center',justifyContent:'space-around',backgroundColor:C.white,elevation:10,shadowColor:'#123d2d',shadowOpacity:.09,shadowRadius:12,shadowOffset:{width:0,height:4}}}>
      {([['Chats','▤'],['Updates','◉'],['Magic','✧'],['Hub','🛍'],['Calls','☎']] as string[][]).map(([t,icon])=><Btn key={t} onPress={()=>setTab(t)} style={{flex:1,minWidth:0,alignItems:'center',justifyContent:'center',paddingHorizontal:0,paddingVertical:4}}>
        {t==='Calls'?<PremiumCallIcon type="voice" size={24}/>:<Text style={{fontSize:20,color:tab===t?C.green:C.muted,fontWeight:'900'}}>{icon}</Text>}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={{fontSize:9,fontWeight:tab===t?'900':'600',color:tab===t?(t==='Calls'?'#c91738':C.green):C.muted,marginTop:3,textAlign:'center'}}>{t==='Chats'?'Chat':t==='Magic'?'Magic Movement':t==='Hub'?'Shopping Store':t==='Calls'?'Call History':'Updates'}</Text>
        {tab===t?<View style={{height:3,width:24,borderRadius:3,backgroundColor:t==='Calls'?'#c91738':C.green,marginTop:3}}/>:null}
      </Btn>)}
    </View>:null}

    <DismissibleModal visible={groupCreateOpen} transparent animationType="slide" onRequestClose={()=>{setGroupCreateOpen(false);setCommunityGroupTarget(null);}}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'flex-end'}}>
        <View style={{backgroundColor:C.white,borderTopLeftRadius:24,borderTopRightRadius:24,padding:20,maxHeight:'88%'}}>
          <Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Create a group</Text>
          <Text style={{fontSize:12,color:C.muted,marginTop:5}}>Choose a name and add people from your saved contacts.</Text>
          <TextInput value={groupName} onChangeText={setGroupName} placeholder="Group name" maxLength={60} style={{backgroundColor:C.paper,borderRadius:14,padding:14,marginTop:15,color:C.ink}}/>
          <Text style={{fontSize:13,fontWeight:'900',color:C.ink,marginTop:16,marginBottom:8}}>Members ({selectedGroupIds.length})</Text>
          {groupContactsLoading?<GuftinLoader color={C.green} style={{padding:24}}/>:groupContacts.length===0?
            <Text style={{color:C.muted,padding:20,textAlign:'center'}}>No saved contacts yet. Add contacts by username first.</Text>:
            <FlatList data={groupContacts} keyExtractor={(item:any)=>item.id} style={{maxHeight:300}} renderItem={({item}:any)=>{
              const selected=selectedGroupIds.includes(item.id);
              return <Btn onPress={()=>toggleGroupMember(item.id)} style={{flexDirection:'row',alignItems:'center',gap:11,paddingVertical:10,borderBottomWidth:1,borderColor:C.line}}>
                <Avatar label={initials(item.display_name||item.username||'G')} color={colorFor(item.id)} size={42} uri={item.avatar_signed_url}/>
                <View style={{flex:1}}><Text style={{fontWeight:'800',color:C.ink}}>{item.display_name||'Guftin member'}</Text><Text style={{fontSize:11,color:C.muted}}>@{item.username||'member'}</Text></View>
                <Text style={{fontSize:20,color:selected?C.green:C.muted,fontWeight:'900'}}>{selected?'☑':'＋'}</Text>
              </Btn>;
            }}/>}
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:18}}>
            <Btn onPress={()=>{setGroupCreateOpen(false);setCommunityGroupTarget(null);}} style={{padding:13}}><Text style={{color:C.muted,fontWeight:'700'}}>Cancel</Text></Btn>
            <Btn disabled={groupCreating||groupContactsLoading||selectedGroupIds.length===0} onPress={()=>void createGroup()} style={{backgroundColor:C.green,paddingHorizontal:18,paddingVertical:13,borderRadius:13}}>
              {groupCreating?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Create group</Text>}
            </Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>

    <DismissibleModal visible={appLocked} transparent animationType="fade" onRequestClose={()=>{}}>
      <View style={{flex:1,backgroundColor:C.white,justifyContent:'center',alignItems:'center',padding:24}}><Text style={{fontSize:25,fontWeight:'900',color:C.ink,marginBottom:12}}>Guftin is locked</Text>{biometricLockEnabled&&biometricAvailable?<Btn disabled={biometricBusy} onPress={()=>void runBiometricUnlock()} style={{backgroundColor:C.green,padding:15,borderRadius:13,width:'100%',marginBottom:10}}>{biometricBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900',textAlign:'center'}}>Use fingerprint / face unlock</Text>}</Btn>:null}<Btn onPress={()=>startPinFlow('unlock-app')} style={{backgroundColor:C.mint,padding:15,borderRadius:13,width:'100%'}}><Text style={{color:C.green,fontWeight:'900',textAlign:'center'}}>Enter App PIN</Text></Btn></View>
    </DismissibleModal>
    <DismissibleModal visible={pinModalVisible} transparent animationType="fade" onRequestClose={()=>{if(pinMode==='unlock-app'||pinMode==='unlock-chat')return;setPinModalVisible(false);}}>
      <View style={{flex:1,backgroundColor:'#0009',justifyContent:'center',padding:24}}><View style={{backgroundColor:C.white,borderRadius:22,padding:22,gap:12}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{pinMode==='unlock-chat'?'Unlock Chat':pinMode==='remove-chat-lock'?'Permanently Unlock':pinMode==='unlock-app'?'Unlock Guftin':pinMode==='reset-chat'||pinMode==='reset-app'?'Reset PIN':'Create PIN'}</Text>
          <Btn onPress={()=>{if(pinMode==='unlock-chat'||pinMode==='unlock-app'){setPinModalVisible(false);setPinEntry('');if(pinMode==='unlock-chat')setActive(null);}else setPinModalVisible(false);}} style={{padding:5}}><Text style={{fontSize:23,color:C.ink}}>×</Text></Btn>
        </View>
        <Text style={{fontSize:12,color:C.muted}}>{pinMode==='unlock-chat'||pinMode==='remove-chat-lock'?'Enter this chat’s PIN.':pinMode==='unlock-app'?'Enter your app PIN.':pinMode==='reset-chat'||pinMode==='reset-app'?'Enter the email verification code, then choose and confirm a new PIN.':'Choose a 4–8 digit PIN and confirm it.'}</Text>
        {pinMode==='reset-chat'||pinMode==='reset-app'?<><Text style={{fontSize:11,color:C.muted}}>Code sent to {pinResetEmail}</Text><TextInput value={pinResetCode} onChangeText={v=>setPinResetCode(v.replace(/\D/g,'').slice(0,6))} keyboardType="number-pad" placeholder="6-digit email code" style={{borderWidth:1,borderColor:C.line,borderRadius:12,padding:14,color:C.ink,fontSize:18,letterSpacing:4}}/><TextInput value={pinEntry} onChangeText={v=>setPinEntry(v.replace(/\D/g,'').slice(0,8))} keyboardType="number-pad" secureTextEntry placeholder="New PIN" style={{borderWidth:1,borderColor:C.line,borderRadius:12,padding:14,color:C.ink,fontSize:18,letterSpacing:5}}/><TextInput value={pinConfirm} onChangeText={v=>setPinConfirm(v.replace(/\D/g,'').slice(0,8))} keyboardType="number-pad" secureTextEntry placeholder="Confirm new PIN" style={{borderWidth:1,borderColor:C.line,borderRadius:12,padding:14,color:C.ink,fontSize:18,letterSpacing:5}}/></>:<><TextInput value={pinEntry} onChangeText={v=>setPinEntry(v.replace(/\D/g,'').slice(0,8))} keyboardType="number-pad" secureTextEntry placeholder="PIN" style={{borderWidth:1,borderColor:C.line,borderRadius:12,padding:14,color:C.ink,fontSize:18,letterSpacing:5}} />{pinMode==='set-chat'||pinMode==='set-app'?<TextInput value={pinConfirm} onChangeText={v=>setPinConfirm(v.replace(/\D/g,'').slice(0,8))} keyboardType="number-pad" secureTextEntry placeholder="Confirm PIN" style={{borderWidth:1,borderColor:C.line,borderRadius:12,padding:14,color:C.ink,fontSize:18,letterSpacing:5}}/>:null}</>}
        <Btn disabled={pinBusy} onPress={()=>void (async()=>{setPinBusy(true);try{if(pinMode==='unlock-chat'||pinMode==='unlock-app'||pinMode==='remove-chat-lock')await unlockPin();else if(pinMode==='reset-chat'||pinMode==='reset-app')await confirmPinReset();else await savePin();}finally{setPinBusy(false);}})()} style={{backgroundColor:C.green,padding:14,borderRadius:13}}><Text style={{color:'#fff',fontWeight:'900',textAlign:'center'}}>{pinBusy?'Please wait…':(pinMode==='unlock-chat'||pinMode==='unlock-app'?'Unlock':pinMode==='remove-chat-lock'?'Permanently Unlock':pinMode==='reset-chat'||pinMode==='reset-app'?'OK':'Save PIN')}</Text></Btn>
        {(pinMode==='unlock-chat'||pinMode==='unlock-app')?<Btn onPress={()=>void resetPinByEmail()} style={{padding:10}}><Text style={{color:C.green,fontWeight:'800',textAlign:'center'}}>Forgot / Reset PIN</Text></Btn>:null}
        {pinMode==='reset-chat'||pinMode==='reset-app'?<Btn onPress={()=>void resetPinByEmail()} style={{padding:8}}><Text style={{color:C.green,textAlign:'center',fontWeight:'800'}}>Resend code</Text></Btn>:null}
        {(pinMode!=='unlock-app'&&pinMode!=='unlock-chat')?<Btn onPress={()=>setPinModalVisible(false)} style={{padding:8}}><Text style={{color:C.muted,textAlign:'center'}}>Cancel</Text></Btn>:null}
      </View></View>
    </DismissibleModal>

    <DismissibleModal visible={deviceManagerOpen} animationType="slide" onRequestClose={()=>setDeviceManagerOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View><Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Linked encryption devices</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Devices that can receive new E2EE message keys</Text></View>
          <Btn onPress={()=>setDeviceManagerOpen(false)} style={{padding:8}}><Text style={{fontSize:24,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView contentContainerStyle={{padding:16,gap:10}}>
          {devicesLoading?<GuftinLoader color={C.green}/>:null}
          {registeredDevices.map((device:any)=><View key={device.id} style={{backgroundColor:C.white,borderRadius:14,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontWeight:'900',color:C.ink}}>{device.device_label||'Guftin device'} {device.id===deviceIdentity?.deviceId?'· This device':''}</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:4}}>{String(device.platform||'unknown').toUpperCase()} · Added {timeLabel(device.created_at)} · Last active {timeLabel(device.last_active_at||device.created_at)}</Text>
            {device.revoked_at?<Text style={{color:C.red,fontSize:11,fontWeight:'900',marginTop:8}}>Revoked</Text>:device.id===deviceIdentity?.deviceId?<Text style={{color:C.green,fontSize:11,fontWeight:'900',marginTop:8}}>This device is active</Text>:<Btn onPress={()=>void revokeEncryptionDevice(device)} style={{alignSelf:'flex-start',backgroundColor:'#fde8e8',paddingHorizontal:12,paddingVertical:8,borderRadius:9,marginTop:9}}><Text style={{color:C.red,fontWeight:'900',fontSize:11}}>Revoke encryption device</Text></Btn>}
          </View>)}
          {!devicesLoading&&!registeredDevices.length?<Text style={{color:C.muted,textAlign:'center',padding:30}}>No registered encryption devices.</Text>:null}
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={folderModalVisible} transparent animationType="fade" onRequestClose={()=>setFolderModalVisible(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:24}}>
        <View style={{backgroundColor:C.white,borderRadius:20,padding:20,gap:12}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{folderTargetChat?'Add chat to a new folder':'Create chat folder'}</Text>
          <TextInput value={folderTitle} onChangeText={setFolderTitle} placeholder="Folder name (up to 40 characters)" maxLength={40} style={{backgroundColor:C.paper,borderRadius:12,padding:14,color:C.ink}}/>
          <Btn onPress={()=>void createChatFolder()} disabled={!folderTitle.trim()} style={{backgroundColor:C.green,padding:13,borderRadius:12,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>Create folder</Text></Btn>
          <Btn onPress={()=>{setFolderModalVisible(false);setFolderTargetChat(null);}} style={{padding:9,alignItems:'center'}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn>
        </View>
      </View>
    </DismissibleModal>

    {editModalVisible?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1201,elevation:30,backgroundColor:C.paper}}>
      <View style={{flex:1,backgroundColor:'#0009',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:20,padding:18}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Edit message</Text>
          <Text style={{fontSize:11,color:C.muted,marginTop:5,marginBottom:12}}>Encrypted again for every active device. Editing is available for 15 minutes after sending.</Text>
          <TextInput value={editDraft} onChangeText={setEditDraft} multiline maxLength={4000} autoFocus style={{minHeight:110,maxHeight:190,backgroundColor:C.paper,borderRadius:13,padding:13,color:C.ink,textAlignVertical:'top'}}/>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:14}}>
            <Btn disabled={editBusy} onPress={()=>setEditModalVisible(false)} style={{padding:12}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn>
            <Btn disabled={editBusy||!editDraft.trim()} onPress={()=>void saveEditedMessage()} style={{backgroundColor:C.green,paddingHorizontal:17,paddingVertical:12,borderRadius:11}}>{editBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save edit</Text>}</Btn>
          </View>
        </View>
      </View>
    </View>:null}

    {editHistoryVisible?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1202,elevation:30,backgroundColor:C.paper}}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Message edit history</Text>
          <Btn onPress={()=>setEditHistoryVisible(false)} style={{padding:8}}><Text style={{fontSize:25,color:C.ink}}>×</Text></Btn>
        </View>
        {editHistoryLoading?<GuftinLoader color={C.green} style={{marginTop:25}}/>:null}
        <ScrollView contentContainerStyle={{padding:16,gap:10}}>
          {!editHistoryRows.length&&!editHistoryLoading?<Text style={{color:C.muted,textAlign:'center',padding:25}}>No previous edits were found.</Text>:null}
          {editHistoryRows.map(row=><View key={row.id} style={{backgroundColor:C.white,borderRadius:13,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.muted,fontSize:10,fontWeight:'800'}}>EDITED {timeLabel(row.edited_at)}</Text>
            <Text style={{color:C.red,fontSize:11,fontWeight:'900',marginTop:9}}>PREVIOUS VERSION</Text>
            <Text style={{color:C.ink,marginTop:4}}>{row.previous}</Text>
            <Text style={{color:C.green,fontSize:11,fontWeight:'900',marginTop:10}}>UPDATED VERSION</Text>
            <Text style={{color:C.ink,marginTop:4}}>{row.updated}</Text>
          </View>)}
        </ScrollView>
      </SafeAreaView>
    </View>:null}

    {pollCreateVisible?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1203,elevation:30,backgroundColor:C.paper}}>
      <View style={{flex:1,backgroundColor:'#0009',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:20,padding:18}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Create group poll</Text>
          <Text style={{fontSize:11,color:C.muted,marginTop:5,marginBottom:12}}>The question and every option are encrypted for group devices.</Text>
          <TextInput value={pollQuestion} onChangeText={setPollQuestion} placeholder="Ask a question" maxLength={300} style={{backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink,marginBottom:9}}/>
          <TextInput value={pollOptionsText} onChangeText={setPollOptionsText} placeholder={'Option 1\nOption 2\nOption 3'} multiline maxLength={1200} style={{minHeight:110,backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink,textAlignVertical:'top'}}/>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:10}}><View style={{flex:1}}><Text style={{color:C.ink,fontWeight:'800'}}>Allow multiple choices</Text><Text style={{color:C.muted,fontSize:10}}>Members may vote for more than one option</Text></View><Switch value={pollAllowsMultiple} onValueChange={setPollAllowsMultiple} trackColor={{true:C.green}}/></View>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:8}}><Btn disabled={pollBusy} onPress={()=>setPollCreateVisible(false)} style={{padding:12}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn><Btn disabled={pollBusy||!pollQuestion.trim()||pollOptionsText.split('\n').filter(x=>x.trim()).length<2} onPress={()=>void createGroupPoll()} style={{backgroundColor:C.green,paddingHorizontal:16,paddingVertical:12,borderRadius:11}}>{pollBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Create poll</Text>}</Btn></View>
        </View>
      </View>
    </View>:null}

    {eventCreateVisible?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1204,elevation:30,backgroundColor:C.paper}}>
      <View style={{flex:1,backgroundColor:'#0009',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:20,padding:18}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Create group event</Text>
          <Text style={{fontSize:11,color:C.muted,marginTop:5,marginBottom:12}}>Event title and details are encrypted for group devices.</Text>
          <TextInput value={eventTitle} onChangeText={setEventTitle} placeholder="Event title" maxLength={120} style={{backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink,marginBottom:8}}/>
          <TextInput value={eventDetails} onChangeText={setEventDetails} placeholder="Details (optional)" multiline maxLength={1500} style={{minHeight:70,backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink,textAlignVertical:'top',marginBottom:8}}/>
          <TextInput value={eventStartsAt} onChangeText={setEventStartsAt} placeholder="Local date/time: 2026-11-25 18:30" autoCapitalize="none" style={{backgroundColor:C.paper,borderRadius:12,padding:12,color:C.ink}}/>
          <Text style={{color:C.ink,fontWeight:'800',marginTop:12}}>Reminder before event</Text>
          <View style={{flexDirection:'row',gap:7,marginTop:8}}>{[0,15,60,1440].map(minutes=><Btn key={minutes} onPress={()=>setEventReminderMinutes(minutes)} style={{flex:1,padding:9,borderRadius:9,backgroundColor:eventReminderMinutes===minutes?C.green:C.paper,alignItems:'center'}}><Text style={{fontSize:10,fontWeight:'900',color:eventReminderMinutes===minutes?'#fff':C.ink}}>{minutes===0?'Off':minutes===1440?'1 day':minutes+' min'}</Text></Btn>)}</View>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:14}}><Btn disabled={eventBusy} onPress={()=>setEventCreateVisible(false)} style={{padding:12}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn><Btn disabled={eventBusy||!eventTitle.trim()||!eventStartsAt.trim()} onPress={()=>void createGroupEvent()} style={{backgroundColor:C.green,paddingHorizontal:16,paddingVertical:12,borderRadius:11}}>{eventBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Create event</Text>}</Btn></View>
        </View>
      </View>
    </View>:null}

    {scheduledMessagesOpen?<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,zIndex:1206,elevation:30,backgroundColor:C.paper}}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}><View><Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Scheduled messages</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Encrypted messages waiting for delivery</Text></View><Btn onPress={()=>setScheduledMessagesOpen(false)} style={{padding:8}}><Text style={{fontSize:25,color:C.ink}}>×</Text></Btn></View>
        <Btn onPress={()=>void loadScheduledMessages()} disabled={scheduledMessagesLoading} style={{margin:14,backgroundColor:C.green,padding:12,borderRadius:11,alignItems:'center'}}>{scheduledMessagesLoading?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Refresh</Text>}</Btn>
        <ScrollView contentContainerStyle={{padding:14,paddingTop:0,gap:10}}>
          {!scheduledMessagesLoading&&!scheduledMessages.length?<Text style={{color:C.muted,textAlign:'center',padding:30}}>No scheduled messages.</Text>:null}
          {scheduledMessages.map(item=><View key={item.id} style={{backgroundColor:C.white,borderRadius:14,borderWidth:1,borderColor:C.line,padding:14}}><Text style={{color:C.ink,fontWeight:'900'}}>{new Date(item.scheduled_at).toLocaleString()}</Text><Text style={{color:item.delivery_status==='failed'?C.red:C.green,fontSize:11,fontWeight:'900',marginTop:5}}>{String(item.delivery_status).toUpperCase()}</Text>{item.last_error?<Text style={{color:C.red,fontSize:11,marginTop:5}}>{item.last_error}</Text>:null}{item.delivery_status==='queued'||item.delivery_status==='failed'?<Btn onPress={()=>void cancelScheduledMessage(item.id)} style={{alignSelf:'flex-end',paddingHorizontal:12,paddingVertical:8,backgroundColor:'#fde8e8',borderRadius:9,marginTop:8}}><Text style={{color:C.red,fontWeight:'900',fontSize:11}}>Cancel</Text></Btn>:null}</View>)}
        </ScrollView>
      </SafeAreaView>
    </View>:null}

    <DismissibleModal visible={advancedCenterOpen} animationType="slide" onRequestClose={()=>setAdvancedCenterOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View><Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Advanced features</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Connected Guftin account data</Text></View>
          <Btn onPress={()=>setAdvancedCenterOpen(false)} style={{padding:8}}><Text style={{fontSize:25,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView contentContainerStyle={{padding:16,gap:10}}>
          <Btn onPress={()=>void loadAdvancedFeatureCenter()} disabled={advancedCenterLoading} style={{backgroundColor:C.green,padding:13,borderRadius:12,alignItems:'center'}}>{advancedCenterLoading?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Refresh feature data</Text>}</Btn>
          {advancedCenterRows.map(row=><View key={row.label} style={{backgroundColor:C.white,borderRadius:13,padding:14,borderWidth:1,borderColor:C.line,flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={{flex:1}}><Text style={{color:C.ink,fontWeight:'900'}}>{row.label}</Text><Text style={{color:C.muted,fontSize:11,marginTop:3}}>{row.ok?row.detail:row.detail}</Text></View>
            <Text style={{color:row.ok?C.green:C.red,fontWeight:'900'}}>{row.ok?row.count+' saved':'Unavailable'}</Text>
          </View>)}
          {!advancedCenterRows.length&&!advancedCenterLoading?<Text style={{color:C.muted,textAlign:'center',padding:25}}>Tap refresh to check which feature data is connected to your account.</Text>:null}
          <Text style={{color:C.muted,fontSize:11,lineHeight:17,marginTop:8}}>This page checks stored feature data only. Features that need message encryption, delivery services, transcription/translation providers, or call screen-sharing still require their own complete workflows and tests.</Text>
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={savedItemsOpen} animationType="slide" onRequestClose={()=>setSavedItemsOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,borderBottomWidth:1,borderColor:C.line,backgroundColor:C.white}}>
          <View><Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Saved Items</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Your saved messages and attachments</Text></View>
          <Btn onPress={()=>setSavedItemsOpen(false)} style={{padding:8}}><Text style={{fontSize:25,color:C.ink}}>×</Text></Btn>
        </View>
        {savedItemsLoading?<GuftinLoader color={C.green} style={{marginTop:30}}/>:null}
        <ScrollView contentContainerStyle={{padding:16,gap:10}}>
          {!savedItemsLoading&&!savedItems.length?<Text style={{textAlign:'center',color:C.muted,padding:30}}>No saved items yet. Long-press a message and choose Save to Saved Items.</Text>:null}
          {savedItems.map((item:any)=><View key={item.id} style={{backgroundColor:C.white,borderRadius:14,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.green,fontWeight:'900',fontSize:11}}>{item.conversationTitle} · {String(item.kind).toUpperCase()}</Text>
            <Text style={{color:C.ink,fontSize:14,marginTop:6}}>{item.preview}</Text>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:9}}>
              <Text style={{color:C.muted,fontSize:10}}>{timeLabel(item.created_at)}</Text>
              <Btn onPress={()=>void removeSavedItem(item.id)} style={{paddingHorizontal:11,paddingVertical:6,borderRadius:9,backgroundColor:'#fde8e8'}}><Text style={{color:C.red,fontWeight:'800',fontSize:11}}>Remove</Text></Btn>
            </View>
          </View>)}
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    

    <DismissibleModal visible={settingsOpen} transparent animationType="fade" onRequestClose={()=>setSettingsOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0005',alignItems:'flex-end',justifyContent:'flex-start',paddingTop:insets.top+8,paddingHorizontal:10}}><TouchableOpacity activeOpacity={1} onPress={()=>setSettingsOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/><View style={{backgroundColor:'#fffdf8',borderRadius:22,padding:15,width:320,maxWidth:'92%',maxHeight:'78%',borderWidth:1,borderColor:'#e6f2e9',elevation:20,shadowColor:'#064b32',shadowOpacity:.24,shadowRadius:20,shadowOffset:{width:0,height:9}}}><View style={{height:4,width:42,borderRadius:3,backgroundColor:'#08a66a',alignSelf:'flex-end',marginBottom:10}}/><ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Guftin settings</Text>
        <Btn onPress={()=>{setSettingsOpen(false);setTab('You');}} style={{backgroundColor:C.mint,borderRadius:14,padding:13,marginTop:12,marginBottom:14,flexDirection:'row',alignItems:'center',gap:12,borderWidth:1,borderColor:'#cce9d9'}}>
          <Avatar label={initials(profile?.display_name||session.user.email||'G')} color={C.green} size={46} uri={profileAvatarUrl}/>
          <View style={{flex:1}}>
            <Text style={{color:C.green,fontWeight:'900',fontSize:15}}>My Profile</Text>
            <Text style={{color:C.muted,fontSize:11,marginTop:3}}>Photo, name, username, About and profile details</Text>
          </View>
          <Text style={{fontSize:22,color:C.green,fontWeight:'900'}}>›</Text>
        </Btn>

        {canManageOfficialBadges?<>
          <Btn onLongPress={()=>{setSettingsOpen(false);openOfficialOwnerVerification();}} delayLongPress={1200} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:10,borderWidth:1,borderColor:'#b9e4cd'}}>
            <Text style={{color:C.green,fontWeight:'900'}}>✦  Verify Guftin Official account</Text>
            <Text style={{color:C.muted,fontSize:10,marginTop:4}}>{profileIsOfficialBadge?'Official tick is already active':'Press and hold for 1.2 seconds to open email-code and password verification'}</Text>
          </Btn>
          <Btn onPress={openOfficialBadgeRequests} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12,borderWidth:1,borderColor:'#b9e4cd',flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
            <Text style={{color:C.green,fontWeight:'900'}}>✓  Official badge requests</Text>
            <View style={{backgroundColor:officialBadgeApplications.filter((row:any)=>row.status==='pending').length?C.red:C.green,minWidth:24,paddingHorizontal:7,paddingVertical:3,borderRadius:12,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900',fontSize:11}}>{officialBadgeApplications.filter((row:any)=>row.status==='pending').length}</Text></View>
          </Btn>
        </>:<Btn onPress={()=>{setSettingsOpen(false);openOfficialBadgeApplication();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12,borderWidth:1,borderColor:'#b9e4cd'}}>
          <Text style={{color:C.green,fontWeight:'900'}}>✓  {profileIsOfficialBadge?'Request to remove Official badge':'Apply for an Official badge'}</Text>
          <Text style={{color:C.muted,fontSize:10,marginTop:4}}>Request a manual review of your Guftin account</Text>
        </Btn>}
        <Text style={{color:C.green,fontWeight:'900',fontSize:13,marginTop:8,marginBottom:8}}>Tools</Text>
        <Btn onPress={()=>{setSettingsOpen(false);setTab('HoloSpace');setHoloView('home');}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:9}}><Text style={{color:C.green,fontWeight:'900'}}>◎  HoloSpace</Text><Text style={{color:C.muted,fontSize:10,marginTop:3}}>Shared rooms, memories, gallery, events and voice hangouts</Text></Btn>
        <Btn onPress={()=>{setSettingsOpen(false);setTab('Calls');}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:9}}><Text style={{color:C.green,fontWeight:'900'}}>☎  Voice & video call history</Text></Btn>
        <Btn onPress={()=>{setSettingsOpen(false);openKarabozAI();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}><Text style={{color:C.green,fontWeight:'900'}}>✦  Karaboz AI tools</Text></Btn>
        <Text style={{color:C.muted,fontSize:12,marginTop:5,marginBottom:15}}>Privacy and connection preferences</Text>
        <Btn onPress={()=>{setSettingsOpen(false);setAdvancedCenterOpen(true);void loadAdvancedFeatureCenter();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}><Text style={{color:C.green,fontWeight:'900'}}>✦  Advanced features center</Text></Btn>
        <Btn onPress={()=>{setSettingsOpen(false);setScheduledMessagesOpen(true);void loadScheduledMessages();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}><Text style={{color:C.green,fontWeight:'900'}}>◷  Scheduled messages</Text></Btn>
        <Btn onPress={()=>{setSettingsOpen(false);setSavedItemsOpen(true);void loadSavedItems();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}>
          <Text style={{color:C.green,fontWeight:'900'}}>★  Open Saved Items</Text>
        </Btn>
        <Btn onPress={()=>{setBlockedUsersOpen(v=>!v);if(!blockedUsersOpen)void loadBlockedUsers();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}><Text style={{color:C.green,fontWeight:'900'}}>Manage blocked users　›</Text></Btn>
        {blockedUsersOpen?<View style={{backgroundColor:C.white,borderRadius:12,padding:12,marginBottom:12,borderWidth:1,borderColor:C.line}}><Text style={{color:C.ink,fontWeight:'900',marginBottom:8}}>Blocked accounts ({blockedUsers.length})</Text>{blockedUsersLoading?<GuftinLoader color={C.green}/>:blockedUsers.length===0?<Text style={{color:C.muted,fontSize:12}}>You have not blocked anyone.</Text>:blockedUsers.map(item=><View key={item.blocked_user_id} style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:8,borderBottomWidth:1,borderColor:C.line}}><Text numberOfLines={1} style={{color:C.ink,flex:1,fontSize:11}}>{item.blocked_user_id}</Text><Btn onPress={()=>void unblockContact(item.blocked_user_id)} style={{paddingHorizontal:12,paddingVertical:7,backgroundColor:C.paper,borderRadius:9}}><Text style={{color:C.green,fontWeight:'900'}}>Unblock</Text></Btn></View>)}</View>:null}
        <Btn onPress={()=>{setSettingsOpen(false);setDeviceManagerOpen(true);void loadRegisteredDevices();}} style={{backgroundColor:C.mint,borderRadius:12,padding:13,marginBottom:12}}>
          <Text style={{color:C.green,fontWeight:'900'}}>⌁  Linked encryption devices</Text>
        </Btn>
        <View style={{backgroundColor:C.mint,borderRadius:15,padding:13,marginBottom:10}}>
          <Text style={{color:C.green,fontWeight:'900',marginBottom:5}}>Account sign-in methods</Text>
          <Text style={{color:C.ink,fontSize:11,lineHeight:17}}>Linked email: {session?.user?.email||'Not linked'}{session?.user?.email_confirmed_at?' · verified':' · not verified'}</Text>
          {!session?.user?.email?<>
            <TextInput value={accountEmailInput} onChangeText={setAccountEmailInput} placeholder="Add Gmail / email address" keyboardType="email-address" autoCapitalize="none" autoComplete="email" style={{backgroundColor:C.white,borderRadius:11,padding:12,marginTop:10,color:C.ink}}/>
            <TextInput value={accountEmailPassword} onChangeText={setAccountEmailPassword} placeholder="Create password (at least 8 characters)" secureTextEntry autoCapitalize="none" style={{backgroundColor:C.white,borderRadius:11,padding:12,marginTop:8,color:C.ink}}/>
            <Btn disabled={accountEmailBusy} onPress={()=>void linkEmailToAccount()} style={{backgroundColor:C.green,padding:12,borderRadius:11,alignItems:'center',marginTop:9}}>
              {accountEmailBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Link email and password</Text>}
            </Btn>
            {accountEmailNotice?<Text style={{color:C.ink,fontSize:11,lineHeight:16,marginTop:7}}>{accountEmailNotice}</Text>:null}
          </>:null}
          <Text style={{color:C.ink,fontSize:11,lineHeight:17,marginTop:3}}>Optional mobile number: {profilePhone||'Not added'}</Text>
          <TextInput value={profilePhone} onChangeText={setProfilePhone} placeholder="Add or update mobile number (Optional)" keyboardType="phone-pad" autoComplete="tel" style={{backgroundColor:C.white,borderRadius:11,padding:12,marginTop:10,color:C.ink}}/>
          <Btn disabled={phoneBusy} onPress={()=>void (async()=>{
            const normalized=profilePhone.trim()?normalizeGuftinPhone(profilePhone):null;
            if(profilePhone.trim()&&!normalized){setPhoneVerifyError('Enter a valid mobile number or leave it empty.');return;}
            setPhoneBusy(true);setPhoneVerifyError('');
            const {error}=await supabase.rpc('kc_set_optional_phone',{p_phone:normalized});
            setPhoneBusy(false);
            if(error){setPhoneVerifyError(error.message);return;}
            await loadProfile();
            setPhoneVerifyError('Mobile number saved. No verification is required.');
          })()} style={{backgroundColor:C.green,padding:12,borderRadius:11,alignItems:'center',marginTop:8}}>
            {phoneBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save optional mobile number</Text>}
          </Btn>
          {phoneVerifyError?<Text style={{color:C.ink,fontSize:11,lineHeight:16,marginTop:6}}>{phoneVerifyError}</Text>:null}
        </View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>App Lock</Text><Text style={{color:C.muted,fontSize:11}}>Require a PIN to open Guftin</Text></View><Switch value={appLockEnabled} onValueChange={async enabled=>{if(enabled){startPinFlow('set-app');}else{await AsyncStorage.removeItem('guftin-app-lock-enabled');setAppLockEnabled(false);}}} trackColor={{true:C.green}}/></View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Fingerprint / Face Unlock</Text><Text style={{color:C.muted,fontSize:11}}>{biometricAvailable?'Use phone biometrics with PIN fallback':'Requires enrolled biometrics and an App PIN'}</Text></View><Switch value={biometricLockEnabled} disabled={!appLockEnabled} onValueChange={value=>void setBiometricLock(value)} trackColor={{true:C.green}}/></View>
        <Btn onPress={()=>{setSettingsOpen(false);void requestPermissionSetupStep();}} style={{backgroundColor:C.mint,padding:12,borderRadius:13,marginBottom:7}}>
          <Text style={{color:C.green,fontWeight:'900',textAlign:'center'}}>Review app permissions</Text>
        </Btn>
        <Text style={{color:C.green,fontWeight:'900',marginTop:8,marginBottom:2}}>Privacy controls</Text>
        <Btn onPress={()=>choosePrivacyVisibility('last_seen_visibility','Last seen',lastSeenVisibility,setLastSeenVisibility)} style={{paddingVertical:11,borderBottomWidth:1,borderColor:C.line}}>
          <Text style={{color:C.ink,fontWeight:'800'}}>Last Seen</Text><Text style={{color:C.muted,fontSize:11,marginTop:3}}>{lastSeenVisibility[0].toUpperCase()+lastSeenVisibility.slice(1)}</Text>
        </Btn>
        <Btn onPress={()=>choosePrivacyVisibility('profile_photo_visibility','Profile picture',profilePhotoVisibility,setProfilePhotoVisibility)} style={{paddingVertical:11,borderBottomWidth:1,borderColor:C.line}}>
          <Text style={{color:C.ink,fontWeight:'800'}}>Profile Picture</Text><Text style={{color:C.muted,fontSize:11,marginTop:3}}>{profilePhotoVisibility[0].toUpperCase()+profilePhotoVisibility.slice(1)}</Text>
        </Btn>
        <Btn onPress={()=>choosePrivacyVisibility('about_visibility','About',aboutVisibility,setAboutVisibility)} style={{paddingVertical:11,borderBottomWidth:1,borderColor:C.line}}>
          <Text style={{color:C.ink,fontWeight:'800'}}>About</Text><Text style={{color:C.muted,fontSize:11,marginTop:3}}>{aboutVisibility[0].toUpperCase()+aboutVisibility.slice(1)}</Text>
        </Btn>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Show online status</Text><Text style={{color:C.muted,fontSize:11}}>Let contacts see when you are online</Text></View><Switch value={onlineVisibility} onValueChange={async value=>{if(await savePrivacyPreferences({online_visibility:value?'everyone':'nobody'}))setOnlineVisibility(value);}} trackColor={{true:C.green}}/></View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Read receipts</Text><Text style={{color:C.muted,fontSize:11}}>Show seen status on messages</Text></View><Switch value={showReadReceipts} onValueChange={async value=>{if(await savePrivacyPreferences({read_receipts_enabled:value}))setShowReadReceipts(value);}} trackColor={{true:C.green}}/></View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Push notifications on this phone</Text><Text style={{color:C.muted,fontSize:11}}>Messages, status likes/views, and incoming call alerts with Accept/Decline</Text></View><Switch value={pushEnabled} disabled={pushBusy} onValueChange={enabled=>enabled?void enablePushNotifications():void disablePushNotifications()} trackColor={{true:C.green}}/></View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12,borderBottomWidth:1,borderColor:C.line}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Background calls</Text><Text style={{color:C.muted,fontSize:11}}>Receive incoming voice/video call alerts when Guftin is in the background or closed. Requires push notifications and Android call-screen permissions.</Text></View><Switch value={backgroundCallsEnabled} onValueChange={setBackgroundCallsEnabled} trackColor={{true:C.green}}/></View>
        <Btn disabled={pushBusy||!session} onPress={()=>void testPushNotifications()} style={{backgroundColor:C.mint,padding:12,borderRadius:13,marginTop:2,marginBottom:7,opacity:pushBusy ? .55 : 1}}>
          <Text style={{color:C.green,fontWeight:'900',textAlign:'center'}}>{pushBusy?'Checking notification service…':'Send test notification to this phone'}</Text>
        </Btn>
        <View style={{padding:13,backgroundColor:C.mint,borderRadius:13,marginTop:6,marginBottom:8}}>
          <Text style={{color:C.green,fontWeight:'900',textAlign:'center'}}>Guftin in-app calling</Text>
          <Text style={{color:C.muted,fontSize:11,textAlign:'center',marginTop:5,lineHeight:17}}>Incoming, outgoing and active calls use Guftin's own call screens. Android Phone app calling-account setup is not required.</Text>
        </View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Automatic message sync</Text><Text style={{color:C.muted,fontSize:11}}>Refresh while Guftin is open</Text></View><Switch value={autoSync} onValueChange={setAutoSync} trackColor={{true:C.green}}/></View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:12}}><View style={{flex:1,paddingRight:12}}><Text style={{color:C.ink,fontWeight:'800'}}>Auto-save incoming photos/videos</Text><Text style={{color:C.muted,fontSize:11}}>Save new media to your gallery automatically</Text></View><Switch value={mediaAutoDownload} onValueChange={setMediaAutoDownload} trackColor={{true:C.green}}/></View>
        <Text style={{color:C.ink,fontWeight:'800',marginTop:12}}>App theme</Text>
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:10}}>
          {([['emerald','#087e6c','Emerald'],['ocean','#2476d2','Ocean'],['violet','#7950c8','Violet'],['sunset','#d45b42','Sunset'],['night','#101a2b','Night']] as any[]).map(([name,color,label])=><Btn key={name} onPress={()=>setThemeName(name)} style={{paddingHorizontal:13,paddingVertical:10,borderRadius:13,backgroundColor:color,borderWidth:themeName===name?3:0,borderColor:'#f2c75c'}}><Text style={{color:'#fff',fontWeight:'900',fontSize:11}}>{label}</Text></Btn>)}
        </View>
        <Text style={{fontSize:10,color:C.muted,marginTop:10}}>Gallery access is requested only when you save media or enable auto-save.</Text>
        <Text style={{color:C.ink,fontWeight:'800',marginTop:10}}>Sync interval</Text><View style={{flexDirection:'row',gap:8,marginTop:10}}>{[15,30,60].map(seconds=><Btn key={seconds} onPress={()=>setSyncIntervalSeconds(seconds)} style={{flex:1,padding:12,borderRadius:12,backgroundColor:syncIntervalSeconds===seconds?C.green:C.paper,alignItems:'center'}}><Text style={{color:syncIntervalSeconds===seconds?'#fff':C.ink,fontWeight:'800'}}>{seconds}s</Text></Btn>)}</View>
        {(session?.user?.email||'').toLowerCase()==='guftinofficle@gmail.com'?<Btn onPress={()=>{setSettingsOpen(false);setOfficialUsersOpen(true);void loadOfficialUserMetrics();}} style={{backgroundColor:C.mint,padding:13,borderRadius:13,alignItems:'center',marginTop:10,borderWidth:1,borderColor:'#b9e4cd'}}><Text style={{color:C.green,fontWeight:'900'}}>My Users</Text></Btn>:null}
        <Btn onPress={()=>setSettingsOpen(false)} style={{backgroundColor:C.green,padding:13,borderRadius:14,alignItems:'center',marginTop:16}}><Text style={{color:'#fff',fontWeight:'900'}}>Done</Text></Btn>
      </ScrollView></View></View>
    </DismissibleModal>

    <DismissibleModal visible={officialBadgeRequestModalOpen} animationType="slide" onRequestClose={()=>{if(!officialBadgeRequestBusy)setOfficialBadgeRequestModalOpen(false);}}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flex:1,paddingRight:12}}>
            <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{profileIsOfficialBadge?'Request badge removal':'Apply for Official badge'}</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:3}}>Guftin account verification request</Text>
          </View>
          <Btn disabled={officialBadgeRequestBusy} onPress={()=>setOfficialBadgeRequestModalOpen(false)} style={{padding:8}}><Text style={{fontSize:24,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:18,paddingBottom:35,gap:13}}>
          <View style={{backgroundColor:C.white,borderRadius:20,padding:17,alignItems:'center',borderWidth:1,borderColor:C.line,elevation:7,shadowColor:'#0b4d34',shadowOpacity:.13,shadowRadius:14,shadowOffset:{width:0,height:6}}}>
            <View style={{width:94,height:94,borderRadius:31,backgroundColor:C.mint,padding:4,alignItems:'center',justifyContent:'center',elevation:5}}>
              <Avatar label={initials(profile?.display_name||profileName||'G')} color={C.green} size={84} uri={profileAvatarUrl}/>
            </View>
            <Text style={{fontSize:19,fontWeight:'900',color:C.ink,marginTop:12}}>{profile?.display_name||profileName||'Your profile name'}</Text>
            <Text style={{fontSize:12,color:C.muted,marginTop:4}}>{session?.user?.email||'Email address unavailable'}</Text>
            <Text style={{fontSize:10,color:C.green,fontWeight:'900',marginTop:7}}>@{profile?.username||profileUsername||'GUFTIN USER'}</Text>
          </View>
          <View style={{backgroundColor:C.white,borderRadius:16,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:13,fontWeight:'900',color:C.ink}}>Account category</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:4,marginBottom:10}}>Choose the category that best describes this account.</Text>
            <View style={{flexDirection:'row',flexWrap:'wrap',gap:7}}>
              {['YouTuber / Content Creator','Business Owner','Brand / Organization','Public Figure / Artist','Professional / Freelancer','Community / Public Service','Personal / Individual','Other'].map(category=><Btn key={category} onPress={()=>{setOfficialBadgeRequestCategory(category);setOfficialBadgeRequestError('');}} style={{paddingHorizontal:11,paddingVertical:9,borderRadius:13,backgroundColor:officialBadgeRequestCategory===category?C.green:C.paper,borderWidth:1,borderColor:officialBadgeRequestCategory===category?C.green:C.line}}>
                <Text style={{fontSize:10,fontWeight:'800',color:officialBadgeRequestCategory===category?'#fff':C.ink}}>{category}</Text>
              </Btn>)}
            </View>
            {officialBadgeRequestCategory==='Other'?<TextInput value={officialBadgeRequestOther} onChangeText={setOfficialBadgeRequestOther} placeholder="Describe your account category" maxLength={80} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:12,borderWidth:1,borderColor:C.line}}/>:null}
          </View>
          <View style={{backgroundColor:C.white,borderRadius:16,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:13,fontWeight:'900',color:C.ink}}>Optional contact details</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:4}}>Your email is taken from your verified Guftin account. A mobile number is optional.</Text>
            <TextInput value={officialBadgeRequestPhone} onChangeText={setOfficialBadgeRequestPhone} placeholder="Mobile number (optional)" keyboardType="phone-pad" autoComplete="tel" maxLength={24} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:12,borderWidth:1,borderColor:C.line}}/>
          </View>
          <View style={{backgroundColor:C.white,borderRadius:16,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:13,fontWeight:'900',color:C.ink}}>Public verification reference (optional)</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:4,lineHeight:17}}>Add a public website, business page, portfolio or creator channel that helps the Guftin team verify this account.</Text>
            <TextInput value={officialBadgeRequestReference} onChangeText={setOfficialBadgeRequestReference} placeholder="https://your-website-or-public-profile" autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={300} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:10,borderWidth:1,borderColor:C.line}}/>
          </View>
          <View style={{backgroundColor:'#fff5e5',borderRadius:14,padding:13,borderWidth:1,borderColor:'#f0d9ad'}}>
            <Text style={{fontSize:11,color:'#805600',fontWeight:'900'}}>Privacy and safety</Text>
            <Text style={{fontSize:10,color:'#805600',lineHeight:16,marginTop:5}}>Do not enter a national identity card number, passport number, password or private document number. Guftin uses your profile and optional public reference for the manual review.</Text>
          </View>
          {officialBadgeRequestError?<Text style={{color:C.red,fontSize:12,lineHeight:18}}>{officialBadgeRequestError}</Text>:null}
          {officialBadgeRequestBusy?<View style={{alignItems:'center',padding:7}}><GuftinLoader color={C.green}/></View>:null}
          <Btn disabled={officialBadgeRequestBusy} onPress={()=>void submitOfficialBadgeApplication()} style={{backgroundColor:C.green,padding:16,borderRadius:15,alignItems:'center',elevation:5,shadowColor:'#075238',shadowOpacity:.18,shadowRadius:8,shadowOffset:{width:0,height:4},opacity:officialBadgeRequestBusy?0.55:1}}>
            <Text style={{color:'#fff',fontWeight:'900'}}>{officialBadgeRequestBusy?'Submitting…':profileIsOfficialBadge?'Submit badge removal request':'Submit Official badge request'}</Text>
          </Btn>
          <Text style={{fontSize:10,color:C.muted,textAlign:'center',lineHeight:15}}>Submission does not guarantee approval. Guftin Official reviews requests manually and performs a final secure confirmation.</Text>
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={officialBadgeApplicationsOpen} animationType="slide" onRequestClose={()=>setOfficialBadgeApplicationsOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flex:1,paddingRight:10}}>
            <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Official badge requests</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:3}}>Review applications sent by Guftin members</Text>
          </View>
          <Btn onPress={()=>setOfficialBadgeApplicationsOpen(false)} style={{padding:8}}><Text style={{fontSize:24,color:C.ink}}>×</Text></Btn>
        </View>
        <Btn disabled={officialBadgeApplicationsLoading} onPress={()=>void loadOfficialBadgeApplications()} style={{backgroundColor:C.green,padding:12,margin:14,borderRadius:12,alignItems:'center'}}>
          {officialBadgeApplicationsLoading?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Refresh requests</Text>}
        </Btn>
        <ScrollView contentContainerStyle={{padding:14,paddingTop:0,gap:10}}>
          {officialBadgeApplications.map((application:any)=><Btn key={application.id} onPress={()=>{setOfficialBadgeApplicationDetail(application);setOfficialBadgeApplicationDetailOpen(true);}} style={{backgroundColor:C.white,padding:13,borderRadius:16,borderWidth:1,borderColor:C.line,flexDirection:'row',alignItems:'center',gap:11}}>
            <Avatar label={initials(application.display_name||'G')} color={C.green} size={52} uri={application.avatar_signed_url||undefined}/>
            <View style={{flex:1}}>
              <Text numberOfLines={1} style={{fontSize:14,fontWeight:'900',color:C.ink}}>{application.display_name}</Text>
              <Text numberOfLines={1} style={{fontSize:10,color:C.muted,marginTop:3}}>{application.email}</Text>
              <Text style={{fontSize:10,color:C.green,fontWeight:'800',marginTop:4}}>{application.application_action==='grant'?'New Official badge request':'Badge removal request'} · {application.category}</Text>
            </View>
            <View style={{alignItems:'flex-end'}}>
              <View style={{backgroundColor:application.status==='pending'?'#fff0d5':C.mint,borderRadius:10,paddingHorizontal:8,paddingVertical:5}}>
                <Text style={{fontSize:9,color:application.status==='pending'?'#946000':C.green,fontWeight:'900'}}>{application.status==='pending'?'PENDING':'VERIFIED'}</Text>
              </View>
              <Text style={{fontSize:20,color:C.green,marginTop:5}}>›</Text>
            </View>
          </Btn>)}
          {!officialBadgeApplicationsLoading&&!officialBadgeApplications.length?<Text style={{color:C.muted,textAlign:'center',padding:35}}>There are no pending Official badge requests.</Text>:null}
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={officialBadgeApplicationDetailOpen} transparent animationType="fade" onRequestClose={()=>setOfficialBadgeApplicationDetailOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:16}}>
        <View style={{backgroundColor:C.paper,borderRadius:22,padding:16,maxHeight:'92%',borderWidth:1,borderColor:C.line,elevation:15}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
            <View style={{flex:1,paddingRight:10}}>
              <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Application details</Text>
              <Text style={{fontSize:10,color:C.muted,marginTop:3}}>Manual identity review</Text>
            </View>
            <Btn onPress={()=>setOfficialBadgeApplicationDetailOpen(false)} style={{padding:6}}><Text style={{fontSize:23,color:C.ink}}>×</Text></Btn>
          </View>
          {officialBadgeApplicationDetail?<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:10,paddingBottom:8}}>
            <View style={{backgroundColor:C.white,borderRadius:16,padding:15,alignItems:'center',borderWidth:1,borderColor:C.line}}>
              <Avatar label={initials(officialBadgeApplicationDetail.display_name||'G')} color={C.green} size={78} uri={officialBadgeApplicationDetail.avatar_signed_url||undefined}/>
              <Text style={{fontSize:17,fontWeight:'900',color:C.ink,marginTop:9}}>{officialBadgeApplicationDetail.display_name}</Text>
              <Text style={{fontSize:11,color:C.muted,marginTop:3}}>{officialBadgeApplicationDetail.email}</Text>
              {officialBadgeApplicationDetail.username?<Text style={{fontSize:11,color:C.green,fontWeight:'800',marginTop:4}}>@{officialBadgeApplicationDetail.username}</Text>:null}
            </View>
            {[
              ['Request type',officialBadgeApplicationDetail.application_action==='grant'?'Official badge':'Remove Official badge'],
              ['Category',officialBadgeApplicationDetail.category+(officialBadgeApplicationDetail.other_category?' · '+officialBadgeApplicationDetail.other_category:'')],
              ['Optional phone',officialBadgeApplicationDetail.optional_phone||'Not provided'],
              ['Submitted',new Date(officialBadgeApplicationDetail.created_at).toLocaleString()],
              ['Review status',officialBadgeApplicationDetail.status]
            ].map(([label,value])=><View key={label} style={{backgroundColor:C.white,borderRadius:12,padding:11,borderWidth:1,borderColor:C.line}}>
              <Text style={{fontSize:9,color:C.muted,fontWeight:'900'}}>{label.toUpperCase()}</Text>
              <Text style={{fontSize:12,color:C.ink,fontWeight:'700',marginTop:4}}>{value}</Text>
            </View>)}
            {officialBadgeApplicationDetail.verification_reference?<Btn onPress={()=>void WebBrowser.openBrowserAsync(officialBadgeApplicationDetail.verification_reference).catch((error:any)=>Alert.alert('Reference could not open',error?.message||'Please try again.'))} style={{backgroundColor:C.mint,borderRadius:12,padding:12}}>
              <Text style={{fontSize:11,color:C.green,fontWeight:'900'}}>Open public verification reference ↗</Text>
              <Text numberOfLines={2} style={{fontSize:10,color:C.muted,marginTop:4}}>{officialBadgeApplicationDetail.verification_reference}</Text>
            </Btn>:<Text style={{color:C.muted,fontSize:11}}>No public website or creator profile link was provided.</Text>}
            <Btn onPress={()=>void openOfficialApplicantChat(officialBadgeApplicationDetail)} style={{backgroundColor:C.white,borderWidth:1,borderColor:C.green,borderRadius:12,padding:12,alignItems:'center'}}>
              <Text style={{color:C.green,fontWeight:'900'}}>Open applicant chat</Text>
            </Btn>
            {officialBadgeApplicationDetail.status==='pending'?<>
              <Btn disabled={officialBadgeApplicationBusy} onPress={()=>void reviewOfficialBadgeApplication(officialBadgeApplicationDetail,'verify')} style={{backgroundColor:C.green,borderRadius:13,padding:14,alignItems:'center'}}>
                <Text style={{color:'#fff',fontWeight:'900'}}>{officialBadgeApplicationBusy?'Saving review…':'I have checked this profile · Continue'}</Text>
              </Btn>
              <Btn disabled={officialBadgeApplicationBusy} onPress={()=>void reviewOfficialBadgeApplication(officialBadgeApplicationDetail,'reject')} style={{backgroundColor:'#fde9e9',borderRadius:13,padding:13,alignItems:'center'}}>
                <Text style={{color:C.red,fontWeight:'900'}}>Decline request</Text>
              </Btn>
            </>:officialBadgeApplicationDetail.status==='verified_pending_badge'?<Btn onPress={()=>{
              const item=officialBadgeApplicationDetail;
              const target:Chat={id:'pending:'+item.user_id,name:item.display_name||item.username||'Guftin member',avatar:initials(item.display_name||'G'),avatarUrl:item.avatar_signed_url||undefined,color:colorFor(item.display_name||'G'),last:'Official badge application',time:'',unread:0,online:false,kind:'direct',lastAt:Date.now(),peerId:item.user_id};
              setOfficialBadgeApplicationDetailOpen(false);
              openOfficialBadgePage(target,item.application_action,item.id);
            }} style={{backgroundColor:C.green,borderRadius:13,padding:14,alignItems:'center'}}>
              <Text style={{color:'#fff',fontWeight:'900'}}>Continue final OTP + password verification</Text>
            </Btn>:null}
            <Text style={{fontSize:9,color:C.muted,lineHeight:14}}>This review page does not request or store government identity card or passport numbers. Use the public reference and applicant chat to complete your manual checks.</Text>
          </ScrollView>:null}
        </View>
      </View>
    </DismissibleModal>

    <DismissibleModal visible={officialUsersOpen} animationType="slide" onRequestClose={()=>setOfficialUsersOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View><Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>My Users</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Guftin Official account overview</Text></View>
          <Btn onPress={()=>setOfficialUsersOpen(false)} style={{padding:8}}><Text style={{fontSize:24,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView contentContainerStyle={{padding:18,gap:12}}>
          {officialMetricsLoading?<GuftinLoader color={C.green} style={{marginTop:24}}/>:null}
          {officialMetricsError?<Text style={{color:C.red,fontSize:12}}>{officialMetricsError}</Text>:null}
          <View style={{backgroundColor:C.white,borderRadius:16,padding:18,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.muted,fontSize:12,fontWeight:'800'}}>REGISTERED ACCOUNTS</Text>
            <Text style={{color:C.ink,fontSize:34,fontWeight:'900',marginTop:6}}>{officialMetrics?.registered_accounts??'—'}</Text>
          </View>
          <View style={{backgroundColor:C.white,borderRadius:16,padding:18,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.muted,fontSize:12,fontWeight:'800'}}>ACTIVE NOW</Text>
            <Text style={{color:C.green,fontSize:34,fontWeight:'900',marginTop:6}}>{officialMetrics?.active_now??'—'}</Text>
            <Text style={{color:C.muted,fontSize:11,marginTop:5}}>Accounts marked online and seen within the last 5 minutes.</Text>
          </View>
          <Text style={{color:C.muted,fontSize:11,lineHeight:17}}>This overview shows aggregate account activity only. Private message content and personal chat relationships are not displayed.</Text>
          <Btn onPress={()=>void loadOfficialUserMetrics()} style={{backgroundColor:C.green,padding:13,borderRadius:12,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>Refresh</Text></Btn>
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={officialBadgeModalOpen} animationType="slide" onRequestClose={()=>{if(!officialBadgeBusy){setOfficialBadgeModalOpen(false);setOfficialBadgeIsSelfVerification(false);}}}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:18,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flex:1,paddingRight:12}}>
            <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{officialBadgeIsSelfVerification?'Verify Guftin Official account':officialBadgeMode==='grant'?'Give Official badge':'Remove Official badge'}</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:3}}>Guftin Official owner verification</Text>
          </View>
          <Btn disabled={officialBadgeBusy} onPress={()=>{setOfficialBadgeModalOpen(false);setOfficialBadgeIsSelfVerification(false);}} style={{padding:8}}><Text style={{fontSize:24,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:20,gap:13}}>
          <View style={{backgroundColor:C.white,borderRadius:17,padding:16,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:10,fontWeight:'900',letterSpacing:1,color:C.muted}}>{officialBadgeIsSelfVerification?'OFFICIAL ACCOUNT':'SELECTED MEMBER'}</Text>
            <Text style={{fontSize:18,fontWeight:'900',color:C.ink,marginTop:7}}>{officialBadgeTarget?.name||'Guftin member'}</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:5}}>{officialBadgeIsSelfVerification?'Your Guftin Official account will receive the Official tick after both checks pass.':officialBadgeMode==='grant'?'The Official tick will be added to this account.':'The Official tick will be removed from this account.'}</Text>
          </View>
          <View style={{backgroundColor:C.mint,borderRadius:15,padding:14}}>
            <Text style={{color:C.green,fontWeight:'900'}}>1. Email verification</Text>
            <Text style={{fontSize:12,color:C.ink,marginTop:5,lineHeight:18}}>{officialBadgeIsSelfVerification?'A 6-digit code is sent to the Guftin Official email address. Enter it below, then confirm the Official account password.':'A 6-digit code is sent to the Guftin Official email address. The email identifies the member shown above.'}</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:6}}>Official email: guftinofficle@gmail.com</Text>
          </View>
          <TextInput
            value={officialBadgeCode}
            onChangeText={v=>{setOfficialBadgeCode(v.replace(/\D/g,'').slice(0,6));setOfficialBadgeError('');}}
            placeholder="6-digit email verification code"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            style={{backgroundColor:C.white,borderRadius:13,padding:15,color:C.ink,fontSize:18,letterSpacing:5,borderWidth:1,borderColor:C.line}}
          />
          <View style={{backgroundColor:C.white,borderRadius:15,padding:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{color:C.green,fontWeight:'900'}}>2. Guftin Official password</Text>
            <Text style={{fontSize:11,color:C.muted,marginTop:4}}>Verified directly by Supabase Auth in a separate sign-in session; your current app session is not replaced.</Text>
            <TextInput
              value={officialBadgePassword}
              onChangeText={v=>{setOfficialBadgePassword(v);setOfficialBadgeError('');}}
              placeholder="Guftin Official account password"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              style={{backgroundColor:C.paper,borderRadius:12,padding:14,color:C.ink,marginTop:12,borderWidth:1,borderColor:C.line}}
            />
          </View>
          {officialBadgeBusy?<View style={{alignItems:'center',padding:8}}><GuftinLoader color={C.green}/></View>:null}
          {officialBadgeMessage?<Text style={{fontSize:11,color:C.green,lineHeight:17}}>{officialBadgeMessage}</Text>:null}
          {officialBadgeError?<Text style={{fontSize:12,color:C.red,lineHeight:18}}>{officialBadgeError}</Text>:null}
          <Btn disabled={officialBadgeBusy||!officialBadgeChallengeId||officialBadgeCode.length!==6||!officialBadgePassword} onPress={()=>void completeOfficialBadgeVerification()} style={{backgroundColor:C.green,padding:15,borderRadius:14,alignItems:'center',opacity:officialBadgeBusy?0.6:1}}>
            <Text style={{color:'#fff',fontWeight:'900'}}>{officialBadgeBusy?'Verifying…':officialBadgeIsSelfVerification?'Verify & Activate Official Tick':officialBadgeMode==='grant'?'Verify & Give Official Tick':'Verify & Remove Official Tick'}</Text>
          </Btn>
          <Btn disabled={officialBadgeBusy} onPress={()=>{setOfficialBadgeChallengeId(null);setOfficialBadgeCode('');setOfficialBadgePassword('');if(officialBadgeIsSelfVerification)void requestOfficialOwnerBadgeCode();else if(officialBadgeTarget)void requestOfficialBadgeCode(officialBadgeTarget,officialBadgeMode);}} style={{padding:12,alignItems:'center'}}>
            <Text style={{color:C.green,fontWeight:'800'}}>Request a new verification code</Text>
          </Btn>
          <Text style={{fontSize:10,color:C.muted,lineHeight:16}}>The email code is used once. Both the code and the Official account password must be verified before the badge changes.</Text>
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={!!communityInvitePreview||communityInvitePreviewLoading} transparent animationType="fade" onRequestClose={()=>{setCommunityInvitePreview(null);setPendingCommunityInvite(null);}}><View style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:22}}><View style={{backgroundColor:C.white,borderRadius:20,padding:18}}><Text style={{fontSize:19,fontWeight:'900',color:C.ink}}>Community invitation</Text>{communityInvitePreviewLoading?<Text style={{color:C.muted,marginTop:10}}>Loading community…</Text>:<><Text style={{fontSize:16,fontWeight:'800',color:C.green,marginTop:12}}>{communityInvitePreview?.title||'Guftin community'}</Text><Text style={{fontSize:12,color:C.muted,marginTop:6}}>You have been invited to this community. Join to see its members and community groups.</Text><View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:18}}><Btn onPress={()=>{setCommunityInvitePreview(null);setPendingCommunityInvite(null);}} style={{padding:11}}><Text style={{color:C.muted}}>Not now</Text></Btn><Btn disabled={communityMemberBusy} onPress={()=>void joinCommunityFromInvite()} style={{backgroundColor:C.green,padding:12,borderRadius:11}}><Text style={{color:'#fff',fontWeight:'900'}}>{communityMemberBusy?'Joining…':'Join Community'}</Text></Btn></View></>}</View></View></DismissibleModal><DismissibleModal visible={communityCreateOpen} transparent animationType="fade" onRequestClose={()=>setCommunityCreateOpen(false)}><View style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:22}}><View style={{backgroundColor:C.white,borderRadius:20,padding:18}}><Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Create community</Text><TextInput value={communityDraftTitle} onChangeText={setCommunityDraftTitle} placeholder="Community name" maxLength={80} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:13}}/><TextInput value={communityDraftMembers} onChangeText={setCommunityDraftMembers} placeholder="Guftin usernames to add (optional, separate with commas)" autoCapitalize="none" multiline maxLength={1200} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:10,minHeight:70,textAlignVertical:'top'}}/><Text style={{fontSize:10,color:C.muted,marginTop:6}}>You can add up to 50 existing Guftin usernames now, or invite people later with a shareable link.</Text><View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:14}}><Btn onPress={()=>setCommunityCreateOpen(false)} style={{padding:12}}><Text style={{color:C.muted}}>Cancel</Text></Btn><Btn disabled={communityBusy||!communityDraftTitle.trim()} onPress={()=>void createHubCommunity()} style={{backgroundColor:C.green,padding:12,borderRadius:11}}><Text style={{color:'#fff',fontWeight:'900'}}>Create</Text></Btn></View></View></View></DismissibleModal>
    <DismissibleModal visible={communityEditOpen} transparent animationType="fade" onRequestClose={()=>setCommunityEditOpen(false)}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:20,padding:18}}>
          <Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Edit community</Text>
          <Btn onPress={()=>void chooseCommunityLogo()} style={{alignSelf:'center',alignItems:'center',marginTop:14,marginBottom:8}}>
            <Avatar label={initials(communityEditTitle||'G')} color={C.green} size={82} uri={communityLogoAsset?.uri||selectedCommunity?.logo_signed_url}/>
            <Text style={{fontSize:11,fontWeight:'900',color:C.green,marginTop:7}}>Change community logo</Text>
          </Btn>
          <TextInput value={communityEditTitle} onChangeText={setCommunityEditTitle} placeholder="Community name" maxLength={80} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9}}/>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:14}}>
            <Btn onPress={()=>setCommunityEditOpen(false)} style={{padding:12}}><Text style={{color:C.muted}}>Cancel</Text></Btn>
            <Btn disabled={communityEditBusy||!communityEditTitle.trim()} onPress={()=>void saveCommunityBranding()} style={{backgroundColor:C.green,padding:12,borderRadius:11}}><Text style={{color:'#fff',fontWeight:'900'}}>{communityEditBusy?'Saving…':'Save changes'}</Text></Btn>
          </View>
        </View>
      </KeyboardAvoidingView>
    </DismissibleModal>
    <DismissibleModal visible={!!selectedCommunity} transparent animationType="slide" onRequestClose={()=>setSelectedCommunity(null)}>
      <View style={{flex:1,backgroundColor:C.white,justifyContent:'flex-start'}}><View style={{backgroundColor:C.white,padding:18,height:'100%'}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:10}}><View style={{flexDirection:'row',alignItems:'center',gap:10,flex:1}}>{selectedCommunity?.owner_id===officialOwnerId?<BrandLogo size={48}/>:<Avatar label={initials(selectedCommunity?.title||'G')} color={C.green} size={48} uri={selectedCommunity?.logo_signed_url}/>} <View style={{flex:1}}><View style={{flexDirection:'row',alignItems:'center',gap:5}}><Text style={{fontSize:19,fontWeight:'900',color:C.ink}}>{selectedCommunity?.title||'Community'}</Text>{selectedCommunity?.owner_id===officialOwnerId?<OfficialTickBadge/>:null}</View><Text style={{fontSize:11,color:C.muted,marginTop:3}}>{selectedCommunity?.role==='owner'?'Owner':selectedCommunity?.role==='admin'?'Admin':'Member'}{selectedCommunity?.role==='owner'?' · '+communityMembers.length+' members':''}</Text></View></View>{selectedCommunity?.role==='owner'?<Btn onPress={()=>{setCommunityEditTitle(selectedCommunity.title||'');setCommunityLogoAsset(null);setCommunityEditOpen(true);}} style={{padding:9,backgroundColor:C.mint,borderRadius:10,marginRight:4}}><Text style={{fontSize:11,color:C.green,fontWeight:'900'}}>Edit</Text></Btn>:null}{(selectedCommunity?.role==='owner'||selectedCommunity?.role==='admin')?<Btn onPress={()=>setCommunityMenuOpen(true)} style={{width:34,height:38,alignItems:'center',justifyContent:'center',borderRadius:10,backgroundColor:C.paper,marginRight:4}}><Text style={{fontSize:24,lineHeight:26,color:C.ink,fontWeight:'900'}}>⋮</Text></Btn>:null}<Btn onPress={()=>{setCommunityMenuOpen(false);setSelectedCommunity(null);}} style={{padding:9}}><Text style={{fontSize:20,color:C.ink}}>✕</Text></Btn></View>
        {selectedCommunity?.role==='owner'?<View style={{backgroundColor:C.white,borderRadius:14,padding:12,marginBottom:12,borderWidth:1,borderColor:C.line}}>
          <Text style={{fontWeight:'900',fontSize:15,color:C.ink,marginBottom:7}}>Members ({communityMembers.length})</Text>
          {(selectedCommunity?.title||'').trim().toLowerCase()!=='guftin official'?<View style={{flexDirection:'row',gap:7,marginBottom:9}}><TextInput value={communityMemberUsername} onChangeText={setCommunityMemberUsername} placeholder="Add member by Guftin username" autoCapitalize="none" style={{flex:1,backgroundColor:C.paper,borderRadius:10,padding:11,color:C.ink}}/><Btn disabled={communityMemberBusy||!communityMemberUsername.trim()} onPress={()=>void addCommunityMember()} style={{backgroundColor:C.green,paddingHorizontal:13,justifyContent:'center',borderRadius:10}}><Text style={{color:'#fff',fontWeight:'900'}}>{communityMemberBusy?'…':'Add'}</Text></Btn></View>:null}
          <ScrollView style={{maxHeight:175}}>{communityMembers.length?communityMembers.map((member:any)=><View key={member.user_id} style={{flexDirection:'row',alignItems:'center',paddingVertical:8,borderBottomWidth:1,borderColor:C.line}}><Avatar label={initials(member.display_name||member.username||'G')} color={C.green} size={35} uri={member.avatar_url}/><View style={{marginLeft:9,flex:1}}><Text style={{fontWeight:'800',color:C.ink}}>{member.display_name||member.username||'Guftin member'}</Text><Text style={{fontSize:10,color:C.muted}}>{member.username?'@'+member.username:'Guftin account'} · {member.role}</Text></View></View>) : <Text style={{fontSize:11,color:C.muted}}>No members to display.</Text>}</ScrollView>
        </View>:null}
        <View style={{backgroundColor:'#eaf8ef',borderWidth:1,borderColor:'#bfe8cf',borderRadius:16,padding:14,marginBottom:12}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}><View style={{width:44,height:44,borderRadius:15,backgroundColor:C.green,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:23,color:'#fff'}}>📢</Text></View><View style={{flex:1}}><Text style={{fontWeight:'900',fontSize:15,color:C.green}}>Announcements</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>Community-wide important updates</Text></View><Text style={{fontSize:10,fontWeight:'900',color:C.green}}>TOP</Text></View>
          <Text style={{fontSize:11,color:C.ink,lineHeight:17,marginTop:9}}>Only the community owner can publish here. All community members can read announcements.</Text>
          <Btn disabled={!communityAnnouncementConversationId||communityDetailsLoading} onPress={()=>void openCommunityAnnouncement()} style={{backgroundColor:C.green,padding:12,borderRadius:11,alignItems:'center',marginTop:11}}><Text style={{color:'#fff',fontWeight:'900'}}>{communityAnnouncementConversationId?'Open announcements':'Preparing announcements…'}</Text></Btn>
        </View>
        {communityDetailsLoading?<Text style={{color:C.muted,padding:10}}>Loading community…</Text>:null}
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:6,marginBottom:7}}><Text style={{fontWeight:'900',fontSize:16,color:C.ink}}>Community groups</Text><Btn onPress={()=>{const communityId=selectedCommunity.id;setSelectedCommunity(null);void openGroupCreator(communityId);}} style={{backgroundColor:C.green,paddingHorizontal:11,paddingVertical:8,borderRadius:9}}><Text style={{color:'#fff',fontWeight:'900',fontSize:11}}>＋ Create group</Text></Btn></View>
        <ScrollView style={{maxHeight:210}}>{communityGroups.length?communityGroups.map((group:any)=><View key={group.id} style={{flexDirection:'row',alignItems:'center',gap:10,backgroundColor:C.paper,borderRadius:11,padding:10,marginBottom:7}}><Avatar label={initials(group.title||'G')} color={C.green} size={42} uri={group.photo_url}/><View style={{flex:1,minWidth:0}}><View style={{flexDirection:'row',alignItems:'center',gap:4}}><Text numberOfLines={1} style={{fontWeight:'800',color:C.ink,flexShrink:1}}>{group.title||'Community group'}</Text>{group.kc_conversations?.created_by===officialOwnerId?<OfficialTickBadge/>:null}</View><Text style={{fontSize:10,color:C.muted}}>Open this group chat</Text></View><Btn onPress={()=>void openCommunityGroup(group)} style={{backgroundColor:C.green,padding:9,borderRadius:9}}><Text style={{color:'#fff',fontWeight:'900'}}>Open</Text></Btn></View>):<Text style={{fontSize:11,color:C.muted}}>No group chats yet. Create one to start conversations.</Text>}</ScrollView>

      </View></View>
    </DismissibleModal>
    <DismissibleModal visible={communityMenuOpen} transparent animationType="fade" onRequestClose={()=>setCommunityMenuOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0004',alignItems:'flex-end',justifyContent:'flex-start',paddingTop:insets.top+76,paddingHorizontal:12}}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close community options" activeOpacity={1} onPress={()=>setCommunityMenuOpen(false)} style={{position:'absolute',top:0,left:0,right:0,bottom:0}}/>
        <View style={{width:242,maxWidth:'92%',backgroundColor:C.white,borderRadius:17,padding:10,borderWidth:1,borderColor:C.line,elevation:18,shadowColor:'#163d2d',shadowOpacity:.2,shadowRadius:14,shadowOffset:{width:0,height:6}}}>
          <Text style={{fontSize:12,fontWeight:'900',color:C.ink,paddingHorizontal:8,paddingVertical:7}}>Community options</Text>
          <Btn disabled={!communityInviteCode} onPress={()=>void shareCommunityInvite()} style={{flexDirection:'row',alignItems:'center',gap:11,padding:11,borderRadius:12,backgroundColor:C.mint,opacity:communityInviteCode?1:0.55}}>
            <View style={{width:36,height:36,borderRadius:11,backgroundColor:'#ccefdc',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:20,color:C.green,fontWeight:'900'}}>↗</Text></View>
            <Text style={{fontSize:12,fontWeight:'900',color:C.green}}>Share invitation link</Text>
          </Btn>
        </View>
      </View>
    </DismissibleModal>
    <DismissibleModal visible={!!selectedBusinessStore} transparent animationType="slide" onRequestClose={()=>setSelectedBusinessStore(null)}>
      <View style={{flex:1,backgroundColor:C.white,justifyContent:'flex-start'}}><View style={{backgroundColor:C.white,padding:18,height:'100%'}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:10}}><View style={{flex:1,flexDirection:'row',alignItems:'center',gap:10}}><Avatar label={initials(selectedBusinessStore?.store_name||'S')} color={C.green} size={52} uri={selectedBusinessStore?.logo_signed_url}/><View style={{flex:1}}><View style={{flexDirection:'row',alignItems:'center',gap:4}}><Text style={{fontSize:19,fontWeight:'900',color:C.ink}}>{selectedBusinessStore?.store_name||'Business store'}</Text>{selectedBusinessStore?.user_id===officialOwnerId?<OfficialTickBadge/>:null}</View><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Guftin business storefront</Text></View></View><View style={{flexDirection:'row',alignItems:'center',gap:6}}><Btn onPress={()=>void shareBusinessStore()} style={{padding:9,backgroundColor:C.mint,borderRadius:10}}><Text style={{color:C.green,fontWeight:'900',fontSize:11}}>Share</Text></Btn><Btn onPress={()=>setSelectedBusinessStore(null)} style={{padding:9}}><Text style={{fontSize:20,color:C.ink}}>✕</Text></Btn></View></View>
        {businessStoreLoading?<Text style={{color:C.muted,padding:10}}>Loading store…</Text>:null}
        <ScrollView><Text style={{fontSize:12,color:C.ink,lineHeight:19}}>{selectedBusinessStore?.description||'Welcome to this Guftin business store.'}</Text>{selectedBusinessStore?.contact_phone?<Text style={{fontSize:11,color:C.green,marginTop:7}}>Contact number: {selectedBusinessStore.contact_phone}</Text>:null}{selectedBusinessStore?.contact_username?<Text style={{fontSize:11,color:C.green,marginTop:7}}>Guftin username: @{selectedBusinessStore.contact_username}</Text>:null}{selectedBusinessStore?.contact_email?<Text style={{fontSize:11,color:C.green,marginTop:4}}>Email: {selectedBusinessStore.contact_email}</Text>:null}{selectedBusinessStore?.user_id===officialOwnerId?<View style={{marginTop:14,backgroundColor:C.mint,borderRadius:13,padding:12}}><Text style={{fontSize:12,fontWeight:'900',color:C.ink}}>Sell in Guftin Official Store</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>Every seller has an individual profile. Products remain in this one shared marketplace.</Text><Btn onPress={()=>{if(myBusinessProfile){openProductEditor();}else{setBusinessDraftName('');setBusinessDraftDescription('');setBusinessDraftEmail('');setBusinessDraftPhone('');setBusinessLogoAsset(null);setBusinessSetupOpen(true);}}} style={{backgroundColor:C.green,padding:11,borderRadius:10,alignSelf:'flex-start',marginTop:9}}><Text style={{color:'#fff',fontWeight:'900'}}>{myBusinessProfile?'＋ Add my product':'＋ Create seller profile'}</Text></Btn></View>:selectedBusinessStore?.user_id===session?.user?.id?<Btn onPress={()=>openProductEditor()} style={{backgroundColor:C.green,padding:12,borderRadius:11,alignSelf:'flex-start',marginTop:14}}><Text style={{color:'#fff',fontWeight:'900'}}>＋ Add new product</Text></Btn>:null}<Text style={{fontWeight:'900',color:C.ink,marginTop:16,marginBottom:8}}>Products in Guftin Official Store</Text>{businessStoreProducts.length?businessStoreProducts.map((product:any)=><View key={product.id} style={{backgroundColor:C.paper,borderRadius:12,padding:10,marginBottom:9}}><Btn onPress={()=>setSelectedBusinessProduct({...product,store_owner_id:product.owner_id||selectedBusinessStore?.user_id,seller_profile:product.seller_profile||null})} style={{alignItems:'stretch'}}><View style={{flexDirection:'row',gap:10,alignItems:'center'}}>{product.image_signed_url?<Image source={{uri:product.image_signed_url}} style={{width:88,height:76,borderRadius:10}}/>:<View style={{width:88,height:76,borderRadius:10,backgroundColor:C.mint,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:26}}>🛍️</Text></View>}<View style={{flex:1}}><View style={{flexDirection:'row',alignItems:'center',gap:4}}><Text style={{fontWeight:'900',color:C.ink}}>{product.title}</Text>{product.owner_id===officialOwnerId?<OfficialTickBadge/>:null}</View><Text numberOfLines={2} style={{fontSize:11,color:C.muted,marginTop:4}}>{product.description||'Business listing'}</Text><Text style={{fontSize:12,color:C.green,fontWeight:'900',marginTop:6}}>{String(product.currency_code||'PKR')+' '+String(product.price)}</Text><Text style={{fontSize:10,color:C.muted,marginTop:3}}>{product.seller_profile?.store_name||'Guftin seller'} · {product.availability||'available'}{product.is_published===false?' · Draft':''}</Text></View></View></Btn>{product.owner_id===session?.user?.id?<View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:5}}><Btn onPress={()=>openProductEditor(product)} style={{padding:7}}><Text style={{color:C.green,fontWeight:'900'}}>Edit product</Text></Btn><Btn onPress={()=>deleteBusinessProduct(product)} style={{padding:7}}><Text style={{color:C.red,fontWeight:'900'}}>Delete</Text></Btn></View>:null}</View>):<Text style={{fontSize:11,color:C.muted}}>This store has no products yet.</Text>}</ScrollView>
      </View></View>
    </DismissibleModal>
    <DismissibleModal visible={productEditorOpen} transparent animationType="slide" onRequestClose={()=>setProductEditorOpen(false)}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,backgroundColor:'#0008',justifyContent:'flex-end'}}>
        <View style={{backgroundColor:C.white,borderTopLeftRadius:24,borderTopRightRadius:24,padding:20,maxHeight:'92%'}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>{productEditing?'Edit product':'Add new product'}</Text><Btn onPress={()=>setProductEditorOpen(false)}><Text style={{fontSize:20,color:C.ink}}>✕</Text></Btn></View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Btn onPress={()=>void chooseProductImage()} style={{alignSelf:'center',alignItems:'center',marginTop:14,marginBottom:8}}>
              {productImageAsset?.uri?<Image source={{uri:productImageAsset.uri}} style={{width:150,height:112,borderRadius:14}}/>:productEditing?.image_signed_url?<Image source={{uri:productEditing.image_signed_url}} style={{width:150,height:112,borderRadius:14}}/>:<View style={{width:150,height:112,borderRadius:14,backgroundColor:C.mint,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:30}}>📷</Text></View>}
              <Text style={{fontSize:11,color:C.green,fontWeight:'900',marginTop:7}}>Choose product photo</Text>
            </Btn>
            <TextInput value={productDraftTitle} onChangeText={setProductDraftTitle} placeholder="Product name" maxLength={120} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9}}/>
            <TextInput value={productDraftDescription} onChangeText={setProductDraftDescription} placeholder="Product details and description" maxLength={2000} multiline style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9,minHeight:90,textAlignVertical:'top'}}/>
            <TextInput value={productDraftPrice} onChangeText={setProductDraftPrice} placeholder="Price in PKR" keyboardType="decimal-pad" style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9}}/>
            <Text style={{fontWeight:'900',color:C.ink,marginTop:14,marginBottom:7}}>Availability</Text>
            <View style={{flexDirection:'row',gap:7,flexWrap:'wrap'}}>
              {([['available','Available'],['out_of_stock','Out of stock'],['preorder','Pre-order']] as const).map(([value,label])=><Btn key={value} onPress={()=>setProductDraftAvailability(value)} style={{padding:9,borderRadius:10,backgroundColor:productDraftAvailability===value?C.green:C.paper}}><Text style={{fontSize:11,fontWeight:'800',color:productDraftAvailability===value?'#fff':C.ink}}>{label}</Text></Btn>)}
            </View>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:15}}><View style={{flex:1,paddingRight:12}}><Text style={{fontWeight:'900',color:C.ink}}>Publish product</Text><Text style={{fontSize:10,color:C.muted}}>Published products appear in your public store.</Text></View><Switch value={productDraftPublished} onValueChange={setProductDraftPublished} trackColor={{true:C.green}}/></View>
          </ScrollView>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:12}}><Btn onPress={()=>setProductEditorOpen(false)} style={{padding:12}}><Text style={{color:C.muted}}>Cancel</Text></Btn><Btn disabled={productBusy||!productDraftTitle.trim()||!productDraftPrice.trim()} onPress={()=>void saveBusinessProduct()} style={{backgroundColor:C.green,padding:12,borderRadius:11}}>{productBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save product</Text>}</Btn></View>
        </View>
      </KeyboardAvoidingView>
    </DismissibleModal>
    <DismissibleModal visible={!!selectedBusinessProduct} transparent animationType="slide" onRequestClose={()=>setSelectedBusinessProduct(null)}>
      <View style={{flex:1,backgroundColor:C.white,justifyContent:'flex-start'}}><View style={{backgroundColor:C.white,padding:18,height:'100%'}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{fontSize:19,fontWeight:'900',color:C.ink,flex:1}}>Product details</Text><Btn onPress={()=>setSelectedBusinessProduct(null)}><Text style={{fontSize:20,color:C.ink}}>✕</Text></Btn></View>
        <ScrollView>
          {selectedBusinessProduct?.image_signed_url?<Image source={{uri:selectedBusinessProduct.image_signed_url}} style={{width:'100%',height:240,borderRadius:15,marginTop:12}} resizeMode="cover"/>:null}
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink,marginTop:14}}>{selectedBusinessProduct?.title}</Text>
          <Text style={{fontSize:17,fontWeight:'900',color:C.green,marginTop:7}}>{String(selectedBusinessProduct?.currency_code||'PKR')+' '+String(selectedBusinessProduct?.price??'')}</Text>
          <Text style={{fontSize:12,color:C.muted,marginTop:7}}>{selectedBusinessProduct?.availability||'available'}</Text>
          <Text style={{fontSize:13,color:C.ink,lineHeight:20,marginTop:12}}>{selectedBusinessProduct?.description||'Contact the store for more information.'}</Text>
          {selectedBusinessProduct?.store_owner_id!==session?.user?.id?<View style={{marginTop:15,backgroundColor:C.paper,borderRadius:12,padding:12}}>
            <Text style={{fontSize:11,fontWeight:'900',color:C.ink,marginBottom:6}}>Quantity</Text>
            <TextInput value={businessOrderQuantity} onChangeText={value=>setBusinessOrderQuantity(value.replace(/[^0-9]/g,'').slice(0,2))} keyboardType="number-pad" maxLength={2} style={{backgroundColor:C.white,borderRadius:10,padding:11,color:C.ink}}/>
            <Btn disabled={!isOnline||businessOrderBusy||selectedBusinessProduct?.availability==='out_of_stock'||!businessOrderQuantity.trim()} onPress={()=>void placeBusinessOrder(selectedBusinessProduct)} style={{backgroundColor:!isOnline?C.line:C.green,padding:13,borderRadius:11,alignItems:'center',marginTop:9}}>{businessOrderBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>{!isOnline?'Connect to place order':'Place order'}</Text>}</Btn>
          </View>:null}
          <Btn disabled={selectedBusinessProduct?.availability==='out_of_stock'} onPress={()=>void contactBusinessSeller(selectedBusinessProduct)} style={{backgroundColor:selectedBusinessProduct?.availability==='out_of_stock'?C.line:C.green,padding:14,borderRadius:12,alignItems:'center',marginTop:18}}><Text style={{color:'#fff',fontWeight:'900'}}>Contact seller</Text></Btn>
          <Text style={{fontSize:10,color:C.muted,textAlign:'center',marginTop:7}}>This opens the seller's saved contact number, Guftin username or email. Payment is arranged directly with the seller.</Text>
        </ScrollView>
      </View></View>
    </DismissibleModal>
    <DismissibleModal visible={businessSetupOpen} transparent animationType="fade" onRequestClose={()=>setBusinessSetupOpen(false)}><KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:22}}><View style={{backgroundColor:C.white,borderRadius:20,padding:18}}><Text style={{fontSize:18,fontWeight:'900',color:C.ink}}>Business profile</Text><TextInput value={businessDraftName} onChangeText={setBusinessDraftName} placeholder="Store or business name" maxLength={80} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:12}}/><TextInput value={businessDraftDescription} onChangeText={setBusinessDraftDescription} placeholder="Describe your business" maxLength={1200} multiline style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9,minHeight:82}}/><Btn onPress={()=>void chooseBusinessLogo()} style={{alignSelf:'center',alignItems:'center',marginTop:14,marginBottom:6}}><Avatar label={initials(businessDraftName||'S')} color={C.green} size={76} uri={businessLogoAsset?.uri||myBusinessProfile?.logo_signed_url}/><Text style={{fontSize:11,fontWeight:'900',color:C.green,marginTop:7}}>{businessLogoAsset?'Change selected logo':'Choose store logo'}</Text></Btn><Text style={{fontSize:10,color:C.muted,marginTop:7}}>You can add your contact number or Guftin username here.</Text><TextInput value={businessDraftPhone} onChangeText={setBusinessDraftPhone} placeholder="Contact number or Guftin username (optional)" keyboardType="default" autoCapitalize="none" autoCorrect={false} style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9}}/><TextInput value={businessDraftEmail} onChangeText={setBusinessDraftEmail} placeholder="Business contact email (optional)" keyboardType="email-address" autoCapitalize="none" style={{backgroundColor:C.paper,borderRadius:12,padding:13,color:C.ink,marginTop:9}}/><View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:14}}><Btn onPress={()=>setBusinessSetupOpen(false)} style={{padding:12}}><Text style={{color:C.muted}}>Cancel</Text></Btn><Btn disabled={businessBusy||!businessDraftName.trim()} onPress={()=>void saveBusinessProfile()} style={{backgroundColor:C.green,padding:12,borderRadius:11}}><Text style={{color:'#fff',fontWeight:'900'}}>Save store</Text></Btn></View></View></KeyboardAvoidingView></DismissibleModal>
    <DismissibleModal visible={!!selectedStatus} transparent animationType="fade" onRequestClose={()=>setSelectedStatus(null)}>
      <View style={{flex:1,backgroundColor:'#000e',justifyContent:'center',padding:18}}>
        <View style={{backgroundColor:C.white,borderRadius:22,padding:18,maxHeight:'88%'}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
            <Text style={{fontSize:17,fontWeight:'900',color:C.ink}}>{selectedStatus?.display_name||'Status'}</Text>
            <Btn onPress={()=>setSelectedStatus(null)} style={{padding:8}}><Text style={{fontSize:18,color:C.ink}}>✕</Text></Btn>
          </View>
          {selectedStatus?.media_signed_url?(selectedStatus?.media_url?.toLowerCase().match(/\.(mp4|mov|m4v)$/)?<VideoBubble uri={selectedStatus.media_signed_url}/>:<Image source={{uri:selectedStatus.media_signed_url}} style={{width:'100%',height:360,borderRadius:14}} resizeMode="contain"/>):null}
          {selectedStatus?.caption?<Text style={{color:C.ink,fontSize:15,lineHeight:22,marginTop:12}}>{selectedStatus.caption}</Text>:null}
          <Text style={{color:C.muted,fontSize:11,marginTop:10}}>{selectedStatus?.view_count||0} views · {selectedStatus?.like_count||0} likes</Text>
        </View>
      </View>
    </DismissibleModal>

    <DismissibleModal visible={statusComposer} transparent animationType="fade" onRequestClose={()=>setStatusComposer(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:22,padding:22}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Add a status</Text>
          <Text style={{color:C.muted,lineHeight:19,marginTop:7,marginBottom:16}}>Your text status is visible to Guftin contacts for 24 hours.</Text>
          <Btn onPress={chooseStatusMedia} style={{backgroundColor:C.mint,padding:13,borderRadius:12,alignItems:'center',marginBottom:12}}><Text style={{color:C.green,fontWeight:'800'}}>{statusAsset?'Change selected media':'＋ Add photo or video'}</Text></Btn>
          {statusAsset?<Text style={{color:C.green,fontSize:12,marginBottom:8}}>Selected: {statusAsset.fileName||statusAsset.type||'Media'}</Text>:null}
          <TextInput value={statusText} onChangeText={setStatusText} placeholder="What's new?" maxLength={700} multiline style={{backgroundColor:C.paper,borderRadius:14,padding:15,color:C.ink,minHeight:120,textAlignVertical:'top'}}/>
          <Text style={{color:C.muted,fontSize:10,marginTop:7,textAlign:'right'}}>{statusText.length}/700</Text>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:15}}>
            <Btn onPress={()=>setStatusComposer(false)} style={{padding:13}}><Text style={{color:C.muted,fontWeight:'700'}}>Cancel</Text></Btn>
            <Btn disabled={publishingStatus||(!statusText.trim()&&!statusAsset)} onPress={publishStatus} style={{backgroundColor:C.green,paddingHorizontal:18,paddingVertical:13,borderRadius:13}}>{publishingStatus?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'800'}}>Share status</Text>}</Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>


    <DismissibleModal visible={channelEditOpen} transparent animationType="slide" onRequestClose={()=>setChannelEditOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'flex-end'}}>
        <View style={{backgroundColor:C.white,borderTopLeftRadius:24,borderTopRightRadius:24,padding:21}}>
          <Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Edit channel branding</Text>
          <Text style={{fontSize:12,color:C.muted,lineHeight:18,marginTop:5}}>Only the channel owner can make these changes. Followers will see the saved name and logo.</Text>
          <Btn onPress={()=>void chooseChannelLogo()} style={{alignSelf:'center',alignItems:'center',marginTop:16,marginBottom:12}}>
            <Avatar label={initials(channelEditTitle||'C')} color={C.green} size={84} uri={channelLogoAsset?.uri||channelEditTarget?.logo_signed_url}/>
            <Text style={{fontSize:12,fontWeight:'900',color:C.green,marginTop:8}}>{channelLogoAsset?'Change selected logo':'Choose channel logo'}</Text>
          </Btn>
          <TextInput value={channelEditTitle} onChangeText={setChannelEditTitle} placeholder="Channel name" maxLength={60} style={{backgroundColor:C.paper,borderRadius:14,padding:14,marginTop:8,color:C.ink}}/>
          <TextInput value={channelEditDescription} onChangeText={setChannelEditDescription} placeholder="Channel description" maxLength={500} multiline style={{backgroundColor:C.paper,borderRadius:14,padding:14,marginTop:10,minHeight:85,textAlignVertical:'top',color:C.ink}}/>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:18}}>
            <Btn disabled={channelEditBusy} onPress={()=>setChannelEditOpen(false)} style={{padding:13}}><Text style={{color:C.muted,fontWeight:'700'}}>Cancel</Text></Btn>
            <Btn disabled={channelEditBusy} onPress={()=>void saveChannelBranding()} style={{backgroundColor:C.green,paddingHorizontal:18,paddingVertical:13,borderRadius:13}}>
              {channelEditBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Save changes</Text>}
            </Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>

    <DismissibleModal visible={channelCreateOpen} transparent animationType="slide" onRequestClose={()=>setChannelCreateOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'flex-end'}}>
        <View style={{backgroundColor:C.white,borderTopLeftRadius:24,borderTopRightRadius:24,padding:21}}>
          <Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Create a channel</Text>
          <Text style={{fontSize:12,color:C.muted,marginTop:5}}>Create multiple channels and invite followers with a shareable link.</Text>
          <TextInput value={channelTitle} onChangeText={setChannelTitle} placeholder="Channel name" maxLength={60} style={{backgroundColor:C.paper,borderRadius:14,padding:14,marginTop:15,color:C.ink}}/>
          <TextInput value={channelDescription} onChangeText={setChannelDescription} placeholder="Description (optional)" maxLength={500} multiline style={{backgroundColor:C.paper,borderRadius:14,padding:14,marginTop:10,minHeight:75,textAlignVertical:'top',color:C.ink}}/>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:14}}>
            <View style={{flex:1,paddingRight:12}}><Text style={{fontWeight:'900',color:C.ink}}>Public channel</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Anyone can discover and follow it</Text></View>
            <Switch value={channelPublic} onValueChange={setChannelPublic} trackColor={{true:C.green}}/>
          </View>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:20}}>
            <Btn onPress={()=>setChannelCreateOpen(false)} style={{padding:13}}><Text style={{color:C.muted,fontWeight:'700'}}>Cancel</Text></Btn>
            <Btn disabled={channelBusy||channelTitle.trim().length<2} onPress={()=>void createChannel()} style={{backgroundColor:C.green,paddingHorizontal:18,paddingVertical:13,borderRadius:13}}>{channelBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Create channel</Text>}</Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>
    <DismissibleModal visible={channelJoinOpen} transparent animationType="fade" onRequestClose={()=>setChannelJoinOpen(false)}>
      <View style={{flex:1,backgroundColor:'#0008',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:22,padding:22}}>
          <Text style={{fontSize:20,fontWeight:'900',color:C.ink}}>Join a channel</Text>
          <Text style={{fontSize:12,color:C.muted,lineHeight:18,marginTop:7,marginBottom:14}}>Paste a Guftin channel invite code. Opening an invite link in Guftin will also join it.</Text>
          <TextInput value={channelInviteCode} onChangeText={setChannelInviteCode} autoCapitalize="none" placeholder="Invite code" style={{backgroundColor:C.paper,borderRadius:14,padding:15,color:C.ink}}/>
          <View style={{flexDirection:'row',justifyContent:'flex-end',gap:10,marginTop:18}}>
            <Btn onPress={()=>setChannelJoinOpen(false)} style={{padding:13}}><Text style={{color:C.muted,fontWeight:'700'}}>Cancel</Text></Btn>
            <Btn disabled={channelBusy||!channelInviteCode.trim()} onPress={()=>void joinChannelByInvite(channelInviteCode)} style={{backgroundColor:C.green,paddingHorizontal:18,paddingVertical:13,borderRadius:13}}>{channelBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Join channel</Text>}</Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>
    <DismissibleModal visible={addOpen} animationType="slide" onRequestClose={()=>setAddOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{backgroundColor:C.white,paddingHorizontal:18,paddingTop:12,paddingBottom:16,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
            <View><Text style={{fontSize:22,fontWeight:'900',color:C.ink}}>Find a Guftin user</Text><Text style={{fontSize:11,color:C.muted,marginTop:4}}>Connect with someone you know</Text></View>
            <Btn onPress={()=>setAddOpen(false)} style={{width:40,height:40,borderRadius:20,backgroundColor:C.paper,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:22,color:C.ink}}>×</Text></Btn>
          </View>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:18,paddingBottom:30}}>
          <View style={{backgroundColor:C.white,borderRadius:20,padding:17,borderWidth:1,borderColor:C.line}}>
            <View style={{width:48,height:48,borderRadius:16,backgroundColor:C.mint,alignItems:'center',justifyContent:'center',marginBottom:12}}><Text style={{fontSize:25,color:C.green}}>⌕</Text></View>
            <Text style={{fontSize:16,fontWeight:'900',color:C.ink}}>Search by any one detail</Text>
            <Text style={{fontSize:12,color:C.muted,lineHeight:18,marginTop:5}}>Enter the person's Guftin username, full email address, or the contact number they saved in their Guftin profile.</Text>
            <TextInput value={contactUsername} onChangeText={setContactUsername} autoCapitalize="none" autoCorrect={false} autoComplete="off" returnKeyType="search" onSubmitEditing={()=>void addContact()} placeholder="Username, email or contact number" placeholderTextColor="#8b9b91" style={{backgroundColor:'#f5fbf7',borderRadius:14,padding:15,color:C.ink,marginTop:16,borderWidth:1,borderColor:'#d9eee1'}}/>
            <Text style={{fontSize:10,color:C.muted,lineHeight:15,marginTop:8}}>Examples: @ali_123 · ali@gmail.com · +92 300 1234567</Text>
            <Btn disabled={adding||!contactUsername.trim()} onPress={()=>void addContact()} style={{backgroundColor:C.green,padding:15,borderRadius:13,alignItems:'center',marginTop:15}}>{adding?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900',fontSize:14}}>Search Guftin</Text>}</Btn>
          </View>
          <View style={{backgroundColor:C.white,borderRadius:18,padding:15,marginTop:14,borderWidth:1,borderColor:C.line}}>
            <Text style={{fontSize:14,fontWeight:'900',color:C.ink}}>Or find people in your phone contacts</Text>
            <Text style={{fontSize:11,color:C.muted,lineHeight:17,marginTop:5}}>Guftin checks your phone contacts only after you choose this option. Your address-book names are not uploaded.</Text>
            <Btn disabled={phoneContactsLoading} onPress={()=>void findPhoneContacts()} style={{backgroundColor:C.mint,padding:13,borderRadius:12,marginTop:12,alignItems:'center'}}>{phoneContactsLoading?<GuftinLoader color={C.green}/>:<Text style={{color:C.green,fontWeight:'900'}}>Find my Guftin contacts</Text>}</Btn>
            {phoneContactMatches.length>0?<View style={{marginTop:10}}>{phoneContactMatches.map((item:any)=><Btn key={item.contact_id} onPress={()=>openPhoneContactChat(item)} style={{flexDirection:'row',alignItems:'center',gap:10,paddingVertical:10,borderBottomWidth:1,borderColor:C.line}}>{item.avatar_signed_url?<Avatar label={initials(item.display_name||'G')} color={colorFor(item.contact_id)} size={43} uri={item.avatar_signed_url}/>:<View style={{width:43,height:43,borderRadius:15,backgroundColor:C.mint,alignItems:'center',justifyContent:'center'}}><BrandLogo size={30}/></View>}<View style={{flex:1}}><Text style={{fontWeight:'900',color:C.ink}}>{item.display_name||item.local_contact_name||'Guftin member'}</Text><Text style={{fontSize:11,color:C.muted,marginTop:2}}>@{item.username||'member'}</Text></View><Text style={{fontSize:20,color:C.green,fontWeight:'900'}}>›</Text></Btn>)}</View>:null}
          </View>
          <Btn onPress={()=>{setAddOpen(false);void openGroupCreator();}} style={{padding:14,alignItems:'center',marginTop:8}}><Text style={{color:C.green,fontWeight:'900'}}>＋ Create a group instead</Text></Btn>
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

    <DismissibleModal visible={officialReportsPasswordOpen} transparent animationType="fade" onRequestClose={()=>{setOfficialReportsPasswordOpen(false);setOfficialReportsPassword('');setOfficialReportsError('');}}>
      <View style={{flex:1,backgroundColor:'#071b1288',justifyContent:'center',padding:22}}>
        <View style={{backgroundColor:C.white,borderRadius:24,padding:20,borderWidth:1,borderColor:'#cfe9d9'}}>
          <View style={{width:54,height:54,borderRadius:18,backgroundColor:'#e4f5eb',alignItems:'center',justifyContent:'center',marginBottom:14}}><Text style={{fontSize:27,color:'#087d50'}}>▣</Text></View>
          <Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Guftin Official</Text>
          <Text style={{fontSize:13,fontWeight:'800',color:C.green,marginTop:3}}>Private Reports Center</Text>
          <Text style={{fontSize:12,color:C.muted,lineHeight:18,marginTop:10}}>Enter the Guftin Official account password. Only the verified Official owner can unlock this area.</Text>
          <TextInput value={officialReportsPassword} onChangeText={value=>{setOfficialReportsPassword(value);setOfficialReportsError('');}} placeholder="Guftin Official account password" placeholderTextColor="#8b9b91" secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" returnKeyType="go" onSubmitEditing={()=>void unlockOfficialReports()} style={{backgroundColor:'#f4faf6',borderRadius:14,borderWidth:1,borderColor:'#d5eadc',padding:14,color:C.ink,marginTop:16}}/>
          {officialReportsError?<Text style={{fontSize:11,color:C.red,lineHeight:16,marginTop:9}}>{officialReportsError}</Text>:null}
          <View style={{flexDirection:'row',justifyContent:'flex-end',alignItems:'center',gap:10,marginTop:16}}>
            <Btn disabled={officialReportsPasswordBusy} onPress={()=>{setOfficialReportsPasswordOpen(false);setOfficialReportsPassword('');setOfficialReportsError('');}} style={{padding:12}}><Text style={{color:C.muted,fontWeight:'800'}}>Cancel</Text></Btn>
            <Btn disabled={officialReportsPasswordBusy||!officialReportsPassword} onPress={()=>void unlockOfficialReports()} style={{backgroundColor:C.green,paddingHorizontal:17,paddingVertical:13,borderRadius:13}}>{officialReportsPasswordBusy?<GuftinLoader color="#fff"/>:<Text style={{color:'#fff',fontWeight:'900'}}>Unlock</Text>}</Btn>
          </View>
        </View>
      </View>
    </DismissibleModal>

    <DismissibleModal visible={officialReportsOpen} animationType="slide" onRequestClose={()=>setOfficialReportsOpen(false)}>
      <SafeAreaView style={{flex:1,backgroundColor:C.paper}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:17,paddingTop:12,paddingBottom:14,backgroundColor:C.white,borderBottomWidth:1,borderColor:C.line}}>
          <View style={{flex:1,minWidth:0}}><Text style={{fontSize:21,fontWeight:'900',color:C.ink}}>Official Reports</Text><Text style={{fontSize:11,color:C.muted,marginTop:3}}>Private review inbox · Guftin Official</Text></View>
          <Btn onPress={()=>void loadOfficialReports()} style={{width:40,height:40,borderRadius:14,backgroundColor:C.mint,alignItems:'center',justifyContent:'center',marginRight:8}}><Text style={{fontSize:19,color:C.green}}>↻</Text></Btn>
          <Btn onPress={()=>setOfficialReportsOpen(false)} style={{width:40,height:40,borderRadius:14,backgroundColor:C.paper,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:22,color:C.ink}}>×</Text></Btn>
        </View>
        <ScrollView contentContainerStyle={{padding:15,paddingBottom:30,gap:12}}>
          <View style={{backgroundColor:'#087d50',borderRadius:20,padding:17}}>
            <Text style={{fontSize:10,color:'#c9efda',fontWeight:'900',letterSpacing:1.2}}>GUFTIN TRUST & SAFETY</Text>
            <Text style={{fontSize:19,color:'#fff',fontWeight:'900',marginTop:5}}>Member reports</Text>
            <Text style={{fontSize:11,color:'#e4f8eb',lineHeight:17,marginTop:4}}>Reports from regular Guftin members appear here with the reported account, reason and the chat evidence they chose to send.</Text>
            <View style={{flexDirection:'row',gap:9,marginTop:15}}>
              <View style={{flex:1,backgroundColor:'#ffffff1c',borderRadius:13,padding:11}}><Text style={{fontSize:10,color:'#d8f5e4'}}>TOTAL</Text><Text style={{fontSize:23,color:'#fff',fontWeight:'900',marginTop:3}}>{officialReports.length}</Text></View>
              <View style={{flex:1,backgroundColor:'#ffffff1c',borderRadius:13,padding:11}}><Text style={{fontSize:10,color:'#d8f5e4'}}>PENDING</Text><Text style={{fontSize:23,color:'#fff',fontWeight:'900',marginTop:3}}>{officialReports.filter((row:any)=>row.status==='pending').length}</Text></View>
              <View style={{flex:1,backgroundColor:'#ffffff1c',borderRadius:13,padding:11}}><Text style={{fontSize:10,color:'#d8f5e4'}}>REVIEWING</Text><Text style={{fontSize:23,color:'#fff',fontWeight:'900',marginTop:3}}>{officialReports.filter((row:any)=>row.status==='reviewing').length}</Text></View>
            </View>
          </View>
          {officialReportsLoading?<GuftinLoader color={C.green} style={{marginTop:22}}/>:null}
          {officialReportsError?<Text style={{fontSize:12,color:C.red,lineHeight:18}}>{officialReportsError}</Text>:null}
          {!officialReportsLoading&&!officialReportsError&&officialReports.length===0?<View style={{backgroundColor:C.white,borderRadius:18,padding:23,alignItems:'center',borderWidth:1,borderColor:C.line}}><Text style={{fontSize:34,color:C.green}}>✓</Text><Text style={{fontSize:15,fontWeight:'900',color:C.ink,marginTop:7}}>No reports yet</Text><Text style={{fontSize:11,color:C.muted,textAlign:'center',lineHeight:17,marginTop:5}}>New member reports will appear here.</Text></View>:null}
          {officialReports.map((report:any)=>{
            const reporter=officialReportProfiles[report.reporter_id],target=officialReportProfiles[report.target_user_id];
            const evidence=Array.isArray(report.evidence_snapshot)?report.evidence_snapshot:[];
            return <View key={report.id} style={{backgroundColor:C.white,borderRadius:18,padding:15,borderWidth:1,borderColor:C.line}}>
              <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8}}>
                <Text style={{fontSize:10,color:C.muted,fontWeight:'900'}}>REPORT · {String(report.id).slice(0,8).toUpperCase()}</Text>
                <View style={{paddingHorizontal:9,paddingVertical:5,borderRadius:20,backgroundColor:report.status==='resolved'?'#e6f5eb':report.status==='dismissed'?'#f5eeee':'#fff3dc'}}><Text style={{fontSize:9,fontWeight:'900',color:report.status==='resolved'?C.green:report.status==='dismissed'?C.red:'#9b6a1d'}}>{String(report.status||'pending').toUpperCase()}</Text></View>
              </View>
              <Text style={{fontSize:13,color:C.ink,fontWeight:'900',marginTop:12}}>Reported by</Text>
              <Text style={{fontSize:12,color:C.green,marginTop:3}}>{reporter?.display_name||'Guftin member'} {reporter?.username?'@'+reporter.username:''}</Text>
              <Text style={{fontSize:13,color:C.ink,fontWeight:'900',marginTop:10}}>Reported account</Text>
              <Text style={{fontSize:12,color:C.ink,marginTop:3}}>{target?.display_name||'Account unavailable'} {target?.username?'@'+target.username:''}</Text>
              <View style={{backgroundColor:'#f2f8f4',borderRadius:12,padding:11,marginTop:12}}><Text style={{fontSize:9,color:C.muted,fontWeight:'900',letterSpacing:1}}>REASON</Text><Text style={{fontSize:13,color:C.ink,fontWeight:'900',marginTop:4}}>{String(report.reason||'other').replace(/_/g,' ').replace(/\b\w/g,(letter:string)=>letter.toUpperCase())}</Text></View>
              <Text style={{fontSize:10,color:C.muted,marginTop:9}}>Received {report.created_at?new Date(report.created_at).toLocaleString():''}</Text>
              <View style={{marginTop:13}}>
                <Text style={{fontSize:12,color:C.ink,fontWeight:'900',marginBottom:7}}>Chat evidence · {evidence.length} messages</Text>
                {evidence.length?evidence.map((entry:any,index:number)=>{
                  const sender=officialReportProfiles[entry.sender_id];
                  const senderName=sender?.username?'@'+sender.username:(entry.mine?'Reporter':'Chat participant');
                  const preview=entry.body||'['+(entry.message_type||'message')+']';
                  return <View key={String(entry.id||index)} style={{backgroundColor:entry.mine?'#edf8f1':'#f5f7f6',borderRadius:12,padding:10,marginBottom:6,borderWidth:1,borderColor:'#e4eee7'}}>
                    <Text style={{fontSize:9,color:C.green,fontWeight:'900'}}>{senderName} · {entry.created_at?new Date(entry.created_at).toLocaleString():String(entry.message_type||'message')}</Text>
                    <Text selectable style={{fontSize:11,color:C.ink,lineHeight:17,marginTop:4}}>{preview}</Text>
                  </View>;
                }):<Text style={{fontSize:11,color:C.muted,lineHeight:17}}>Older report. Message reference: {report.message_id||'not available'}.</Text>}
              </View>
              <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:12}}>
                <Btn onPress={()=>void copyOfficialReport(report)} style={{backgroundColor:C.mint,paddingHorizontal:12,paddingVertical:10,borderRadius:11}}><Text style={{fontSize:10,color:C.green,fontWeight:'900'}}>Copy evidence</Text></Btn>
                <Btn onPress={()=>void shareOfficialReport(report)} style={{backgroundColor:'#edf4ff',paddingHorizontal:12,paddingVertical:10,borderRadius:11}}><Text style={{fontSize:10,color:'#3569ad',fontWeight:'900'}}>Share evidence</Text></Btn>
                {report.status==='pending'?<Btn onPress={()=>void updateOfficialReportStatus(report.id,'reviewing')} style={{backgroundColor:'#fff3dc',paddingHorizontal:12,paddingVertical:10,borderRadius:11}}><Text style={{fontSize:10,color:'#94651b',fontWeight:'900'}}>Mark reviewing</Text></Btn>:null}
                {report.status!=='resolved'?<Btn onPress={()=>void updateOfficialReportStatus(report.id,'resolved')} style={{backgroundColor:C.green,paddingHorizontal:12,paddingVertical:10,borderRadius:11}}><Text style={{fontSize:10,color:'#fff',fontWeight:'900'}}>Mark resolved</Text></Btn>:null}
                {report.status!=='dismissed'?<Btn onPress={()=>void updateOfficialReportStatus(report.id,'dismissed')} style={{backgroundColor:'#f7eceb',paddingHorizontal:12,paddingVertical:10,borderRadius:11}}><Text style={{fontSize:10,color:C.red,fontWeight:'900'}}>Dismiss</Text></Btn>:null}
              </View>
            </View>;
          })}
        </ScrollView>
      </SafeAreaView>
    </DismissibleModal>

  </SafeAreaView>;
}

export default function App(){
  return <SafeAreaProvider><GuftinApp/></SafeAreaProvider>;
}
