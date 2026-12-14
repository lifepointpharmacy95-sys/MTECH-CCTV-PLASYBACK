---
name: Branch camera archive
description: Life Point's branch-local go2rtc archive and browser-direct camera topology.
---

For Life Point Pharmacy's VMS, there is no physical DVR/NVR. Standalone Hikvision and EZVIZ cameras are bridged by go2rtc on Windows PCs at each branch. The branch PC owns continuous 15-minute MP4 segments and serves the index and recordings over HTTPS/Tailscale. Hikvision SD playback is an on-demand temporary go2rtc stream.

**Why:** the user specified this as the deployed camera topology and explicitly rejected a central video proxy.

**How to apply:** keep media and clip exports browser-direct to the branch PC. Keep operator access behind Supabase Auth, use Tailscale ACL for go2rtc WebSockets, and never put camera passwords in Supabase or Vercel configuration.
