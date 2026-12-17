import Stripe from "npm:stripe@17.7.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!stripeSecret || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
    return new Response("Server configuration missing", { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing Stripe signature", { status: 400 });

  const rawBody = await req.text();
  const stripe = new Stripe(stripeSecret, { apiVersion: "2025-02-24.acacia" });
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      webhookSecret,
      undefined,
      Stripe.createSubtleCryptoProvider()
    );
  } catch (_error) {
    return new Response("Invalid Stripe signature", { status: 400 });
  }

  const restHeaders = {
    "apikey": serviceRoleKey,
    "Authorization": `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
    "Prefer": "resolution=merge-duplicates,return=minimal",
  };
  const tableUrl = `${supabaseUrl}/rest/v1/sng_private_memberships`;

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== "subscription" || !session.subscription || !session.client_reference_id) {
        return new Response("Ignored: missing subscription or member reference", { status: 200 });
      }
      // client_reference_id is the authenticated Supabase user UUID added to the Payment Link URL.
      const userId = session.client_reference_id;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
        return new Response("Invalid member reference", { status: 400 });
      }
      const subscription = await stripe.subscriptions.retrieve(String(session.subscription));
      const active = subscription.status === "active" || subscription.status === "trialing";
      const response = await fetch(tableUrl, {
        method: "POST",
        headers: restHeaders,
        body: JSON.stringify({
          user_id: userId,
          stripe_customer_id: String(session.customer ?? ""),
          stripe_subscription_id: subscription.id,
          status: active ? subscription.status : "inactive",
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const status = event.type === "customer.subscription.deleted" ? "canceled" : subscription.status;
      const response = await fetch(`${tableUrl}?stripe_subscription_id=eq.${encodeURIComponent(subscription.id)}`, {
        method: "PATCH",
        headers: restHeaders,
        body: JSON.stringify({
          status,
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    }
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (_error) {
    return new Response("Webhook processing failed", { status: 500 });
  }
});
