import { Resend } from "resend";

const apiKey = process.env.RESEND_API_KEY;
const fromEmail = process.env.RESEND_FROM_EMAIL;
const fromName =
  process.env.RESEND_FROM_NAME ?? "Trading App";

if (!apiKey) {
  throw new Error("RESEND_API_KEY is not configured");
}

if (!fromEmail) {
  throw new Error("RESEND_FROM_EMAIL is not configured");
}

const resend = new Resend(apiKey);

export interface EmailAttachment {
  content: string;
  filename: string;
  type?: string;
  disposition?: "attachment" | "inline";
}

export const sendEmail = async (
  to: string,
  subject: string,
  html: string,
  attachments?: EmailAttachment[],
) => {
  try {
    const { data, error } = await resend.emails.send({
      to,
      from: fromEmail.includes("<") ? fromEmail : `${fromName} <${fromEmail}>`,
      subject,
      html,
      ...(attachments?.length
        ? {
            attachments: attachments.map((attachment) => ({
              content: attachment.content,
              filename: attachment.filename,
              contentType: attachment.type,
              ...(attachment.disposition === "inline"
                ? { contentId: attachment.filename }
                : {}),
            })),
          }
        : {}),
    });

    if (error || !data?.id) {
      throw new Error("Email was not accepted by Resend");
    }
  } catch {
    // Provider errors may contain request data; keep caller/worker logs safe.
    throw new Error("Email delivery request failed");
  }
};
