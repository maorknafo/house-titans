-- Minimal stand-in for the parts of Supabase the game uses, for local tests only.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema realtime;
create table realtime.messages (id bigserial, topic text, extension text, payload jsonb, event text, private boolean);
create function realtime.topic() returns text language sql as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as
$$ select pg_notify('rt', jsonb_build_object('topic', topic, 'event', event, 'payload', payload)::text) $$;
