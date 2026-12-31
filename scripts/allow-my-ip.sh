#!/bin/sh
# Writes this connection's public address to terraform/ip.auto.tfvars, which
# is gitignored. IPv6 is saved as a /64, because devices at home each have
# their own address in that range and change it often.
set -eu
cd "$(dirname "$0")/../terraform"

v4=$(curl -4 -fsS --max-time 8 https://icanhazip.com 2>/dev/null || true)
v6=$(curl -6 -fsS --max-time 8 https://icanhazip.com 2>/dev/null || true)
[ -n "$v4$v6" ] || { echo "Could not find your public address." >&2; exit 1; }

node - "$v4" "$v6" > ip.auto.tfvars.tmp <<'JS'
const { isIPv4, isIPv6 } = require("node:net");
const [v4, v6] = process.argv.slice(2).map((s) => s.trim());
const rules = [];
if (isIPv4(v4)) rules.push(`${v4}/32`);
if (isIPv6(v6)) {
  // The URL parser gives a canonical address; then expand it and keep 4 groups.
  const [head, tail] = new URL(`http://[${v6}]`).hostname.slice(1, -1).split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const all = tail === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  rules.push(`${all.slice(0, 4).join(":")}::/64`);
}
if (!rules.length) { console.error("The lookup did not return an address."); process.exit(1); }
console.log(`home_ips = ${JSON.stringify(rules)}`);
JS
mv ip.auto.tfvars.tmp ip.auto.tfvars
echo "Allowed: $(sed 's/home_ips = //' ip.auto.tfvars)"
