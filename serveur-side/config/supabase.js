import { createClient } from "@supabase/supabase-js";

let supabase;

const getProjectUrl = () => {
  if (process.env.SUPABASE_URL?.trim()) return process.env.SUPABASE_URL.trim();

  // Supabase pooler usernames use `postgres.<project-ref>`, which also
  // identifies the matching Storage/API URL when only DATABASE_URL is set.
  try {
    const databaseUrl = new URL(process.env.DATABASE_URL);
    const projectRef = decodeURIComponent(databaseUrl.username).match(/^postgres\.([a-z0-9]+)$/i)?.[1];
    if (projectRef && databaseUrl.hostname.endsWith(".pooler.supabase.com")) {
      return `https://${projectRef}.supabase.co`;
    }
  } catch {
    // Storage will report the missing configuration only when an upload is requested.
  }

  return "";
};

/** Create the optional Storage client only when an upload actually needs it. */
export const getSupabaseClient = () => {
  if (supabase) return supabase;

  const projectUrl = getProjectUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_KEY?.trim();
  if (!projectUrl || !serviceKey) {
    throw new Error(
      "Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_KEY in serveur-side/.env to enable image uploads."
    );
  }

  supabase = createClient(projectUrl, serviceKey);
  return supabase;
};
