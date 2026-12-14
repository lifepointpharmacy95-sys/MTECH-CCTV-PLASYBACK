# Branch PC recording and archive service

This service runs on each Windows branch PC beside go2rtc. It is not a Vercel
backend or video relay: FFmpeg records each local go2rtc RTSP stream to that
PC's disk, and the HTTP service gives the browser a JSON index and direct,
signed MP4 URLs. Clip exports are assembled locally by FFmpeg and downloaded
directly from that branch PC.

## Requirements

- Windows 10/11 or Windows Server, Node.js 20 or newer, and FFmpeg.
- FFprobe must also be installed (it ships with standard FFmpeg builds); the
  server uses it to report actual segment durations and avoid indexing partial
  files as full 15-minute recordings.
- go2rtc running on the same PC with an RTSP listener, normally
  `rtsp://127.0.0.1:8554`, and each configured camera stream key available there.
- Tailscale installed and connected on the branch PC and viewing devices.
- Tailscale Serve or an equivalent TLS endpoint exposing this service over
  HTTPS. Keep the service bound to loopback and do not expose its port publicly.

## Configure a branch

1. Copy `branch-archive.config.example.json` to
   `branch-archive.config.json`. Configure the branch's own cameras only:
   `streamKey` must match the local go2rtc key; `publicBaseUrl` must be the
   HTTPS Tailscale URL entered as the branch's archive URL in Devices.
2. Set `archiveRoot`, `ffmpegPath`, and `go2rtcRtspBase` for the PC. The
   recorder writes each stream under
   `archiveRoot/<camera_key>/YYYY-MM-DD/HH-MM.mp4`.
3. Replace the example CORS origins with the exact Vercel app origin and any
   Replit preview origin operators use. Do not use `*`.
4. Generate a signing key once on the branch PC and keep it in its machine
   environment, not in the JSON config or source control:

   ```powershell
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $bytes = New-Object byte[] 48
   $rng.GetBytes($bytes)
   [Environment]::SetEnvironmentVariable(
     'LIFEPOINT_ARCHIVE_SIGNING_KEY',
     [Convert]::ToBase64String($bytes),
     'Machine'
   )
   $rng.Dispose()
   $bytes = $null
   ```

5. If Basic Auth is required for the archive API, set
   `LIFEPOINT_ARCHIVE_USERNAME` and `LIFEPOINT_ARCHIVE_PASSWORD` as machine
   environment variables and set `requireBasicAuth` to `true`. Otherwise leave
   it `false` and restrict access with Tailscale ACLs. The UI keeps Basic Auth
   credentials in memory only and uses them for index/clip API requests. Signed
   media URLs expire after ten minutes.
6. Expose the loopback listener on HTTPS through Tailscale Serve, then start
   the service:

   ```powershell
   node .\server.mjs .\branch-archive.config.json
   ```

   Register that command as a Windows Scheduled Task at startup with restart
   on failure. The Node process starts and restarts one FFmpeg recorder for
   each configured camera.

The config example uses a 14-day retention policy. The service removes archive
segments older than that value; set the value to match the organization's
retention policy and available disk before starting. Exported clips are removed
after 24 hours.

## API contract

`GET /api/recordings?camera=<stream_key>&date=<YYYY-MM-DD>` returns:

```json
{
  "camera": "CAM-01",
  "date": "2026-12-13",
  "segments": [
    {
      "start": "2026-12-13T14:00:00.000Z",
      "end": "2026-12-13T14:15:00.000Z",
      "url": "https://branch-host.tailnet-name.ts.net/archive/CAM-01/2026-12-13/14-00.mp4?expires=...",
      "filename": "14-00.mp4",
      "durationSeconds": 900,
      "sizeBytes": 48200192
    }
  ]
}
```

The `url` is signed for two hours, same-origin to the branch archive host, and
supports HTTP byte ranges for smooth browser seeking. The index omits the
currently open segment until FFmpeg closes it.

`GET /api/clips?camera=<stream_key>&start=<ISO-8601>&end=<ISO-8601>` assembles
the selected time range as an MP4 on the branch PC and returns a signed direct
download URL. It rejects ranges with missing recordings instead of exporting a
misleading, shortened clip.

## Hikvision SD-card fallback

The web app registers a temporary go2rtc stream using `PUT /api/streams` and
Hikvision's `/Streaming/tracks/101` playback URI, then consumes it over
`wss://<branch-host>:1984/api/ws`. It deletes the temporary stream when the
operator stops playback or leaves the Playback screen. Configure go2rtc with
TLS and an API origin policy that permits the Vercel/preview app. Keep the API
reachable only over Tailscale.

A go2rtc configuration uses the equivalent of:

```yaml
rtsp:
  listen: ":8554"
api:
  listen: ""
  tls_listen: ":1984"
  tls_cert: "C:\\path\\to\\branch-host.crt"
  tls_key: "C:\\path\\to\\branch-host.key"
  origin: "*"
```

Use the branch host's valid Tailscale TLS certificate. go2rtc currently accepts
`*` as its cross-origin setting; do not publish or port-forward 1984 to the
internet. Restrict access to managed tailnet devices with Tailscale ACLs and
the Windows firewall.

The browser WebSocket API cannot set a Basic `Authorization` header. The SD
fallback's go2rtc REST and WebSocket requests therefore rely on the branch
Tailscale ACL; do not require go2rtc Basic Auth for this browser flow. The
camera's username/password is sent only to the branch PC in the temporary
stream registration URL, is not saved in Supabase or browser storage, and may
appear in browser network inspection or go2rtc request logs. Use a dedicated
read-only camera account and do not enable verbose request logging.

go2rtc's API origin setting supports `*`; if that setting is needed for
cross-origin browser access, network ACLs and firewall rules must keep port 1984
off the public internet. Restrict go2rtc API access to managed tailnet devices.

## Storage sizing

At a camera bitrate of 2 Mbit/s, one camera writes roughly 21.6 GB/day before
filesystem and container overhead. Multiply by the number of cameras on that
branch and the configured retention days when sizing the archive disk.
