// Shared Firebase Storage (private GCS objects) + Firebase Firestore REST API helpers
// used by `github-sync` (application data mirror) and `run-daily-backup` (verified daily backups).
//
// Security: Backup objects are uploaded WITHOUT `firebaseStorageDownloadTokens`, so the
// Firebase Storage bucket remains strictly private and objects are accessible ONLY to
// the authenticated GCP/Firebase service account.

import { loadServiceAccount } from "./load-service-account.ts";

const enc = new TextEncoder();

export interface LoadedServiceAccount {
  project_id?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

export async function loadFirebaseAdminContext(): Promise<{
  sa: LoadedServiceAccount;
  projectId: string;
  bucket: string;
  accessToken: string;
}> {
  const sa = (await loadServiceAccount()) as LoadedServiceAccount;
  const projectId =
    Deno.env.get("FIREBASE_PROJECT_ID")?.trim() ||
    Deno.env.get("VITE_FIREBASE_PROJECT_ID")?.trim() ||
    sa.project_id ||
    "taskflow-pro-by-vb-exports";
  const bucket =
    Deno.env.get("FIREBASE_STORAGE_BUCKET")?.trim() ||
    Deno.env.get("VITE_FIREBASE_STORAGE_BUCKET")?.trim() ||
    `${projectId}.firebasestorage.app`;

  const accessToken = await getGoogleServiceAccessToken(sa, [
    "https://www.googleapis.com/auth/devstorage.full_control",
    "https://www.googleapis.com/auth/datastore",
  ]);
  return { sa, projectId, bucket, accessToken };
}

export async function getGoogleServiceAccessToken(
  sa: LoadedServiceAccount,
  scopes: string[],
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: sa.client_email,
    scope: scopes.join(" "),
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };
  const signingInput = `${b64url(enc.encode(JSON.stringify(header)))}.${b64url(enc.encode(JSON.stringify(claim)))}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(signingInput));
  const jwt = `${signingInput}.${b64url(sig)}`;

  const resp = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant_type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!resp.ok) {
    throw new Error(`Google OAuth token exchange failed [${resp.status}]: ${await resp.text()}`);
  }
  const data = await resp.json();
  return String(data.access_token);
}

// ── Private GCS / Firebase Storage Object Helpers ────────────────────────────

export async function uploadPrivateObject(
  accessToken: string,
  bucket: string,
  objectPath: string,
  bytes: Uint8Array,
  contentType: string,
  customMetadata: Record<string, string> = {},
): Promise<{ name: string; size: number; generation?: string }> {
  const boundary = `tfp-bkp-${crypto.randomUUID()}`;
  const metadata = {
    name: objectPath,
    contentType,
    metadata: customMetadata, // Strictly NO firebaseStorageDownloadTokens -> private only!
  };
  const preamble = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const epilogue = enc.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(preamble.length + bytes.length + epilogue.length);
  body.set(preamble, 0);
  body.set(bytes, preamble.length);
  body.set(epilogue, preamble.length + bytes.length);

  const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=multipart`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Private bucket upload failed [${res.status}]: ${await res.text()}`);
  }
  const json = await res.json();
  return {
    name: String(json.name || objectPath),
    size: Number(json.size || bytes.byteLength),
    generation: json.generation ? String(json.generation) : undefined,
  };
}

export async function downloadPrivateObject(
  accessToken: string,
  bucket: string,
  objectPath: string,
): Promise<Uint8Array> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Private bucket download failed [${res.status}]: ${await res.text()}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function readPrivateJsonObject<T>(
  accessToken: string,
  bucket: string,
  objectPath: string,
): Promise<T | null> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Private bucket read failed [${res.status}]: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export async function deletePrivateObject(
  accessToken: string,
  bucket: string,
  objectPath: string,
): Promise<void> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 404) {
    console.warn(`Private bucket delete warning [${res.status}] for ${objectPath}`);
  }
}

// ── Firebase Firestore REST API Helpers ──────────────────────────────────────

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("stringValue" in val) return val.stringValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values || []).map((v) => fromFirestoreValue(v));
  }
  if ("mapValue" in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function fromFirestoreDocument(doc: {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  if (doc.name) {
    const segments = doc.name.split("/");
    out._firestore_id = segments[segments.length - 1];
  }
  return out;
}

/**
 * Mirror rows into Firebase Firestore `(default)` database using batch commits (up to 400 writes per commit).
 * Returns `"synced"` if Firestore accepted the writes, or `"not_provisioned"` / `"error:<msg>"` if unavailable.
 */
export async function mirrorCollectionToFirestore(
  accessToken: string,
  projectId: string,
  collectionName: string,
  rows: Array<Record<string, unknown> & { id: string }>,
  options?: { pruneStale?: boolean },
): Promise<{ status: "synced" | "not_provisioned" | "error"; written: number; deleted?: number; error?: string }> {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const commitUrl = `${base}:commit`;

  const allWrites: Array<Record<string, unknown>> = rows.map((row) => {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return {
      update: {
        name: `projects/${projectId}/databases/(default)/documents/${collectionName}/${encodeURIComponent(String(row.id))}`,
        fields,
      },
    };
  });

  let deleted = 0;
  if (options?.pruneStale) {
    const activeIds = new Set(rows.map((r) => encodeURIComponent(String(r.id))));
    let pageToken: string | undefined;
    while (true) {
      const url = new URL(`${base}/${encodeURIComponent(collectionName)}`);
      url.searchParams.set("pageSize", "300");
      url.searchParams.set("mask.fieldPaths", "__name__");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const listRes = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (listRes.status === 404) {
        return {
          status: "not_provisioned",
          written: 0,
          deleted: 0,
          error: "Firebase Firestore (default) database is not enabled in Firebase Console yet",
        };
      }
      if (!listRes.ok) {
        const errText = await listRes.text();
        if (/NOT_FOUND|database \(default\) does not exist|Cloud Firestore API has not been used/i.test(errText)) {
          return { status: "not_provisioned", written: 0, deleted: 0, error: errText.slice(0, 240) };
        }
        return {
          status: "error",
          written: 0,
          deleted: 0,
          error: `Firestore list failed [${listRes.status}]: ${errText.slice(0, 240)}`,
        };
      }
      const payload = await listRes.json();
      for (const doc of (payload.documents as Array<{ name?: string }> | undefined) || []) {
        const docName = String(doc.name || "");
        const docId = docName.split("/").pop() || "";
        if (docName && !activeIds.has(docId)) {
          allWrites.push({ delete: docName });
          deleted += 1;
        }
      }
      pageToken = payload.nextPageToken ? String(payload.nextPageToken) : undefined;
      if (!pageToken) break;
    }
  }

  if (allWrites.length === 0) return { status: "synced", written: 0, deleted: 0 };

  let written = 0;
  const BATCH_SIZE = 300;
  for (let i = 0; i < allWrites.length; i += BATCH_SIZE) {
    const writes = allWrites.slice(i, i + BATCH_SIZE);

    const res = await fetch(commitUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ writes }),
    });

    if (res.status === 404) {
      return {
        status: "not_provisioned",
        written,
        deleted,
        error: "Firebase Firestore (default) database is not enabled in Firebase Console yet",
      };
    }
    if (!res.ok) {
      const errText = await res.text();
      if (/NOT_FOUND|database \(default\) does not exist|Cloud Firestore API has not been used/i.test(errText)) {
        return { status: "not_provisioned", written, deleted, error: errText.slice(0, 240) };
      }
      return { status: "error", written, deleted, error: `Firestore commit failed [${res.status}]: ${errText.slice(0, 240)}` };
    }
    written += writes.filter((w) => "update" in w).length;
  }

  return { status: "synced", written, deleted };
}

/**
 * Export all documents across all root collections from Firebase Firestore `(default)` database.
 */
export async function exportFirestoreDatabase(
  accessToken: string,
  projectId: string,
  knownCollections: string[],
): Promise<{
  status: "exported" | "not_provisioned" | "error";
  collections: Record<string, Record<string, unknown>[]>;
  counts: Record<string, number>;
  error?: string;
}> {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;

  // Discover all root collection IDs dynamically (paginated), merged with knownCollections.
  const discovered = new Set<string>(knownCollections);
  try {
    let listPageToken: string | undefined;
    while (true) {
      const listIdsRes = await fetch(`${base}:listCollectionIds`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          pageSize: 100,
          ...(listPageToken ? { pageToken: listPageToken } : {}),
        }),
      });
      if (listIdsRes.status === 404) {
        return {
          status: "not_provisioned",
          collections: {},
          counts: {},
          error: "Firebase Firestore (default) database not provisioned",
        };
      }
      if (!listIdsRes.ok) {
        const txt = await listIdsRes.text();
        if (/NOT_FOUND|does not exist|Cloud Firestore API has not been used/i.test(txt)) {
          return { status: "not_provisioned", collections: {}, counts: {}, error: txt.slice(0, 240) };
        }
        return {
          status: "error",
          collections: {},
          counts: {},
          error: `Firestore listCollectionIds failed [${listIdsRes.status}]: ${txt.slice(0, 240)}`,
        };
      }
      const json = await listIdsRes.json();
      for (const cid of (json.collectionIds as string[] | undefined) || []) {
        discovered.add(cid);
      }
      listPageToken = json.nextPageToken ? String(json.nextPageToken) : undefined;
      if (!listPageToken) break;
    }
  } catch (err) {
    return {
      status: "error",
      collections: {},
      counts: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const collections: Record<string, Record<string, unknown>[]> = {};
  const counts: Record<string, number> = {};

  for (const col of discovered) {
    const docs: Record<string, unknown>[] = [];
    let pageToken: string | undefined;
    while (true) {
      const url = new URL(`${base}/${encodeURIComponent(col)}`);
      url.searchParams.set("pageSize", "300");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 404) {
        return {
          status: "not_provisioned",
          collections: {},
          counts: {},
          error: "Firebase Firestore (default) database not provisioned",
        };
      }
      if (!res.ok) {
        const txt = await res.text();
        if (/NOT_FOUND|does not exist|Cloud Firestore API has not been used/i.test(txt)) {
          return { status: "not_provisioned", collections: {}, counts: {}, error: txt.slice(0, 240) };
        }
        return {
          status: "error",
          collections,
          counts,
          error: `Firestore export failed for ${col} [${res.status}]: ${txt.slice(0, 200)}`,
        };
      }
      const payload = await res.json();
      for (const d of (payload.documents as Array<Record<string, unknown>> | undefined) || []) {
        docs.push(fromFirestoreDocument(d));
      }
      pageToken = payload.nextPageToken ? String(payload.nextPageToken) : undefined;
      if (!pageToken) break;
    }
    collections[col] = docs;
    counts[col] = docs.length;
  }

  return { status: "exported", collections, counts };
}
