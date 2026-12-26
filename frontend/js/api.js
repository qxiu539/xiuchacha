/**
 * Backend HTTP API wrapper with automatic X-Client-Token header injection.
 */

import { getClientToken } from "./state.js";

function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("X-Client-Token")) {
    headers.set("X-Client-Token", getClientToken());
  }
  return fetch(url, { ...options, headers });
}

async function parseJsonSafe(resp) {
  return resp.json().catch(() => ({}));
}

export async function fetchPresets() {
  const resp = await apiFetch("/api/presets");
  return resp.json();
}

export async function fetchAiStatus(probe = false) {
  const url = probe ? "/api/ai/status?probe=true" : "/api/ai/status";
  const resp = await apiFetch(url);
  return resp.json();
}

export async function parseQuoteForm(formData) {
  const resp = await apiFetch("/api/quote/parse", {
    method: "POST",
    body: formData,
  });
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}

export async function postAssess(payload) {
  const resp = await apiFetch("/api/assess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}

export async function fetchReferences(category = "") {
  const url = category
    ? `/api/references?category=${encodeURIComponent(category)}`
    : "/api/references";
  const resp = await apiFetch(url);
  return resp.json();
}

export async function fetchRecords(limit = 50) {
  const resp = await apiFetch(`/api/records?limit=${encodeURIComponent(limit)}`);
  return resp.json();
}

export async function fetchRecordDetail(recordId) {
  const resp = await apiFetch(`/api/records/${encodeURIComponent(recordId)}`);
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}

export async function deleteRecordById(recordId) {
  const resp = await apiFetch(`/api/records/${encodeURIComponent(recordId)}`, {
    method: "DELETE",
  });
  return resp.json();
}

export async function postSimulate(payload) {
  const resp = await apiFetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}

export async function postChat(payload) {
  const resp = await apiFetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}

export async function fetchFeedback(params = {}) {
  const qs = new URLSearchParams();
  if (params.category) qs.set("category", params.category);
  if (params.project) qs.set("project", params.project);
  if (params.city) qs.set("city", params.city);
  if (params.limit !== undefined && params.limit !== null && params.limit !== "") {
    qs.set("limit", String(params.limit));
  }
  const query = qs.toString();
  const url = query ? `/api/feedback?${query}` : "/api/feedback";
  const resp = await apiFetch(url);
  return resp.json();
}

export async function postFeedback(payload) {
  const resp = await apiFetch("/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(resp);
  return { ok: resp.ok, status: resp.status, data };
}
