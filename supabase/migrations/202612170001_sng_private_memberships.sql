create table if not exists public.sng_private_memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  status text not null default 'inactive',
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.sng_private_memberships enable row level security;

drop policy if exists "Members can read their own SNG PRIVATE status" on public.sng_private_memberships;
create policy "Members can read their own SNG PRIVATE status"
on public.sng_private_memberships for select
to authenticated
using (auth.uid() = user_id);

-- No client INSERT/UPDATE/DELETE policies: only the Edge Function using the service role writes membership status.
