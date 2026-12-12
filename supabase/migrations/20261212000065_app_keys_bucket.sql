-- Private bucket for restaurants' Android upload keys (made by the restaurant-app workflow on a restaurant's first build).
-- No policies: only the service role (fd-app-build function) can read or write it.
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit) values ('app-keys', 'app-keys', false, 1048576) on conflict (id) do nothing;
  end if;
end $$;
