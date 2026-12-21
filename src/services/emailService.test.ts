import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
  },
}));

beforeEach(() => {
  vi.resetModules();
  mocks.send.mockReset();
  vi.stubEnv("RESEND_API_KEY", "re_synthetic_test");
  vi.stubEnv("RESEND_FROM_EMAIL", "TradePro <mail@example.invalid>");
});
afterEach(() => vi.unstubAllEnvs());

it("preserves recipients, subject, HTML and void success contract", async () => {
  mocks.send.mockResolvedValue({ data: { id: "synthetic-id" }, error: null });
  const { sendEmail } = await import("./emailService.js");
  const html = '<div style="color:blue"><a href="https://example.invalid/reset?token=synthetic">Reset</a></div>';
  expect(await sendEmail("customer@example.invalid", "Reset password", html)).toBeUndefined();
  expect(mocks.send).toHaveBeenCalledWith({ to: "customer@example.invalid", from: "TradePro <mail@example.invalid>", subject: "Reset password", html });
});

it("maps base64 PDF attachments and inline content without changing bytes", async () => {
  mocks.send.mockResolvedValue({ data: { id: "synthetic-id" }, error: null });
  vi.stubEnv("RESEND_FROM_EMAIL", "mail@example.invalid");
  vi.stubEnv("RESEND_FROM_NAME", "TradePro");
  const { sendEmail } = await import("./emailService.js");
  await sendEmail("customer@example.invalid", "Agreement", "<p>Signed</p>", [
    { content: "cGRm", filename: "agreement.pdf", type: "application/pdf", disposition: "attachment" },
    { content: "cG5n", filename: "logo.png", type: "image/png", disposition: "inline" },
  ]);
  expect(mocks.send.mock.calls[0]![0]).toMatchObject({ from: "TradePro <mail@example.invalid>", attachments: [
    { content: "cGRm", filename: "agreement.pdf", contentType: "application/pdf" },
    { content: "cG5n", filename: "logo.png", contentType: "image/png", contentId: "logo.png" },
  ] });
});

it.each([
  { data: null, error: { name: "validation_error", message: "PRIVATE_PROVIDER_DATA" } },
  { data: null, error: null },
  { data: {}, error: null },
])("rejects provider errors or missing acceptance IDs safely: %#", async response => {
  mocks.send.mockResolvedValue(response);
  const { sendEmail } = await import("./emailService.js");
  await expect(sendEmail("customer@example.invalid", "Test", "<p>Test</p>")).rejects.toThrow("Email delivery request failed");
});

it("rejects thrown transport errors without exposing provider contents", async () => {
  mocks.send.mockRejectedValue(new Error("PRIVATE_PROVIDER_DATA"));
  const { sendEmail } = await import("./emailService.js");
  await expect(sendEmail("customer@example.invalid", "Test", "<p>Test</p>")).rejects.toThrow(/^Email delivery request failed$/);
});

it.each(["RESEND_API_KEY", "RESEND_FROM_EMAIL"])("requires %s", async name => {
  vi.stubEnv(name, "");
  await expect(import("./emailService.js")).rejects.toThrow(`${name} is not configured`);
  expect(mocks.send).not.toHaveBeenCalled();
});
