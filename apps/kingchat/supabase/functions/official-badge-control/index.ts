import { createClient } from "npm:@supabase/supabase-js@2";

const OFFICIAL_EMAIL = "guftinofficle@gmail.com";
const ALLOWED_CATEGORIES = new Set([
  "YouTuber / Content Creator",
  "Business Owner",
  "Brand / Organization",
  "Public Figure / Artist",
  "Professional / Freelancer",
  "Community / Public Service",
  "Personal / Individual",
  "Other",
]);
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

function createIsolatedAuthClient(url: string, key: string) {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function decodeJwtClaims(jwt: string): any | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
  } catch {
    return null;
  }
}

function hasFreshMethod(jwt: string, method: string, ownerId: string, ownerEmail: string, challengeTime: number, url: string): boolean {
  const claims = decodeJwtClaims(jwt);
  const normalizedUrl = url.endsWith("/") ? url.slice(0, -1) : url;
  if (!claims || claims.sub !== ownerId || String(claims.email || "").toLowerCase() !== ownerEmail) return false;
  if (claims.aud !== "authenticated" || claims.iss !== normalizedUrl + "/auth/v1") return false;
  return Array.isArray(claims.amr) && claims.amr.some((entry: any) =>
    entry?.method === method && Number.isFinite(Number(entry.timestamp)) &&
    Number(entry.timestamp) >= challengeTime
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const url = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!url || !serviceKey || !jwt) return json({ error: "Official badge service is not configured." }, 503);

  let body: any;
  try { body = await req.json(); }
  catch { return json({ error: "A valid JSON request is required." }, 400); }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authResult, error: authError } = await admin.auth.getUser(jwt);
  const actor = authResult?.user;
  if (authError || !actor) return json({ error: "A valid signed-in Guftin session is required." }, 401);

  const { data: channel, error: channelError } = await admin.from("kc_channels")
    .select("owner_id").eq("handle", "guftin-official").eq("is_official", true).maybeSingle();
  if (channelError || !channel?.owner_id) return json({ error: "Could not verify the Guftin Official owner." }, 500);
  const ownerId = channel.owner_id;
  const isOwner = actor.id === ownerId &&
    String(actor.email || "").toLowerCase() === OFFICIAL_EMAIL &&
    !!actor.email_confirmed_at;

  if (body.action === "status") return json({ isOfficialOwner: isOwner });
  if (body.action === "my_status") {
    const [{ data: badge, error: badgeError }, { data: application, error: applicationError }] = await Promise.all([
      admin.from("kc_official_badges").select("user_id,granted_at").eq("user_id", actor.id).is("revoked_at", null).maybeSingle(),
      admin.from("kc_official_badge_applications")
        .select("id,application_action,status,created_at,reviewed_at,processed_at,decision_message")
        .eq("user_id", actor.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (badgeError || applicationError) return json({ error: "Could not load your Official badge request." }, 500);
    return json({ hasBadge: !!badge, application: application || null });
  }

  if (body.action === "submit") {
    if (!actor.email_confirmed_at || !actor.email) return json({ error: "Verify your Guftin email before applying." }, 403);
    const applicationAction = body.application_action;
    const category = String(body.category || "").trim();
    const otherCategory = String(body.other_category || "").trim().slice(0, 80);
    const phone = String(body.optional_phone || "").trim();
    const reference = String(body.verification_reference || "").trim();
    if (applicationAction !== "grant" && applicationAction !== "revoke") {
      return json({ error: "The badge request type is invalid." }, 400);
    }
    if (!ALLOWED_CATEGORIES.has(category)) return json({ error: "Choose a valid account category." }, 400);
    if (category === "Other" && otherCategory.length < 2) return json({ error: "Describe your account category." }, 400);
    if (phone.length > 24 || (phone && !/^\+?[0-9 ()-]{7,24}$/.test(phone))) {
      return json({ error: "Enter a valid optional mobile number or leave it blank." }, 400);
    }
    if (reference.length > 300) return json({ error: "The public profile or website link is too long." }, 400);
    if (reference && !/^https?:\/\//i.test(reference)) {
      return json({ error: "Enter a full public website, portfolio or social profile URL starting with https://." }, 400);
    }

    const { data: profile, error: profileError } = await admin.from("kc_profiles")
      .select("id,display_name,username,avatar_url").eq("id", actor.id).maybeSingle();
    if (profileError || !profile) return json({ error: "Your Guftin profile could not be loaded." }, 404);
    if (!String(profile.display_name || "").trim()) return json({ error: "Add your profile name before applying." }, 400);
    if (!profile.avatar_url) return json({ error: "Add your profile photo or brand logo before applying." }, 400);

    const { data: badge, error: badgeError } = await admin.from("kc_official_badges")
      .select("user_id").eq("user_id", actor.id).is("revoked_at", null).maybeSingle();
    if (badgeError) return json({ error: "Could not check your badge status." }, 500);
    if (applicationAction === "grant" && badge) return json({ error: "Your account already has the Official badge." }, 409);
    if (applicationAction === "revoke" && !badge) return json({ error: "Only accounts with an active Official badge can request its removal." }, 409);

    const { data: openRequest, error: openError } = await admin.from("kc_official_badge_applications")
      .select("id,status").eq("user_id", actor.id).eq("application_action", applicationAction)
      .in("status", ["pending", "verified_pending_badge"]).maybeSingle();
    if (openError) return json({ error: "Could not check your previous request." }, 500);
    if (openRequest) return json({ error: "You already have an open request of this type." }, 409);

    const { data: application, error: insertError } = await admin.from("kc_official_badge_applications")
      .insert({
        user_id: actor.id,
        application_action: applicationAction,
        display_name: String(profile.display_name).trim().slice(0, 80),
        username: profile.username,
        email: String(actor.email).toLowerCase(),
        avatar_path: profile.avatar_url,
        optional_phone: phone || null,
        category,
        other_category: category === "Other" ? otherCategory : null,
        verification_reference: reference || null,
      }).select("id,application_action,status,created_at").single();
    if (insertError || !application) {
      if (insertError?.code === "23505") return json({ error: "You already have a pending request. Check its status in your profile." }, 409);
      return json({ error: "Your Official badge request could not be submitted." }, 500);
    }
    return json({ success: true, application });
  }

  if (!isOwner) return json({ error: "Only the verified Guftin Official account can review or manage badges." }, 403);

  if (body.action === "list") {
    const { data, error } = await admin.from("kc_official_badge_applications")
      .select("id,user_id,application_action,display_name,username,email,avatar_path,optional_phone,category,other_category,verification_reference,status,created_at,reviewed_at,processed_at,decision_message")
      .in("status", ["pending", "verified_pending_badge"])
      .order("created_at", { ascending: false }).limit(100);
    if (error) return json({ error: "Could not load Official badge applications." }, 500);
    return json({ applications: data || [] });
  }

  if (body.action === "review") {
    if (!isUuid(body.application_id) || (body.decision !== "verify" && body.decision !== "reject")) {
      return json({ error: "Select a request and choose verify or reject." }, 400);
    }
    const { data: current, error: currentError } = await admin.from("kc_official_badge_applications")
      .select("id,user_id,application_action,status,display_name").eq("id", body.application_id).maybeSingle();
    if (currentError || !current) return json({ error: "The application was not found." }, 404);
    if (current.status !== "pending") return json({ error: "This request has already been reviewed." }, 409);

    const verified = body.decision === "verify";
    const { data: updated, error: updateError } = await admin.from("kc_official_badge_applications")
      .update({
        status: verified ? "verified_pending_badge" : "rejected",
        reviewed_at: new Date().toISOString(),
        reviewed_by: ownerId,
        processed_at: verified ? null : new Date().toISOString(),
        decision_message: verified
          ? "Your application has passed the initial review. The Guftin Official owner is completing the final account verification."
          : "Your Official badge application could not be approved at this time. You may update your public profile information and submit a new request.",
      }).eq("id", current.id).eq("status", "pending")
      .select("id,user_id,application_action,status,display_name").maybeSingle();
    if (updateError || !updated) return json({ error: "The application review could not be saved." }, 500);
    return json({ success: true, application: updated });
  }

  if (body.action === "owner_self_request") {
    // This route is reached only after the server has confirmed the signed-in
    // user is the Guftin Official channel owner with the verified official email.
    const { data: currentBadge, error: currentBadgeError } = await admin.from("kc_official_badges")
      .select("user_id").eq("user_id", ownerId).is("revoked_at", null).maybeSingle();
    if (currentBadgeError) return json({ error: "Could not check the Official account badge status." }, 500);
    if (currentBadge) return json({ error: "The Guftin Official account already has its Official tick." }, 409);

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

    const targetName = "Guftin Official";
    const { data: challenge, error: challengeError } = await admin.from("kc_official_badge_challenges")
      .insert({
        requested_by: ownerId,
        target_user_id: ownerId,
        application_id: null,
        action: "grant",
        target_name: targetName,
        expires_at: new Date(now + 10 * 60_000).toISOString(),
      }).select("id,expires_at").single();
    if (challengeError || !challenge) return json({ error: "Could not prepare the Official account verification." }, 500);

    // The owner self-verification route deliberately uses the existing
    // Recovery OTP template because the project's Reset Password code email
    // is already confirmed to deliver. The code is only verified below;
    // this flow never calls updateUser({ password }) or changes the password.
    console.info("official_badge_otp_send_started", {
      action: "owner_self_grant",
      challenge_id: challenge.id,
      route: "owner_self",
      template: "recovery",
    });
    const authClient = createIsolatedAuthClient(url, key);
    const { error: sendError } = await authClient.auth.resetPasswordForEmail(OFFICIAL_EMAIL);
    if (sendError) {
      console.error("official_badge_otp_send_failed", {
        action: "owner_self_grant",
        challenge_id: challenge.id,
        route: "owner_self",
        code: (sendError as any).code || null,
        message: sendError.message || "unknown_error",
      });
      await admin.from("kc_official_badge_challenges").update({ expires_at: new Date().toISOString() }).eq("id", challenge.id);
      return json({ error: sendError.message || "Could not send a code to Guftin Official email." }, 502);
    }
    console.info("official_badge_otp_send_accepted", {
      action: "owner_self_grant",
      challenge_id: challenge.id,
      route: "owner_self",
      template: "recovery",
    });
    return json({
      challenge_id: challenge.id,
      target_name: targetName,
      mode: "grant",
      expires_at: challenge.expires_at,
      email_hint: "guft***@gmail.com",
      self_verification: true,
    });
  }

  if (body.action === "request") {
    if (!isUuid(body.target_user_id) || (body.mode !== "grant" && body.mode !== "revoke")) {
      return json({ error: "Select a member and choose grant or revoke." }, 400);
    }
    if (body.target_user_id === ownerId) return json({ error: "The owner's own Official identity cannot be changed." }, 400);

    let applicationId: string | null = null;
    if (body.application_id !== undefined && body.application_id !== null) {
      if (!isUuid(body.application_id)) return json({ error: "The application reference is invalid." }, 400);
      const { data: application, error: applicationError } = await admin.from("kc_official_badge_applications")
        .select("id,user_id,application_action,status")
        .eq("id", body.application_id).maybeSingle();
      if (applicationError || !application) return json({ error: "The badge application could not be found." }, 404);
      if (application.user_id !== body.target_user_id ||
          application.application_action !== body.mode ||
          application.status !== "verified_pending_badge") {
        return json({ error: "The application must be reviewed and verified before the final badge check." }, 409);
      }
      applicationId = application.id;
    }

    const { data: target, error: targetError } = await admin.from("kc_profiles")
      .select("id,display_name,username").eq("id", body.target_user_id).maybeSingle();
    if (targetError || !target) return json({ error: "The selected Guftin member was not found." }, 404);

    const { data: badge, error: badgeError } = await admin.from("kc_official_badges")
      .select("user_id").eq("user_id", body.target_user_id).is("revoked_at", null).maybeSingle();
    if (badgeError) return json({ error: "Could not check the member's badge status." }, 500);
    if (body.mode === "grant" && badge) return json({ error: "This member already has an Official badge." }, 409);
    if (body.mode === "revoke" && !badge) return json({ error: "This member does not currently have the Official badge." }, 409);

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
        application_id: applicationId,
        action: body.mode,
        target_name: targetName,
        expires_at: new Date(now + 10 * 60_000).toISOString(),
      }).select("id,expires_at").single();
    if (challengeError || !challenge) return json({ error: "Could not prepare the verification request." }, 500);

    // Use the same Recovery OTP route as owner self-verification. This removes
    // the former split where member badge actions depended on the Magic Link
    // template while the owner flow depended on the Reset Password template.
    console.info("official_badge_otp_send_started", {
      action: body.mode,
      challenge_id: challenge.id,
      route: "member_badge",
      template: "recovery",
    });
    const authClient = createIsolatedAuthClient(url, key);
    const { error: sendError } = await authClient.auth.resetPasswordForEmail(OFFICIAL_EMAIL);
    if (sendError) {
      console.error("official_badge_otp_send_failed", {
        action: body.mode,
        challenge_id: challenge.id,
        route: "member_badge",
        code: (sendError as any).code || null,
        message: sendError.message || "unknown_error",
      });
      await admin.from("kc_official_badge_challenges").update({ expires_at: new Date().toISOString() }).eq("id", challenge.id);
      return json({ error: sendError.message || "Could not send a code to Guftin Official email." }, 502);
    }
    console.info("official_badge_otp_send_accepted", {
      action: body.mode,
      challenge_id: challenge.id,
      route: "member_badge",
      template: "recovery",
    });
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
    const otpAccessToken = String(body.otp_access_token || "").trim();
    const passwordAccessToken = String(body.password_access_token || "").trim();
    if (otpAccessToken.length < 100 || otpAccessToken.length > 8192 ||
        passwordAccessToken.length < 100 || passwordAccessToken.length > 8192) {
      return json({ error: "Complete both the email-code and password verification first." }, 400);
    }

    const { data: challenge, error: challengeError } = await admin.from("kc_official_badge_challenges")
      .select("id,requested_by,target_user_id,application_id,action,target_name,created_at,expires_at,attempts,used_at")
      .eq("id", body.challenge_id).eq("requested_by", ownerId).maybeSingle();
    if (challengeError || !challenge) return json({ error: "Verification request not found." }, 404);
    if (challenge.used_at) return json({ error: "This request has already been used." }, 409);
    if (new Date(challenge.expires_at).getTime() <= Date.now()) return json({ error: "The verification request expired. Request a new code." }, 410);
    if (challenge.attempts >= 5) return json({ error: "Too many attempts. Request a new code." }, 429);

    // Supabase Auth validates each JWT signature. The amr claim then proves
    // that the email OTP and password were each freshly checked after request.
    const [otpAuth, passwordAuth] = await Promise.all([
      admin.auth.getUser(otpAccessToken),
      admin.auth.getUser(passwordAccessToken),
    ]);
    const otpUser = otpAuth.data?.user;
    const passwordUser = passwordAuth.data?.user;
    const challengeTime = Math.floor(new Date(challenge.created_at).getTime() / 1000);
    // Both email OTP verification paths mint an OTP-authenticated session.
    // The owner path uses the Recovery email template, but verifyOtp(type:
    // "recovery") still records the AMR method as "otp".
    const otpMethod = "otp";
    const otpFresh = !otpAuth.error && otpUser?.id === ownerId &&
      String(otpUser.email || "").toLowerCase() === OFFICIAL_EMAIL &&
      !!otpUser.email_confirmed_at &&
      hasFreshMethod(otpAccessToken, otpMethod, ownerId, OFFICIAL_EMAIL, challengeTime, url);
    const passwordFresh = !passwordAuth.error && passwordUser?.id === ownerId &&
      String(passwordUser.email || "").toLowerCase() === OFFICIAL_EMAIL &&
      !!passwordUser.email_confirmed_at &&
      hasFreshMethod(passwordAccessToken, "password", ownerId, OFFICIAL_EMAIL, challengeTime, url);

    if (!otpFresh || !passwordFresh) {
      await admin.from("kc_official_badge_challenges")
        .update({ attempts: Math.min(5, challenge.attempts + 1) })
        .eq("id", challenge.id).eq("attempts", challenge.attempts);
      return json({
        error: "The email code and Official password must both be freshly verified for the Guftin Official account. Please request a new code and try again.",
      }, 401);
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

    if (challenge.application_id) {
      const approved = challenge.action === "grant";
      const { error: applicationUpdateError } = await admin.from("kc_official_badge_applications")
        .update({
          status: approved ? "approved" : "removed",
          processed_at: new Date().toISOString(),
          decision_message: approved
            ? "Your Official badge application has been approved. Your Guftin account now has the Official badge."
            : "Your Official badge removal request has been completed. Your Official badge has been removed.",
        }).eq("id", challenge.application_id).eq("user_id", challenge.target_user_id);
      if (applicationUpdateError) return json({ error: "The badge changed but the application notice could not be saved." }, 500);
    }

    const { error: consumeError } = await admin.from("kc_official_badge_challenges")
      .update({ used_at: new Date().toISOString() }).eq("id", challenge.id).is("used_at", null);
    if (consumeError) return json({ error: "Badge action completed but its verification record could not be closed." }, 500);
    return json({
      success: true,
      target_user_id: challenge.target_user_id,
      target_name: challenge.target_name,
      action: challenge.action,
      application_id: challenge.application_id,
      message: challenge.action === "grant"
        ? "Your Official badge application has been approved."
        : "Your Official badge removal request has been completed.",
    });
  }

  return json({ error: "Unsupported action." }, 400);
});
