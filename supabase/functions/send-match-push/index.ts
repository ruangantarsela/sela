import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { send } from "jsr:@daaku/webpush@0.2.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PRIVATE_JWK = JSON.parse(Deno.env.get("VAPID_PRIVATE_JWK") || "{}");
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "https://sela-3dt.pages.dev";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Supabase Database Webhook should send its service-key Authorization header.
  if (req.headers.get("authorization") !== `Bearer ${SERVICE_ROLE_KEY}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const payload = await req.json();
    const match = payload?.record;

    if (
      payload?.type !== "INSERT" ||
      payload?.table !== "matches" ||
      match?.status !== "active" ||
      !match?.user_one ||
      !match?.user_two
    ) {
      return Response.json({ skipped: true });
    }

    // Do not send a stale notification if the match ended before this webhook ran.
    const { data: currentMatch, error: matchError } = await supabase
      .from("matches")
      .select("status")
      .eq("id", match.id)
      .maybeSingle();

    if (matchError) throw matchError;
    if (!currentMatch || currentMatch.status !== "active") {
      return Response.json({ skipped: true, reason: "match is no longer active" });
    }

    const userIds = [match.user_one, match.user_two];
    const { data: subscriptions, error: subscriptionError } = await supabase
      .from("push_subscriptions")
      .select("user_id, endpoint, subscription, language")
      .in("user_id", userIds)
      .eq("searching", true);

    if (subscriptionError) throw subscriptionError;
    if (!subscriptions?.length) return Response.json({ sent: 0 });

    const results = await Promise.allSettled(subscriptions.map(async (item) => {
      const isEnglish = item.language === "en";
      const notification = {
        title: "sela",
        body: isEnglish
          ? "you found someone new to talk to."
          : "kamu menemukan teman ngobrol baru.",
        url: "/?open-match=1",
        tag: "sela-match"
      };

      try {
        await send(item.subscription, JSON.stringify(notification), {
          vapid: VAPID_PRIVATE_JWK,
          subscriber: VAPID_SUBJECT,
          ttl: 300,
          urgency: "high"
        });
        return { user_id: item.user_id, sent: true };
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("endpoint", item.endpoint);
        }
        throw error;
      }
    }));

    const sent = results.filter(result => result.status === "fulfilled").length;
    const failed = results.length - sent;
    console.log("[sela] match push results", { sent, failed });
    return Response.json({ sent, failed });
  } catch (error) {
    console.error("[sela] send-match-push:", error);
    return Response.json({ error: String(error) }, { status: 500 });
  }
});
