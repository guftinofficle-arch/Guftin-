import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, FlatList, Image, Modal, Platform, ScrollView, StatusBar, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ResizeMode, Video } from 'expo-av';
import { supabase } from '../../lib/supabase';
import { getMagicMomentCountdown } from './magicMomentCountdown.mjs';
import { parseFutureMessageSchedule } from './futureMessageSchedule.mjs';
import { HolospaceTimelineScreen } from '../holospace/HolospaceTimelineScreen';

type MomentKind='birthday'|'wedding_anniversary'|'capsule'|'future_message'|'secret_surprise'|'together'|'anniversary';
type Moment=any;
const KINDS:{id:MomentKind;title:string;subtitle:string;emoji:string}[]=[
 {id:'birthday',title:'Magic Birthday',subtitle:'Create a birthday surprise with wishes, photos and videos',emoji:'🎂'},
 {id:'wedding_anniversary',title:'Wedding Anniversary',subtitle:'Celebrate a couple with a themed anniversary surprise',emoji:'💍'},
 {id:'capsule',title:'Memory Capsule',subtitle:'Keep a private collection of memories for later',emoji:'🕰️'},
 {id:'future_message',title:'Future Message',subtitle:'Send an encrypted message to a future date',emoji:'💌'},
 {id:'secret_surprise',title:'Secret Surprise',subtitle:'Hide a surprise until its reveal time',emoji:'🎁'},
 {id:'together',title:'Together Moments',subtitle:'Build a shared memory with friends',emoji:'✨'},
 {id:'anniversary',title:'Friendship Anniversary',subtitle:'Celebrate a friendship with consent',emoji:'💜'}
];
const REACTIONS=['❤️','🎉','✨','👏','😊','💜'];
const BIRTHDAY_CARD_DESIGNS=[
 {id:'confetti',title:'Confetti',emoji:'🎉',background:'#28134e',accent:'#ffd16a',description:'Bright and cheerful'},
 {id:'classic',title:'Classic',emoji:'🎂',background:'#15194c',accent:'#9ed9ff',description:'A timeless birthday card'},
 {id:'garden',title:'Garden',emoji:'🌷',background:'#132c50',accent:'#a4f0d3',description:'Soft and peaceful'},
 {id:'elegant',title:'Elegant',emoji:'✨',background:'#2a1556',accent:'#e4b9ff',description:'A graceful celebration'}
];
const WEDDING_ANNIVERSARY_CARD_DESIGNS=[
 {id:'rings',title:'Golden Rings',emoji:'💍',background:'#302014',accent:'#ffe0a3',description:'A golden anniversary celebration'},
 {id:'rose',title:'Rose Romance',emoji:'🌹',background:'#3b1730',accent:'#ffc3d9',description:'A romantic rose theme'},
 {id:'champagne',title:'Everlasting',emoji:'🥂',background:'#29251a',accent:'#f3dfa5',description:'Elegant and timeless'},
 {id:'ivory',title:'Ivory Love',emoji:'🤍',background:'#292138',accent:'#f6e8dc',description:'Soft and graceful'}
];
const colors={bg:'#090722',panel:'#17113f',panel2:'#251b5d',gold:'#ffd16a',muted:'#aaa4dc',white:'#fff3ff',purple:'#8d43ff',line:'#42377f'};
const Button=({children,onPress,disabled,style}:any)=><TouchableOpacity disabled={disabled} activeOpacity={0.8} onPress={onPress} style={[{paddingVertical:12,paddingHorizontal:15,borderRadius:13,backgroundColor:colors.panel2,alignItems:'center',justifyContent:'center',opacity:disabled?.55:1},style]}>{children}</TouchableOpacity>;
const Label=({children}:any)=><Text style={{fontSize:11,color:colors.gold,fontWeight:'900',letterSpacing:1,marginBottom:7}}>{children}</Text>;
const Field=({value,onChangeText,placeholder,multiline=false}:any)=><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#aaa4dc" multiline={multiline} maxLength={multiline?8000:140} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,minHeight:multiline?92:46,textAlignVertical:multiline?'top':'center',marginBottom:12}}/>;

const MOMENT_ARTWORK:Record<MomentKind,{emoji:string;glow:string;accent:string;label:string}>={
 birthday:{emoji:'🎂',glow:'#ff7ad9',accent:'#ffd16a',label:'Birthday glow'},
 wedding_anniversary:{emoji:'💍',glow:'#ffe2a3',accent:'#fff0bd',label:'Wedding anniversary'},
 capsule:{emoji:'🫙',glow:'#55d9ff',accent:'#b8f0ff',label:'Memory vault'},
 future_message:{emoji:'💌',glow:'#ff9dca',accent:'#ffe0a6',label:'Time letter'},
 secret_surprise:{emoji:'🎁',glow:'#a77bff',accent:'#ffd16a',label:'Secret gift'},
 together:{emoji:'📸',glow:'#65e8ce',accent:'#ffd16a',label:'Together'},
 anniversary:{emoji:'💞',glow:'#ff79c7',accent:'#ffd16a',label:'Friendship'}
};
const MagicMomentArtwork=({kind,size=88}:any)=>{
 const art=MOMENT_ARTWORK[kind as MomentKind]||MOMENT_ARTWORK.secret_surprise;
 return <View accessible={false} style={{width:size,height:size,alignItems:'center',justifyContent:'center'}}>
  <View style={{position:'absolute',width:size*.86,height:size*.86,borderRadius:size,backgroundColor:art.glow,opacity:.16}}/>
  <View style={{position:'absolute',width:size*.72,height:size*.72,borderRadius:size,borderWidth:1.4,borderColor:art.glow,opacity:.75,transform:[{rotate:'-17deg'}]}}/>
  <View style={{position:'absolute',width:size*.58,height:size*.58,borderRadius:size*.18,backgroundColor:'#ffffff10',borderWidth:1,borderColor:'#ffffff35',transform:[{perspective:700},{rotateX:'19deg'},{rotateY:'-17deg'}],shadowColor:art.glow,shadowOpacity:.7,shadowRadius:17,elevation:12}}/>
  <Text style={{fontSize:size*.53,textShadowColor:art.glow,textShadowRadius:16,includeFontPadding:false}}>{art.emoji}</Text>
  <Text style={{position:'absolute',top:size*.04,right:size*.1,fontSize:size*.16,color:art.accent,textShadowColor:art.accent,textShadowRadius:8}}>✦</Text>
  <Text style={{position:'absolute',bottom:size*.08,left:size*.08,fontSize:size*.13,color:'#ffffff',textShadowColor:art.glow,textShadowRadius:7}}>✧</Text>
 </View>;
};

