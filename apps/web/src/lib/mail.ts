/**
 * Mail sender (A-09): AWS SES v2 in ap-south-1 (R10). Plain text only: no HTML, no open or click tracking,
 * no client data. Used only by auth links (lib/auth.ts), only in production with MAIL_FROM set.
 */
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

let client: SESv2Client | undefined;

/** Sends one plain-text mail from MAIL_FROM. Throws when SES refuses it. */
export async function sendMail(from: string, to: string, subject: string, text: string): Promise<void> {
  client ??= new SESv2Client({ region: "ap-south-1" });
  await client.send(
    new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: [to] },
      Content: { Simple: { Subject: { Data: subject, Charset: "UTF-8" }, Body: { Text: { Data: text, Charset: "UTF-8" } } } },
    }),
  );
}
