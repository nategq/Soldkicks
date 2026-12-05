#!/usr/bin/env bash
# SoldKicks managed local backup utility
# Requires Linux, Python 3 and GnuPG. Supabase HTTPS credentials go in
# ~/.soldkicks-backup.env. --install-boot-sync can prompt for missing values.
# The AES256 key lives separately at ~/.config/soldkicks-backup/archive-key.
# Keep a private copy of that key. This is a logical export, not a Supabase restore.
set -euo pipefail
umask 077
exec python3 - "$0" "$@" <<'PY'
import argparse
from datetime import datetime, timedelta, timezone
import fcntl
from getpass import GetPassWarning, getpass
import hashlib
from http.client import HTTPException
import io
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener
import warnings

PROJECT = "aloahvgxogdhyflipppr"
ORIGIN = f"https://{PROJECT}.supabase.co"
SQL_URL = f"https://api.supabase.com/v1/projects/{PROJECT}/database/query/read-only"
HOME_DIR = Path.home()
ENV_FILE = HOME_DIR / ".soldkicks-backup.env"
BACKUPS = HOME_DIR / "soldkicks-backups"
CONFIG = HOME_DIR / ".config/soldkicks-backup"
KEY = CONFIG / "archive-key"
MARKER = ".soldkicks-backup.json"
FORMAT = "soldkicks-https-v1"
ENV_NAMES = ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN")
STAMP = "%Y-%m-%d_%H%M"
CHUNK = 1024 * 1024
SQL_LIMIT = 128 * CHUNK


class BackupError(Exception):
    pass


class RequestError(BackupError):
    def __init__(self, label, status):
        self.status = status
        super().__init__(f"{label} failed (HTTP {status}).")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise BackupError(f"{path} must be a private directory owned by you (mode 700).")


def read_private(path):
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "r", encoding="utf-8") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise BackupError(f"{path} must be a private file owned by you (mode 600).")
            return file.read()
    except FileNotFoundError:
        return ""


def atomic_write(path, content, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        staged = Path(file.name)
        try:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
            os.fchmod(file.fileno(), mode)
            os.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)


def private_input(prompt):
    try:
        with open("/dev/tty", "w") as terminal, warnings.catch_warnings():
            warnings.simplefilter("error", GetPassWarning)
            return getpass(prompt, stream=terminal).strip()
    except (OSError, GetPassWarning, EOFError):
        raise BackupError("Run setup from an interactive Linux terminal with hidden input available.") from None


def pasted_access_token(value):
    candidates = set(re.findall(r"(?<![A-Za-z0-9_-])sbp_[A-Za-z0-9_-]{32,128}(?![A-Za-z0-9_-])", value))
    return candidates.pop() if len(candidates) == 1 else ""


def confirmed_access_token(saved):
    token = pasted_access_token(saved)
    rejected = set()
    while True:
        if not token:
            value = private_input("SUPABASE_ACCESS_TOKEN (input is hidden): ")
            token = pasted_access_token(value)
            if not token:
                print("No complete Supabase access token was received. Copy the full token from Supabase and paste it here.", file=sys.stderr)
                continue
        if token not in rejected:
            try:
                rows = query(token, "select current_setting('transaction_read_only') as read_only")
            except RequestError as exc:
                if exc.status not in (401, 403):
                    raise
                rejected.add(token)
            else:
                if rows != [{"read_only": "on"}]:
                    raise BackupError("The Supabase connection did not confirm read-only access.")
                print("Supabase access token verified for the SoldKicks database.")
                return token
        print("Supabase rejected this token. Use a fresh token with Database set to Read only for Soldkicks Marketplace Preview.", file=sys.stderr)
        token = ""


