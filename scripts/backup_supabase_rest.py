#!/usr/bin/env python3
"""Export Supabase Auth user records and Storage bucket objects for encrypted backup.

Credentials are read only from environment variables and are never printed.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

PROJECT_REF = os.environ.get("SUPABASE_PROJECT_REF", "").strip()
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
ROOT = Path(sys.argv[1]).resolve()
BASE_URL = f"https://{PROJECT_REF}.supabase.co"
HEADERS = {
    "apikey": SERVICE_KEY,
    "Authorization": f"Bearer {SERVICE_KEY}",
}


def request_json(method: str, path: str, payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = dict(HEADERS)
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(BASE_URL + path, data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=90) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except HTTPError as exc:
        raise RuntimeError(f"Supabase API returned HTTP {exc.code} for {method} {path}") from None
    except URLError as exc:
        raise RuntimeError(f"Could not reach Supabase API for {method} {path}: {exc.reason}") from None


def write_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def scrub_auth_value(value):
    """Remove ephemeral credentials/tokens recursively before writing Auth export."""
    blocked = {
        "encrypted_password",
        "confirmation_token",
        "recovery_token",
        "email_change_token_new",
        "email_change_token_current",
        "phone_change_token",
        "reauthentication_token",
        "access_token",
        "refresh_token",
        "token",
        "secret",
    }
    if isinstance(value, dict):
        return {
            key: scrub_auth_value(val)
            for key, val in value.items()
            if key.lower() not in blocked
        }
    if isinstance(value, list):
        return [scrub_auth_value(item) for item in value]
    return value


def export_auth():
    out = ROOT / "auth" / "users.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    users = []
    page = 1
    per_page = 500
    while True:
        response = request_json("GET", f"/auth/v1/admin/users?page={page}&per_page={per_page}")
        batch = response.get("users", []) if isinstance(response, dict) else response
        if not isinstance(batch, list):
            raise RuntimeError("Unexpected Auth Admin API response shape.")
        users.extend(scrub_auth_value(batch))
        if len(batch) < per_page:
            break
        page += 1
    write_json(out, {
        "exported_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "count": len(users),
        "note": "User profile/auth metadata only. Password hashes, sessions, refresh tokens, and one-time tokens are intentionally excluded.",
        "users": users,
    })
    return len(users)


def export_bucket(bucket: dict):
    bucket_id = str(bucket["id"])
    bucket_dir = ROOT / "storage" / bucket_id
    bucket_dir.mkdir(parents=True, exist_ok=True)
    write_json(bucket_dir / "bucket-config.json", bucket)

    index = []
    seen_prefixes = set()
    downloaded = 0

    def walk(prefix: str):
        nonlocal downloaded
        if prefix in seen_prefixes:
            return
        seen_prefixes.add(prefix)
        offset = 0
        limit = 1000
        while True:
            payload = {
                "prefix": prefix,
                "limit": limit,
                "offset": offset,
                "sortBy": {"column": "name", "order": "asc"},
            }
            items = request_json(
                "POST",
                f"/storage/v1/object/list/{quote(bucket_id, safe='')}",
                payload,
            )
            if not isinstance(items, list):
                raise RuntimeError(f"Unexpected Storage list response for bucket {bucket_id}.")
            for item in items:
                name = str(item.get("name", ""))
                if not name or name in {".", ".."}:
                    continue
                full_path = f"{prefix}/{name}" if prefix else name
                record = {"path": full_path, "id": item.get("id"), "metadata": item.get("metadata"), "updated_at": item.get("updated_at"), "created_at": item.get("created_at"), "last_accessed_at": item.get("last_accessed_at")}
                index.append(record)

                # Storage list returns folders without an object id/metadata.
                if item.get("id") is None and item.get("metadata") is None:
                    walk(full_path)
                    continue

                target = bucket_dir / "objects" / full_path
                target.parent.mkdir(parents=True, exist_ok=True)
                encoded_path = quote(full_path, safe="/")
                req = Request(
                    BASE_URL + f"/storage/v1/object/{quote(bucket_id, safe='')}/{encoded_path}",
                    headers=HEADERS,
                    method="GET",
                )
                try:
                    with urlopen(req, timeout=180) as response, target.open("wb") as output:
                        while True:
                            chunk = response.read(1024 * 1024)
                            if not chunk:
                                break
                            output.write(chunk)
                except HTTPError as exc:
                    raise RuntimeError(f"Storage download failed with HTTP {exc.code} for {bucket_id}/{full_path}") from None
                except URLError as exc:
                    raise RuntimeError(f"Storage download failed for {bucket_id}/{full_path}: {exc.reason}") from None
                downloaded += 1

            if len(items) < limit:
                break
            offset += len(items)

    walk("")
    write_json(bucket_dir / "object-index.json", {
        "bucket": bucket_id,
        "object_count": downloaded,
        "items": index,
    })
    return downloaded, len(index)


def main():
    if not PROJECT_REF or not SERVICE_KEY:
        raise SystemExit("SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY are required.")
    ROOT.mkdir(parents=True, exist_ok=True)

    user_count = export_auth()
    buckets = request_json("GET", "/storage/v1/bucket")
    if not isinstance(buckets, list):
        raise RuntimeError("Unexpected Storage bucket-list response shape.")

    write_json(ROOT / "storage" / "buckets.json", {
        "exported_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "bucket_count": len(buckets),
        "buckets": buckets,
    })

    total_objects = 0
    bucket_summaries = []
    for bucket in buckets:
        count, index_count = export_bucket(bucket)
        total_objects += count
        bucket_summaries.append({"bucket": bucket.get("id"), "downloaded_objects": count, "indexed_items": index_count})

    write_json(ROOT / "REST-EXPORT-SUMMARY.json", {
        "exported_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "auth_user_records": user_count,
        "storage_buckets": len(buckets),
        "storage_objects_downloaded": total_objects,
        "bucket_summaries": bucket_summaries,
    })
    print(f"REST export complete: {user_count} Auth users, {len(buckets)} buckets, {total_objects} objects.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Backup export failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
