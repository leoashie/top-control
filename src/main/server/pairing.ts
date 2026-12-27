import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  MAX_PIN_ATTEMPTS,
  PIN_LOCKOUT_MS,
  PIN_TTL_MS,
  type ConnectedDevice
} from '../../shared/protocol'

export interface SessionRecord {
  session: string
  device: ConnectedDevice
}

export class PairingService {
  pin: string
  pinExpiresAt: number
  private session: SessionRecord | null = null
  private failures = 0
  private lockedUntil = 0
  private readonly ipFailures = new Map<string, { count: number; lockedUntil: number }>()

  constructor(
    private readonly ttlMs = PIN_TTL_MS,
    private readonly now: () => number = () => Date.now()
  ) {
    this.pin = this.freshPin()
    this.pinExpiresAt = this.now() + this.ttlMs
  }

  private freshPin(): string {
    return String(randomInt(0, 10000)).padStart(4, '0')
  }

  rotateIfNeeded(): boolean {
    if (this.now() < this.pinExpiresAt) {
      return false
    }
    this.rotate()
    return true
  }

  rotate(): string {
    this.pin = this.freshPin()
    this.pinExpiresAt = this.now() + this.ttlMs
    this.failures = 0
    this.lockedUntil = 0
    return this.pin
  }

  getConnected(): ConnectedDevice | null {
    return this.session?.device ?? null
  }

  getSession(): string | null {
    return this.session?.session ?? null
  }

  disconnect(): void {
    this.session = null
  }

  validateSession(session: string | undefined | null): SessionRecord | null {
    if (!session || !this.session) {
      return null
    }
    const a = Buffer.from(session)
    const b = Buffer.from(this.session.session)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null
    }
    return this.session
  }

  pair(
    pin: string,
    deviceName: string,
    clientKey = 'local'
  ): { ok: true; session: string; device: ConnectedDevice } | { ok: false; error: string } {
    this.rotateIfNeeded()
    const ipState = this.ipFailures.get(clientKey) ?? { count: 0, lockedUntil: 0 }
    if (this.now() < this.lockedUntil || this.now() < ipState.lockedUntil) {
      return { ok: false, error: 'Too many attempts. Wait a moment and try again.' }
    }
    const expected = Buffer.from(this.pin)
    const received = Buffer.from(String(pin).padStart(4, '0').slice(0, 4))
    const match = expected.length === received.length && timingSafeEqual(expected, received)
    if (!match) {
      this.failures += 1
      ipState.count += 1
      if (this.failures >= MAX_PIN_ATTEMPTS || ipState.count >= MAX_PIN_ATTEMPTS) {
        this.lockedUntil = this.now() + PIN_LOCKOUT_MS
        ipState.lockedUntil = this.now() + PIN_LOCKOUT_MS
        this.failures = 0
        ipState.count = 0
      }
      this.ipFailures.set(clientKey, ipState)
      return { ok: false, error: 'Invalid pairing PIN' }
    }
    this.failures = 0
    this.ipFailures.delete(clientKey)
    const device: ConnectedDevice = {
      id: randomBytes(8).toString('hex'),
      name: deviceName.slice(0, 80) || 'Phone',
      since: this.now()
    }
    const session = randomBytes(24).toString('hex')
    this.session = { session, device }
    return { ok: true, session, device }
  }
}