export function MagicMomentsScreen({userId,chats=[],getDeviceIdentity,onBack,onOpenChat,onOpenProfile,initialMomentId,onInitialMomentHandled,onSendInvitationMessage}:any){
 const [moments,setMoments]=useState<Moment[]>([]);
 const [loading,setLoading]=useState(true);
 const [refreshing,setRefreshing]=useState(false);
 const [selected,setSelected]=useState<Moment|null>(null);
 const [items,setItems]=useState<any[]>([]);
 const [comments,setComments]=useState<any[]>([]);
 const [comment,setComment]=useState('');
 const [busy,setBusy]=useState(false);
 const [createOpen,setCreateOpen]=useState(false);
 const [futureMessageOpen,setFutureMessageOpen]=useState(false);
 const [scheduledMessageInfo,setScheduledMessageInfo]=useState<any>(null);
 const [birthdayIntroOpen,setBirthdayIntroOpen]=useState(false);
 const [birthdayName,setBirthdayName]=useState('');
 const [birthdayAge,setBirthdayAge]=useState('');
 const [weddingAnniversaryNames,setWeddingAnniversaryNames]=useState('');
 const [weddingAnniversaryDate,setWeddingAnniversaryDate]=useState('');
 const [weddingAnniversaryYears,setWeddingAnniversaryYears]=useState('');
 const [selectedChatIds,setSelectedChatIds]=useState<string[]>([]);
 const [birthdayDate,setBirthdayDate]=useState('');
 const [birthdayRevealDate,setBirthdayRevealDate]=useState('');
 const [birthdayRevealTime,setBirthdayRevealTime]=useState('09:00');
 const [dateModal,setDateModal]=useState(false);
 const [dateTarget,setDateTarget]=useState<'birthday'|'wedding'|'reveal'>('birthday');
 const [dateMonth,setDateMonth]=useState(new Date());
 const [dateSelected,setDateSelected]=useState(new Date());
 const [timeModal,setTimeModal]=useState(false);
 const [timeHour,setTimeHour]=useState(9);
 const [timeMinute,setTimeMinute]=useState(0);
 const [birthdayPreviewOpen,setBirthdayPreviewOpen]=useState(false);
 const [birthdayInviteUsername,setBirthdayInviteUsername]=useState('');
 const [birthdayInvitees,setBirthdayInvitees]=useState<any[]>([]);
 const [birthdayInviteBusy,setBirthdayInviteBusy]=useState(false);
 const [birthdayPhotoAsset,setBirthdayPhotoAsset]=useState<any>(null);
 const [birthdayCardDesign,setBirthdayCardDesign]=useState('confetti');
 const [capsuleIntroOpen,setCapsuleIntroOpen]=useState(false);
 const [capsuleInviteUsername,setCapsuleInviteUsername]=useState('');
 const [capsuleInvitees,setCapsuleInvitees]=useState<any[]>([]);
 const [capsuleInviteBusy,setCapsuleInviteBusy]=useState(false);
 const [kind,setKind]=useState<MomentKind>('birthday');
 const [title,setTitle]=useState('');
 const [description,setDescription]=useState('');
 const [revealAt,setRevealAt]=useState('');
 const [recipient,setRecipient]=useState('');
 const [username,setUsername]=useState('');
 const [contribution,setContribution]=useState('');
 const [futureText,setFutureText]=useState('');
 const [futureChat,setFutureChat]=useState('');
 const [futureDate,setFutureDate]=useState('');
 const [futureTime,setFutureTime]=useState('');
 const [mediaBusy,setMediaBusy]=useState(false);
 const [members,setMembers]=useState<any[]>([]);
 const [myMembership,setMyMembership]=useState<any>(null);
 const [notifications,setNotifications]=useState<any[]>([]);
 const [holospaceTimelineOpen,setHolospaceTimelineOpen]=useState(false);
 const [homeSection,setHomeSection]=useState<'magic'|'creations'|'templates'>('magic');
 const [countdownNow,setCountdownNow]=useState(Date.now());
 const revealScale=useRef(new Animated.Value(1)).current;
 const ambientMotion=useRef(new Animated.Value(0)).current;
 useEffect(()=>{
  const ambientLoop=Animated.loop(Animated.sequence([
   Animated.timing(ambientMotion,{toValue:1,duration:3200,useNativeDriver:true}),
   Animated.timing(ambientMotion,{toValue:0,duration:3200,useNativeDriver:true})
  ]));
  ambientLoop.start();
  return()=>ambientLoop.stop();
 },[ambientMotion]);
 const heroFloat=ambientMotion.interpolate({inputRange:[0,1],outputRange:[4,-7]});
 const heroTilt=ambientMotion.interpolate({inputRange:[0,1],outputRange:['-4deg','4deg']});
 const heroGlow=ambientMotion.interpolate({inputRange:[0,1],outputRange:[.28,.62]});

 const kindInfo=useMemo(()=>KINDS.find(k=>k.id===kind)!,[kind]);
 const activeCardDesigns=kind==='wedding_anniversary'?WEDDING_ANNIVERSARY_CARD_DESIGNS:BIRTHDAY_CARD_DESIGNS;
 const activeCardDesign=activeCardDesigns.find((x:any)=>x.id===birthdayCardDesign)||activeCardDesigns[0];
 const revealCountdown=selected?.reveal_at&&selected.status==='scheduled'
  ?getMagicMomentCountdown(selected.reveal_at,countdownNow):null;

 const writeMomentNotification=async(payload:any)=>{
  const {error}=await supabase.from('magic_moment_notifications').insert(payload);
  if(error)throw error;
  if(payload.moment_id&&payload.recipient_id&&payload.notification_type==='invite'){
   const {error:pushError}=await supabase.functions.invoke('guftin-push',{body:{kind:'magic_moment',moment_id:payload.moment_id,notification_type:'invite',recipient_id:payload.recipient_id}});
   if(pushError)console.warn('Magic Moments push notification:',pushError.message);
  }
 };
 const load=useCallback(async()=>{
  if(!userId)return;
  const {data:memberRows,error:memberError}=await supabase.from('magic_moment_members').select('moment_id,role,accepted_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(250);
  if(memberError)throw memberError;
  const ids=(memberRows||[]).map((x:any)=>x.moment_id);
  if(!ids.length){setMoments([]);return;}
  const {data,error}=await supabase.from('magic_moments').select('id,creator_id,kind,title,description,conversation_id,recipient_id,reveal_at,scheduled_at,timezone,status,cover_object_path,settings,created_at,revealed_at,scheduled_message_id,magic_moment_members(user_id,role,accepted_at)').in('id',ids).order('created_at',{ascending:false}).limit(100);
  if(error)throw error;
  setMoments(data||[]);
  const {data:notes,error:noteError}=await supabase.from('magic_moment_notifications').select('id,moment_id,notification_type,title,body,created_at,read_at').eq('recipient_id',userId).is('read_at',null).order('created_at',{ascending:false}).limit(20);
  if(!noteError)setNotifications(notes||[]);
 },[userId]);

 useEffect(()=>{let live=true;setLoading(true);load().catch((e:any)=>Alert.alert('Magic Moments',e.message||'Could not load moments.')).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[load]);
 const initialMomentHandled=useRef<string|null>(null);
 useEffect(()=>{if(!initialMomentId||loading||initialMomentHandled.current===initialMomentId)return;const invitedMoment=moments.find((item:any)=>item.id===initialMomentId);if(invitedMoment){initialMomentHandled.current=initialMomentId;void openMoment(invitedMoment);onInitialMomentHandled?.();}},[initialMomentId,loading,moments]);
 useEffect(()=>{
  if(!selected?.reveal_at||selected.status!=='scheduled')return;
  const timer=setInterval(()=>setCountdownNow(Date.now()),1000);
  return()=>clearInterval(timer);
 },[selected?.id,selected?.reveal_at,selected?.status]);

 useEffect(()=>{
  if(!selected?.scheduled_message_id||['sent','failed','cancelled'].includes(scheduledMessageInfo?.delivery_status))return;
  const timer=setInterval(async()=>{
   const {data,error}=await supabase.from('kc_scheduled_messages').select('id,scheduled_at,delivery_status,sent_message_id,last_error').eq('id',selected.scheduled_message_id).maybeSingle();
   if(!error&&data)setScheduledMessageInfo(data);
  },15000);
  return()=>clearInterval(timer);
 },[selected?.scheduled_message_id,scheduledMessageInfo?.delivery_status]);

 useEffect(()=>{
  if(selected?.status==='revealed'){
   revealScale.setValue(0.82);
   Animated.spring(revealScale,{toValue:1,useNativeDriver:true,friction:4}).start();
  }
 },[selected?.id,selected?.status,revealScale]);

 useEffect(()=>{
  if(!userId)return;
  const channel=supabase.channel('magic-moments-'+userId)
   .on('postgres_changes',{event:'*',schema:'public',table:'magic_moments'},(payload:any)=>{
    void load();
    const changed=payload.new as Moment;
    if(selected&&changed?.id===selected.id&&changed.status==='revealed'){
     void openMoment({...selected,...changed});
    }
   })
   .on('postgres_changes',{event:'*',schema:'public',table:'magic_moment_items'},()=>{if(selected)void openMoment(selected);})
   .on('postgres_changes',{event:'*',schema:'public',table:'magic_moment_notifications',filter:'recipient_id=eq.'+userId},()=>void load())
   .subscribe();
  return()=>{void supabase.removeChannel(channel);};
 },[userId,load,selected]);

 const openMoment=async(moment:Moment)=>{
  setSelected(moment);setScheduledMessageInfo(null);setBusy(true);
  try{
   const [itemResult,commentResult,memberResult]=await Promise.all([
    supabase.from('magic_moment_items').select('*').eq('moment_id',moment.id).order('created_at',{ascending:true}).limit(150),
    supabase.from('magic_moment_comments').select('*').eq('moment_id',moment.id).order('created_at',{ascending:true}).limit(100),
    supabase.from('magic_moment_members').select('user_id,role,accepted_at').eq('moment_id',moment.id).limit(100)
   ]);
   if(itemResult.error)throw itemResult.error;
   if(commentResult.error)throw commentResult.error;
   if(memberResult.error)throw memberResult.error;
   let scheduleResult:any={data:null,error:null};
   if(moment.scheduled_message_id){
    scheduleResult=await supabase.from('kc_scheduled_messages').select('id,scheduled_at,delivery_status,sent_message_id,last_error').eq('id',moment.scheduled_message_id).maybeSingle();
    if(scheduleResult.error)throw scheduleResult.error;
   }
   const signed=await Promise.all((itemResult.data||[]).map(async(item:any)=>{
    if(!item.object_path)return item;
    const {data}=await supabase.storage.from('magic-moments').createSignedUrl(item.object_path,3600);
    return {...item,signed_url:data?.signedUrl||null};
   }));
   let selectedCoverUrl:string|null=null;
   if(moment.cover_object_path){
    const {data:coverData}=await supabase.storage.from('magic-moments').createSignedUrl(moment.cover_object_path,3600);
    selectedCoverUrl=coverData?.signedUrl||null;
   }
   setSelected({...moment,cover_signed_url:selectedCoverUrl});
   setItems(signed);setComments(commentResult.data||[]);setMembers(memberResult.data||[]);setMyMembership((memberResult.data||[]).find((m:any)=>m.user_id===userId)||null);setScheduledMessageInfo(scheduleResult.data||null);
  }catch(e:any){Alert.alert('Could not open memory',e.message||'Please try again.');}
  finally{setBusy(false);}
 };

 const openBirthdayCalendar=(target:'birthday'|'wedding'|'reveal')=>{
  const raw=target==='birthday'?birthdayDate:target==='wedding'?weddingAnniversaryDate:birthdayRevealDate;
  const parsed=raw&&/^\d{4}-\d{2}-\d{2}$/.test(raw)?new Date(raw+'T12:00:00'):new Date();
  const chosen=Number.isNaN(parsed.getTime())?new Date():parsed;
  setDateTarget(target);setDateSelected(chosen);setDateMonth(new Date(chosen.getFullYear(),chosen.getMonth(),1));setDateModal(true);
 };
 const saveBirthdayCalendarDate=()=>{
  const y=dateSelected.getFullYear(),m=String(dateSelected.getMonth()+1).padStart(2,'0'),d=String(dateSelected.getDate()).padStart(2,'0');
  if(dateTarget==='birthday')setBirthdayDate(y+'-'+m+'-'+d);else if(dateTarget==='wedding')setWeddingAnniversaryDate(y+'-'+m+'-'+d);else setBirthdayRevealDate(y+'-'+m+'-'+d);
  setDateModal(false);
 };
 const openBirthdayClock=()=>{
  const p=birthdayRevealTime.split(':').map(Number);
  setTimeHour(Number.isFinite(p[0])?p[0]:9);setTimeMinute(Number.isFinite(p[1])?p[1]:0);setTimeModal(true);
 };

 const chooseBirthdayPhoto=async()=>{
  const permission=await ImagePicker.requestMediaLibraryPermissionsAsync();
  if(!permission.granted){Alert.alert('Permission needed','Allow photo access to choose the birthday photo.');return;}
  const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[4,5],quality:0.88});
  if(!result.canceled&&result.assets?.[0])setBirthdayPhotoAsset(result.assets[0]);
 };

 const addBirthdayInvitee=async()=>{
  const normalized=birthdayInviteUsername.trim().toLowerCase().replace(/^@/,'');
  if(!normalized||birthdayInviteBusy)return;
  setBirthdayInviteBusy(true);
  try{
   const {data:profile,error}=await supabase.from('kc_profiles').select('id,username,display_name,avatar_url').eq('username',normalized).maybeSingle();
   if(error)throw error;
   if(!profile)throw new Error('No Guftin account was found for that username.');
   if(profile.id===userId)throw new Error('You are already the creator of this surprise.');
   if(birthdayInvitees.some((item:any)=>item.id===profile.id))throw new Error('This friend has already been added.');
   setBirthdayInvitees(current=>[...current,profile]);
   setBirthdayInviteUsername('');
  }catch(error:any){Alert.alert('Could not add friend',error?.message||'Please try again.');}
  finally{setBirthdayInviteBusy(false);}
 };

 const addCapsuleInvitee=async()=>{
  const normalized=capsuleInviteUsername.trim().toLowerCase().replace(/^@/,'');
  if(!normalized||capsuleInviteBusy)return;
  setCapsuleInviteBusy(true);
  try{
   const {data:profile,error}=await supabase.from('kc_profiles').select('id,username,display_name,avatar_url').eq('username',normalized).maybeSingle();
   if(error)throw error;
   if(!profile)throw new Error('No Guftin account was found for that username.');
   if(profile.id===userId)throw new Error('You are already the capsule owner.');
   if(capsuleInvitees.some((item:any)=>item.id===profile.id))throw new Error('This friend has already been added.');
   setCapsuleInvitees(current=>[...current,profile]);setCapsuleInviteUsername('');
  }catch(error:any){Alert.alert('Could not add friend',error?.message||'Please try again.');}
  finally{setCapsuleInviteBusy(false);}
 };

 const createMoment=async(mode:'send'|'draft'='send')=>{
  if(kind==='birthday'&&!birthdayName.trim())return Alert.alert('Birthday name required','Enter the name of the person this surprise is for.');
  if(kind==='birthday'&&!birthdayPhotoAsset?.uri)return Alert.alert('Birthday photo required','Choose a photo for the birthday card.');
  if(kind==='birthday'&&!birthdayDate.trim())return Alert.alert('Birthday date required','Enter the birthday date.');
  if(kind==='birthday'&&!/^\d{4}-\d{2}-\d{2}$/.test(birthdayDate.trim()))return Alert.alert('Date format','Enter the date as YYYY-MM-DD.');
  if(kind==='birthday'&&birthdayAge.trim()&&(!/^\d+$/.test(birthdayAge.trim())||Number(birthdayAge)<1||Number(birthdayAge)>120))return Alert.alert('Age is not valid','Enter an age between 1 and 120.');
  if(kind==='wedding_anniversary'&&!weddingAnniversaryNames.trim())return Alert.alert('Couple names required','Enter the names of the couple celebrating their anniversary.');
  if(kind==='wedding_anniversary'&&!weddingAnniversaryDate.trim())return Alert.alert('Wedding date required','Enter the original wedding date.');
  if(kind==='wedding_anniversary'&&(!/^\d+$/.test(weddingAnniversaryYears.trim())||Number(weddingAnniversaryYears)<1||Number(weddingAnniversaryYears)>100))return Alert.alert('Anniversary count required','Enter the number of years being celebrated (1–100).');
  const momentTitle=kind==='birthday'?(title.trim()||('Happy Birthday, '+birthdayName.trim()+'!')):kind==='wedding_anniversary'?(title.trim()||('Happy '+weddingAnniversaryYears.trim()+'th Wedding Anniversary · '+weddingAnniversaryNames.trim())):title.trim();
  if(!momentTitle)return Alert.alert('Add a title','Enter a name for this moment.');
  if(['birthday','wedding_anniversary'].includes(kind)&&mode==='send'&&!birthdayRevealDate.trim())return Alert.alert('Reveal schedule required','Choose a future reveal date and time before sending this surprise.');
  if(['birthday','wedding_anniversary'].includes(kind)&&mode==='send'&&!selectedChatIds.length)return Alert.alert('Choose chats','Select at least one existing chat to receive this surprise card.');
  setBusy(true);
  try{
   let date:Date|null=null;
   if(kind==='birthday'||kind==='wedding_anniversary'){
    const eventDate=kind==='birthday'?birthdayDate.trim():weddingAnniversaryDate.trim();
    const eventCheck=new Date(eventDate+'T12:00:00+05:00');
    if(Number.isNaN(eventCheck.getTime())||eventCheck.toISOString().slice(0,10)!==eventDate)throw new Error(kind==='birthday'?'Enter a real birthday date in YYYY-MM-DD format.':'Enter a real wedding date in YYYY-MM-DD format.');
    if(birthdayRevealDate.trim()){
     if(!/^\d{4}-\d{2}-\d{2}$/.test(birthdayRevealDate.trim())||!/^([01]\d|2[0-3]):[0-5]\d$/.test(birthdayRevealTime.trim()))throw new Error('Enter a valid reveal date and time.');
     date=new Date(birthdayRevealDate.trim()+'T'+birthdayRevealTime.trim()+':00+05:00');
     if(Number.isNaN(date.getTime())||date.getTime()<=Date.now())throw new Error('Reveal time must be in the future. Choose a later date and time.');
    }
   }else{
    date=revealAt.trim()?new Date(revealAt.trim()):null;
    if(revealAt.trim()&&(!date||Number.isNaN(date.getTime())))throw new Error('Enter reveal date/time in ISO format, e.g. 2027-01-01T09:00:00+05:00.');
   }
   if(date&&date.getTime()<=Date.now())throw new Error('Reveal time must be in the future.');
   let recipientId:string|null=null;
   if(!['birthday','wedding_anniversary'].includes(kind)&&recipient.trim()){
    const {data:recipientProfile,error:recipientError}=await supabase.from('kc_profiles').select('id').eq('username',recipient.trim().toLowerCase().replace(/^@/, '')).maybeSingle();
    if(recipientError)throw recipientError;
    if(!recipientProfile)throw new Error('No Guftin account was found for that recipient username.');
    recipientId=recipientProfile.id;
   }
   const {data,error}=await supabase.from('magic_moments').insert({
    creator_id:userId,kind,title:momentTitle,description:description.trim(),recipient_id:recipientId,
    reveal_at:date?.toISOString()||null,timezone:'Asia/Karachi',
    status:mode==='draft'?'draft':date&&['secret_surprise','birthday','wedding_anniversary','capsule','anniversary'].includes(kind)?'scheduled':'draft',
    settings:{reveal_requires_owner:true,created_from:'guftin_mobile',
     ...(kind==='birthday'?{birthday_person_name:birthdayName.trim(),birthday_age:birthdayAge.trim()?Number(birthdayAge):null,birthday_date:birthdayDate.trim(),birthday_card_design:birthdayCardDesign,pending_invitee_ids:[]}:{}),
     ...(kind==='wedding_anniversary'?{couple_names:weddingAnniversaryNames.trim(),wedding_date:weddingAnniversaryDate.trim(),anniversary_years:Number(weddingAnniversaryYears),anniversary_card_design:birthdayCardDesign}:{}),
     ...(kind==='birthday'||kind==='wedding_anniversary'?{invited_chat_ids:mode==='draft'?[]:selectedChatIds}:{})
    }
   }).select().single();
   if(error)throw error;
   if(['birthday','wedding_anniversary'].includes(kind)&&birthdayPhotoAsset?.uri){
    const response=await fetch(birthdayPhotoAsset.uri);const blob=await response.blob();
    if(blob.size>10*1024*1024)throw new Error('Celebration photos must be 10 MB or smaller.');
    const mime=birthdayPhotoAsset.mimeType||'image/jpeg';const extension=mime==='image/png'?'png':mime==='image/webp'?'webp':'jpg';
    const coverPath=userId+'/'+data.id+'/celebration-cover-'+Date.now()+'.'+extension;
    const {error:uploadError}=await supabase.storage.from('magic-moments').upload(coverPath,blob,{contentType:mime,upsert:false});
    if(uploadError)throw uploadError;
    const {error:coverSaveError}=await supabase.from('magic_moments').update({cover_object_path:coverPath}).eq('id',data.id).eq('creator_id',userId);
    if(coverSaveError){await supabase.storage.from('magic-moments').remove([coverPath]);throw coverSaveError;}
    data.cover_object_path=coverPath;
   }
   let invitationDeliveryFailures=0;
   if(mode==='send'&&['birthday','wedding_anniversary'].includes(kind)){
    const selectedChats=chats.filter((chat:any)=>selectedChatIds.includes(chat.id)&&['direct','group'].includes(chat.kind)&&!chat.isOfficialDirect&&!chat.isSelfChat&&!String(chat.id).startsWith('pending:'));
    if(selectedChats.length!==selectedChatIds.length)throw new Error('One of the selected chats is no longer available. Please select your chats again.');
    const invitedUserIds=new Set<string>();
    for(const chat of selectedChats){
     const {data:chatMembers,error:chatMembersError}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',chat.id);
     if(chatMembersError)throw chatMembersError;
     const memberIds=[...new Set((chatMembers||[]).map((row:any)=>row.user_id).filter(Boolean))] as string[];
     if(!memberIds.includes(userId))throw new Error('You are no longer a member of '+chat.name+'.');
     memberIds.filter((id:string)=>id!==userId).forEach((id:string)=>invitedUserIds.add(id));
    }
    if(!invitedUserIds.size)throw new Error('The selected chats do not contain any other members.');
    for(const inviteeId of invitedUserIds){
     const {error:memberError}=await supabase.from('magic_moment_members').insert({moment_id:data.id,user_id:inviteeId,role:'contributor',invited_by:userId});
     if(memberError&&memberError.code!=='23505')throw memberError;
     await writeMomentNotification({recipient_id:inviteeId,moment_id:data.id,notification_type:'invite',title:kind==='birthday'?'A Birthday Surprise invitation':'A Wedding Anniversary invitation',body:kind==='birthday'?'You have been invited to a birthday surprise room.':'You have been invited to a wedding anniversary surprise room.',safe_payload:{moment_id:data.id}});
    }
    let invitationCoverUrl:string|null=null;
    if(data.cover_object_path){const {data:signedCover}=await supabase.storage.from('magic-moments').createSignedUrl(data.cover_object_path,60*60*24*30);invitationCoverUrl=signedCover?.signedUrl||null;}
    const joinUrl='https://guftin-official.pages.dev/magic/'+data.id;
    const cardBody='GUFTIN_MAGIC_MOMENT_CARD_V1:'+JSON.stringify({momentId:data.id,kind,title:momentTitle,personName:kind==='birthday'?birthdayName.trim():weddingAnniversaryNames.trim(),age:kind==='birthday'&&birthdayAge.trim()?Number(birthdayAge):null,anniversaryYears:kind==='wedding_anniversary'?Number(weddingAnniversaryYears):null,eventDate:kind==='birthday'?birthdayDate.trim():weddingAnniversaryDate.trim(),revealAt:date?.toISOString()||null,cardDesign:birthdayCardDesign,description:description.trim(),coverUrl:invitationCoverUrl,joinUrl});
    for(const chat of selectedChats){try{if(typeof onSendInvitationMessage!=='function')throw new Error('Secure chat sending is not available in this build.');await onSendInvitationMessage(chat.id,cardBody);}catch(sendError:any){invitationDeliveryFailures++;console.warn('Magic Moment card send failed for chat',chat.id,sendError?.message||sendError);}}
   }else if(mode==='send'){
    const inviteTargets=kind==='capsule'?capsuleInvitees:(recipientId?[{id:recipientId}]:[]);
    for(const invitee of inviteTargets){
     const {error:memberError}=await supabase.from('magic_moment_members').insert({moment_id:data.id,user_id:invitee.id,role:kind==='birthday'||kind==='capsule'?'contributor':'recipient',invited_by:userId});
     if(memberError&&memberError.code!=='23505')throw memberError;
     await writeMomentNotification({recipient_id:invitee.id,moment_id:data.id,notification_type:'invite',title:kind==='capsule'?'A Memory Capsule invitation':'A Magic Moment invitation',body:kind==='capsule'?'You have been invited to add photos, videos and written memories to a shared capsule.':'You have been invited to share a memory in Guftin.',safe_payload:{moment_id:data.id}});
    }
   }
   setCreateOpen(false);setBirthdayIntroOpen(false);setBirthdayPreviewOpen(false);setTitle('');setDescription('');setRevealAt('');setRecipient('');setBirthdayName('');setBirthdayAge('');setWeddingAnniversaryNames('');setWeddingAnniversaryDate('');setWeddingAnniversaryYears('');setSelectedChatIds([]);setBirthdayDate('');setBirthdayRevealDate('');setBirthdayRevealTime('09:00');setBirthdayPhotoAsset(null);setBirthdayCardDesign('confetti');setBirthdayInvitees([]);setBirthdayInviteUsername('');setCapsuleInvitees([]);setCapsuleInviteUsername('');setCapsuleIntroOpen(false);
   await load();await openMoment(data);
   if(kind==='birthday'&&mode==='draft')Alert.alert('Draft saved','Your Birthday Surprise is saved privately. No friends have been notified.');
   else if(kind==='wedding_anniversary'&&mode==='draft')Alert.alert('Draft saved','Your Wedding Anniversary is saved privately. No friends have been notified.');
   else if(['birthday','wedding_anniversary'].includes(kind)&&mode==='send')Alert.alert('Surprise created',invitationDeliveryFailures?'Your room is ready, but '+invitationDeliveryFailures+' selected chat(s) could not receive the card.':'Your card was sent to the selected chats with a Join Surprise link.');
  }catch(e:any){Alert.alert('Moment not created',e.message||'Please try again.');}
  finally{setBusy(false);}
 };

const inviteMember=async()=>{
  if(!selected||!username.trim())return;
  setBusy(true);
  try{
   const {data:profile,error}=await supabase.from('kc_profiles').select('id,username,display_name').eq('username',username.trim().toLowerCase().replace(/^@/, '')).maybeSingle();
   if(error)throw error;
   if(!profile)throw new Error('No Guftin account was found for that username.');
   if(profile.id===userId)throw new Error('You are already the owner of this moment.');
   const {error:insertError}=await supabase.from('magic_moment_members').insert({moment_id:selected.id,user_id:profile.id,role:selected.kind==='birthday'||selected.kind==='together'||selected.kind==='capsule'?'contributor':'recipient',invited_by:userId});
   if(insertError&&insertError.code!=='23505')throw insertError;
   await writeMomentNotification({recipient_id:profile.id,moment_id:selected.id,notification_type:'invite',title:'A Magic Moment invitation',body:'You have been invited to contribute to a Guftin memory.',safe_payload:{moment_id:selected.id}});
   setUsername('');await openMoment(selected);Alert.alert('Invitation sent','The member has been invited to this moment.');
  }catch(e:any){Alert.alert('Invitation failed',e.message||'Please try again.');}
  finally{setBusy(false);}
 };

 const addText=async()=>{
  if(!selected||!contribution.trim())return;
  setBusy(true);
  try{
   const {error}=await supabase.from('magic_moment_items').insert({moment_id:selected.id,author_id:userId,item_type:'text',body:contribution.trim(),metadata:{source:'mobile'}});
   if(error)throw error;
   setContribution('');await openMoment(selected);
  }catch(e:any){Alert.alert('Could not add memory',e.message||'Please try again.');}
  finally{setBusy(false);}
 };

 const addMedia=async()=>{
  if(!selected)return;
  try{
   const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images','videos'],allowsEditing:false,quality:0.88});
   if(result.canceled||!result.assets?.[0])return;
   const asset=result.assets[0];setMediaBusy(true);
   const response=await fetch(asset.uri);const blob=await response.blob();
   if(blob.size>50*1024*1024)throw new Error('Media must be 50 MB or smaller.');
   const ext=(asset.fileName?.split('.').pop()||(asset.type==='video'?'mp4':'jpg')).replace(/[^a-z0-9]/gi,'').toLowerCase();
   const path=userId+'/'+selected.id+'/'+Date.now()+'.'+ext;
   const mime=asset.mimeType||(asset.type==='video'?'video/mp4':'image/jpeg');
   const {error:uploadError}=await supabase.storage.from('magic-moments').upload(path,blob,{contentType:mime,upsert:false});
   if(uploadError)throw uploadError;
   const {error}=await supabase.from('magic_moment_items').insert({moment_id:selected.id,author_id:userId,item_type:asset.type==='video'?'video':'image',body:'',object_path:path,mime_type:mime,byte_size:blob.size,metadata:{file_name:asset.fileName||null,width:asset.width||null,height:asset.height||null}});
   if(error){await supabase.storage.from('magic-moments').remove([path]);throw error;}
   await openMoment(selected);
  }catch(e:any){Alert.alert('Media upload failed',e.message||'Please try again.');}
  finally{setMediaBusy(false);}
 };

 const postComment=async()=>{
  if(!selected||!comment.trim())return;
  try{
   const {error}=await supabase.from('magic_moment_comments').insert({moment_id:selected.id,author_id:userId,body:comment.trim()});
   if(error)throw error;setComment('');await openMoment(selected);
  }catch(e:any){Alert.alert('Comment failed',e.message||'Please try again.');}
 };
 const react=async(item:any,emoji:string)=>{
  if(!selected)return;
  try{
   const {data:existing,error:findError}=await supabase.from('magic_moment_reactions').select('id').eq('moment_id',selected.id).eq('user_id',userId).eq('reaction',emoji).eq(item?'item_id':'moment_id',item?.id||selected.id).maybeSingle();
   if(findError)throw findError;
   if(existing){const {error}=await supabase.from('magic_moment_reactions').delete().eq('id',existing.id);if(error)throw error;}
   else{const {error}=await supabase.from('magic_moment_reactions').insert({moment_id:selected.id,item_id:item?.id||null,user_id:userId,reaction:emoji});if(error)throw error;}
   await openMoment(selected);
  }catch(e:any){Alert.alert('Reaction failed',e.message||'Please try again.');}
 };

 const scheduleFuture=async()=>{
  const targetChat=chats.find((chat:any)=>chat.id===futureChat&&(chat.kind==='direct'||chat.kind==='group'));
  if(!futureText.trim())return Alert.alert('Message required','Write the message you want Guftin to send later.');
  if(!targetChat)return Alert.alert('Choose a recipient','Select a direct chat or group for this message.');
  if(selected?.kind==='future_message'&&selected.scheduled_message_id)return Alert.alert('Already scheduled','This Future Message already has a delivery in the queue.');
  setBusy(true);
  try{
   const scheduledAt=parseFutureMessageSchedule(futureDate,futureTime,new Date());
   const identity=await getDeviceIdentity();
   if(!identity)throw new Error('Your encrypted device identity is not ready. Please reopen Guftin and try again.');
   const {data:membersData,error:membersError}=await supabase.from('kc_conversation_members').select('user_id').eq('conversation_id',targetChat.id);
   if(membersError)throw membersError;
   const memberIds=[...new Set((membersData||[]).map((row:any)=>row.user_id).filter(Boolean))] as string[];
   if(!memberIds.includes(userId))throw new Error('You are no longer a member of this chat.');
   const recipientId=memberIds.find(id=>id!==userId);
   if(!recipientId)throw new Error('This chat does not have another member to receive the message.');
   const {data:devices,error:devicesError}=await supabase.from('kc_e2ee_devices').select('id,user_id,public_key').in('user_id',memberIds).is('revoked_at',null);
   if(devicesError)throw devicesError;
   const activeDevices=devices||[];
   const missingDeviceUsers=memberIds.filter(id=>!activeDevices.some((device:any)=>device.user_id===id));
   if(missingDeviceUsers.length)throw new Error('Every member in this chat needs an active encrypted Guftin device before a future message can be scheduled.');
   const {encryptMessageForDevices}=require('../../lib/e2ee');
   const envelope=encryptMessageForDevices(futureText.trim(),activeDevices,identity);
   const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
   let momentRecord:any=null;
   if(selected?.kind==='future_message'&&!selected.scheduled_message_id){
    const {data:updatedMoment,error:updateError}=await supabase.from('magic_moments').update({
     conversation_id:targetChat.id,
     recipient_id:recipientId,
     description:'An end-to-end encrypted message scheduled for '+scheduledAt.toLocaleString()+'.',
     timezone
    }).eq('id',selected.id).eq('creator_id',userId).select().single();
    if(updateError)throw updateError;
    momentRecord=updatedMoment;
   }else{
    const {data:newMoment,error:createError}=await supabase.from('magic_moments').insert({
     creator_id:userId,
     kind:'future_message',
     title:'Future Message · '+targetChat.name,
     description:'An end-to-end encrypted message scheduled for '+scheduledAt.toLocaleString()+'.',
     conversation_id:targetChat.id,
     recipient_id:recipientId,
     timezone,
     status:'draft',
     settings:{reveal_requires_owner:true,created_from:'guftin_mobile',delivery:'scheduled_encrypted_chat_message'}
    }).select().single();
    if(createError)throw createError;
    momentRecord=newMoment;
   }
   const {data:scheduledMessageId,error:scheduleError}=await supabase.rpc('kc_schedule_magic_moment_message',{
    p_moment_id:momentRecord.id,
    p_conversation_id:targetChat.id,
    p_body_envelope:envelope,
    p_scheduled_at:scheduledAt.toISOString()
   });
   if(scheduleError)throw scheduleError;
   const scheduledMoment={...momentRecord,conversation_id:targetChat.id,recipient_id:recipientId,scheduled_message_id:scheduledMessageId,scheduled_at:scheduledAt.toISOString(),status:'scheduled'};
   setFutureText('');setFutureDate('');setFutureTime('');setFutureChat('');setFutureMessageOpen(false);
   await load().catch(()=>{});
   await openMoment(scheduledMoment);
   Alert.alert('Future message scheduled','Your end-to-end encrypted message is queued for '+scheduledAt.toLocaleString()+'. It will appear in the selected chat when the scheduled delivery job runs.');
  }catch(e:any){Alert.alert('Could not schedule message',e.message||'Please check the message, recipient and delivery time.');}
  finally{setBusy(false);}
 };

 const markRead=async(id:string)=>{
  try{await supabase.from('magic_moment_notifications').update({read_at:new Date().toISOString()}).eq('id',id).eq('recipient_id',userId);}catch{}
  void load();
 };

 const revealMoment=async()=>{
  if(!selected||selected.creator_id!==userId||!selected.reveal_at||busy)return;
  const countdown=getMagicMomentCountdown(selected.reveal_at,Date.now());
  if(!countdown?.isReady){
   Alert.alert('Not ready to reveal','This Magic Moment can only be revealed after its countdown reaches zero.');
   return;
  }
  setBusy(true);
  try{
   const now=new Date().toISOString();
   const {data,error}=await supabase.from('magic_moments')
    .update({status:'revealed',revealed_at:now})
    .eq('id',selected.id)
    .eq('creator_id',userId)
    .eq('status','scheduled')
    .lte('reveal_at',now)
    .select('id,status,revealed_at').maybeSingle();
   if(error)throw error;
   if(!data)throw new Error('The reveal time has not arrived or this account is not the moment creator.');
   setSelected({...selected,...data});
   revealScale.setValue(0.72);
   Animated.spring(revealScale,{toValue:1,useNativeDriver:true,friction:4}).start();
   await load();
  }catch(e:any){Alert.alert('Could not reveal this moment',e.message||'Please try again.');}
  finally{setBusy(false);}
 };

 const acceptInvitation=async()=>{
  if(!selected||!myMembership||myMembership.accepted_at)return;
  setBusy(true);
  try{
   const {error}=await supabase.from('magic_moment_members').update({accepted_at:new Date().toISOString()}).eq('moment_id',selected.id).eq('user_id',userId);
   if(error)throw error;
   setMyMembership({...myMembership,accepted_at:new Date().toISOString()});
   await writeMomentNotification({recipient_id:selected.creator_id,moment_id:selected.id,notification_type:'contribution',title:'Magic Moment invitation accepted',body:'A member accepted your invitation.',safe_payload:{moment_id:selected.id}});
  }catch(e:any){Alert.alert('Could not accept invitation',e.message||'Please try again.');}
  finally{setBusy(false);}
 };
 const closeMoment=()=>{setSelected(null);setItems([]);setComments([]);setMembers([]);setMyMembership(null);setScheduledMessageInfo(null);setBirthdayIntroOpen(false);};
 const statusColor=(s:string)=>s==='revealed'?'#8d43ff':s==='scheduled'?'#ffd16a':s==='cancelled'?'#c74768':colors.muted;
 const isHomeScreen=!selected&&!futureMessageOpen&&!birthdayIntroOpen&&!birthdayPreviewOpen&&!capsuleIntroOpen&&!createOpen;

 if(holospaceTimelineOpen)return <HolospaceTimelineScreen userId={userId} onClose={()=>setHolospaceTimelineOpen(false)}/>;

 return <View style={{flex:1,backgroundColor:colors.bg}}>
  <View pointerEvents="none" style={{position:'absolute',right:-78,top:155,width:220,height:220,borderRadius:120,backgroundColor:'#6937c6',opacity:.12}}/>
  <View pointerEvents="none" style={{position:'absolute',left:-88,bottom:140,width:220,height:220,borderRadius:120,backgroundColor:'#a43bb1',opacity:.08}}/>
  <StatusBar barStyle="light-content" backgroundColor={colors.bg}/>
  <View style={{paddingHorizontal:16,paddingTop:5,paddingBottom:7,minHeight:54,flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderColor:colors.line,backgroundColor:colors.panel}}>
   {isHomeScreen?<View style={{width:39,height:39,borderRadius:14,backgroundColor:'#2d205f',alignItems:'center',justifyContent:'center',marginRight:10}}><Text style={{color:colors.gold,fontSize:22,fontWeight:'900'}}>✦</Text></View>:<TouchableOpacity accessibilityRole="button" accessibilityLabel={selected?'Back to Magic Moments':futureMessageOpen?'Back to occasions':birthdayPreviewOpen?'Back to Birthday Editor':birthdayIntroOpen||capsuleIntroOpen?'Back to occasions':'Back to chats'} onPress={selected?closeMoment:futureMessageOpen?()=>setFutureMessageOpen(false):birthdayPreviewOpen?()=>{setBirthdayPreviewOpen(false);setCreateOpen(true);}:birthdayIntroOpen?()=>setBirthdayIntroOpen(false):capsuleIntroOpen?()=>setCapsuleIntroOpen(false):onBack} style={{width:39,height:39,borderRadius:14,backgroundColor:colors.panel2,alignItems:'center',justifyContent:'center',marginRight:10}}><Text style={{color:colors.gold,fontSize:25,fontWeight:'700'}}>‹</Text></TouchableOpacity>}
   <View style={{flex:1,minWidth:0}}><Text numberOfLines={1} style={{color:colors.white,fontSize:18,fontWeight:'900'}}>{futureMessageOpen?'Future Message':birthdayPreviewOpen?'Preview & Invite':birthdayIntroOpen?'Birthday Surprise':capsuleIntroOpen?'Memory Capsule':'Magic Moments'}</Text><Text numberOfLines={1} style={{color:colors.muted,fontSize:10,marginTop:1}}>{isHomeScreen?'Create, keep and share your favourite memories':futureMessageOpen?'Write now. Let your message arrive at the right time.':birthdayPreviewOpen?'Review the card and invite friends':birthdayIntroOpen?'Make their birthday unforgettable':'Create a shared album of memories'}</Text></View>
  </View>
  {selected?<ScrollView contentContainerStyle={{padding:16,paddingBottom:40}}>
   <View style={{backgroundColor:colors.panel,borderRadius:20,padding:18,borderWidth:1,borderColor:colors.line}}>
    <Text style={{fontSize:12,color:colors.gold,fontWeight:'900'}}>{KINDS.find(k=>k.id===selected.kind)?.emoji} {KINDS.find(k=>k.id===selected.kind)?.title?.toUpperCase()}</Text>
    <Animated.View style={{alignItems:'center',marginTop:5,marginBottom:3,transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt}]}}><MagicMomentArtwork kind={selected.kind} size={148}/></Animated.View>
    {selected.kind==='birthday'&&selected.cover_signed_url?<Image source={{uri:selected.cover_signed_url}} style={{width:'100%',height:220,borderRadius:15,marginTop:12}} resizeMode="cover"/>:null}
    {selected.kind==='birthday'&&selected.settings?.birthday_card_design?<Text style={{fontSize:10,color:colors.muted,marginTop:7}}>Card design · {BIRTHDAY_CARD_DESIGNS.find(x=>x.id===selected.settings.birthday_card_design)?.title||'Classic'}</Text>:null}
    <Text style={{fontSize:24,color:colors.white,fontWeight:'900',marginTop:7}}>{selected.title}</Text>
    {selected.kind==='birthday'&&selected.settings?.birthday_person_name?<Text style={{fontSize:12,color:colors.gold,fontWeight:'800',marginTop:4}}>A birthday surprise for {selected.settings.birthday_person_name}</Text>:null}
    {!!selected.description&&<Text style={{color:colors.muted,lineHeight:20,marginTop:8}}>{selected.description}</Text>}
    <Text style={{color:statusColor(selected.status),fontSize:11,fontWeight:'900',marginTop:12}}>{String(selected.status||'draft').toUpperCase()}</Text>
    {selected.kind!=='future_message'&&selected.reveal_at&&selected.status==='scheduled'?<View style={{marginTop:13,backgroundColor:'#17113f',borderWidth:1,borderColor:colors.line,borderRadius:16,padding:14}}>
     <Label>MAGIC REVEAL COUNTDOWN</Label>
     {revealCountdown?<Text style={{color:colors.gold,fontSize:22,fontWeight:'900',textAlign:'center',marginVertical:8}}>{revealCountdown.isReady?'00d : 00h : 00m : 00s':String(revealCountdown.days).padStart(2,'0')+'d : '+String(revealCountdown.hours).padStart(2,'0')+'h : '+String(revealCountdown.minutes).padStart(2,'0')+'m : '+String(revealCountdown.seconds).padStart(2,'0')+'s'}</Text>:<Text style={{color:colors.muted,fontSize:12}}>Reveal date is unavailable.</Text>}
     {revealCountdown?.isReady&&selected.creator_id===userId?<Button disabled={busy} onPress={()=>void revealMoment()} style={{backgroundColor:colors.purple,marginTop:5}}><Text style={{color:'#fff',fontWeight:'900'}}>✨ Reveal Magic Moment</Text></Button>:<Text style={{color:colors.muted,fontSize:11,textAlign:'center'}}>The moment will unlock when the countdown reaches zero.</Text>}
    </View>:null}
    {selected.status==='revealed'?<Animated.View style={{transform:[{scale:revealScale}],backgroundColor:'#17113f',borderRadius:14,padding:12,marginTop:12,borderWidth:1,borderColor:colors.gold}}><Text style={{color:colors.gold,fontSize:15,fontWeight:'900',textAlign:'center'}}>✨ A beautiful memory revealed ✨</Text><Text style={{color:colors.muted,fontSize:10,textAlign:'center',marginTop:4}}>{selected.revealed_at?new Date(selected.revealed_at).toLocaleString():''}</Text></Animated.View>:null}
    <Text style={{color:colors.muted,fontSize:11,marginTop:6}}>{members.length} members · {items.length} memories</Text>
    {myMembership&&!myMembership.accepted_at&&myMembership.role!=='owner'?<Button disabled={busy} onPress={()=>void acceptInvitation()} style={{backgroundColor:colors.purple,marginTop:12}}><Text style={{color:'#fff',fontWeight:'900'}}>Accept invitation</Text></Button>:null}
   </View>
   {selected.kind==='future_message'?<View style={{marginTop:15,backgroundColor:colors.panel,borderRadius:18,padding:15,borderWidth:1,borderColor:colors.line}}>
     {selected.scheduled_message_id?<>
      <Label>FUTURE MESSAGE DELIVERY</Label>
      <Text style={{fontSize:19,fontWeight:'900',color:colors.white,marginBottom:7}}>{scheduledMessageInfo?.delivery_status==='sent'?'✓ Message delivered':scheduledMessageInfo?.delivery_status==='failed'?'Delivery needs attention':scheduledMessageInfo?.delivery_status==='processing'?'Sending message…':'Message scheduled'}</Text>
      <Text style={{fontSize:12,color:colors.muted,lineHeight:18}}>Chat: {chats.find((chat:any)=>chat.id===selected.conversation_id)?.name||'Selected Guftin chat'}</Text>
      <Text style={{fontSize:12,color:colors.muted,marginTop:5}}>Delivery time: {new Date(scheduledMessageInfo?.scheduled_at||selected.scheduled_at).toLocaleString()}</Text>
      {scheduledMessageInfo?.delivery_status==='failed'?<Text style={{fontSize:11,color:'#b34d55',marginTop:8}}>{scheduledMessageInfo.last_error||'The encrypted message could not be delivered. Create a new schedule after checking the chat devices.'}</Text>:null}
      <Text style={{fontSize:10,color:colors.muted,lineHeight:15,marginTop:10}}>Your message stays end-to-end encrypted while it waits for delivery.</Text>
     </>:<>
      <Label>WRITE YOUR MESSAGE</Label><Field value={futureText} onChangeText={setFutureText} placeholder="Write the message you want to send later…" multiline/>
      <Label>SELECT RECIPIENT / CHAT</Label>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginBottom:12}}>{chats.filter((chat:any)=>chat.kind==='direct'||chat.kind==='group').map((chat:any)=><Button key={chat.id} onPress={()=>setFutureChat(chat.id)} style={{backgroundColor:futureChat===chat.id?colors.purple:colors.panel2,borderWidth:1,borderColor:futureChat===chat.id?colors.purple:colors.line}}><Text style={{color:futureChat===chat.id?'#fff':colors.white,fontSize:11,fontWeight:'800'}}>{chat.kind==='group'?'👥 ':''}{chat.name}</Text></Button>)}</View>
      <Label>DELIVERY DATE</Label><TextInput value={futureDate} onChangeText={setFutureDate} placeholder="YYYY-MM-DD" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" autoCapitalize="none" maxLength={10} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
      <Label>DELIVERY TIME</Label><TextInput value={futureTime} onChangeText={setFutureTime} placeholder="HH:MM (24-hour)" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" autoCapitalize="none" maxLength={5} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
      <Text style={{fontSize:10,color:colors.muted,lineHeight:15,marginBottom:12}}>The date and time use your phone's local time zone. Messages are encrypted for the active devices in the selected chat.</Text>
      <Button disabled={busy||!futureText.trim()||!futureChat||!futureDate.trim()||!futureTime.trim()} onPress={()=>void scheduleFuture()} style={{backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>{busy?'Scheduling…':'Schedule Message'}</Text></Button>
     </>}
    </View>:null}{selected.kind!=='future_message'?<>
<View style={{marginTop:15,backgroundColor:colors.panel,borderRadius:18,padding:15}}>
    <Label>INVITE A GUFTIN MEMBER</Label><View style={{flexDirection:'row',gap:8}}><View style={{flex:1}}><Field value={username} onChangeText={setUsername} placeholder="@username"/></View><Button disabled={busy||!username.trim()} onPress={()=>void inviteMember()} style={{backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>Invite</Text></Button></View>
   </View>
    </>:null}
   {selected.kind!=='future_message'?<>
<View style={{marginTop:15,backgroundColor:colors.panel,borderRadius:18,padding:15}}>
    <Label>ADD A MEMORY</Label><Field value={contribution} onChangeText={setContribution} placeholder="Write a wish, memory or note…" multiline/>
    <View style={{flexDirection:'row',gap:8}}><Button disabled={busy||!contribution.trim()} onPress={()=>void addText()} style={{flex:1,backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>Add text</Text></Button><Button disabled={mediaBusy} onPress={()=>void addMedia()} style={{flex:1}}><Text style={{color:colors.white,fontWeight:'900'}}>{mediaBusy?'Uploading…':'＋ Photo / Video'}</Text></Button></View>
   </View>
   
    </>:null}{selected.kind!=='future_message'?<>
<Text style={{color:colors.white,fontSize:16,fontWeight:'900',marginTop:20,marginBottom:10}}>Shared memories</Text>
   {busy&&!items.length?<ActivityIndicator color={colors.gold}/>:items.map(item=><View key={item.id} style={{backgroundColor:colors.panel,borderRadius:16,padding:13,marginBottom:10,borderWidth:1,borderColor:colors.line}}>
    {item.item_type==='text'?<Text style={{color:colors.white,lineHeight:21}}>{item.body}</Text>:item.item_type==='video'&&item.signed_url?<Video source={{uri:item.signed_url}} style={{width:'100%',height:220,borderRadius:12,backgroundColor:'#17113f'}} useNativeControls resizeMode={ResizeMode.CONTAIN} isLooping={false}/>:item.signed_url?<Image source={{uri:item.signed_url}} style={{width:'100%',height:220,borderRadius:12,backgroundColor:'#17113f'}} resizeMode="cover"/>:<Text style={{color:colors.muted}}>{item.item_type} media</Text>}
    <Text style={{color:colors.muted,fontSize:10,marginTop:8}}>{new Date(item.created_at).toLocaleString()}</Text>
    <View style={{flexDirection:'row',gap:8,marginTop:8}}>{REACTIONS.map(emoji=><TouchableOpacity key={emoji} onPress={()=>void react(item,emoji)}><Text style={{fontSize:18}}>{emoji}</Text></TouchableOpacity>)}</View>
   </View>)}
   <Text style={{color:colors.white,fontSize:16,fontWeight:'900',marginTop:12,marginBottom:10}}>Comments</Text>
   {comments.map(row=><View key={row.id} style={{backgroundColor:colors.panel,borderRadius:12,padding:12,marginBottom:7}}><Text style={{color:colors.white}}>{row.body}</Text><Text style={{color:colors.muted,fontSize:10,marginTop:5}}>{new Date(row.created_at).toLocaleString()}</Text></View>)}
   <Field value={comment} onChangeText={setComment} placeholder="Write a comment…"/>
   <Button disabled={!comment.trim()} onPress={()=>void postComment()} style={{backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>Post comment</Text></Button>
  
    </>:null}</ScrollView>:futureMessageOpen?<ScrollView contentContainerStyle={{padding:16,paddingBottom:38}}>
    <View style={{backgroundColor:'#17113f',borderRadius:22,padding:19,borderWidth:1,borderColor:colors.line,alignItems:'center'}}>
     <Animated.View style={{transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt}]}}><MagicMomentArtwork kind="future_message" size={116}/></Animated.View>
     <Text style={{fontSize:23,fontWeight:'900',color:colors.white,marginTop:12}}>Future Message</Text>
     <Text style={{fontSize:12,color:colors.muted,textAlign:'center',lineHeight:19,marginTop:6}}>Write a message today and choose when it should arrive in a Guftin chat.</Text>
    </View>
    <View style={{backgroundColor:colors.panel,borderRadius:19,padding:16,marginTop:14,borderWidth:1,borderColor:colors.line}}>
     <Label>WRITE YOUR MESSAGE</Label>
     <Field value={futureText} onChangeText={setFutureText} placeholder="Write a message for someone in the future…" multiline/>
     <Label>SELECT RECIPIENT / CHAT</Label>
     <Text style={{fontSize:10,color:colors.muted,lineHeight:15,marginTop:-3,marginBottom:10}}>Choose a direct chat or group. Everyone in the selected group will receive the message.</Text>
     <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginBottom:13}}>
      {chats.filter((chat:any)=>chat.kind==='direct'||chat.kind==='group').map((chat:any)=><Button key={chat.id} onPress={()=>setFutureChat(chat.id)} style={{backgroundColor:futureChat===chat.id?colors.purple:colors.panel2,borderWidth:1,borderColor:futureChat===chat.id?colors.purple:colors.line}}>
       <Text style={{color:futureChat===chat.id?'#fff':colors.white,fontSize:11,fontWeight:'800'}}>{chat.kind==='group'?'👥 ':''}{chat.name}</Text>
      </Button>)}
     </View>
     {!chats.some((chat:any)=>chat.kind==='direct'||chat.kind==='group')?<Text style={{fontSize:11,color:colors.muted,marginBottom:12}}>No chats are available yet. Start a direct chat or create a group first.</Text>:null}
     <Label>DELIVERY DATE</Label>
     <TextInput value={futureDate} onChangeText={setFutureDate} placeholder="YYYY-MM-DD" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" autoCapitalize="none" maxLength={10} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
     <Label>DELIVERY TIME</Label>
     <TextInput value={futureTime} onChangeText={setFutureTime} placeholder="HH:MM (24-hour)" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" autoCapitalize="none" maxLength={5} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
     <View style={{backgroundColor:colors.panel2,borderRadius:12,padding:11,marginBottom:13}}>
      <Text style={{fontSize:10,color:colors.muted,lineHeight:15}}>Your phone's local time zone will be used. Your message is end-to-end encrypted before it is scheduled.</Text>
     </View>
     <Button disabled={busy||!futureText.trim()||!futureChat||!futureDate.trim()||!futureTime.trim()} onPress={()=>void scheduleFuture()} style={{backgroundColor:'#8d43ff',paddingVertical:16,borderRadius:15}}>
      <Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>{busy?'Scheduling…':'Schedule Message'}</Text>
     </Button>
     <Text style={{fontSize:10,color:colors.muted,textAlign:'center',lineHeight:15,marginTop:10}}>The message will be delivered into the selected chat at the scheduled time.</Text>
    </View>
   </ScrollView>:birthdayIntroOpen?<ScrollView contentContainerStyle={{padding:18,paddingBottom:34}}>
    <View style={{backgroundColor:'#17113f',borderRadius:24,padding:20,borderWidth:1,borderColor:colors.line,alignItems:'center'}}>
      <Animated.View style={{transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt}]}}><MagicMomentArtwork kind="birthday" size={142}/></Animated.View>
      <Text style={{fontSize:27,fontWeight:'900',color:colors.white,textAlign:'center',marginTop:10}}>Make a birthday unforgettable</Text>
      <Text style={{fontSize:12,color:colors.muted,lineHeight:19,textAlign:'center',marginTop:8}}>Create a personal card, add their name, age and photo, then invite friends from your existing Guftin chats.</Text>
      <View style={{backgroundColor:'#1b1447',borderRadius:16,padding:13,marginTop:16,width:'100%'}}>
        <Text style={{color:colors.gold,fontWeight:'900',fontSize:11,textAlign:'center'}}>YOUR MAGIC BIRTHDAY EXPERIENCE</Text>
        <Text style={{color:colors.white,fontSize:22,fontWeight:'900',textAlign:'center',marginTop:8}}>🎂 Birthday Card · 🎁 Shared Room</Text>
        <Text style={{color:colors.muted,fontSize:10,lineHeight:16,textAlign:'center',marginTop:6}}>Personal details · 3D-style card · Chat invitations · Countdown · Shared memories</Text>
      </View>
      <Button onPress={()=>{setKind('birthday');setBirthdayName('');setBirthdayAge('');setBirthdayDate('');setBirthdayRevealDate('');setBirthdayRevealTime('09:00');setBirthdayPhotoAsset(null);setBirthdayCardDesign('confetti');setTitle('');setDescription('');setSelectedChatIds([]);setCreateOpen(true);setBirthdayIntroOpen(false);}} style={{backgroundColor:'#8d43ff',paddingVertical:16,borderRadius:15,marginTop:17,width:'100%'}}>
        <Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>🎂  Create Birthday Surprise</Text>
      </Button>
    </View>
   </ScrollView>:birthdayPreviewOpen?<ScrollView contentContainerStyle={{padding:16,paddingBottom:36}}>
   <View style={{backgroundColor:'#17113f',borderRadius:25,padding:20,borderWidth:1,borderColor:colors.line,overflow:'hidden'}}>
    <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
     <Text style={{fontSize:10,color:colors.gold,fontWeight:'900',letterSpacing:1.3}}>A LITTLE MAGIC FOR THEIR BIG DAY</Text>
     <Text style={{fontSize:25}}>✨</Text>
    </View>
    <View style={{alignItems:'center',paddingTop:13,paddingBottom:10}}>
     <Animated.View style={{transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt}]}}><MagicMomentArtwork kind="birthday" size={148}/></Animated.View>
     <Text style={{fontSize:27,fontWeight:'900',color:colors.white,textAlign:'center',marginTop:8}}>Make a birthday unforgettable</Text>
     <Text style={{fontSize:13,color:colors.muted,lineHeight:20,textAlign:'center',marginTop:9}}>Create a personal surprise filled with warm wishes, favourite photos and little memories from the people who matter.</Text>
    </View>
    <View style={{backgroundColor:'#1b1447',borderRadius:21,padding:16,borderWidth:1,borderColor:'#42377f',marginTop:8}}>
     <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
      <Text style={{fontSize:10,fontWeight:'900',color:colors.gold,letterSpacing:1}}>{kind==='wedding_anniversary'?'YOUR WEDDING ANNIVERSARY SURPRISE CARD':'YOUR BIRTHDAY SURPRISE CARD'}</Text>
      <Text style={{fontSize:18}}>{kind==='wedding_anniversary'?'💍':'🎈'}</Text>
     </View>
     {birthdayPhotoAsset?.uri?<Image source={{uri:birthdayPhotoAsset.uri}} style={{width:'100%',height:190,borderRadius:13,marginTop:12}} resizeMode="cover"/>:null}
     <Text style={{fontSize:25,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:12}}>{kind==='wedding_anniversary'?'Happy '+(weddingAnniversaryYears.trim()||'')+'th Wedding Anniversary!':'Happy Birthday!'}</Text>
     <Text style={{fontSize:19,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:5}}>{kind==='wedding_anniversary'?weddingAnniversaryNames.trim():birthdayName.trim()}</Text>
     {kind==='birthday'&&birthdayAge.trim()?<Text style={{fontSize:13,color:activeCardDesign.accent,textAlign:'center',marginTop:5}}>Turning {birthdayAge.trim()}</Text>:null}
     {kind==='wedding_anniversary'?<Text style={{fontSize:13,color:activeCardDesign.accent,textAlign:'center',marginTop:5}}>{weddingAnniversaryYears.trim()} Years of Love</Text>:null}
     <Text style={{fontSize:12,color:activeCardDesign.accent,textAlign:'center',marginTop:10}}>{description.trim()||'A surprise made with love by your friends'}</Text>
     <View style={{flexDirection:'row',gap:7,marginTop:16,alignItems:'center',justifyContent:'center'}}>
      <View style={{width:'29%',height:88,borderRadius:13,backgroundColor:'#2b205e',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:28}}>{kind==='wedding_anniversary'?'🌹':'🎁'}</Text></View>
      <View style={{width:'29%',height:104,borderRadius:13,backgroundColor:'#37205e',alignItems:'center',justifyContent:'center',borderWidth:2,borderColor:activeCardDesign.accent}}><Text style={{fontSize:36}}>{kind==='wedding_anniversary'?'💍':'🎂'}</Text></View>
      <View style={{width:'29%',height:88,borderRadius:13,backgroundColor:'#21154e',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:28}}>{kind==='wedding_anniversary'?'✨':'🎉'}</Text></View>
     </View>
     <Text style={{fontSize:10,color:activeCardDesign.accent,textAlign:'center',marginTop:12}}>{kind==='wedding_anniversary'?(weddingAnniversaryDate?'Wedding date · '+weddingAnniversaryDate:'Wedding date not selected'):(birthdayDate?'Birthday date · '+birthdayDate:'Birthday date not selected')}</Text>
     <Text style={{fontSize:10,color:colors.muted,textAlign:'center',marginTop:6}}>Wishes • Photos • Videos • Shared memories</Text>
    </View>
   </View>
   <View style={{backgroundColor:colors.panel,borderRadius:19,padding:16,marginTop:14,borderWidth:1,borderColor:colors.line}}>
    <Text style={{fontSize:15,fontWeight:'900',color:colors.white,marginBottom:12}}>Make it special with Guftin</Text>
    {[
     ['💌','Personal birthday message','Add a title and a heartfelt note for the birthday person.'],
     ['📸','Collect photos and videos','Invite friends to contribute their favourite memories.'],
     ['⏳','Choose the reveal time','Set the birthday date and watch the countdown together.']
    ].map(([emoji,heading,detail])=><View key={heading} style={{flexDirection:'row',alignItems:'flex-start',gap:11,marginBottom:13}}>
     <View style={{width:39,height:39,borderRadius:13,backgroundColor:colors.panel2,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:20}}>{emoji}</Text></View>
     <View style={{flex:1}}><Text style={{fontSize:12,fontWeight:'900',color:colors.white}}>{heading}</Text><Text style={{fontSize:11,color:colors.muted,lineHeight:16,marginTop:3}}>{detail}</Text></View>
    </View>)}
   </View>
   <Button onPress={()=>{setKind('birthday');setBirthdayName('');setBirthdayDate('');setBirthdayRevealDate('');setBirthdayRevealTime('09:00');setBirthdayPhotoAsset(null);setBirthdayCardDesign('confetti');setTitle('');setDescription('');setRevealAt('');setRecipient('');setCreateOpen(true);}} style={{backgroundColor:'#8d43ff',paddingVertical:17,borderRadius:16,marginTop:15}}>
    <Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>🎂  Create Birthday Surprise</Text>
   </Button>
   <Text style={{color:colors.muted,fontSize:10,textAlign:'center',marginTop:9}}>You can invite contributors and add more birthday memories after creating it.</Text>
  </ScrollView>:capsuleIntroOpen?<ScrollView contentContainerStyle={{padding:16,paddingBottom:35}}>
   <View style={{backgroundColor:'#17113f',borderRadius:22,padding:19,alignItems:'center',borderWidth:1,borderColor:colors.line}}>
    <Animated.View style={{transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt}]}}><MagicMomentArtwork kind="capsule" size={132}/></Animated.View>
    <Text style={{fontSize:23,fontWeight:'900',color:colors.white,marginTop:14}}>Memory Capsule</Text>
    <Text style={{fontSize:12,color:colors.muted,textAlign:'center',lineHeight:19,marginTop:7}}>Create a shared album where your favourite moments stay together. Invite friends to add photos, videos and written memories.</Text>
   </View>
   <View style={{backgroundColor:colors.panel,borderRadius:18,padding:16,marginTop:14,borderWidth:1,borderColor:colors.line}}>
    {[['📸','Photos','Collect favourite pictures in one album'],['🎬','Videos','Keep memorable clips together'],['✍️','Written memories','Add stories, notes and messages'],['👥','Invite friends','Let invited friends contribute to the capsule']].map(([emoji,title,detail])=><View key={title} style={{flexDirection:'row',alignItems:'center',gap:12,marginBottom:14}}>
     <View style={{width:42,height:42,borderRadius:14,backgroundColor:colors.panel2,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:21}}>{emoji}</Text></View>
     <View style={{flex:1}}><Text style={{fontSize:13,color:colors.white,fontWeight:'900'}}>{title}</Text><Text style={{fontSize:11,color:colors.muted,marginTop:3}}>{detail}</Text></View>
    </View>)}
   </View>
   <Button onPress={()=>{setKind('capsule');setTitle('');setDescription('');setRevealAt('');setRecipient('');setCapsuleInvitees([]);setCapsuleInviteUsername('');setCreateOpen(true);}} style={{backgroundColor:'#8d43ff',paddingVertical:17,borderRadius:16,marginTop:15}}>
    <Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>＋  Create Capsule</Text>
   </Button>
   <Text style={{color:colors.muted,fontSize:10,textAlign:'center',marginTop:9}}>After creating the capsule, add your first memory or invite friends to contribute.</Text>
  </ScrollView>:birthdayPreviewOpen?<ScrollView contentContainerStyle={{padding:16,paddingBottom:38}}>
    <View style={{backgroundColor:colors.panel,borderRadius:20,padding:14,borderWidth:1,borderColor:colors.line,marginBottom:14}}>
     <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:10}}><Text style={{fontSize:10,color:colors.gold,fontWeight:'900',letterSpacing:1.1}}>{kind==='wedding_anniversary'?'YOUR WEDDING ANNIVERSARY CARD':'YOUR BIRTHDAY SURPRISE CARD'}</Text><Text style={{fontSize:19}}>{kind==='wedding_anniversary'?'💍':'🎈'}</Text></View>
     <View style={{backgroundColor:activeCardDesign.background,borderRadius:17,padding:14,borderWidth:1,borderColor:colors.line}}>
      <Text style={{fontSize:11,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',letterSpacing:1}}>{kind==='wedding_anniversary'?'💍 A LOVE THAT GROWS':'🎉 A DAY TO CELEBRATE 🎉'}</Text>
      {birthdayPhotoAsset?.uri?<Image source={{uri:birthdayPhotoAsset.uri}} style={{width:'100%',height:235,borderRadius:13,marginTop:12}} resizeMode="cover"/>:<View style={{height:155,borderRadius:13,backgroundColor:'#ffffff18',alignItems:'center',justifyContent:'center',marginTop:12}}><Text style={{fontSize:45}}>{kind==='wedding_anniversary'?'💍':'🎂'}</Text></View>}
      <Text style={{fontSize:25,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:15}}>{kind==='wedding_anniversary'?'Happy Wedding Anniversary':'Happy Birthday'}</Text>
      <Text style={{fontSize:21,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:2}}>{kind==='wedding_anniversary'?weddingAnniversaryNames.trim():birthdayName.trim()}!</Text>
      {kind==='birthday'&&birthdayAge.trim()?<Text style={{fontSize:14,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:6}}>Turning {birthdayAge}</Text>:kind==='wedding_anniversary'?<Text style={{fontSize:14,fontWeight:'900',color:activeCardDesign.accent,textAlign:'center',marginTop:6}}>{weddingAnniversaryYears} Years of Love</Text>:null}
      <Text style={{fontSize:12,color:activeCardDesign.accent,textAlign:'center',lineHeight:19,marginTop:12}}>{description.trim()||'Wishing you a beautiful day full of happiness and wonderful memories.'}</Text>
      <View style={{backgroundColor:'#ffffff18',borderRadius:12,padding:10,marginTop:14}}><Text style={{fontSize:10,color:activeCardDesign.accent,fontWeight:'900',textAlign:'center'}}>{kind==='wedding_anniversary'?'WEDDING DATE':'BIRTHDAY DATE'}</Text><Text style={{fontSize:14,color:activeCardDesign.accent,fontWeight:'900',textAlign:'center',marginTop:4}}>{(kind==='wedding_anniversary'?weddingAnniversaryDate:birthdayDate)?new Date((kind==='wedding_anniversary'?weddingAnniversaryDate:birthdayDate)+'T12:00:00+05:00').toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'}):'Date not selected'}</Text></View>
      <Text style={{fontSize:9,color:activeCardDesign.accent,textAlign:'center',marginTop:12}}>Made with love on Guftin</Text>
     </View>
     <Text style={{fontSize:10,color:colors.muted,marginTop:9,textAlign:'center'}}>Card style: {activeCardDesign.title}</Text>
    </View>
    <View style={{backgroundColor:colors.panel,borderRadius:18,padding:15,borderWidth:1,borderColor:colors.line}}>
     <Text style={{fontSize:15,fontWeight:'900',color:colors.white}}>Invite friends to contribute</Text>
     <Text style={{fontSize:11,color:colors.muted,lineHeight:17,marginTop:4}}>Select existing Guftin chats instead of typing usernames. The actual card is sent as a secure chat message.</Text>
     <Text style={{fontSize:11,color:colors.gold,fontWeight:'900',marginTop:12,marginBottom:6}}>SELECTED CHATS · {selectedChatIds.length}</Text>
     {chats.filter((chat:any)=>['direct','group'].includes(chat.kind)&&!chat.isOfficialDirect&&!chat.isSelfChat&&!String(chat.id).startsWith('pending:')).map((chat:any)=><TouchableOpacity key={chat.id} onPress={()=>setSelectedChatIds(current=>current.includes(chat.id)?current.filter(id=>id!==chat.id):[...current,chat.id])} style={{flexDirection:'row',alignItems:'center',paddingVertical:10,borderBottomWidth:1,borderColor:colors.line}}>
      <View style={{width:38,height:38,borderRadius:13,backgroundColor:colors.panel2,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:18}}>{chat.kind==='group'?'👥':'💬'}</Text></View>
      <View style={{flex:1,marginLeft:10}}><Text numberOfLines={1} style={{fontSize:12,color:colors.white,fontWeight:'900'}}>{chat.name}</Text><Text style={{fontSize:10,color:colors.muted,marginTop:2}}>{chat.kind==='group'?'Group chat':'Direct chat'}</Text></View>
      <View style={{width:24,height:24,borderRadius:8,borderWidth:1.5,borderColor:selectedChatIds.includes(chat.id)?colors.gold:colors.muted,backgroundColor:selectedChatIds.includes(chat.id)?colors.gold:'transparent',alignItems:'center',justifyContent:'center'}}><Text style={{color:colors.bg,fontWeight:'900'}}>{selectedChatIds.includes(chat.id)?'✓':''}</Text></View>
     </TouchableOpacity>)}
     {!chats.some((chat:any)=>['direct','group'].includes(chat.kind)&&!chat.isOfficialDirect&&!chat.isSelfChat&&!String(chat.id).startsWith('pending:'))?<Text style={{fontSize:11,color:colors.muted,textAlign:'center',paddingVertical:16}}>No existing direct or group chats are available yet.</Text>:null}
    </View>
    <View style={{backgroundColor:colors.panel,borderRadius:18,padding:15,borderWidth:1,borderColor:colors.line,marginTop:13}}>
     <Text style={{fontSize:15,fontWeight:'900',color:colors.white}}>⏰ Surprise reveal schedule</Text>
     <Text style={{fontSize:11,color:colors.muted,lineHeight:17,marginTop:4}}>Choose the exact date and Pakistan time when everyone should reveal the surprise.</Text>
     <Label>REVEAL DATE</Label><TouchableOpacity onPress={()=>openBirthdayCalendar('reveal')} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,marginBottom:8}}><Text style={{color:colors.white,fontWeight:'800'}}>📅 {birthdayRevealDate||'Open calendar'}</Text></TouchableOpacity>
     <TextInput value={birthdayRevealDate} onChangeText={setBirthdayRevealDate} placeholder="Or type YYYY-MM-DD" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" maxLength={10} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
     <Label>REVEAL TIME (24-HOUR, PAKISTAN TIME)</Label><TouchableOpacity onPress={openBirthdayClock} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,marginBottom:8}}><Text style={{color:colors.white,fontWeight:'800'}}>🕒 {birthdayRevealTime} · Open clock</Text></TouchableOpacity>
     <TextInput value={birthdayRevealTime} onChangeText={setBirthdayRevealTime} placeholder="Or type HH:MM" placeholderTextColor="#aaa4dc" keyboardType="numbers-and-punctuation" maxLength={5} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:5}}/>
    </View>
    <View style={{backgroundColor:colors.panel2,borderRadius:15,padding:13,marginTop:13}}><Text style={{fontSize:12,color:colors.white,fontWeight:'900'}}>💌 How this works</Text><Text style={{fontSize:11,color:colors.muted,lineHeight:17,marginTop:4}}>Every selected chat gets a themed card with Join Surprise. Everyone invited enters the same room and can add wishes, photos and memories.</Text></View>
    <Button disabled={busy} onPress={()=>void createMoment('send')} style={{backgroundColor:'#8d43ff',paddingVertical:16,borderRadius:15,marginTop:15}}><Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>{busy?'Sending…':'🎉  Send Surprise'}</Text></Button>
    <Button disabled={busy} onPress={()=>void createMoment('draft')} style={{backgroundColor:colors.panel,borderWidth:1,borderColor:colors.line,paddingVertical:15,borderRadius:15,marginTop:9}}><Text style={{color:colors.gold,fontSize:14,fontWeight:'900'}}>{busy?'Saving…':'Save as Draft'}</Text></Button>
    <Text style={{fontSize:10,color:colors.muted,textAlign:'center',marginTop:9}}>Save as Draft keeps this card private and does not notify friends.</Text>
   </ScrollView>:<ScrollView style={{flex:1}} contentContainerStyle={{paddingHorizontal:14,paddingTop:12,paddingBottom:22}}>
   <View style={{backgroundColor:'#100a36',borderRadius:25,borderWidth:1,borderColor:'#7a45d5',padding:15,overflow:'hidden',marginBottom:12,elevation:10,shadowColor:'#a765ff',shadowOpacity:.28,shadowRadius:18,shadowOffset:{width:0,height:6}}}>
    <View style={{position:'absolute',right:-30,top:-50,width:190,height:190,borderRadius:100,backgroundColor:'#9c48ff',opacity:.2}}/>
    <View style={{position:'absolute',right:35,bottom:-90,width:180,height:180,borderRadius:100,backgroundColor:'#ff45d2',opacity:.13}}/>
    <View style={{flexDirection:'row',alignItems:'center',minHeight:150}}>
     <View style={{flex:1,paddingRight:0}}>
      <Text style={{fontSize:10,fontWeight:'900',letterSpacing:2,color:'#ffd16a',marginBottom:6}}>✦ YOUR WORLD OF MEMORIES</Text>
      <Text style={{fontSize:31,lineHeight:34,fontWeight:'900',color:'#ffffff'}}>Magic</Text>
      <Text style={{fontSize:31,lineHeight:34,fontWeight:'900',color:'#ffd16a'}}>Moments</Text>
      <Text style={{fontSize:11,lineHeight:17,color:'#e0d6ff',marginTop:7,maxWidth:180}}>Turn your memories into magic ✨</Text>
     </View>
     <Animated.View style={{transform:[{perspective:850},{translateY:heroFloat},{rotateY:heroTilt},{rotateZ:'-4deg'}]}}>
      <View style={{width:140,height:135,alignItems:'center',justifyContent:'center'}}>
       <View style={{position:'absolute',width:116,height:116,borderRadius:70,borderWidth:2,borderColor:'#d18bff',transform:[{rotate:'-24deg'}]}}/>
       <View style={{position:'absolute',width:94,height:94,borderRadius:60,borderWidth:2,borderColor:'#ffd16a',transform:[{rotate:'25deg'}]}}/>
       <Text style={{fontSize:76,textShadowColor:'#a94fff',textShadowRadius:20}}>📸</Text>
       <Text style={{position:'absolute',top:2,right:12,fontSize:23,color:'#ffd16a'}}>✦</Text>
       <Text style={{position:'absolute',bottom:1,left:5,fontSize:20}}>💫</Text>
      </View>
     </Animated.View>
    </View>
   </View>
   <View style={{flexDirection:'row',gap:7,marginBottom:14}}>
    {([{id:'magic',label:'✦  Magic Moments'},{id:'creations',label:'▶  My Creations'},{id:'templates',label:'▦  Templates'}] as const).map(tab=><TouchableOpacity key={tab.id} onPress={()=>setHomeSection(tab.id)} activeOpacity={.85} style={{flex:1,minHeight:42,paddingHorizontal:5,paddingVertical:9,borderRadius:24,alignItems:'center',justifyContent:'center',backgroundColor:homeSection===tab.id?'#8b2cff':'#21134e',borderWidth:1,borderColor:homeSection===tab.id?'#e5baff':'#4d368c',elevation:homeSection===tab.id?5:0,shadowColor:'#d34cff',shadowOpacity:homeSection===tab.id ? .35 : 0,shadowRadius:9}}>
     <Text numberOfLines={1} style={{fontSize:9,color:'#fff',fontWeight:'900'}}>{tab.label}</Text>
    </TouchableOpacity>)}
   </View>
   {homeSection==='magic'?<>
    <View style={{backgroundColor:'#1a0d45',borderRadius:23,borderWidth:1.5,borderColor:'#ffd16a',padding:15,marginBottom:15,overflow:'hidden',elevation:9,shadowColor:'#ffbd55',shadowOpacity:.24,shadowRadius:14}}>
     <View style={{position:'absolute',right:-22,top:-20,width:150,height:150,borderRadius:90,backgroundColor:'#9e36ff',opacity:.23}}/>
     <View style={{flexDirection:'row',alignItems:'center'}}>
      <View style={{flex:1,paddingRight:4}}>
       <View style={{alignSelf:'flex-start',backgroundColor:'#5b310d',borderWidth:1,borderColor:'#ffd16a',borderRadius:20,paddingHorizontal:9,paddingVertical:5,marginBottom:9}}><Text style={{color:'#ffe49a',fontSize:9,fontWeight:'900'}}>♛ PREMIUM FEATURE</Text></View>
       <Text style={{fontSize:23,lineHeight:26,color:'#fff',fontWeight:'900'}}>Create a Moment</Text>
       <Text style={{fontSize:23,lineHeight:26,color:'#ffd16a',fontWeight:'900'}}>Worth Keeping 💗</Text>
       <Text style={{fontSize:10,lineHeight:16,color:'#e4dcff',marginTop:8}}>Choose a memory space, invite people, then add words, photos or videos.</Text>
      </View>
      <Animated.View style={{width:116,alignItems:'center',transform:[{translateY:heroFloat},{rotateZ:heroTilt}]}}>
       <Text style={{fontSize:61,textShadowColor:'#ffbe53',textShadowRadius:18}}>📖</Text>
       <Text style={{fontSize:36,marginTop:-13}}>✨</Text>
       <Text style={{fontSize:25,marginTop:-10}}>📸</Text>
      </Animated.View>
     </View>
     <TouchableOpacity accessibilityRole="button" accessibilityLabel="Start Creating" onPress={()=>setCreateOpen(true)} activeOpacity={.85} style={{alignSelf:'flex-start',marginTop:12,backgroundColor:'#a02dff',borderWidth:1,borderColor:'#e8b5ff',borderRadius:30,paddingHorizontal:18,paddingVertical:12,flexDirection:'row',alignItems:'center',elevation:8,shadowColor:'#d53cff',shadowOpacity:.55,shadowRadius:12}}>
      <Text style={{color:'#fff',fontSize:13,fontWeight:'900'}}>✦  Start Creating  →</Text>
     </TouchableOpacity>
    </View>
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:11}}>
     <View><Text style={{color:'#fff',fontSize:16,fontWeight:'900'}}>Choose Your Magic</Text><Text style={{color:'#c9b9f3',fontSize:10,marginTop:3}}>Six ways to make memories special</Text></View>
     <Text style={{color:'#ffd16a',fontSize:9,fontWeight:'900'}}>7 EXPERIENCES</Text>
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',rowGap:10}}>
     {KINDS.map((k,index)=><TouchableOpacity key={k.id} accessibilityRole="button" accessibilityLabel={k.title} onPress={()=>{setKind(k.id);setTitle('');setDescription('');setRevealAt('');setRecipient('');setBirthdayAge('');setWeddingAnniversaryNames('');setWeddingAnniversaryDate('');setWeddingAnniversaryYears('');setSelectedChatIds([]);setBirthdayDate('');setBirthdayRevealDate('');setBirthdayPhotoAsset(null);setBirthdayCardDesign(k.id==='wedding_anniversary'?'rings':'confetti');if(k.id==='birthday'){setBirthdayName('');setBirthdayDate('');setBirthdayPhotoAsset(null);setBirthdayCardDesign('confetti');setBirthdayIntroOpen(true);setCapsuleIntroOpen(false);}else if(k.id==='capsule'){setBirthdayIntroOpen(false);setCapsuleIntroOpen(true);setFutureMessageOpen(false);setCapsuleInvitees([]);setCapsuleInviteUsername('');}else if(k.id==='future_message'){setBirthdayIntroOpen(false);setCapsuleIntroOpen(false);setFutureText('');setFutureChat('');setFutureDate('');setFutureTime('');setFutureMessageOpen(true);}else{setBirthdayIntroOpen(false);setCapsuleIntroOpen(false);setFutureMessageOpen(false);setCreateOpen(true);}}} activeOpacity={.86} style={{width:'31.8%'}}>
      <View style={{minHeight:154,backgroundColor:'#171044',borderWidth:1,borderColor:'#6c4bb2',borderRadius:19,padding:8,justifyContent:'space-between',alignItems:'center',elevation:6,shadowColor:'#9d6bff',shadowOpacity:.22,shadowRadius:9}}>
       <View style={{width:'100%',alignItems:'center',justifyContent:'center',minHeight:78,backgroundColor:'#251354',borderRadius:14,borderWidth:1,borderColor:'#6541a8'}}>
        <MagicMomentArtwork kind={k.id} size={75}/>
       </View>
       <Text numberOfLines={2} style={{color:'#fff',fontSize:11,fontWeight:'900',lineHeight:14,textAlign:'center',marginTop:6}}>{k.title}</Text>
       <Text numberOfLines={2} style={{color:'#d4c9f2',fontSize:8,lineHeight:11,textAlign:'center',marginTop:3}}>{k.subtitle}</Text>
       <View style={{backgroundColor:'#8529e8',borderRadius:20,paddingHorizontal:8,paddingVertical:6,marginTop:6,borderWidth:1,borderColor:'#c98aff',width:'100%'}}>
        <Text numberOfLines={1} style={{color:'#fff',fontSize:8,fontWeight:'900',textAlign:'center'}}>{k.id==='birthday'?'Create Now →':k.id==='capsule'?'Open Capsule →':k.id==='future_message'?'Schedule →':k.id==='secret_surprise'?'Create Surprise →':k.id==='together'?'Start Together →':'Create Card →'}</Text>
       </View>
      </View>
     </TouchableOpacity>)}
    </View>
    <View style={{backgroundColor:'#16105a',borderRadius:19,borderWidth:1,borderColor:'#547bff',padding:12,marginTop:15,flexDirection:'row',alignItems:'center',overflow:'hidden'}}>
     <View style={{width:55,height:55,borderRadius:17,backgroundColor:'#2b236e',alignItems:'center',justifyContent:'center',marginRight:10}}><Text style={{fontSize:34}}>🛡️</Text></View>
     <View style={{flex:1}}><Text style={{color:'#fff',fontSize:13,fontWeight:'900'}}>Private & Secure  ✓</Text><Text style={{color:'#d4d8ff',fontSize:9,lineHeight:14,marginTop:3}}>Your memories stay protected with Guftin privacy controls.</Text></View>
     <TouchableOpacity onPress={()=>Alert.alert('Privacy & Security','Magic Moments uses your Guftin account permissions and private memory spaces.')} style={{backgroundColor:'#8128ec',borderRadius:22,paddingHorizontal:12,paddingVertical:10,borderWidth:1,borderColor:'#c49aff'}}><Text style={{color:'#fff',fontSize:9,fontWeight:'900'}}>Learn More →</Text></TouchableOpacity>
    </View>
    {notifications.length?<View style={{backgroundColor:'#1b1447',borderRadius:15,padding:13,marginTop:15,borderWidth:1,borderColor:colors.line}}><Label>NEW NOTIFICATIONS</Label>{notifications.map(n=><TouchableOpacity key={n.id} onPress={()=>{void markRead(n.id);const m=moments.find(x=>x.id===n.moment_id);if(m)void openMoment(m);}} style={{paddingVertical:8,borderBottomWidth:1,borderColor:colors.line}}><Text style={{color:colors.white,fontWeight:'800'}}>{n.title}</Text><Text style={{color:colors.muted,fontSize:11,marginTop:3}}>{n.body}</Text></TouchableOpacity>)}</View>:null}
    <TouchableOpacity accessibilityRole="button" onPress={()=>setHolospaceTimelineOpen(true)} activeOpacity={.85} style={{backgroundColor:'#17113f',borderRadius:16,borderWidth:1,borderColor:'#49377f',padding:12,marginTop:14,flexDirection:'row',alignItems:'center'}}>
     <MagicMomentArtwork kind="capsule" size={48}/><View style={{flex:1,marginLeft:9}}><Text style={{color:colors.white,fontSize:12,fontWeight:'900'}}>HoloSpace Memory Timeline</Text><Text style={{color:colors.muted,fontSize:10,marginTop:3}}>Explore your story in one glowing space</Text></View><Text style={{color:'#ffd16a',fontSize:21}}>›</Text>
    </TouchableOpacity>
   </>:null}
   {homeSection==='templates'?<>
    <Text style={{color:'#fff',fontSize:18,fontWeight:'900',marginBottom:5}}>Choose a Template</Text>
    <Text style={{color:'#c9b9f3',fontSize:11,marginBottom:13}}>Start with one of your existing Magic Moments experiences.</Text>
    {KINDS.map(k=><TouchableOpacity key={k.id} onPress={()=>{setHomeSection('magic');setKind(k.id);setTitle('');setDescription('');setRevealAt('');setRecipient('');setBirthdayAge('');setWeddingAnniversaryNames('');setWeddingAnniversaryDate('');setWeddingAnniversaryYears('');setSelectedChatIds([]);setBirthdayDate('');setBirthdayRevealDate('');setBirthdayPhotoAsset(null);setBirthdayCardDesign(k.id==='wedding_anniversary'?'rings':'confetti');if(k.id==='birthday'){setBirthdayIntroOpen(true);setBirthdayName('');setBirthdayAge('');setBirthdayDate('');setBirthdayRevealDate('');setSelectedChatIds([]);setBirthdayPhotoAsset(null);setBirthdayCardDesign('confetti');}else if(k.id==='capsule'){setCapsuleIntroOpen(true);setCapsuleInvitees([]);}else if(k.id==='future_message'){setFutureText('');setFutureChat('');setFutureDate('');setFutureTime('');setFutureMessageOpen(true);}else setCreateOpen(true);}} style={{flexDirection:'row',alignItems:'center',backgroundColor:'#171044',borderRadius:17,borderWidth:1,borderColor:'#6945a9',padding:11,marginBottom:9}}>
     <MagicMomentArtwork kind={k.id} size={65}/><View style={{flex:1,marginLeft:10}}><Text style={{color:'#fff',fontSize:13,fontWeight:'900'}}>{k.title}</Text><Text style={{color:'#c9b9f3',fontSize:10,marginTop:3}}>{k.subtitle}</Text></View><Text style={{color:'#ffd16a',fontSize:21}}>›</Text>
    </TouchableOpacity>)}
   </>:null}
   {homeSection==='creations'?<View style={{paddingTop:4}}>
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
     <View><Text style={{color:'#fff',fontWeight:'900',fontSize:18}}>My Creations</Text><Text style={{color:'#c9b9f3',fontSize:10,marginTop:3}}>Your created and shared memories</Text></View>
     <TouchableOpacity onPress={()=>void load()} style={{padding:8}}><Text style={{color:'#ffd16a',fontSize:10,fontWeight:'900'}}>↻ REFRESH</Text></TouchableOpacity>
    </View>
    {loading?<ActivityIndicator color={colors.gold}/>:moments.length?moments.map(m=><TouchableOpacity key={m.id} onPress={()=>void openMoment(m)} style={{backgroundColor:'#171044',borderRadius:17,padding:12,marginBottom:9,borderWidth:1,borderColor:'#6945a9',flexDirection:'row',alignItems:'center'}}><MagicMomentArtwork kind={m.kind} size={58}/><View style={{flex:1,marginLeft:9}}><Text style={{color:'#fff',fontWeight:'900',fontSize:13}}>{KINDS.find(k=>k.id===m.kind)?.title} · {m.title}</Text><Text style={{color:'#c9b9f3',fontSize:10,marginTop:5}}>{m.status} · {new Date(m.created_at).toLocaleDateString()}</Text></View><Text style={{color:'#ffd16a',fontSize:21}}>›</Text></TouchableOpacity>):<Text style={{color:'#c9b9f3',textAlign:'center',padding:28}}>Your Magic Moments will appear here.</Text>}
   </View>:null}
  </ScrollView>}
  {isHomeScreen?<View style={{minHeight:68,flexDirection:'row',alignItems:'center',backgroundColor:colors.panel,borderTopWidth:1,borderColor:colors.line,paddingHorizontal:17,paddingTop:7,paddingBottom:5}}>
   <TouchableOpacity accessibilityRole="tab" accessibilityState={{selected:false}} onPress={onBack} style={{flex:1,alignItems:'center',justifyContent:'center',paddingVertical:3}}>
    <Text style={{fontSize:20}}>💬</Text><Text style={{fontSize:10,color:colors.muted,fontWeight:'700',marginTop:3}}>Chats</Text>
   </TouchableOpacity>
   <TouchableOpacity accessibilityRole="tab" accessibilityState={{selected:true}} onPress={()=>{}} style={{flex:1,alignItems:'center',justifyContent:'center',paddingVertical:3}}>
    <Text style={{fontSize:21,color:colors.gold}}>✦</Text><Text style={{fontSize:10,color:colors.gold,fontWeight:'900',marginTop:3}}>Magic</Text><View style={{position:'absolute',bottom:-7,width:18,height:3,borderRadius:3,backgroundColor:colors.gold}}/>
   </TouchableOpacity>
   <TouchableOpacity accessibilityRole="tab" accessibilityState={{selected:false}} onPress={onOpenProfile} style={{flex:1,alignItems:'center',justifyContent:'center',paddingVertical:3}}>
    <Text style={{fontSize:20}}>👤</Text><Text style={{fontSize:10,color:colors.muted,fontWeight:'700',marginTop:3}}>Profile</Text>
   </TouchableOpacity>
  </View>:null}
  <Modal visible={dateModal} transparent animationType="fade" onRequestClose={()=>setDateModal(false)}>
   <View style={{flex:1,backgroundColor:'#000b',justifyContent:'center',padding:20}}><View style={{backgroundColor:colors.panel,borderRadius:20,padding:16,borderWidth:1,borderColor:colors.line}}>
    <Text style={{color:colors.white,fontSize:18,fontWeight:'900'}}>Select {dateTarget==='birthday'?'Birthday':dateTarget==='wedding'?'Wedding':'Reveal'} Date</Text>
    <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginVertical:14}}>
     <TouchableOpacity onPress={()=>setDateMonth(v=>new Date(v.getFullYear(),v.getMonth()-1,1))}><Text style={{color:colors.gold,fontSize:25}}>‹</Text></TouchableOpacity>
     <Text style={{color:colors.white,fontWeight:'900'}}>{dateMonth.toLocaleDateString(undefined,{month:'long',year:'numeric'})}</Text>
     <TouchableOpacity onPress={()=>setDateMonth(v=>new Date(v.getFullYear(),v.getMonth()+1,1))}><Text style={{color:colors.gold,fontSize:25}}>›</Text></TouchableOpacity>
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap'}}>
     {['S','M','T','W','T','F','S'].map((d,i)=><Text key={'w'+i} style={{width:'14.28%',textAlign:'center',color:colors.muted,paddingVertical:7}}>{d}</Text>)}
     {Array.from({length:new Date(dateMonth.getFullYear(),dateMonth.getMonth(),1).getDay()},(_,i)=><View key={'b'+i} style={{width:'14.28%',height:40}}/>)}
     {Array.from({length:new Date(dateMonth.getFullYear(),dateMonth.getMonth()+1,0).getDate()},(_,i)=>{const day=i+1,active=dateSelected.getFullYear()===dateMonth.getFullYear()&&dateSelected.getMonth()===dateMonth.getMonth()&&dateSelected.getDate()===day;return <TouchableOpacity key={day} onPress={()=>setDateSelected(new Date(dateMonth.getFullYear(),dateMonth.getMonth(),day))} style={{width:'14.28%',height:40,alignItems:'center',justifyContent:'center',borderRadius:20,backgroundColor:active?colors.purple:'transparent'}}><Text style={{color:colors.white,fontWeight:active?'900':'500'}}>{day}</Text></TouchableOpacity>;})}
    </View>
    <View style={{flexDirection:'row',gap:8,marginTop:14}}><Button onPress={()=>setDateModal(false)} style={{flex:1}}><Text style={{color:colors.white}}>Cancel</Text></Button><Button onPress={saveBirthdayCalendarDate} style={{flex:1,backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>Select date</Text></Button></View>
   </View></View>
  </Modal>
  <Modal visible={timeModal} transparent animationType="fade" onRequestClose={()=>setTimeModal(false)}>
   <View style={{flex:1,backgroundColor:'#000b',justifyContent:'center',padding:24}}><View style={{backgroundColor:colors.panel,borderRadius:20,padding:20,borderWidth:1,borderColor:colors.line}}>
    <Text style={{color:colors.white,fontSize:18,fontWeight:'900',textAlign:'center'}}>Choose Reveal Time</Text>
    <View style={{flexDirection:'row',justifyContent:'center',alignItems:'center',gap:24,marginVertical:24}}>
     <View style={{alignItems:'center',gap:9}}><TouchableOpacity onPress={()=>setTimeHour(v=>(v+1)%24)}><Text style={{color:colors.gold,fontSize:28}}>＋</Text></TouchableOpacity><Text style={{color:colors.white,fontSize:38,fontWeight:'900'}}>{String(timeHour).padStart(2,'0')}</Text><TouchableOpacity onPress={()=>setTimeHour(v=>(v+23)%24)}><Text style={{color:colors.gold,fontSize:28}}>－</Text></TouchableOpacity><Text style={{color:colors.muted}}>HOUR</Text></View>
     <Text style={{color:colors.gold,fontSize:35}}>:</Text>
     <View style={{alignItems:'center',gap:9}}><TouchableOpacity onPress={()=>setTimeMinute(v=>(v+5)%60)}><Text style={{color:colors.gold,fontSize:28}}>＋</Text></TouchableOpacity><Text style={{color:colors.white,fontSize:38,fontWeight:'900'}}>{String(timeMinute).padStart(2,'0')}</Text><TouchableOpacity onPress={()=>setTimeMinute(v=>(v+55)%60)}><Text style={{color:colors.gold,fontSize:28}}>－</Text></TouchableOpacity><Text style={{color:colors.muted}}>MINUTE</Text></View>
    </View>
    <Button onPress={()=>{setBirthdayRevealTime(String(timeHour).padStart(2,'0')+':'+String(timeMinute).padStart(2,'0'));setTimeModal(false);}} style={{backgroundColor:colors.purple}}><Text style={{color:'#fff',fontWeight:'900'}}>Set time</Text></Button>
   </View></View>
  </Modal>
  <Modal visible={createOpen} transparent animationType="slide" onRequestClose={()=>setCreateOpen(false)}>
   <View style={{flex:1,backgroundColor:'#1b1447',justifyContent:'flex-end'}}><View style={{backgroundColor:colors.panel,borderTopLeftRadius:24,borderTopRightRadius:24,borderWidth:1,borderColor:'#51408c',padding:17,height:'100%'}}>
    <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}><Text style={{color:colors.white,fontSize:20,fontWeight:'900'}}>{kind==='birthday'?'Birthday Editor':'Create '+kindInfo.title}</Text><TouchableOpacity onPress={()=>setCreateOpen(false)}><Text style={{color:colors.gold,fontSize:25}}>×</Text></TouchableOpacity></View>
    <ScrollView keyboardShouldPersistTaps="handled" style={{marginTop:15}}>
     <View style={{backgroundColor:'#1a1247',borderRadius:18,borderWidth:1,borderColor:'#564092',padding:12,marginBottom:15,flexDirection:'row',alignItems:'center'}}>
      <MagicMomentArtwork kind={kind} size={96}/>
      <View style={{flex:1,marginLeft:9}}><Text style={{color:'#ffd16a',fontSize:10,fontWeight:'900',letterSpacing:1}}>CREATE YOUR EXPERIENCE</Text><Text style={{color:'#fff3ff',fontSize:17,fontWeight:'900',marginTop:5}}>{kindInfo.title}</Text><Text style={{color:'#bcb5e8',fontSize:10,lineHeight:15,marginTop:3}}>A little magic, made personal.</Text></View>
     </View>
     {kind==='birthday'?<>
       <View style={{backgroundColor:colors.panel2,borderRadius:14,padding:12,marginBottom:15}}><Text style={{fontSize:12,color:colors.white,fontWeight:'800'}}>🎉 Build a birthday card</Text><Text style={{fontSize:11,color:colors.muted,lineHeight:16,marginTop:4}}>Add the birthday person's name and photo, choose the date, write a greeting and select a card design.</Text></View>
       <Label>WHOSE BIRTHDAY IS IT?</Label><Field value={birthdayName} onChangeText={setBirthdayName} placeholder="Enter the birthday person's name"/>
       <Label>AGE THEY ARE TURNING (OPTIONAL)</Label><TextInput value={birthdayAge} onChangeText={value=>setBirthdayAge(value.replace(/[^0-9]/g,'').slice(0,3))} placeholder="Age they are turning" placeholderTextColor="#aaa4dc" keyboardType="number-pad" maxLength={3} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
       <Label>BIRTHDAY PHOTO</Label>
       <TouchableOpacity onPress={()=>void chooseBirthdayPhoto()} activeOpacity={0.85} style={{backgroundColor:colors.panel2,borderWidth:1,borderColor:colors.line,borderStyle:'dashed',borderRadius:16,minHeight:150,alignItems:'center',justifyContent:'center',padding:12,marginBottom:12}}>
        {birthdayPhotoAsset?.uri?<Image source={{uri:birthdayPhotoAsset.uri}} style={{width:'100%',height:190,borderRadius:12}} resizeMode="cover"/>:<><Text style={{fontSize:34}}>📷</Text><Text style={{color:colors.gold,fontSize:13,fontWeight:'900',marginTop:8}}>Choose a birthday photo</Text><Text style={{color:colors.muted,fontSize:10,marginTop:3}}>Select a photo from your device</Text></>}
       </TouchableOpacity>
       {birthdayPhotoAsset?.uri?<TouchableOpacity onPress={()=>setBirthdayPhotoAsset(null)} style={{alignSelf:'flex-end',padding:6,marginTop:-8,marginBottom:9}}><Text style={{fontSize:10,color:'#b34d55',fontWeight:'800'}}>Remove photo</Text></TouchableOpacity>:null}
       <Label>BIRTHDAY DATE</Label>
       <TouchableOpacity onPress={()=>openBirthdayCalendar('birthday')} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,marginBottom:8}}><Text style={{color:colors.white,fontWeight:'800'}}>📅 {birthdayDate||'Open calendar'}</Text></TouchableOpacity>
       <Field value={birthdayDate} onChangeText={setBirthdayDate} placeholder="Or type YYYY-MM-DD"/>
       <Text style={{fontSize:10,color:colors.muted,lineHeight:15,marginTop:-5,marginBottom:13}}>The birthday countdown is set for 9:00 AM Pakistan time on this date.</Text>
       <Label>BIRTHDAY GREETING MESSAGE</Label><Field value={description} onChangeText={setDescription} placeholder="Write your birthday wishes…" multiline/>
       <Label>CHOOSE A CARD DESIGN</Label>
       <View style={{flexDirection:'row',flexWrap:'wrap',gap:9,marginBottom:14}}>
        {BIRTHDAY_CARD_DESIGNS.map(design=><TouchableOpacity key={design.id} onPress={()=>setBirthdayCardDesign(design.id)} style={{width:'48%',minHeight:106,borderRadius:14,padding:10,backgroundColor:design.background,borderWidth:birthdayCardDesign===design.id?3:1,borderColor:birthdayCardDesign===design.id?colors.gold:colors.line}}>
         <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}><Text style={{fontSize:24}}>{design.emoji}</Text>{birthdayCardDesign===design.id?<Text style={{fontSize:12,fontWeight:'900',color:design.accent}}>✓</Text>:null}</View>
         <Text style={{fontSize:12,fontWeight:'900',color:design.accent,marginTop:7}}>{design.title}</Text>
         <Text style={{fontSize:9,color:design.accent,marginTop:2}}>{design.description}</Text>
        </TouchableOpacity>)}
       </View>
       <View style={{backgroundColor:(BIRTHDAY_CARD_DESIGNS.find(x=>x.id===birthdayCardDesign)||BIRTHDAY_CARD_DESIGNS[0]).background,borderRadius:16,padding:15,marginBottom:14}}>
        <Text style={{fontSize:10,color:(BIRTHDAY_CARD_DESIGNS.find(x=>x.id===birthdayCardDesign)||BIRTHDAY_CARD_DESIGNS[0]).accent,fontWeight:'900',textAlign:'center'}}>BIRTHDAY CARD PREVIEW</Text>
        {birthdayPhotoAsset?.uri?<Image source={{uri:birthdayPhotoAsset.uri}} style={{width:'100%',height:115,borderRadius:10,marginTop:8}} resizeMode="cover"/>:null}
        <Text style={{fontSize:19,fontWeight:'900',color:(BIRTHDAY_CARD_DESIGNS.find(x=>x.id===birthdayCardDesign)||BIRTHDAY_CARD_DESIGNS[0]).accent,textAlign:'center',marginTop:10}}>Happy Birthday {birthdayName.trim()||'To You'}!</Text>
        <Text numberOfLines={3} style={{fontSize:11,color:(BIRTHDAY_CARD_DESIGNS.find(x=>x.id===birthdayCardDesign)||BIRTHDAY_CARD_DESIGNS[0]).accent,textAlign:'center',marginTop:6}}>{description.trim()||'Wishing you a beautiful day filled with happiness and wonderful memories.'}</Text>
       </View>
