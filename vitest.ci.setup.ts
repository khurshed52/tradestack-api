import { Socket } from "node:net";
import { vi } from "vitest";

// Offline CI must never load the checkout's real credentials.
vi.mock("dotenv/config", () => ({}));
for (const name of Object.keys(process.env)) {
  if (/(?:API_KEY|SECRET|TOKEN|DATABASE_URL|DIRECT_URL|REDIS_URL)$/.test(name)) {
    delete process.env[name];
  }
}
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/offline_ci";
process.env.STRIPE_SECRET_KEY = "sk_test_offline_ci";
process.env.AGENT_PROVIDER = "gemini";
process.env.AGENT_VERIFIER_PROVIDER = "gemini";
process.env.RUN_LIVE_AGENT_TESTS = "false";
process.env.RUN_GEMINI_MIGRATION_TESTS = "false";

// Tests can replace fetch with mocks; any real transport must fail closed.
const denyNetwork = (): never => {
  throw new Error("Offline CI blocked an unmocked network request");
};
globalThis.fetch = denyNetwork;
Socket.prototype.connect = denyNetwork;