def credentials(interactive):
    contents = read_private(ENV_FILE)
    values = {}
    lines = contents.splitlines()
    positions = {}
    for index, line in enumerate(lines):
        match = re.fullmatch(r"\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*", line)
        if not match or match[1] not in ENV_NAMES:
            continue
        name, value = match.groups()
        if name in values:
            raise BackupError(f"Keep only one {name} entry in {ENV_FILE}.")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[name] = value
        positions[name] = index
    if values.get("SUPABASE_URL", ORIGIN).rstrip("/") != ORIGIN:
        raise BackupError("The Supabase URL must match the production SoldKicks project.")
    service_name, token_name = ENV_NAMES[1:]
    service_key = values.get(service_name, "")
    access_token = values.get(token_name, "")
    if not interactive and (not service_key or not access_token):
        raise BackupError(f"Complete --install-boot-sync to enter the missing credentials privately in {ENV_FILE}.")
    while not re.fullmatch(r"[A-Za-z0-9_.-]+", service_key):
        if not interactive:
            raise BackupError(f"The service-role key in {ENV_FILE} is invalid.")
        service_key = private_input("SUPABASE_SERVICE_ROLE_KEY (input is hidden): ")
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", service_key):
            print("No valid key was received. Copy the service_role key from the project's Legacy API Keys tab.", file=sys.stderr)
    if interactive:
        access_token = confirmed_access_token(access_token)
    elif pasted_access_token(access_token) != access_token:
        raise BackupError(f"The access token in {ENV_FILE} is invalid. Rerun --install-boot-sync to replace it privately.")
    updated = {name: value for name, value in [(service_name, service_key), (token_name, access_token)]
               if values.get(name) != value}
    if "SUPABASE_URL" not in values:
        updated["SUPABASE_URL"] = ORIGIN
    for name, value in updated.items():
        entry = f"{name}={value}"
        if name in positions:
            lines[positions[name]] = entry
        else:
            lines.append(entry)
    if updated:
        atomic_write(ENV_FILE, ("\n".join(lines) + "\n").encode(), 0o600)
    return service_key, access_token


def open_https(url, headers, label, body=None):
    opener = build_opener(NoRedirect())
    for attempt in range(7):
        try:
            return opener.open(Request(url, data=body, headers=headers), timeout=40)
        except HTTPError as exc:
            code = exc.code
            exc.close()
            if code not in (408, 429, 500, 502, 503, 504) or attempt == 6:
                raise RequestError(label, code) from None
        except (URLError, TimeoutError):
            if attempt == 6:
                raise BackupError(f"{label} could not reach Supabase over HTTPS.") from None
        time.sleep(min(2 ** (attempt + 1), 25))
    raise AssertionError("unreachable")


def query(token, sql):
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    body = json.dumps({"query": sql, "disable_statement_timeout": False}).encode()
    with open_https(SQL_URL, headers, "Read-only database query", body) as response:
        raw = response.read(SQL_LIMIT + 1)
    if len(raw) > SQL_LIMIT:
        raise BackupError("The database query exceeded the local 128 MiB response limit.")
    result = json.loads(raw)
    if not isinstance(result, list) or any(not isinstance(row, dict) for row in result):
        raise BackupError("Supabase returned an unexpected database query result.")
    return result


INVENTORY = """
SELECT n.nspname AS schema_name, c.relname AS table_name,
       has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT')
         AND NOT row_security_active(c.oid) AS readable,
       (SELECT json_agg(json_build_array(a.attname, format_type(a.atttypid,a.atttypmod),
          a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON (d.adrelid,d.adnum)=(a.attrelid,a.attnum)
        WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('r','p') AND n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
"""

OBJECTS = """
SELECT bucket_id, name, version, metadata->>'size' AS bytes, metadata->>'eTag' AS etag
FROM storage.objects AS obj
WHERE coalesce((to_jsonb(obj)->>'is_delete_marker')::boolean,false) IS FALSE
  AND to_jsonb(obj)->>'archived_at' IS NULL
ORDER BY bucket_id COLLATE "C", name COLLATE "C"
"""

