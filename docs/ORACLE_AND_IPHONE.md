# Flightbook: Oracle Cloud to the iPhone Home Screen

Flightbook runs on your phone. The VM serves a set of static files; it does **not** store or sync your flight log. Build on your Mac so the VM needs neither Node nor a database. Choose the permanent HTTPS address **before** entering or importing any flights. Different hostnames, browser profiles, installations, or devices can have different local databases.

## 1. Create one Always Free VM

1. Sign into Oracle Cloud. In your **home region**, open **Compute → Instances → Create instance**. Choose an Always Free–eligible Canonical Ubuntu LTS platform image. Add the **public** half of your SSH key; keep the private key on your Mac.
2. Select `VM.Standard.A1.Flex` (Arm). If no other A1 instances use the allowance, choose **2 OCPUs / 12 GB RAM total**, and the default boot volume (roughly 50 GB). Oracle currently lists **1,500 OCPU-hours and 9,000 GB-hours/month** across A1s, and **200 GB total** across eligible home-region boot/block volumes. Count existing volumes, backups and instances; don't assume each VM gets the full allowance. Avoid larger shapes, paid images, volume performance upgrades, load balancers and managed databases. Check the current console eligibility and limits before creating anything. If A1 is unavailable, try another availability domain in the same home region or try later. A `VM.Standard.E2.1.Micro` (AMD/x86, 1 GB RAM, up to two per tenancy) can serve this static app, but is not a good assumption for Aperture. [Always Free resources and limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
3. Choose a public subnet and enable **public IPv4** on the network interface. The subnet must route `0.0.0.0/0` through an Internet Gateway. Use the launch wizard or an existing VCN with that setup. At the security list/NSG, permit stateful TCP **22 only from your Mac's current public IPv4 /32**. Narrow any existing broader SSH rule too; adding a narrower rule does not revoke a broader one. Allow normal outbound connections. For the public-domain option below, also allow inbound TCP **80 and 443**. For the private option, omit those public rules. [Oracle first-instance guide](https://docs.oracle.com/en-us/iaas/Content/Compute/tutorials/first-linux-instance/overview.htm) · [Connect by SSH](https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/connect-to-linux-instance.htm)
4. Wait for **Running**, note the public IP, and SSH from the Mac: `ssh -i ~/.ssh/oci_flightbook ubuntu@YOUR_VM_IP` (use your own key path; `chmod 600` the private-key file if needed). Verify the SSH host identity on first connection. Install the stable **Caddy** Ubuntu package using the [official installation instructions](https://caddyserver.com/docs/install#debian-ubuntu-raspbian). Do not install Apache alongside it.

The promotional trial is different from Always Free. Stay on the free account and within the published quota rather than relying on trial credits or upgrading to obtain capacity. Oracle can reclaim an idle free instance. Keep this runbook, source commit, and backups outside the VM. [Oracle Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm)

## 2. Build and upload a release from your Mac

Use a clean checkout at the **published PWA commit** from the handoff, not the original iOS commit. Replace uppercase placeholders. A private repository requires your own GitHub access on the Mac; no GitHub token goes on the VM.

```sh
git clone https://github.com/baiweicheng/flight-history-app.git
cd flight-history-app
git checkout PUBLISHED_PWA_COMMIT
node --version                         # Node 22.12+; Node 24 works
npm ci && npm test && npm run build
test -s dist/index.html
```

The following commands publish **only** `dist/`. Run on the Mac in the repository you just built. On later updates, check out the new PWA commit, rebuild and repeat. Each successful release gets its own directory; an incomplete upload isn't served.

```sh
REL=$(git rev-parse --short=12 HEAD)
KEY="$HOME/.ssh/oci_flightbook"          # change to your private key
DEST="ubuntu@YOUR_VM_IP"                # use the IPv4 from the Console
COPYFILE_DISABLE=1 tar -czf "/tmp/flightbook-$REL.tgz" -C dist .
scp -i "$KEY" "/tmp/flightbook-$REL.tgz" "$DEST:flightbook-$REL.tgz"
ssh -i "$KEY" "$DEST" bash -s -- "$REL" <<'REMOTE'
set -eu
rel=$1
base=/srv/flightbook
sudo install -d -m 755 "$base/releases"
if ! sudo test -d "$base/releases/$rel"; then
  tmp=$(sudo mktemp -d "$base/releases/upload.XXXXXXXX")
  sudo tar --no-same-owner -xzf "$HOME/flightbook-$rel.tgz" -C "$tmp"
  sudo test -s "$tmp/index.html"
  sudo chmod -R a+rX "$tmp"
  sudo mv "$tmp" "$base/releases/$rel"
fi
sudo ln -sfnT "$base/releases/$rel" "$base/current.new"
sudo mv -Tf "$base/current.new" "$base/current"
REMOTE
```

## 3. Choose one address and serve over HTTPS

**A. An existing domain.** At your DNS provider set an A record such as `flightbook.example.com` to the VM's public IPv4. Use an AAAA record only if IPv6 routing and firewall access actually work. Do not buy a domain solely for this if you'd prefer option B. On the public path allow TCP 80/443 in **both** OCI and the instance firewall. OCI Ubuntu images can use iptables even when UFW is off. Inspect with `sudo iptables -L INPUT -n --line-numbers`; add 80/443 before any broad inbound reject. On the stock Ubuntu **iptables-based** image this adds only the two web ports and preserves existing SSH and Oracle rules:

```sh
sudo iptables -C INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT ||
  sudo iptables -I INPUT 1 -p tcp -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save
```

Use the image's existing persistence mechanism if different; don't flush rules or enable a competing firewall. [Oracle's Ubuntu networking example](https://docs.oracle.com/en-us/iaas/Content/developer/apache-on-ubuntu/01oci-ubuntu-apache-summary.htm)

On the VM, use `sudoedit /etc/caddy/Caddyfile` and **append a site block**; leave other apps' blocks intact. Replace the hostname. Caddy serves only the built app. HTML navigation falls back to the entry point, but missing script or data requests do not.

```caddyfile
flightbook.example.com {
    root * /srv/flightbook/current
    encode zstd gzip
    @page {
        method GET HEAD
        header Accept *text/html*
        path_regexp navigation ^/[^.]*$
        not path /assets/* /data/* /icons/*
    }
    rewrite @page /index.html
    header Cache-Control "no-cache"
    header X-Content-Type-Options nosniff
    file_server
}
```

On the VM run `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl enable --now caddy && sudo systemctl reload caddy`. From the Mac, `curl -I https://flightbook.example.com/` should return 200 without ignoring certificate errors. HTTP should redirect to HTTPS. If not, check DNS, both firewalls and `sudo journalctl -u caddy -n 60`. Keep the Caddy service's certificate storage across restarts. [How Caddy obtains and renews certificates](https://caddyserver.com/docs/automatic-https)

The public address makes **the app shell** reachable to anyone with the URL. No personal backup or key belongs anywhere in `dist/`, `public/` or `/srv/flightbook/`. Never expose the Vite development/preview server.

**B. Private, no purchased domain.** Install [Tailscale](https://tailscale.com/download) on the VM and iPhone, sign both into your own tailnet and enable MagicDNS/HTTPS certificates. With a personal deployment, check the [current Personal free plan](https://tailscale.com/pricing). In the block above, replace the first line with `http://127.0.0.1:8088 {` and put `bind 127.0.0.1` on the next line. Validate/reload Caddy as above. On the VM run `sudo tailscale serve --bg http://127.0.0.1:8088`, then `tailscale serve status`. With the VPN connected, open its printed **HTTPS** address on the iPhone. Use **Serve, not Funnel**; no public 80/443 opening or public DNS record is required. Keep this hostname stable. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

## 4. Install on iPhone and bring over the log

1. If you use the old native app, **before deleting anything**, open its **Settings → Backup & export → Export lossless backup** and save the JSON in a trusted Files location. Keep a separate copy. CSV is for spreadsheets and cannot restore IDs, snapshots and provenance.
2. Use ordinary Safari, **not a Private Browsing tab**, to open the **final HTTPS address**. A private session is not a durable home for your flight log or offline files. Open the page menu → **Share** (or tap Share directly) → **Add to Home Screen**. Turn **Open as Web App** on where shown, then tap **Add**. If the action is missing, scroll down to **Edit Actions**. No paid Apple developer membership, signing, or App Store submission is needed. [Apple's iPhone guide](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
3. Launch from the **new Home Screen icon**, online, and let the app finish preparing offline data. Import the native JSON **in the installed app**, not first in a Safari tab: **Settings → Backup & export → Import backup**, choose the JSON file, review the preview, select **Merge** on an empty log, and confirm **Restore**. If there are already entries, back them up first; Merge keeps existing entries with conflicting IDs, while Replace replaces the log. Compare count, local dates, distances, airborne times, and one corrected entry against the native app before retiring it.
4. After import and after significant edits, export a fresh JSON to a trusted place **outside** Flightbook. Device loss, website-data clearing or eviction can remove local data; a VM backup does not back up your phone. **Export before changing hostname, browser/profile or removing the Home Screen app.** Restore from JSON in the new installation; a Mac browser or second phone is not automatic sync. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Acceptance and ongoing operation

- **On the VM / from a second device:** final HTTPS hostname loads with no warning; service survives restart; missing assets return 404; no Git, source project, private backup or environment files are served.
- **On the iPhone:** icon opens without normal Safari chrome. Add a clearly marked test trip, edit it, force-close/reopen, and verify the edit. Confirm Overview, Flights, Map and Annual all reflect it. After the app reports offline readiness, turn on Airplane Mode with Wi-Fi off, relaunch from the icon, and check the flight list, route map, a search and the annual view. Delete the test trip and make a fresh backup. Keep the source native app until this passes.
- **Update/rollback:** export a backup and finish active edits first. Upload a new clean release as in step 2. Bring Flightbook online, save your edits, close other Flightbook tabs/windows, and choose **Settings → Install app update** if shown. The update reloads the requesting window only. If an earlier release stays open or has no update control, finish your edits, close all its windows, and relaunch online. Confirm **Ready for offline use on this device** in Settings before going offline. Keep the previous release. To roll back static files, point `/srv/flightbook/current.new` at that previous release and atomically `mv -Tf` it onto `current` (same procedure as above); reopen the app online to pick up its service worker. A server rollback does **not** revert IndexedDB changes. Do not clear iPhone storage to retry an update unless you have a verified off-device backup.
- **Future Aperture:** reuse the VM and its Caddy process, **not** Flightbook's origin, web root, service account, database, or credentials. Give Aperture its own hostname and private backend/service; keep broker/admin endpoints, database and internal ports off the public internet. Verify dependency support on Arm, then measure RAM/CPU/disk during ingestion and backtests. Idle Always Free instances can be reclaimed; this setup is not an availability promise or approval for live trading. Aperture's existing local-only deployment needs a separate security, recovery and capacity review.
