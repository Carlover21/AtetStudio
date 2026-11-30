-- The website's admins (site/admin.html): who may create, delete and license users through the `admin` Edge
-- Function. The function runs with the service role and checks this table; the first admin is inserted by
-- installer/deploy_supabase.ps1 -AdminEmail, later ones from the page.

create table public.admins (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  email     text not null default '',
  added_at  timestamptz not null default now()
);

-- An admin may see who the admins are (the page shows it); nobody writes through the API.
alter table public.admins enable row level security;
create policy "admins read admins" on public.admins for select to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
revoke insert, update, delete on public.admins from anon, authenticated;
