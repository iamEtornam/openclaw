/**
 * Safety features for autonomous voice call placement via cron jobs.
 * Includes rate limiting, phone number validation, and call tracking.
 */

export type VoiceCallSafetyConfig = {
  /** Maximum calls per hour (default: 10) */
  maxCallsPerHour?: number;
  /** Maximum calls per day (default: 50) */
  maxCallsPerDay?: number;
  /** Maximum calls to the same number per day (default: 5) */
  maxCallsPerNumberPerDay?: number;
  /** Minimum seconds between calls to the same number (default: 3600 = 1 hour) */
  minSecondsBetweenCallsSameNumber?: number;
};

type CallRecord = {
  to: string;
  timestamp: number;
  jobId: string;
};

export class VoiceCallSafetyTracker {
  private callHistory: CallRecord[] = [];
  private readonly config: Required<VoiceCallSafetyConfig>;

  constructor(config?: VoiceCallSafetyConfig) {
    this.config = {
      maxCallsPerHour: config?.maxCallsPerHour ?? 10,
      maxCallsPerDay: config?.maxCallsPerDay ?? 50,
      maxCallsPerNumberPerDay: config?.maxCallsPerNumberPerDay ?? 5,
      minSecondsBetweenCallsSameNumber: config?.minSecondsBetweenCallsSameNumber ?? 3600,
    };
  }

  /**
   * Check if a call can be placed according to rate limits.
   * Returns { allowed: true } or { allowed: false, reason: string }.
   */
  checkRateLimit(to: string, jobId: string): { allowed: boolean; reason?: string } {
    const now = Date.now();
    this.pruneOldRecords(now);

    // Check hourly limit
    const oneHourAgo = now - 60 * 60 * 1000;
    const callsLastHour = this.callHistory.filter((r) => r.timestamp >= oneHourAgo).length;
    if (callsLastHour >= this.config.maxCallsPerHour) {
      return {
        allowed: false,
        reason: `Rate limit exceeded: ${callsLastHour} calls in the last hour (max: ${this.config.maxCallsPerHour})`,
      };
    }

    // Check daily limit
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const callsLastDay = this.callHistory.filter((r) => r.timestamp >= oneDayAgo).length;
    if (callsLastDay >= this.config.maxCallsPerDay) {
      return {
        allowed: false,
        reason: `Daily rate limit exceeded: ${callsLastDay} calls in the last 24 hours (max: ${this.config.maxCallsPerDay})`,
      };
    }

    // Check per-number daily limit
    const callsToNumberLastDay = this.callHistory.filter(
      (r) => r.to === to && r.timestamp >= oneDayAgo,
    ).length;
    if (callsToNumberLastDay >= this.config.maxCallsPerNumberPerDay) {
      return {
        allowed: false,
        reason: `Per-number daily limit exceeded: ${callsToNumberLastDay} calls to ${to} in the last 24 hours (max: ${this.config.maxCallsPerNumberPerDay})`,
      };
    }

    // Check minimum time between calls to same number
    const lastCallToNumber = this.callHistory
      .filter((r) => r.to === to)
      .sort((a, b) => b.timestamp - a.timestamp)[0];
    if (lastCallToNumber) {
      const timeSinceLastCall = (now - lastCallToNumber.timestamp) / 1000;
      if (timeSinceLastCall < this.config.minSecondsBetweenCallsSameNumber) {
        const waitTime = Math.ceil(
          this.config.minSecondsBetweenCallsSameNumber - timeSinceLastCall,
        );
        return {
          allowed: false,
          reason: `Minimum interval not met: last call to ${to} was ${Math.floor(timeSinceLastCall)}s ago (min: ${this.config.minSecondsBetweenCallsSameNumber}s, wait: ${waitTime}s)`,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Record a successful call placement.
   */
  recordCall(to: string, jobId: string): void {
    this.callHistory.push({
      to,
      timestamp: Date.now(),
      jobId,
    });
  }

  /**
   * Remove records older than 24 hours to prevent memory leaks.
   */
  private pruneOldRecords(now: number): void {
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    this.callHistory = this.callHistory.filter((r) => r.timestamp >= oneDayAgo);
  }

  /**
   * Get call statistics for monitoring.
   */
  getStats(): {
    callsLastHour: number;
    callsLastDay: number;
    totalTracked: number;
  } {
    const now = Date.now();
    this.pruneOldRecords(now);
    const oneHourAgo = now - 60 * 60 * 1000;
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    return {
      callsLastHour: this.callHistory.filter((r) => r.timestamp >= oneHourAgo).length,
      callsLastDay: this.callHistory.filter((r) => r.timestamp >= oneDayAgo).length,
      totalTracked: this.callHistory.length,
    };
  }
}

/**
 * Validate phone number format (basic E.164 check).
 * Returns true if valid, false otherwise.
 */
export function isValidPhoneNumber(phone: string): boolean {
  // E.164 format: +[country code][number], 8-15 digits
  const e164Regex = /^\+[1-9]\d{7,14}$/;
  return e164Regex.test(phone.trim());
}

/**
 * Sanitize and validate voice call parameters.
 */
export function validateVoiceCallParams(params: {
  to: string;
  message: string;
  mode?: string;
}): { valid: true } | { valid: false; errors: string[] } {
  const errors: string[] = [];

  if (!params.to || !params.to.trim()) {
    errors.push("Phone number (to) is required");
  } else if (!isValidPhoneNumber(params.to)) {
    errors.push(
      `Invalid phone number format: ${params.to}. Must be E.164 format (e.g., +15550001234)`,
    );
  }

  if (!params.message || !params.message.trim()) {
    errors.push("Message is required");
  } else if (params.message.trim().length < 3) {
    errors.push("Message must be at least 3 characters");
  } else if (params.message.trim().length > 10000) {
    errors.push("Message is too long (max: 10000 characters)");
  }

  if (params.mode && params.mode !== "notify" && params.mode !== "conversation") {
    errors.push(`Invalid mode: ${params.mode}. Must be 'notify' or 'conversation'`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true };
}
