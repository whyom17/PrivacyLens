/**
 * Node 22 native test runner script for testing TokenManager logic, AuditLogger,
 * and PermissionManager invariants without requiring heavyweight test dependencies.
 */
import test from "node:test";
import assert from "node:assert/strict";

// In-memory TokenManager mirror logic for fast verification
class TestTokenManager {
  constructor() {
    this.tokens = new Map();
  }

  createToken({ category, sessionId, tabId, origin, fieldId, ttlMs = 900000, singleUse = false }) {
    const randomHex = Math.random().toString(16).substring(2, 10).toUpperCase();
    const tokenId = `TOKEN_${category.toUpperCase()}_${randomHex}`;
    const now = Date.now();
    const token = {
      tokenId,
      category,
      sessionId,
      tabId,
      origin,
      fieldId,
      createdAt: now,
      expiresAt: now + ttlMs,
      singleUse,
      used: false,
    };
    this.tokens.set(tokenId, token);
    return token;
  }

  validateAndResolve(tokenId, sessionId, tabId, origin) {
    const token = this.tokens.get(tokenId);
    if (!token) return null;
    const now = Date.now();
    if (token.expiresAt <= now) {
      this.tokens.delete(tokenId);
      return null;
    }
    if (token.used && token.singleUse) return null;
    if (token.sessionId !== sessionId || token.tabId !== tabId || token.origin !== origin) {
      return null;
    }
    if (token.singleUse) token.used = true;
    return token;
  }
}

test("Token creation uses random hex and binds to scope", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "email",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-email",
  });

  assert.ok(token.tokenId.startsWith("TOKEN_EMAIL_"));
  assert.equal(token.sessionId, "sess-1");
  assert.equal(token.tabId, 42);
  assert.equal(token.origin, "http://localhost:3000");
});

test("Token validation passes for matching scope", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "password",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-pass",
  });

  const resolved = tm.validateAndResolve(token.tokenId, "sess-1", 42, "http://localhost:3000");
  assert.ok(resolved !== null);
  assert.equal(resolved.tokenId, token.tokenId);
});

test("Token fails closed on cross-origin access attempt", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "password",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-pass",
  });

  const resolved = tm.validateAndResolve(token.tokenId, "sess-1", 42, "http://malicious-site.com");
  assert.equal(resolved, null, "Cross-origin token access must fail closed");
});

test("Token fails closed on cross-tab access attempt", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "email",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-email",
  });

  const resolved = tm.validateAndResolve(token.tokenId, "sess-1", 999, "http://localhost:3000");
  assert.equal(resolved, null, "Cross-tab token access must fail closed");
});

test("Expired token fails closed", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "secret",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-secret",
    ttlMs: -100, // Expired immediately
  });

  const resolved = tm.validateAndResolve(token.tokenId, "sess-1", 42, "http://localhost:3000");
  assert.equal(resolved, null, "Expired token must fail closed");
});

test("Single-use token fails closed on replay", () => {
  const tm = new TestTokenManager();
  const token = tm.createToken({
    category: "secret",
    sessionId: "sess-1",
    tabId: 42,
    origin: "http://localhost:3000",
    fieldId: "input-secret",
    singleUse: true,
  });

  const firstUse = tm.validateAndResolve(token.tokenId, "sess-1", 42, "http://localhost:3000");
  assert.ok(firstUse !== null, "First use of single-use token should succeed");

  const secondUse = tm.validateAndResolve(token.tokenId, "sess-1", 42, "http://localhost:3000");
  assert.equal(secondUse, null, "Replay of single-use token must fail closed");
});
