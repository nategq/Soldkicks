"""Use only against a new disposable native PostgreSQL server on a private unix socket."""
import ctypes as C
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys, time

lib = C.CDLL("libpq.so.5")
def fn(name, output, *inputs):
    f = getattr(lib, name)
    f.restype, f.argtypes = output, inputs
    return f
V, S, I = C.c_void_p, C.c_char_p, C.c_int
connect = fn("PQconnectdb", V, S)
conn_status = fn("PQstatus", I, V)
finish = fn("PQfinish", None, V)
execute = fn("PQexec", V, V, S)
status = fn("PQresultStatus", I, V)
field = fn("PQgetvalue", S, V, I, I)
err = fn("PQresultErrorMessage", S, V)
clear = fn("PQclear", None, V)

sock = Path(sys.argv[1]).resolve()
repo = Path(sys.argv[2]).resolve()
assert sock.is_relative_to(Path("/tmp")) and sock.is_dir() and "'" not in str(sock)
params = f"host='{sock}' dbname=postgres user=localqa connect_timeout=3".encode()
def connection():
    c = connect(params)
    assert c and conn_status(c) == 0
    return c
def sql(c, query):
    r = execute(c, query.encode())
    assert r
    try:
        result = status(r)
        if result not in (1, 2):
            raise RuntimeError(err(r).decode())
        return field(r,0,0).decode() if result == 2 else ""
    finally:
        clear(r)

def uid(n):
    return f"00000000-0000-4000-8000-{n:012d}"
def quote(values):
    return ",".join(f"'{v}'" for v in values)
a,b,observer = connection(), connection(), connection()
try:
    assert sql(observer, "select (inet_client_addr() is null and current_user='localqa' and not exists(select from pg_namespace where nspname='soldkicks_ordinary_beta_review'))::text") == 'true'
    sql(observer, """
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles(id uuid primary key);
      create table public.sneaker_listings(
        id uuid primary key,seller_id uuid not null references public.marketplace_profiles(id),
        brand text not null default 'Fixture',model_name text not null default 'Test',
        price_cents integer not null default 25000,status text not null default 'active',
        is_official boolean not null default false,is_dropship boolean not null default false,
        listing_type text not null default 'buy_now',listing_group_id uuid,storefront_duration_seconds integer,
        product_category text not null default 'sneakers',stream_id uuid,ends_at timestamptz,high_bidder_id uuid,
        buy_now_cents integer,live_auto_payment boolean not null default false,moderated_at timestamptz
      );
      create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid);
      create function public.marketplace_user_trade_restricted(uuid) returns boolean language sql stable as $$select false$$;
      create function public.marketplace_listing_allows_new_trade(uuid,uuid) returns boolean language sql stable as $$select true$$;
    """)
    for f in [
        'migrations/20261212150000_ordinary_buy_now.sql',
        'release-candidates/soldkicks-ordinary-buy-now-beta-caps.sql',
        'release-candidates/soldkicks-ordinary-buy-now-beta-reservation-scope.sql',
    ]:
        sql(observer,(repo/'supabase'/f).read_text())
    sql(observer,"""
      create trigger ordinary_buy_now_beta_rehearsal_guard before insert on public.ordinary_buy_now_orders
        for each row execute function soldkicks_ordinary_beta_review.guard_new_hold();
      grant select,insert on public.sneaker_listings to service_role;
      grant execute on function public.reserve_ordinary_buy_now_cap_rehearsal(uuid,uuid) to service_role;
      update soldkicks_ordinary_beta_review.controls set intake_open=true where not livemode;
    """)
    for n in (1,2,3,8,9):
        sql(observer,f"insert into public.marketplace_profiles values ('{uid(n)}')")
    for n in (1,2,3):
        sql(observer,f"insert into public.ordinary_buy_now_sellers (user_id,stripe_account_id,terms_version,livemode,ready) values ({quote([uid(n), 'acct_fixture'+str(n),'fixture'])},false,true)")
        sql(observer,f"insert into soldkicks_ordinary_beta_review.invites values (false,{quote([uid(n),'acct_fixture'+str(n)])},true)")
    for listing,seller,price in [(11,1,25000),(12,1,25000),(13,2,25000),(21,2,25000),(22,3,25000)]:
        sql(observer,f"set role service_role; insert into public.sneaker_listings(id,seller_id,price_cents,ordinary_buy_now) values ({quote([uid(listing),uid(seller)])},{price},true); reset role")
    b_pid = int(sql(b,"select pg_backend_pid()"))
    a_pid = int(sql(a,"select pg_backend_pid()"))
    assert a_pid != b_pid
    for c in (a,b):
        sql(c,"set statement_timeout='8s'; set role service_role")
    def reserve(c,listing,buyer):
        return sql(c,f"select id from public.reserve_ordinary_buy_now_cap_rehearsal({quote([uid(listing),uid(buyer)])})")
    def race(first,second, expected_error):
        sql(a,'begin isolation level read committed')
        assert reserve(a,first,8)
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                work = pool.submit(reserve,b,second,9)
                until = time.monotonic()+4
                try:
                    while time.monotonic() < until:
                        if sql(observer,f"select ({a_pid}=any(pg_blocking_pids({b_pid})))::text") == 'true':
                            break
                        assert not work.done(), "second session completed before native lock contention"
                        time.sleep(.02)
                    else:
                        raise AssertionError("second connection did not wait on first transaction")
                finally:
                    sql(a,"commit")
                try:
                    work.result(timeout=4)
                except RuntimeError as e:
                    assert expected_error in str(e), str(e)
                else:
                    raise AssertionError('competing reservation succeeded')
        finally:
            sql(a,"rollback")
    race(11,12,'Ordinary beta checkout is unavailable')
    assert sql(observer,"select count(*) from public.ordinary_buy_now_orders")=='1'
    race(13,13,'This pair already has a checkout in progress')
    assert sql(observer,"select count(*) from public.ordinary_buy_now_orders")=='2'
    sql(observer,"update public.ordinary_buy_now_orders set state='void' where state='reserved'")
    # Tighten the total to one sale so separate sellers contend on aggregate capacity,
    # not their individual seller or listing locks.
    sql(observer,"update soldkicks_ordinary_beta_review.controls set max_platform_open_cents=25000")
    race(21,22,'Ordinary beta checkout is unavailable')
    assert sql(observer,"select count(*) from public.ordinary_buy_now_orders where state='reserved'")=='1'
    assert sql(observer,"select count(*) from soldkicks_ordinary_beta_review.reservation_context")=='0'
    print("Native PostgreSQL: observed two-session lock contention and one surviving reservation in same-seller, same-stock and separate-seller aggregate-cap races.")
finally:
    for c in (a,b,observer):
        finish(c)
