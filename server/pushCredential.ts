import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { SyncDatabase } from './db.js';

const CIPHER_KEY = 'ntfy_destination_v1';
const LEGACY_KEY = 'ntfy_push_url';
const CONTEXT = Buffer.from('planaday-ntfy-destination-v1');

export class PushCredential {
  private key: Buffer | undefined;
  private destination: string;
  private currentStorage: 'protected' | 'environment' | 'legacy' | 'temporary' | 'unavailable' | 'none';

  constructor(private readonly db: SyncDatabase, log: (event: string) => void) {
    const keyFile = process.env.PLANADAY_PUSH_KEY_FILE;
    if (keyFile) {
      try {
        const hex = readFileSync(keyFile, 'utf8').trim();
        if (!/^[a-f0-9]{64}$/i.test(hex)) throw new Error('Invalid key file');
        this.key = Buffer.from(hex, 'hex');
      } catch { log('notification_credential_key_unavailable'); }
    }
    const protectedValue = db.getMeta(CIPHER_KEY);
    const legacy = db.getMeta(LEGACY_KEY);
    const environment = process.env.NTFY_PUSH_URL ?? '';
    if (protectedValue !== null) {
      try {
        this.destination = this.decrypt(protectedValue);
        this.currentStorage = 'protected';
      } catch {
        this.destination = environment;
        this.currentStorage = 'unavailable';
        log('notification_credential_unreadable');
      }
    } else if (legacy !== null) {
      this.destination = legacy;
      this.currentStorage = legacy ? 'legacy' : 'none';
      if (this.key) this.save(legacy);
    } else {
      this.destination = environment;
      this.currentStorage = environment ? 'environment' : 'none';
    }
  }

  get value() { return this.destination; }
  get storage() { return this.currentStorage; }

  public save(destination: string): void {
    if (destination === this.destination && this.currentStorage !== 'legacy') return;
    if (this.key && this.currentStorage !== 'unavailable') {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', this.key, iv);
      cipher.setAAD(CONTEXT);
      const ciphertext = Buffer.concat([cipher.update(destination, 'utf8'), cipher.final()]);
      const database = this.db.getRawDb();
      database.exec('BEGIN IMMEDIATE');
      try {
        this.db.setMeta(CIPHER_KEY, [iv, cipher.getAuthTag(), ciphertext].map(value => value.toString('base64url')).join('.'));
        database.prepare('DELETE FROM sync_meta WHERE key = ?').run(LEGACY_KEY);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
      this.currentStorage = 'protected';
    } else {
      if (this.currentStorage === 'legacy' || this.currentStorage === 'environment' || this.currentStorage === 'unavailable') {
        if (destination === this.destination) return;
        throw new Error('Configure the server relay key or update the destination on the Docker host first.');
      }
      this.currentStorage = destination ? 'temporary' : 'none';
    }
    this.destination = destination;
  }

  private decrypt(value: string): string {
    if (!this.key) throw new Error('Missing key');
    const parts = value.split('.');
    if (parts.length !== 3) throw new Error('Invalid ciphertext');
    const [iv, tag, ciphertext] = parts.map(part => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(CONTEXT);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }
}
