import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

// Supabase publishable key is designed for use in client apps; protect data with RLS.
export const supabaseUrl=process.env.EXPO_PUBLIC_SUPABASE_URL||'https://oyjemlbsmffvofefgxvd.supabase.co';
export const supabasePublicKey=process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY||'sb_publishable_cJwVyQs551sviwX7hPzDHQ_mhla0wDr';
export const isBackendConfigured=Boolean(supabaseUrl&&supabasePublicKey);
export const supabase=createClient(supabaseUrl,supabasePublicKey,{auth:{storage:AsyncStorage,autoRefreshToken:true,persistSession:true,detectSessionInUrl:false}});

// Re-authentication for a separate account must never overwrite the user's persisted session.
export const createIsolatedAuthClient=()=>createClient(supabaseUrl,supabasePublicKey,{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
});