CATALOG = """
SELECT json_build_object(
 'read_only',current_setting('transaction_read_only'),
 'captured_at',statement_timestamp(),
 'server_version',current_setting('server_version'),
 'foreign_tables',(SELECT count(*) FROM pg_foreign_table),
 'large_objects',(SELECT count(*) FROM pg_largeobject_metadata),
 'schemas',(SELECT json_agg(json_build_object('name',nspname,'owner',pg_get_userbyid(nspowner),'acl',nspacl))
    FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema'),
 'roles',(SELECT json_agg(to_jsonb(r)-'rolpassword') FROM pg_roles r),
 'role_memberships',(SELECT json_agg(m) FROM pg_auth_members m),
 'extensions',(SELECT json_agg(e) FROM pg_extension e),
 'policies',(SELECT json_agg(p) FROM pg_policies p),
 'relations',(SELECT json_agg(json_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,
    'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
    'partition_bound',pg_get_expr(c.relpartbound,c.oid),
    'partition_key',CASE WHEN c.relkind='p' THEN pg_get_partkeydef(c.oid) END,
    'definition',CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,false) END))
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','S','c')),
 'constraints',(SELECT json_agg(json_build_object('table',c.conrelid::regclass::text,
    'name',c.conname,'definition',pg_get_constraintdef(c.oid,false),'validated',c.convalidated))
    FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'),
 'indexes',(SELECT json_agg(i) FROM pg_indexes i WHERE schemaname NOT LIKE 'pg_%' AND schemaname<>'information_schema'),
 'triggers',(SELECT json_agg(json_build_object('definition',pg_get_triggerdef(t.oid,false),'enabled',t.tgenabled))
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE NOT t.tgisinternal AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'),
 'routines',(SELECT json_agg(json_build_object('schema',n.nspname,'owner',pg_get_userbyid(p.proowner),
    'acl',p.proacl,'definition',pg_get_functiondef(p.oid)))
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE p.prokind IN ('f','p','w') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'),
 'sequences',(SELECT json_agg(s) FROM pg_sequences s WHERE schemaname NOT LIKE 'pg_%' AND schemaname<>'information_schema'),
 'official_drops',(SELECT json_agg(json_build_object('sku',l.style_code_sku,
    'price_cents',coalesce(l.buy_now_cents,l.price_cents),'stock',i.available_units) ORDER BY l.style_code_sku)
    FROM public.sneaker_listings l JOIN public.official_inventory i ON i.listing_id=l.id
    WHERE l.is_official AND l.status='active' AND i.enabled)
) AS catalog
"""


def db_snapshot(token):
    inventory = query(token, INVENTORY)
    if not inventory or not all(table["readable"] for table in inventory):
        raise BackupError("The read-only login cannot see every production table without row filtering.")

    def ident(name):
        return '"' + name.replace('"', '""') + '"'

    fragments = []
    for i, table in enumerate(inventory):
        relation = ".".join(ident(table[key]) for key in ("schema_name", "table_name"))
        fragments.append(f"SELECT {i}, count(*)::text, coalesce(json_agg(t::text),'[]'::json)::text FROM ONLY {relation} t")
    union = " UNION ALL ".join(fragments)
    sql = f"""
WITH snapshots(table_index,n,payload) AS ({union})
SELECT table_index,n,payload,encode(sha256(convert_to(payload,'UTF8')),'hex') AS digest FROM snapshots
UNION ALL SELECT -1,'0',payload,encode(sha256(convert_to(payload,'UTF8')),'hex')
FROM (
 SELECT json_build_object(
   'inventory',(SELECT json_agg(i ORDER BY i.schema_name COLLATE "C", i.table_name COLLATE "C") FROM ({INVENTORY}) i),
   'objects',(SELECT coalesce(json_agg(o ORDER BY o.bucket_id COLLATE "C", o.name COLLATE "C"),'[]') FROM ({OBJECTS}) o),
   'catalog',({CATALOG})
 )::text AS payload
) metadata
"""
    result = query(token, sql)
    records = {row["table_index"]: row for row in result}
    if len(result) != len(inventory) + 1 or set(records) != set(range(-1, len(inventory))):
        raise BackupError("The database response missed or repeated a table.")
    for row in result:
        if hashlib.sha256(row["payload"].encode()).hexdigest() != row["digest"]:
            raise BackupError("A database record digest failed verification.")
    metadata = json.loads(records[-1]["payload"])
    catalog = metadata["catalog"]
    if metadata["inventory"] != inventory or catalog["read_only"] != "on":
        raise BackupError("The database inventory changed or the read-only check failed.")
    if catalog["foreign_tables"] or catalog["large_objects"]:
        raise BackupError("The database now contains foreign tables or large objects outside this export format.")
    counts = {}
    for i, table in enumerate(inventory):
        row = records[i]
        data = json.loads(row["payload"])
        count = int(row["n"])
        if len(data) != count or not all(isinstance(value, str) for value in data):
            raise BackupError("A database row count or payload failed verification.")
        counts[table["schema_name"], table["table_name"]] = count
    required = {("auth", "users"), ("supabase_migrations", "schema_migrations"),
                ("public", "sneaker_catalog"), ("public", "footwear_library_metadata"),
                ("public", "official_inventory"), ("storage", "objects")}
    if not required.issubset(counts):
        raise BackupError("The snapshot is missing a required SoldKicks table.")
    report = {
        "tables": len(inventory), "rows": sum(counts.values()),
        "auth_accounts": counts["auth", "users"],
        "migrations": counts["supabase_migrations", "schema_migrations"],
        "catalog_rows": counts["public", "sneaker_catalog"],
        "official_drops": len(catalog["official_drops"] or []),
    }
    return {"format": FORMAT, "project": PROJECT, "snapshot": result}, metadata["objects"], report


