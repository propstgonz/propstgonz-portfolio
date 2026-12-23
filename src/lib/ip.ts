import type { APIContext } from 'astro';
import { BlockList, isIP } from 'node:net';

// ::ffff:192.168.1.5 is the IPv4 address 192.168.1.5
function plain(ip: string): string {
  return ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
}

export function resolveClientIp({ request, clientAddress }: Pick<APIContext, 'request' | 'clientAddress'>): string {
  const chain = request.headers.get('x-forwarded-for')?.split(',') ?? [];
  const forwarded = chain.at(-1)?.trim();

  if (forwarded && isIP(forwarded)) return plain(forwarded);

  try {
    if (clientAddress && isIP(clientAddress)) return plain(clientAddress);
  } catch {
  }

  return 'unknown';
}

// One bad entry and nobody gets in: a typo must not open more than intended
function parseNetworks(text: string): BlockList | null {
  const list = new BlockList();
  const entries = text.split(',').map((e) => e.trim()).filter(Boolean);

  for (const entry of entries) {
    const [address, prefix, ...rest] = entry.split('/');
    const version = isIP(address);
    const bits = version === 4 ? 32 : 128;
    if (!version || rest.length || !/^\d+$/.test(prefix ?? '') || Number(prefix) > bits) {
      console.warn(`[lan] LAN_NETWORKS has a wrong entry ("${entry}"): nobody can open the panel`);
      return null;
    }
    list.addSubnet(address, Number(prefix), version === 4 ? 'ipv4' : 'ipv6');
  }

  if (!entries.length) {
    console.warn('[lan] LAN_NETWORKS is empty: nobody can open the panel');
    return null;
  }
  return list;
}

let parsed: { text: string; list: BlockList | null } | undefined;

/** Is this IP inside one of the networks of LAN_NETWORKS ("10.0.0.0/8,fd00::/8")? */
export function isLanIp(ip: string, networks = ''): boolean {
  if (parsed?.text !== networks) parsed = { text: networks, list: parseNetworks(networks) };
  const version = isIP(plain(ip));
  if (!version || !parsed.list) return false;
  return parsed.list.check(plain(ip), version === 4 ? 'ipv4' : 'ipv6');
}