</>:<>
      <Label>MOMENT TYPE</Label><ScrollView horizontal showsHorizontalScrollIndicator={false}>{KINDS.filter(k=>k.id!=='birthday').map(k=><Button key={k.id} onPress={()=>setKind(k.id)} style={{marginRight:7,backgroundColor:kind===k.id?colors.purple:colors.panel2}}><Text style={{color:'#fff',fontSize:11}}>{k.emoji} {k.title}</Text></Button>)}</ScrollView>
      <View style={{height:14}}/>
       {kind==='wedding_anniversary'?<>
        <Label>COUPLE NAMES</Label><Field value={weddingAnniversaryNames} onChangeText={setWeddingAnniversaryNames} placeholder="e.g. Ali & Ayesha"/>
        <Label>WEDDING DATE</Label><TouchableOpacity onPress={()=>openBirthdayCalendar('wedding')} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,marginBottom:8}}><Text style={{color:colors.white,fontWeight:'800'}}>💍 {weddingAnniversaryDate||'Open calendar'}</Text></TouchableOpacity>
        <Field value={weddingAnniversaryDate} onChangeText={setWeddingAnniversaryDate} placeholder="Or type YYYY-MM-DD"/>
        <Label>COUPLE PHOTO (OPTIONAL)</Label>
        <TouchableOpacity onPress={()=>void chooseBirthdayPhoto()} activeOpacity={0.85} style={{backgroundColor:colors.panel2,borderWidth:1,borderColor:colors.line,borderStyle:'dashed',borderRadius:16,minHeight:120,alignItems:'center',justifyContent:'center',padding:12,marginBottom:12}}>
         {birthdayPhotoAsset?.uri?<Image source={{uri:birthdayPhotoAsset.uri}} style={{width:'100%',height:150,borderRadius:12}} resizeMode="cover"/>:<><Text style={{fontSize:30}}>📷</Text><Text style={{color:colors.gold,fontSize:12,fontWeight:'900',marginTop:7}}>Choose a couple photo</Text><Text style={{color:colors.muted,fontSize:10,marginTop:3}}>Optional · Select from your device</Text></>}
        </TouchableOpacity>
        {birthdayPhotoAsset?.uri?<TouchableOpacity onPress={()=>setBirthdayPhotoAsset(null)} style={{alignSelf:'flex-end',padding:6,marginTop:-8,marginBottom:9}}><Text style={{fontSize:10,color:'#b34d55',fontWeight:'800'}}>Remove photo</Text></TouchableOpacity>:null}
        <Label>ANNIVERSARY NUMBER / YEARS OF MARRIAGE</Label><TextInput value={weddingAnniversaryYears} onChangeText={value=>setWeddingAnniversaryYears(value.replace(/[^0-9]/g,'').slice(0,3))} placeholder="e.g. 5" placeholderTextColor="#aaa4dc" keyboardType="number-pad" maxLength={3} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white,marginBottom:12}}/>
        <Label>CHOOSE A WEDDING CARD DESIGN</Label><View style={{flexDirection:'row',flexWrap:'wrap',gap:9,marginBottom:14}}>{activeCardDesigns.map((design:any)=><TouchableOpacity key={design.id} onPress={()=>setBirthdayCardDesign(design.id)} style={{width:'48%',minHeight:94,borderRadius:14,padding:10,backgroundColor:design.background,borderWidth:birthdayCardDesign===design.id?3:1,borderColor:birthdayCardDesign===design.id?colors.gold:colors.line}}><Text style={{fontSize:23}}>{design.emoji}</Text><Text style={{fontSize:12,fontWeight:'900',color:design.accent,marginTop:6}}>{design.title}</Text><Text style={{fontSize:9,color:design.accent}}>{design.description}</Text></TouchableOpacity>)}</View>
       </>:null}
       {kind!=='capsule'?<><Label>TITLE</Label><Field value={title} onChangeText={setTitle} placeholder="Give this moment a title"/></>:null}
      {kind!=='capsule'?<><Label>DESCRIPTION / MESSAGE</Label><Field value={description} onChangeText={setDescription} placeholder="Add a description…" multiline/></>:null}
      {['capsule','secret_surprise','anniversary'].includes(kind)?<><Label>OPTIONAL REVEAL DATE & TIME</Label><Field value={revealAt} onChangeText={setRevealAt} placeholder="2027-01-01T09:00:00+05:00"/></>:null}
      {kind==='capsule'?<>
       <View style={{backgroundColor:colors.panel2,borderRadius:14,padding:12,marginBottom:14}}><Text style={{fontSize:13,color:colors.white,fontWeight:'900'}}>🕰️ Your shared memory album</Text><Text style={{fontSize:11,color:colors.muted,lineHeight:16,marginTop:4}}>Give your capsule a name and invite friends. You can add photos, videos and written memories after it is created.</Text></View>
       <Label>CAPSULE NAME</Label><Field value={title} onChangeText={setTitle} placeholder="e.g. Our School Memories"/>
       <Label>ALBUM DESCRIPTION</Label><Field value={description} onChangeText={setDescription} placeholder="What memories will this album hold?" multiline/>
       <Label>INVITE FRIENDS TO CONTRIBUTE</Label>
       <View style={{flexDirection:'row',gap:8,alignItems:'center',marginBottom:10}}>
        <View style={{flex:1}}><TextInput value={capsuleInviteUsername} onChangeText={setCapsuleInviteUsername} placeholder="@username" placeholderTextColor="#aaa4dc" autoCapitalize="none" autoCorrect={false} returnKeyType="done" onSubmitEditing={()=>void addCapsuleInvitee()} style={{backgroundColor:'#100d32',borderWidth:1,borderColor:colors.line,borderRadius:12,padding:13,color:colors.white}}/></View>
        <Button disabled={capsuleInviteBusy||!capsuleInviteUsername.trim()} onPress={()=>void addCapsuleInvitee()} style={{backgroundColor:colors.purple,paddingHorizontal:15}}><Text style={{color:'#fff',fontWeight:'900'}}>{capsuleInviteBusy?'…':'＋ Add'}</Text></Button>
       </View>
       {capsuleInvitees.length?capsuleInvitees.map((friend:any)=><View key={friend.id} style={{flexDirection:'row',alignItems:'center',paddingVertical:8,borderBottomWidth:1,borderColor:colors.line}}>
        <View style={{flex:1}}><Text style={{fontSize:12,color:colors.white,fontWeight:'900'}}>{friend.display_name||friend.username}</Text><Text style={{fontSize:10,color:colors.muted}}> @{friend.username}</Text></View>
        <TouchableOpacity onPress={()=>setCapsuleInvitees(current=>current.filter((item:any)=>item.id!==friend.id))}><Text style={{fontSize:11,color:'#b34d55',fontWeight:'900'}}>Remove</Text></TouchableOpacity>
       </View>):<Text style={{fontSize:10,color:colors.muted,marginBottom:12}}>No friends invited yet. You can invite them now or later.</Text>}
       <View style={{backgroundColor:colors.panel2,borderRadius:12,padding:11,marginTop:8}}><Text style={{fontSize:11,color:colors.white,fontWeight:'800'}}>📁 Your capsule is ready for memories</Text><Text style={{fontSize:10,color:colors.muted,marginTop:3}}>After creation, add photos/videos or write a memory. Invited friends can contribute after accepting.</Text></View>
      </>:<><Label>RECIPIENT USERNAME (OPTIONAL)</Label><Field value={recipient} onChangeText={setRecipient} placeholder="@username"/></>}
     </>}
     <Button disabled={busy||(kind==='birthday'?(!birthdayName.trim()||!birthdayDate.trim()||!birthdayPhotoAsset?.uri):kind==='wedding_anniversary'?(!weddingAnniversaryNames.trim()||!weddingAnniversaryDate.trim()||!weddingAnniversaryYears.trim()):!title.trim())} onPress={()=>['birthday','wedding_anniversary'].includes(kind)?(setCreateOpen(false),setBirthdayPreviewOpen(true)):void createMoment()} style={{backgroundColor:colors.purple,marginTop:5}}><Text style={{color:'#fff',fontWeight:'900'}}>{busy?'Saving…':['birthday','wedding_anniversary'].includes(kind)?'Next':kind==='capsule'?'Create Capsule':'Create Magic Moment'}</Text></Button>
    </ScrollView>
   </View></View>
  </Modal>
 </View>;
}
