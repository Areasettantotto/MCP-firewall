create table public.policies (
  id uuid primary key default gen_random_uuid(),
  tool_pattern text not null unique check (length(btrim(tool_pattern)) between 1 and 128),
  action text not null check (action in ('allow', 'ask', 'block')),
  max_calls_per_min int not null default 30 check (max_calls_per_min between 1 and 100000),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index policies_enabled_idx on public.policies (created_at desc) where enabled;

create table public.pending_approvals (
  id uuid primary key default gen_random_uuid(),
  tool_name text not null,
  arguments_json jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','approved','rejected','timeout')),
  reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check ((status = 'pending') = (decided_at is null))
);
create index approvals_queue_idx on public.pending_approvals (created_at) where status = 'pending';

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  tool_name text not null,
  arguments_json jsonb not null,
  decision text not null check (decision in ('allow','ask','block','timeout')),
  latency_ms int not null check (latency_ms >= 0),
  is_error boolean not null default false,
  error_message text,
  created_at timestamptz not null default now()
);
create index audit_recent_idx on public.audit_logs (created_at desc);
create index audit_tool_idx on public.audit_logs (tool_name, created_at desc);

insert into public.policies (tool_pattern, action) values
  ('verifica_stato_ordine', 'allow'), ('cancella_ordine', 'ask');

alter table public.policies enable row level security;
alter table public.pending_approvals enable row level security;
alter table public.audit_logs enable row level security;
revoke all on public.policies, public.pending_approvals, public.audit_logs from public, anon, authenticated;
grant select,insert,update,delete on public.policies to authenticated;
grant select on public.pending_approvals, public.audit_logs to authenticated;
grant select on public.policies to service_role;
grant select,insert,update on public.pending_approvals to service_role;
grant insert on public.audit_logs to service_role;

create policy manage_rules on public.policies for all to authenticated
  using ((select auth.jwt()) -> 'app_metadata' ->> 'firewall_admin' = 'true')
  with check ((select auth.jwt()) -> 'app_metadata' ->> 'firewall_admin' = 'true');
create policy read_queue on public.pending_approvals for select to authenticated
  using ((select auth.jwt()) -> 'app_metadata' ->> 'firewall_admin' = 'true');
create policy read_audit on public.audit_logs for select to authenticated
  using ((select auth.jwt()) -> 'app_metadata' ->> 'firewall_admin' = 'true');

alter publication supabase_realtime add table public.pending_approvals, public.audit_logs, public.policies;