def gpg_command():
    return ["gpg", "--homedir", str(CONFIG / "gpg"), "--no-options", "--batch", "--no-tty",
            "--pinentry-mode", "loopback", "--no-symkey-cache", "--passphrase-file", str(KEY)]


def streamed_digest(stream, destination=None):
    digest = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: stream.read(CHUNK), b""):
        digest.update(chunk)
        size += len(chunk)
        if destination:
            destination.write(chunk)
    return size, digest.hexdigest()


def encrypted_file(source, output):
    with subprocess.Popen(gpg_command() + ["--symmetric", "--cipher-algo", "AES256", "--output", str(output)],
                          stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as encrypt:
        try:
            original = streamed_digest(source, encrypt.stdin)
            encrypt.stdin.close()
        except BaseException:
            encrypt.kill()
            raise
        if encrypt.wait():
            raise BackupError("GPG could not encrypt a backup file.")
    with subprocess.Popen(gpg_command() + ["--decrypt", str(output)],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as decrypt:
        check = streamed_digest(decrypt.stdout)
        if decrypt.wait() or check != original:
            raise BackupError("An encrypted backup file failed read-back verification.")
    return original


def encrypted_json(obj, path):
    return encrypted_file(io.BytesIO(json.dumps(obj, ensure_ascii=True, separators=(",", ":")).encode()), path)


def prune_backups(now):
    cutoff = now - timedelta(days=30)
    for path in BACKUPS.iterdir():
        if path.is_symlink() or not path.is_dir() or not re.fullmatch(r"\d{4}-\d\d-\d\d_\d{4}", path.name):
            continue
        try:
            marker = json.loads(read_private(path / MARKER))
            created = datetime.fromisoformat(marker["created_at"])
            if marker["format"] == FORMAT and marker["project"] == PROJECT and created.strftime(STAMP) == path.name and created < cutoff:
                shutil.rmtree(path)
        except (BackupError, OSError, ValueError, KeyError, TypeError):
            continue


def backup(service_key, token):
    now = datetime.now(timezone.utc)
    target = BACKUPS / now.strftime(STAMP)
    if target.is_dir() and not target.is_symlink():
        marker_contents = read_private(target / MARKER)
        if marker_contents:
            marker = json.loads(marker_contents)
            if marker.get("format") == FORMAT and marker.get("project") == PROJECT:
                print(f"A verified backup already exists for this UTC minute: {target}")
                return
    if target.exists() or target.is_symlink():
        raise BackupError("An unrelated backup path already exists for this UTC minute.")
    snapshot, objects, report = db_snapshot(token)
    with tempfile.TemporaryDirectory(prefix=".incoming-", dir=BACKUPS) as temp:
        staged = Path(temp)
        encrypted_json(snapshot, staged / "database.json.gpg")
        media = staged / "storage"
        media.mkdir(mode=0o700)
        index = []
        headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}
        for i, item in enumerate(objects):
            bucket = quote(item["bucket_id"], safe="")
            name = quote(item["name"], safe="/")
            output = media / f"{i:06d}.gpg"
            uri = f"{ORIGIN}/storage/v1/object/authenticated/{bucket}/{name}"
            with open_https(uri, headers, f"Storage download {i + 1} of {len(objects)}") as source:
                size, digest = encrypted_file(source, output)
            if item["bytes"] is not None and size != int(item["bytes"]):
                raise BackupError("A Storage object did not match its database size.")
            index.append({"source": item, "file": f"storage/{output.name}", "bytes": size, "sha256": digest})
        if objects != query(token, OBJECTS):
            raise BackupError("Storage changed during the backup. The incomplete snapshot was discarded.")
        encrypted_json(index, staged / "storage-index.json.gpg")
        report.update(format=FORMAT, project=PROJECT, created_at=now.isoformat(), storage_objects=len(index))
        atomic_write(staged / MARKER, (json.dumps(report, indent=2) + "\n").encode(), 0o600)
        staged.rename(target)
    prune_backups(now)
    print(f"Verified encrypted backup: {target}")
    print(f"{report['tables']} tables, {report['rows']} rows and {report['storage_objects']} Storage files.")


def install_managed(path, data, mode, owner_marker):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or (path.exists() and owner_marker not in path.read_bytes().splitlines()[:3]):
        raise BackupError(f"Refusing to replace an unrelated file at {path}.")
    atomic_write(path, data, mode)


def install_boot(source):
    marker = b"# SoldKicks managed local backup utility"
    launcher = HOME_DIR / ".local/bin/soldkicks-backup"
    install_managed(launcher, source.read_bytes(), 0o700, marker)
    systemctl = shutil.which("systemctl")
    if systemctl and subprocess.run([systemctl, "--user", "show-environment"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
        units = HOME_DIR / ".config/systemd/user"
        service = b"""# SoldKicks managed local backup utility
[Unit]
Description=SoldKicks encrypted HTTPS backup

[Service]
Type=oneshot
ExecStart="%h/.local/bin/soldkicks-backup"
UMask=0077
"""
        timer = b"""# SoldKicks managed local backup utility
[Unit]
Description=Back up SoldKicks when the Linux user session starts

[Timer]
OnStartupSec=30s

[Install]
WantedBy=timers.target
"""
        install_managed(units / "soldkicks-backup.service", service, 0o600, marker)
        install_managed(units / "soldkicks-backup.timer", timer, 0o600, marker)
        subprocess.run([systemctl, "--user", "daemon-reload"], check=True)
        subprocess.run([systemctl, "--user", "enable", "--now", "soldkicks-backup.timer"], check=True)
        print("Installed the systemd user startup timer.")
        return
    cron = shutil.which("crontab")
    if not cron:
        raise BackupError("The encrypted backup succeeded. Startup scheduling needs a systemd user session or an installed cron service.")
    result = subprocess.run([cron, "-l"], capture_output=True, text=True, env={**os.environ, "LC_ALL": "C"})
    if result.returncode and not (result.returncode == 1 and "no crontab" in result.stderr.lower()):
        raise BackupError("Could not read the current crontab safely.")
    entry = '@reboot umask 077; "$HOME/.local/bin/soldkicks-backup" >>"$HOME/.config/soldkicks-backup/boot.log" 2>&1'
    if entry not in result.stdout.splitlines():
        subprocess.run([cron, "-"], input=result.stdout.rstrip("\n") + "\n" + marker.decode() + "\n" + entry + "\n",
                       text=True, check=True)
    print("Installed a cron @reboot entry. It runs when the Linux cron service starts.")


def main():
    parser = argparse.ArgumentParser(prog="soldkicks-backup", description="Create a read-only, encrypted SoldKicks HTTPS export.")
    parser.add_argument("--install-boot-sync", action="store_true",
                        help="Run a first backup and install a Linux user startup task.")
    args = parser.parse_args(sys.argv[2:])
    if not shutil.which("gpg"):
        raise BackupError("Install GnuPG (gpg) in Linux before running this backup.")
    private_dir(BACKUPS)
    private_dir(CONFIG)
    private_dir(CONFIG / "gpg")
    with os.fdopen(os.open(CONFIG / "lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600), "r+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if args.install_boot_sync:
                raise BackupError("A SoldKicks backup is already running. Start setup after it finishes.") from None
            print("A SoldKicks backup is already running.")
            return
        if not read_private(KEY):
            if any((entry / MARKER).is_file() for entry in BACKUPS.iterdir() if not entry.is_symlink() and entry.is_dir()):
                raise BackupError("The archive key is missing. Recover it before making another backup.")
            atomic_write(KEY, (secrets.token_hex(32) + "\n").encode(), 0o600)
        service_key, token = credentials(args.install_boot_sync)
        backup(service_key, token)
        if args.install_boot_sync:
            install_boot(Path(sys.argv[1]).resolve())
            print("On Chromebook, the Linux environment must be running. Keep the archive key in a separate private backup.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Backup setup stopped.", file=sys.stderr)
        sys.exit(130)
    except BackupError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
    except (OSError, HTTPException, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        print(f"SoldKicks backup stopped safely ({type(exc).__name__}).", file=sys.stderr)
        sys.exit(1)
PY
