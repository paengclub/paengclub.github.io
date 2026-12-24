// supabaseClient.js — the single shared Supabase client. Every feature imports
// `supabase` from here. Only the publishable (anon) key is here by design; all
// access is gated by row-level security on the tables (see ARCHITECTURE.md).
import { createClient } from "/lib/supabase.js";

const SUPABASE_URL = "https://zzxlzczjseeudhwjnwdm.supabase.co";
const SUPABASE_KEY = "sb_publishable_UwqLxFbT_61qsh4YVq6cyg_WdWGPEj-";

// where the sign-in is stored; the library's own default, named here because
// features/auth.js looks into it. Another name would sign everyone out.
export const SESSION_KEY = "sb-zzxlzczjseeudhwjnwdm-auth-token";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: SESSION_KEY } });
