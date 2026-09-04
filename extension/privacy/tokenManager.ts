import type { RedactionCategory, TokenMetadata } from "../schemas/contracts";

export interface ScopedToken {
  tokenId: string;
  category: RedactionCategory;
  sessionId: string;
  tabId: number;
  origin: string;
  fieldId: string;
  vaultKey?: string;
  createdAt: number;
  expiresAt: number;
  singleUse: boolean;
  used: boolean;
}

export interface TokenCreateOptions {
  category: RedactionCategory;
  sessionId: string;
  tabId: number;
  origin: string;
  fieldId: string;
  vaultKey?: string;
  ttlMs?: number;
  singleUse?: boolean;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes

class TokenManager {
  private tokens: Map<string, ScopedToken> = new Map();

  /**
   * Generate a cryptographically random token ID bound to session, tab, origin, and field.
   */
  public createToken(options: TokenCreateOptions): ScopedToken {
    const randomBytes = new Uint8Array(4);
    crypto.getRandomValues(randomBytes);
    const hex = Array.from(randomBytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();

    const categoryPrefix = options.category.toUpperCase();
    const tokenId = `TOKEN_${categoryPrefix}_${hex}`;
    const now = Date.now();

    const token: ScopedToken = {
      tokenId,
      category: options.category,
      sessionId: options.sessionId,
      tabId: options.tabId,
      origin: options.origin,
      fieldId: options.fieldId,
      vaultKey: options.vaultKey,
      createdAt: now,
      expiresAt: now + (options.ttlMs ?? DEFAULT_TTL_MS),
      singleUse: options.singleUse ?? false,
      used: false,
    };

    this.tokens.set(tokenId, token);
    return token;
  }

  /**
   * Get metadata list suitable for SanitizedContext wire payload.
   * NO secret values or raw inputs included.
   */
  public getTokensForContext(
    sessionId: string,
    tabId: number,
    origin: string,
  ): TokenMetadata[] {
    const now = Date.now();
    const result: TokenMetadata[] = [];

    for (const token of this.tokens.values()) {
      if (
        token.sessionId === sessionId &&
        token.tabId === tabId &&
        token.origin === origin &&
        token.expiresAt > now &&
        !token.used
      ) {
        result.push({
          token_id: token.tokenId,
          category: token.category,
          scope: "session",
        });
      }
    }

    return result;
  }

  /**
   * Resolve a token locally for execution.
   * Enforces scope matching, expiration check, single-use policy.
   * Returns token metadata if valid, or null if invalid/expired/cross-scope.
   */
  public validateAndResolveToken(
    tokenId: string,
    sessionId: string,
    tabId: number,
    origin: string,
  ): ScopedToken | null {
    const token = this.tokens.get(tokenId);
    if (!token) {
      return null;
    }

    const now = Date.now();
    if (token.expiresAt <= now) {
      this.tokens.delete(tokenId); // Expired -> fail closed
      return null;
    }

    if (token.used && token.singleUse) {
      return null; // Single use replayed -> fail closed
    }

    // Strict Scope Assertion
    if (
      token.sessionId !== sessionId ||
      token.tabId !== tabId ||
      token.origin !== origin
    ) {
      return null; // Cross-tab / cross-origin / cross-session attempt -> fail closed
    }

    if (token.singleUse) {
      token.used = true;
    }

    return token;
  }

  /**
   * Purge expired tokens.
   */
  public purgeExpired(): void {
    const now = Date.now();
    for (const [id, token] of this.tokens.entries()) {
      if (token.expiresAt <= now) {
        this.tokens.delete(id);
      }
    }
  }

  /** Clear all stored tokens */
  public clear(): void {
    this.tokens.clear();
  }
}

export const tokenManager = new TokenManager();
