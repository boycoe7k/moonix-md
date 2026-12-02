// lib/sportsapi.js — DaraTech "Runflix" sports API client (ported from movieApi.js).
// Needs an API key in APIMOVIE_KEY (see https://daratech.org — contact below). Without it the sports
// commands answer with setup instructions instead of failing silently.
const axios = require("axios");

const API_BASE = "https://apimovie.runflix.name.ng";
const CONTACT = "WhatsApp 08100785677 (https://wa.me/2348100785677)";
const DEFAULT_TIMEOUT_MS = 30000;

function getKey() {
  const value = String(process.env.APIMOVIE_KEY || "").trim();
  if (!value) {
    throw new Error(`APIMOVIE_KEY is not set. Add APIMOVIE_KEY=your_key to the bot's environment. To get a key, contact DaraTech on ${CONTACT}.`);
  }
  return value;
}

function buildUrl(pathAndQuery) {
  const route = String(pathAndQuery || "");
  if (!route.startsWith("/")) throw new Error("Sports API paths must start with /.");
  const url = new URL(`${API_BASE}${route}`);
  url.searchParams.set("apikey", getKey());
  return url;
}

async function get(pathAndQuery, options = {}) {
  try {
    const { data } = await axios.get(buildUrl(pathAndQuery).toString(), { timeout: DEFAULT_TIMEOUT_MS, ...options });
    if (data?.success === false) {
      const error = new Error(data.error || data.message || "Sports API returned success:false.");
      error.code = "SPORTS_API_RESPONSE_ERROR";
      throw error;
    }
    return data;
  } catch (error) {
    const status = Number(error?.response?.status);
    if (status === 401 || status === 403) {
      throw new Error(`The sports API rejected your key (HTTP ${status}). Check APIMOVIE_KEY, or contact DaraTech on ${CONTACT} to get or renew a key.`);
    }
    throw error;
  }
}

module.exports = { get, getKey, API_BASE, hasKey: () => Boolean(String(process.env.APIMOVIE_KEY || "").trim()) };
