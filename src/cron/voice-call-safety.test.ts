import { describe, expect, it } from "vitest";
import {
  VoiceCallSafetyTracker,
  isValidPhoneNumber,
  validateVoiceCallParams,
} from "./voice-call-safety.js";

describe("VoiceCallSafetyTracker", () => {
  it("allows calls within rate limits", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 5,
      maxCallsPerDay: 10,
      maxCallsPerNumberPerDay: 3,
      minSecondsBetweenCallsSameNumber: 300, // 5 minutes
    });

    const check1 = tracker.checkRateLimit("+15550001234", "job1");
    expect(check1.allowed).toBe(true);

    tracker.recordCall("+15550001234", "job1");

    const check2 = tracker.checkRateLimit("+15550005678", "job2");
    expect(check2.allowed).toBe(true);
  });

  it("blocks calls exceeding hourly limit", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 2,
      maxCallsPerDay: 100,
      maxCallsPerNumberPerDay: 10,
      minSecondsBetweenCallsSameNumber: 0,
    });

    tracker.recordCall("+15550001234", "job1");
    tracker.recordCall("+15550005678", "job2");

    const check = tracker.checkRateLimit("+15550009999", "job3");
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain("Rate limit exceeded");
    expect(check.reason).toContain("calls in the last hour");
  });

  it("blocks calls exceeding daily limit", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 100,
      maxCallsPerDay: 2,
      maxCallsPerNumberPerDay: 10,
      minSecondsBetweenCallsSameNumber: 0,
    });

    tracker.recordCall("+15550001234", "job1");
    tracker.recordCall("+15550005678", "job2");

    const check = tracker.checkRateLimit("+15550009999", "job3");
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain("Daily rate limit exceeded");
  });

  it("blocks calls exceeding per-number daily limit", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 100,
      maxCallsPerDay: 100,
      maxCallsPerNumberPerDay: 2,
      minSecondsBetweenCallsSameNumber: 0,
    });

    const number = "+15550001234";
    tracker.recordCall(number, "job1");
    tracker.recordCall(number, "job2");

    const check = tracker.checkRateLimit(number, "job3");
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain("Per-number daily limit exceeded");
    expect(check.reason).toContain(number);
  });

  it("blocks calls within minimum interval to same number", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 100,
      maxCallsPerDay: 100,
      maxCallsPerNumberPerDay: 10,
      minSecondsBetweenCallsSameNumber: 3600, // 1 hour
    });

    const number = "+15550001234";
    tracker.recordCall(number, "job1");

    const check = tracker.checkRateLimit(number, "job2");
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain("Minimum interval not met");
  });

  it("allows calls to same number after minimum interval", () => {
    const tracker = new VoiceCallSafetyTracker({
      maxCallsPerHour: 100,
      maxCallsPerDay: 100,
      maxCallsPerNumberPerDay: 10,
      minSecondsBetweenCallsSameNumber: 1, // 1 second
    });

    const number = "+15550001234";
    tracker.recordCall(number, "job1");

    // Wait 1.5 seconds
    const origNow = Date.now;
    Date.now = () => origNow() + 1500;
    try {
      const check = tracker.checkRateLimit(number, "job2");
      expect(check.allowed).toBe(true);
    } finally {
      Date.now = origNow;
    }
  });

  it("provides accurate statistics", () => {
    const tracker = new VoiceCallSafetyTracker();

    tracker.recordCall("+15550001234", "job1");
    tracker.recordCall("+15550005678", "job2");
    tracker.recordCall("+15550009999", "job3");

    const stats = tracker.getStats();
    expect(stats.callsLastHour).toBe(3);
    expect(stats.callsLastDay).toBe(3);
    expect(stats.totalTracked).toBe(3);
  });
});

describe("isValidPhoneNumber", () => {
  it("accepts valid E.164 phone numbers", () => {
    expect(isValidPhoneNumber("+15550001234")).toBe(true);
    expect(isValidPhoneNumber("+442071234567")).toBe(true);
    expect(isValidPhoneNumber("+61412345678")).toBe(true);
    expect(isValidPhoneNumber("+8613812345678")).toBe(true);
  });

  it("rejects invalid phone numbers", () => {
    expect(isValidPhoneNumber("5550001234")).toBe(false); // missing +
    expect(isValidPhoneNumber("+1234")).toBe(false); // too short
    expect(isValidPhoneNumber("+1234567890123456")).toBe(false); // too long
    expect(isValidPhoneNumber("+0123456789")).toBe(false); // starts with 0
    expect(isValidPhoneNumber("+1-555-000-1234")).toBe(false); // has dashes
    expect(isValidPhoneNumber("")).toBe(false); // empty
    expect(isValidPhoneNumber("not a number")).toBe(false);
  });
});

describe("validateVoiceCallParams", () => {
  it("accepts valid parameters", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hello, this is a test call.",
      mode: "notify",
    });
    expect(result.valid).toBe(true);
  });

  it("rejects missing phone number", () => {
    const result = validateVoiceCallParams({
      to: "",
      message: "Hello",
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("Phone number (to) is required");
  });

  it("rejects invalid phone number format", () => {
    const result = validateVoiceCallParams({
      to: "5550001234",
      message: "Hello",
    });
    expect(result.valid).toBe(false);
    expect(result.errors?.some((e) => e.includes("E.164 format"))).toBe(true);
  });

  it("rejects missing message", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "",
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("Message is required");
  });

  it("rejects message that is too short", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hi",
    });
    expect(result.valid).toBe(false);
    expect(result.errors?.some((e) => e.includes("at least 3 characters"))).toBe(true);
  });

  it("rejects message that is too long", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "x".repeat(10001),
    });
    expect(result.valid).toBe(false);
    expect(result.errors?.some((e) => e.includes("too long"))).toBe(true);
  });

  it("rejects invalid mode", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hello",
      mode: "invalid-mode",
    });
    expect(result.valid).toBe(false);
    expect(result.errors?.some((e) => e.includes("Invalid mode"))).toBe(true);
  });

  it("accepts valid mode values", () => {
    const result1 = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hello",
      mode: "notify",
    });
    expect(result1.valid).toBe(true);

    const result2 = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hello",
      mode: "conversation",
    });
    expect(result2.valid).toBe(true);
  });

  it("accepts params without mode (optional)", () => {
    const result = validateVoiceCallParams({
      to: "+15550001234",
      message: "Hello",
    });
    expect(result.valid).toBe(true);
  });
});
