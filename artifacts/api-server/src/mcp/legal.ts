import { Router, type IRouter, type Request, type Response } from "express";

function renderLegalPage(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} — Ethinos Flow Pro</title>
  <style>
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.6; max-width: 780px; margin: 40px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; }
    article { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px 32px; }
    h1 { font-size: 24px; margin-top: 0; }
    h2 { font-size: 16px; margin-top: 22px; }
    p, li { font-size: 14px; color: #334155; }
    footer { margin-top: 24px; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <article>
    <h1>${title}</h1>
    ${bodyHtml}
    <footer>Ethinos Digital Marketing Pvt. Ltd. · Ethinos Flow Pro PMT</footer>
  </article>
</body>
</html>`;
}

export function createMcpLegalRouter(): IRouter {
  const router: IRouter = Router();

  router.get("/legal/privacy", (_req: Request, res: Response) => {
    res.type("html").send(
      renderLegalPage(
        "Privacy Policy — Ethinos Flow Pro AI Connector",
        `
        <p><strong>Effective Date:</strong> December 2026</p>
        <h2>1. Scope & Purpose</h2>
        <p>The Ethinos Flow Pro ChatGPT Plugin and MCP Connector enables authorised Ethinos employees to convert work emails, notes, transcripts, and briefs into validated tasks in Ethinos Flow Pro PMT.</p>
        <h2>2. Authentication & Least-Privilege Access</h2>
        <p>Every employee authenticates individually using OAuth 2.1 with PKCE via their Ethinos corporate account. Access is strictly restricted to the clients, workspaces, and staff records already authorised for that employee in Ethinos Flow Pro.</p>
        <h2>3. Data Processing & Retention</h2>
        <ul>
          <li>Natural language extraction is performed in the employee's chosen AI client (such as ChatGPT or Claude). Ethinos Flow Pro does not call external AI inference APIs from its backend.</li>
          <li>Temporary task drafts are stored per employee and expire automatically within 24 hours.</li>
          <li>Audit activity logs store operational metadata (employee identifier, tool invoked, outcome, latency, created task IDs) and never store full confidential emails, transcripts, or source documents.</li>
        </ul>
        <h2>4. Revocation & Contact</h2>
        <p>Employees may revoke connector access at any time from ChatGPT or Ethinos Flow Pro. For privacy inquiries, contact <a href="mailto:pmt-support@ethinos.com">pmt-support@ethinos.com</a>.</p>
        `,
      ),
    );
  });

  router.get("/legal/terms", (_req: Request, res: Response) => {
    res.type("html").send(
      renderLegalPage(
        "Terms of Use — Ethinos Flow Pro AI Connector",
        `
        <p><strong>Effective Date:</strong> December 2026</p>
        <h2>1. Authorised Users</h2>
        <p>Use of the Ethinos Flow Pro MCP Connector is restricted to active Ethinos staff members (and authorised platform reviewers operating inside the isolated synthetic reviewer sandbox).</p>
        <h2>2. Confirmation & Data Integrity</h2>
        <p>Employees must review all extracted task details, assignees, deadlines, and duplicate warnings before confirming creation. No tasks are written to Ethinos Flow Pro without explicit employee confirmation and server-side validation.</p>
        <h2>3. Acceptable Use</h2>
        <p>Users must not attempt to bypass permission boundaries, access unauthorised client records, or inject instructions from untrusted external documents into automated workflows.</p>
        <h2>4. Support</h2>
        <p>For assistance or incident reporting, contact <a href="mailto:pmt-support@ethinos.com">pmt-support@ethinos.com</a>.</p>
        `,
      ),
    );
  });

  router.get("/legal/support", (_req: Request, res: Response) => {
    res.type("html").send(
      renderLegalPage(
        "Support — Ethinos Flow Pro AI Connector",
        `
        <p>For onboarding help, OAuth troubleshooting, or connector feedback, contact the Ethinos Flow Pro team at <a href="mailto:pmt-support@ethinos.com">pmt-support@ethinos.com</a>.</p>
        <h2>Troubleshooting Checklist</h2>
        <ul>
          <li>Confirm your Ethinos corporate account is active in Ethinos Flow Pro.</li>
          <li>If your ChatGPT plan does not support live MCP connectors, use <strong>Copy AI Task Prompt</strong> and <strong>Import AI Tasks</strong> inside Ethinos Flow Pro.</li>
        </ul>
        `,
      ),
    );
  });

  return router;
}
