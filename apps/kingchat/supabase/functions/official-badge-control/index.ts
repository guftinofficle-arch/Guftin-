import { createClient } from "npm:@supabase/supabase-js@2";

const OFFICIAL_EMAIL = "guftinofficle@gmail.com";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function publicKey(): string {
  const legacy = (Deno.env.get("SUPABASE_ANON_KEY") || "").trim();
  if (legacy) return legacy;
  for (const name of ["SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_PUBLISHABLE_KEY"]) {
    const raw = (Deno.env.get(name) || "").trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch {
      if (raw.startsWith("sb_publishable_")) return raw;
    }
  }
  throw new Error("Supabase public key is not configured.");
}

function decodeAuthClaims(jwt: string): { auth_time: number | null; amr: Array<{ method?: string; timestamp?: number }> } | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    const authTime = Number(decoded.auth_time);
    return {
      auth_time: Number.isFinite(authTime) ? authTime : null,
      amr: Array.isArray(decoded.amr) ? decoded.amr : [],
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const url = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!url || !serviceKey || !jwt) return json({ error: "Badge service is not configured." }, 503);

  let body: {
    action?: string;
    target_user_id?: string;
    mode?: "grant" | "revoke";
    challenge_id?: string;
    otp_access_token?: string;
  };
  try { body = await req.json(); }
  catch { return json({ error: "A valid JSON request is required." }, 400); }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authResult, error: authError } = await admin.auth.getUser(jwt);
  const actor = authResult?.user;
  if (authError || !actor) return json({ error: "A valid signed-in Guftin session is required." }, 401);

  const { data: channel, error: channelError } = await admin.from("kc_channels")
    .select("owner_id").eq("handle", "guftin-official").eq("is_official", true).maybeSingle();
  if (channelError) return json({ error: "Could not verify the Guftin Official owner." }, 500);
  const ownerId = channel?.owner_id;
  if (!ownerId || actor.id !== ownerId) {
    if (body.action === "status") return json({ isOfficialOwner: false });
    return json({ error: "Only the Guftin Official account may manage badges." }, 403);
  }

  const { data: officialResult, error: officialError } = await admin.auth.admin.getUserById(ownerId);
  const officialUser = officialResult?.user;
  if (officialError || !officialUser ||
      String(officialUser.email || "").toLowerCase() !== OFFICIAL_EMAIL ||
      !officialUser.email_confirmed_at) {
    return json({ error: "The Guftin Official email account is not verified or does not match the owner." }, 403);
  }
  if (body.action === "status") return json({ isOfficialOwner: true });

  if (body.action === "request") {
    if (!isUuid(body.target_user_id) || (body.mode !== "grant" && body.mode !== "revoke")) {
      return json({ error: "Select a member and choose grant or revoke." }, 400);
    }
    if (body.target_user_id === ownerId) return json({ error: "The owner's own Official identity cannot be changed." }, 400);

    const { data: target, error: targetError } = await admin.from("kc_profiles")
      .select("id,display_name,username").eq("id", body.target_user_id).maybeSingle();
    if (targetError || !target) return json({ error: "The selected Guftin member was not found." }, 404);

    const { data: badge, error: badgeError } = await admin.from("kc_official_badges")
      .select("user_id").eq("user_id", body.target_user_id).is("revoked_at", null).maybeSingle();
    if (badgeError) return json({ error: "Could not check the member's badge status." }, 500);
    if (body.mode === "grant" && badge) return json({ error: "This member already has an Official badge." }, 409);
    if (body.mode === "revoke" && !badge) return json({ error: "This member does not currently have an Official badge." }, 409);

    let key: string;
    try { key = publicKey(); }
    catch { return json({ error: "Supabase email verification is not configured." }, 503); }

    const now = Date.now();
    const { data: recent, error: recentError } = await admin.from("kc_official_badge_challenges")
      .select("id,created_at").eq("requested_by", ownerId)
      .gte("created_at", new Date(now - 3_600_000).toISOString())
      .order("created_at", { ascending: false }).limit(5);
    if (recentError) return json({ error: "Could not check verification limits." }, 500);
    if ((recent || []).some((row: any) => new Date(row.created_at).getTime() > now - 60_000)) {
      return json({ error: "Wait one minute before requesting another verification code." }, 429);
    }
    if ((recent || []).length >= 5) return json({ error: "Hourly verification limit reached. Try again later." }, 429);

    const { error: expireError } = await admin.from("kc_official_badge_challenges")
      .update({ expires_at: new Date(now - 1_000).toISOString() })
      .eq("requested_by", ownerId).is("used_at", null).gt("expires_at", new Date(now).toISOString());
    if (expireError) return json({ error: "Could not expire an earlier verification request." }, 500);

    const targetName = String(target.display_name || target.username || "Guftin member").trim().slice(0, 80);
    const { data: challenge, error: challengeError } = await admin.from("kc_official_badge_challenges")
      .insert({
        requested_by: ownerId,
        target_user_id: target.id,
        action: body.mode,
        target_name: targetName,
        expires_at: new Date(now + 10 * 60_000).toISOString(),
      }).select("id,expires_at").single();
    if (challengeError || !challenge) return json({ error: "Could not prepare the verification request." }, 500);

    const { error: metadataError } = await admin.auth.admin.updateUserById(ownerId, {
      user_metadata: {
        ...(officialUser.user_metadata || {}),
        official_badge_target_name: targetName,
        official_badge_action: body.mode,
      },
    });
    if (metadataError) {
      await admin.from("kc_official_badge_challenges").update({ expires_at: new Date().toISOString() }).eq("id", challenge.id);
      return json({ error: "Could not prepare the email details." }, 500);
    }

    const authClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { error: sendError } = await authClient.auth.signInWithOtp({
      email: OFFICIAL_EMAIL,
      options: { shouldCreateUser: false },
    });
    if (sendError) {
      await admin.from("kc_official_badge_challenges").update({ expires_at: new Date().toISOString() }).eq("id", challenge.id);
      return json({ error: sendError.message || "Could not send a code to Guftin Official email." }, 502);
    }
    return json({
      challenge_id: challenge.id,
      target_name: targetName,
      mode: body.mode,
      expires_at: challenge.expires_at,
      email_hint: "guft***@gmail.com",
    });
  }

  if (body.action === "complete") {
    if (!isUuid(body.challenge_id)) return json({ error: "The verification request is invalid." }, 400);
    const { data: challenge, error: challengeError } = await admin.from("kc_official_badge_challenges")
      .select("id,requested_by,target_user_id,action,target_name,created_at,expires_at,used_at")
      .eq("id", body.challenge_id).eq("requested_by", ownerId).maybeSingle();
    if (challengeError || !challenge) return json({ error: "Verification request not found." }, 404);
    if (challenge.used_at) return json({ error: "This request has already been used." }, 409);
    if (new Date(challenge.expires_at).getTime() <= Date.now()) return json({ error: "The verification request expired. Request a new code." }, 410);

    // Validate both Supabase-issued sessions: first the email OTP session,
    // then the password-authenticated session used as the request bearer token.
    const otpJwt = String(body.otp_access_token || "").trim();
    if (!otpJwt) return json({ error: "The email OTP verification session is missing." }, 401);
    const { data: otpAuthResult, error: otpAuthError } = await admin.auth.getUser(otpJwt);
    if (otpAuthError || otpAuthResult?.user?.id !== ownerId) {
      return json({ error: "The email OTP session is invalid or belongs to another account." }, 401);
    }
    const passwordClaims = decodeAuthClaims(jwt);
    const otpClaims = decodeAuthClaims(otpJwt);
    const challengeTime = Math.floor(new Date(challenge.created_at).getTime() / 1000);
    const hasFreshMethod = (claims: { auth_time: number | null; amr: Array<{ method?: string; timestamp?: number }> } | null, method: string) =>
      !!claims &&
      claims.auth_time !== null &&
      claims.auth_time >= challengeTime &&
      claims.auth_time <= Math.floor(Date.now() / 1000) + 30 &&
      claims.amr.some((entry) => entry.method === method && Number(entry.timestamp) >= challengeTime);
    if (!hasFreshMethod(otpClaims, "otp")) {
      return json({ error: "The six-digit email OTP must be verified for this request first." }, 401);
    }
    if (!hasFreshMethod(passwordClaims, "password")) {
      return json({ error: "The Guftin Official password must be re-entered for this request." }, 401);
    }

    const { data: badge, error: badgeError } = await admin.from("kc_official_badges")
      .select("user_id").eq("user_id", challenge.target_user_id).is("revoked_at", null).maybeSingle();
    if (badgeError) return json({ error: "Could not recheck the member's badge status." }, 500);
    if (challenge.action === "grant" && badge) return json({ error: "The member already has the Official badge." }, 409);
    if (challenge.action === "revoke" && !badge) return json({ error: "The member's Official badge is already removed." }, 409);

    if (challenge.action === "grant") {
      const { error } = await admin.from("kc_official_badges").upsert({
        user_id: challenge.target_user_id,
        granted_by: ownerId,
        granted_at: new Date().toISOString(),
        revoked_at: null,
      }, { onConflict: "user_id" });
      if (error) return json({ error: "Could not grant the Official badge." }, 500);
    } else {
      const { data: rows, error } = await admin.from("kc_official_badges")
        .update({ revoked_at: new Date().toISOString() })
        .eq("user_id", challenge.target_user_id).is("revoked_at", null).select("user_id");
      if (error || !rows?.length) return json({ error: "Could not remove the Official badge." }, 500);
    }

    const { error: consumeError } = await admin.from("kc_official_badge_challenges")
      .update({ used_at: new Date().toISOString() }).eq("id", challenge.id).is("used_at", null);
    if (consumeError) return json({ error: "Badge action completed but its verification record could not be closed." }, 500);
    return json({
      success: true,
      target_user_id: challenge.target_user_id,
      target_name: challenge.target_name,
      action: challenge.action,
    });
  }
  return json({ error: "Unsupported action." }, 400);
});
