import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CronService } from "./service.js";

const noopLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

async function makeStorePath() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "openclaw-cron-voice-"));
  return {
    storePath: path.join(dir, "cron", "jobs.json"),
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

describe("CronService - Voice Call Jobs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-12-13T00:00:00.000Z"));
    noopLogger.debug.mockClear();
    noopLogger.info.mockClear();
    noopLogger.warn.mockClear();
    noopLogger.error.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs a voice call job successfully", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "ok" as const,
      summary: "Call initiated successfully",
      callId: "call-123",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:02.000Z");
    const job = await cron.add({
      name: "morning call",
      enabled: true,
      schedule: { kind: "at", at: new Date(atMs).toISOString() },
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Good morning! This is your daily reminder.",
        mode: "notify",
      },
      delivery: { mode: "announce" },
    });

    expect(job.state.nextRunAtMs).toBe(atMs);

    vi.setSystemTime(new Date("2025-12-13T00:00:02.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for job to complete
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === job.id);
      if (updated?.state.lastStatus === "ok") {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    expect(runVoiceCall).toHaveBeenCalledWith({
      job: expect.objectContaining({ id: job.id }),
      to: "+15550001234",
      message: "Good morning! This is your daily reminder.",
      mode: "notify",
    });

    expect(enqueueSystemEvent).toHaveBeenCalledWith(expect.stringContaining("Cron (voice)"), {
      agentId: undefined,
    });
    expect(requestHeartbeatNow).toHaveBeenCalled();

    cron.stop();
    await store.cleanup();
  });

  it("skips voice call job when plugin not available", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();

    // No runVoiceCall provided
    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");
    const job = await cron.add({
      name: "call without plugin",
      enabled: true,
      schedule: { kind: "at", at: new Date(atMs).toISOString() },
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Test",
      },
    });

    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for job to complete
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === job.id);
      if (updated?.state.lastStatus === "skipped") {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    const jobs = await cron.list({ includeDisabled: true });
    const updated = jobs.find((j) => j.id === job.id);
    expect(updated?.state.lastStatus).toBe("skipped");
    expect(updated?.state.lastError).toContain("not available");

    cron.stop();
    await store.cleanup();
  });

  it("handles voice call errors gracefully", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "error" as const,
      summary: "Provider error",
      error: "Twilio API returned 503",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");
    const job = await cron.add({
      name: "failing call",
      enabled: true,
      schedule: { kind: "at", at: new Date(atMs).toISOString() },
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Test message",
      },
    });

    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for job to complete
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === job.id);
      if (updated?.state.lastStatus === "error") {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    const jobs = await cron.list({ includeDisabled: true });
    const updated = jobs.find((j) => j.id === job.id);
    expect(updated?.state.lastStatus).toBe("error");
    expect(updated?.state.lastError).toContain("Twilio API returned 503");

    cron.stop();
    await store.cleanup();
  });

  it("validates required voice call parameters", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "ok" as const,
      summary: "Call initiated",
      callId: "call-123",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");

    // Add job with missing phone number
    await fs.mkdir(path.dirname(store.storePath), { recursive: true });
    await fs.writeFile(
      store.storePath,
      JSON.stringify(
        {
          version: 1,
          jobs: [
            {
              id: "job-missing-to",
              name: "missing to",
              enabled: true,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
              schedule: { kind: "at", at: new Date(atMs).toISOString() },
              sessionTarget: "isolated",
              wakeMode: "now",
              payload: { kind: "voiceCall", to: "", message: "Test" },
              state: {},
            },
          ],
        },
        null,
        2,
      ),
      "utf-8",
    );

    // Restart to load the job
    cron.stop();
    const cron2 = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron2.start();
    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for job to complete
    for (let i = 0; i < 30; i++) {
      const jobs = await cron2.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === "job-missing-to");
      if (updated?.state.lastStatus) {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    // Job should be skipped due to missing required fields
    const jobs = await cron2.list({ includeDisabled: true });
    const updated = jobs.find((j) => j.id === "job-missing-to");
    expect(updated?.state.lastStatus).toBe("skipped");
    expect(runVoiceCall).not.toHaveBeenCalled();

    cron2.stop();
    await store.cleanup();
  });

  it("supports recurring voice call jobs", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "ok" as const,
      summary: "Call initiated",
      callId: "call-123",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const job = await cron.add({
      name: "hourly reminder",
      enabled: true,
      schedule: { kind: "every", everyMs: 60 * 60 * 1000 }, // Every hour
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Hourly check-in",
        mode: "notify",
      },
    });

    expect(job.state.nextRunAtMs).toBeDefined();

    // Trigger first run
    vi.setSystemTime(new Date(job.state.nextRunAtMs!));
    await vi.runOnlyPendingTimersAsync();

    // Wait for completion
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === job.id);
      if (updated?.state.lastStatus === "ok") {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    expect(runVoiceCall).toHaveBeenCalledTimes(1);

    // Job should still be enabled for recurring runs
    const jobs = await cron.list({ includeDisabled: true });
    const updated = jobs.find((j) => j.id === job.id);
    expect(updated?.enabled).toBe(true);
    expect(updated?.state.nextRunAtMs).toBeDefined();
    expect(updated?.state.nextRunAtMs).toBeGreaterThan(updated?.state.lastRunAtMs || 0);

    cron.stop();
    await store.cleanup();
  });

  it("supports conversation mode voice calls", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async ({ mode }) => ({
      status: "ok" as const,
      summary: `Call initiated in ${mode} mode`,
      callId: "call-456",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");
    const job = await cron.add({
      name: "interactive call",
      enabled: true,
      schedule: { kind: "at", at: new Date(atMs).toISOString() },
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Hello, how can I help you today?",
        mode: "conversation",
      },
    });

    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for completion
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === job.id);
      if (updated?.state.lastStatus === "ok") {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    expect(runVoiceCall).toHaveBeenCalledWith({
      job: expect.objectContaining({ id: job.id }),
      to: "+15550001234",
      message: "Hello, how can I help you today?",
      mode: "conversation",
    });

    expect(enqueueSystemEvent).toHaveBeenCalledWith(expect.stringContaining("conversation mode"), {
      agentId: undefined,
    });

    cron.stop();
    await store.cleanup();
  });

  it("posts summary to main session after voice call", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "ok" as const,
      summary: "Call completed, duration: 45s",
      callId: "call-789",
    }));

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");
    await cron.add({
      name: "summary test",
      enabled: true,
      schedule: { kind: "at", at: new Date(atMs).toISOString() },
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: {
        kind: "voiceCall",
        to: "+15550001234",
        message: "Test",
      },
      delivery: { mode: "announce" },
    });

    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));

    // Wait for job execution
    for (let i = 0; i < 50; i++) {
      await vi.runOnlyPendingTimersAsync();
      if (runVoiceCall.mock.calls.length > 0) {
        break;
      }
    }

    expect(runVoiceCall).toHaveBeenCalled();
    expect(enqueueSystemEvent).toHaveBeenCalledWith(expect.stringContaining("Cron (voice)"), {
      agentId: undefined,
    });

    cron.stop();
    await store.cleanup();
  });

  it("handles missing required fields in voice call payload", async () => {
    const store = await makeStorePath();
    const enqueueSystemEvent = vi.fn();
    const requestHeartbeatNow = vi.fn();
    const runVoiceCall = vi.fn(async () => ({
      status: "ok" as const,
      summary: "Call initiated",
      callId: "call-999",
    }));

    // Create job with missing message field by writing directly to store
    const atMs = Date.parse("2025-12-13T00:00:01.000Z");
    await fs.mkdir(path.dirname(store.storePath), { recursive: true });
    await fs.writeFile(
      store.storePath,
      JSON.stringify(
        {
          version: 1,
          jobs: [
            {
              id: "job-missing-message",
              name: "missing message",
              enabled: true,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
              schedule: { kind: "at", at: new Date(atMs).toISOString() },
              sessionTarget: "isolated",
              wakeMode: "now",
              payload: { kind: "voiceCall", to: "+15550001234", message: "" },
              state: {},
            },
          ],
        },
        null,
        2,
      ),
      "utf-8",
    );

    const cron = new CronService({
      storePath: store.storePath,
      cronEnabled: true,
      log: noopLogger,
      enqueueSystemEvent,
      requestHeartbeatNow,
      runIsolatedAgentJob: vi.fn(async () => ({ status: "ok" })),
      runVoiceCall,
    });

    await cron.start();
    vi.setSystemTime(new Date("2025-12-13T00:00:01.000Z"));
    await vi.runOnlyPendingTimersAsync();

    // Wait for completion
    for (let i = 0; i < 30; i++) {
      const jobs = await cron.list({ includeDisabled: true });
      const updated = jobs.find((j) => j.id === "job-missing-message");
      if (updated?.state.lastStatus) {
        break;
      }
      await vi.runOnlyPendingTimersAsync();
    }

    const jobs = await cron.list({ includeDisabled: true });
    const updated = jobs.find((j) => j.id === "job-missing-message");
    expect(updated?.state.lastStatus).toBe("skipped");
    expect(runVoiceCall).not.toHaveBeenCalled();

    cron.stop();
    await store.cleanup();
  });
});
