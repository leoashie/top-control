import os from 'node:os'

export function listLanIPv4(): string[] {
  const nets = os.networkInterfaces()
  const found: string[] = []
  for (const entries of Object.values(nets)) {
    if (!entries) continue
    for (const entry of entries) {
      const family = String(entry.family)
      if ((family === 'IPv4' || family === '4') && !entry.internal) {
        found.push(entry.address)
      }
    }
  }
  return found
}

export function buildLanUrls(port: number, pin: string): string[] {
  const ips = listLanIPv4()
  const hosts = ips.length > 0 ? ips : ['127.0.0.1']
  return hosts.map((ip) => `http://${ip}:${port}/?pin=${pin}`)
}
