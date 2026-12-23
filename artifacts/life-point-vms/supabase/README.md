# Supabase setup

1. Create or select a Supabase project.
2. Run `schema.sql` in that project's SQL editor. It creates the `branches`
   and `cameras` tables, seeds the seven branches and twenty reference cameras,
   and grants access only to signed-in users through row-level security. For an
   existing installation, run `migrations/20261213_recording_configuration.sql`
   then `migrations/20261214_authenticated_table_grants.sql`, followed by
   `migrations/20261221_branch_cascade_deletion.sql`. The latter allows
   authenticated branch deletion and removes that branch's camera records.
3. Enable email/password authentication, disable public sign-ups, and
   administrator-provision accounts only for operators who should manage the
   camera directory. With Supabase configured, the entire VMS UI requires a
   valid Supabase Auth session.
4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the Vercel project's
   environment variables (and in the local development environment).
5. On **Devices**, set each branch's Tailscale domain and HTTPS archive URL.
   Set each camera's stream key, brand, and local IP. Credentials are not
   stored in Supabase.
6. Run the branch PC archive service in `branch-pc/README.md` on every Windows
   PC. It reads camera feeds from that PC's local go2rtc RTSP server, writes
   15-minute MP4 segments to local disk, and serves a recording index plus
   signed, byte-range MP4 URLs directly over Tailscale.
7. The viewing browser must have Tailscale access to the branch. Configure the
   go2rtc API with TLS on port 1984 and allow browser cross-origin access.
   Hikvision SD fallback registers a temporary go2rtc stream and reads it over
   WebSocket. Both go2rtc requests use the branch Tailscale ACL: browser
   WebSockets cannot set an `Authorization` header, so do not require go2rtc
   Basic Auth for this browser flow.
8. For recording indexes and clip preparation, the branch archive service can
   use Tailscale ACL-only access or optional Basic Auth. Basic Auth credentials
   entered in Playback are kept in tab memory only. Configure the archive
   service's exact allowed browser origins; do not use `*` for its CORS policy.

For Vercel, deploy from the workspace root so the root `vercel.json` can run
the static app build and publish `artifacts/life-point-vms/dist/public`.

The anon/publishable key is designed for browser use. Do not use a Supabase
service-role key in this static frontend.

The Tailscale browser must be online for live video, archive playback, and
exports. None of those media bytes pass through Vercel or the Supabase database.
