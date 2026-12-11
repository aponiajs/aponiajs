import { AponiaError } from "@aponiajs/common";
import type { RevocationStore } from "./interfaces/revocation.interface.ts";

/** A bounded, process-local revocation set. */
export class MemoryRevocationStore implements RevocationStore {
  readonly #entries = new Map<string, number>();
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(options: { readonly maxEntries?: number; readonly now?: () => number } = {}) {
    const maxEntries = options.maxEntries ?? 10_000;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new AponiaError(
        "INVALID_AUTH_OPTIONS",
        "RevocationStore maxEntries must be a positive integer.",
      );
    }
    this.#maxEntries = maxEntries;
    this.#now = options.now ?? Date.now;
  }

  revoke(jti: string, expiresAt: number): void {
    // Epoch milliseconds, not the JWT exp claim's seconds: a seconds value is
    // already in the past here and would prune itself out on the next check.
    if (!Number.isFinite(expiresAt) || expiresAt <= this.#now()) {
      throw new AponiaError(
        "INVALID_AUTH_OPTIONS",
        "Revocation expiresAt must be epoch milliseconds in the future.",
      );
    }
    this.#prune();
    // A full set refuses the new revocation instead of evicting the oldest
    // entry: evicting an unexpired entry would silently un-revoke a token
    // whose revocation the application still relies on. Re-revoking a jti
    // the set already holds only refreshes its expiry and always succeeds.
    // Expired entries are pruned above, so a set holding only live entries
    // has to grow past its cap or be cleared before it accepts more.
    if (!this.#entries.has(jti) && this.#entries.size >= this.#maxEntries) {
      throw new AponiaError(
        "INVALID_AUTH_OPTIONS",
        `Revocation store is full (${String(this.#maxEntries)} entries). The oldest entries are unexpired, so no new revocation can be recorded without un-revoking a live token; raise maxEntries, use a persistent store, or wait for entries to expire.`,
        { maxEntries: this.#maxEntries },
      );
    }
    this.#entries.set(jti, expiresAt);
  }

  isRevoked(jti: string): boolean {
    this.#prune();
    return this.#entries.has(jti);
  }

  clear(): void {
    this.#entries.clear();
  }

  #prune(): void {
    const now = this.#now();
    for (const [jti, expiresAt] of this.#entries) {
      if (expiresAt <= now) {
        this.#entries.delete(jti);
      }
    }
  }
}
