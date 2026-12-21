import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { DraftValidationResult } from "../services/validationService";
import { MCP_WIDGET_VERSIONS } from "../version";

export const TASK_PREVIEW_RESOURCE_URI = "ui://widget/ethinos-task-preview.html";
export const TASK_PREVIEW_MIME_TYPE = RESOURCE_MIME_TYPE;
export const TASK_PREVIEW_WIDGET_VERSION = MCP_WIDGET_VERSIONS.taskPreview;

function formatDisplayDateText(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (isoMatch) {
    const mIdx = Number(isoMatch[2]) - 1;
    if (mIdx >= 0 && mIdx < 12) {
      return `${isoMatch[3]} ${months[mIdx]} ${isoMatch[1]}`;
    }
  }
  const pmtMatch = trimmed.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})\s+(\d{4})$/i);
  if (pmtMatch) {
    const dd = pmtMatch[1].padStart(2, "0");
    const mon = pmtMatch[2].slice(0, 1).toUpperCase() + pmtMatch[2].slice(1, 3).toLowerCase();
    return `${dd} ${mon} ${pmtMatch[3]}`;
  }
  return trimmed;
}

/**
 * Clean Markdown/text fallback preview for MCP clients that do not render Apps SDK widgets.
 * Never includes confirmationToken or internal secrets.
 */
export function renderTextTaskPreview(validation: DraftValidationResult): string {
  const lines: string[] = [
    `### Ethinos Flow Pro Task Preview (Draft ${validation.draftId} · rev ${validation.revision})`,
    `Status: ${validation.valid ? "Ready for confirmation" : "Action required before creation"} | Timezone: ${validation.timezone}`,
    "",
  ];

  if (validation.duplicateWarnings.length > 0) {
    lines.push("**Potential Duplicate Warnings:**");
    for (const d of validation.duplicateWarnings) {
      lines.push(`- "${d.draftTaskName}" resembles existing task "${d.existingTaskName}" (${d.existingStatus}) — ${d.reason}`);
    }
    lines.push("");
  }

  if (validation.resolvedTasks.length > 0) {
    lines.push("**Validated Tasks:**");
    validation.resolvedTasks.forEach((t, idx) => {
      const startDisp = formatDisplayDateText(t.date);
      const dueDisp = t.dueDate ? formatDisplayDateText(t.dueDate) : "Blank";
      const repeatEndDisp =
        t.repeatFrequency !== "Once" && t.repeatEnd ? ` until ${formatDisplayDateText(t.repeatEnd)}` : "";
      const deptDisp = t.departments && t.departments.length > 0 ? ` | Dept: ${t.departments.join(", ")}` : "";
      const qcDisp = t.qcEnabled ? (t.qcAssigneeName ? `Required (${t.qcAssigneeName})` : "Required") : "No";
      lines.push(
        `${idx + 1}. **${t.name}** [${t.clientName}] — Assignee: ${t.assigneeName} | Category: ${t.category}${deptDisp} | Start: ${startDisp} | Due: ${dueDisp} | Repeat: ${t.repeatFrequency}${repeatEndDisp} | Billable: ${t.billable ? "Yes" : "No"} | QC: ${qcDisp}`,
      );
      lines.push(`   Description: ${t.comment}`);
      if (t.appliedDefaults.length > 0) {
        lines.push(`   Defaults applied: ${t.appliedDefaults.join(", ")}`);
      }
    });
    lines.push("");
  }

  const allIssues = [
    ...validation.missingFields,
    ...validation.invalidFields,
    ...validation.ambiguousFields,
  ];
  if (allIssues.length > 0) {
    lines.push("**Items Requiring Clarification:**");
    for (const iss of allIssues) {
      const prefix = iss.taskName ? `${iss.taskName} · ` : "";
      lines.push(`- [${iss.kind.toUpperCase()}] ${prefix}${iss.field}: ${iss.message}`);
    }
    lines.push("");
  } else if (validation.valid) {
    lines.push(
      'Reply **"Confirm"** to create these tasks in Ethinos Flow Pro, or tell me which fields to change or which tasks to remove.',
    );
  }

  return lines.join("\n").trim();
}

/**
 * Self-contained MCP Apps / OpenAI Apps SDK interactive task preview widget
 * (`text/html;profile=mcp-app`).
 *
 * Features:
 *  - Official MCP Apps JSON-RPC 2.0 postMessage bridge + legacy `window.openai` fallback
 *  - Native calendar `<input type="date">` selectors for Start Date, Due Date, and Recurrence End Date
 *    with `DD MMM YYYY` display, Clear buttons for optional dates, `min` date constraints, and zero timezone shift
 *  - Shared bulk-edit bar for multi-task drafts (Client, Assignee, Start Date, Due Date, Department,
 *    Category, Billable, QC Required, Recurrence + Recurrence End Date) while keeping tasks independently editable
 *  - Any field edit or selection change immediately invalidates confirmation and requires revalidation
 *  - Locks all controls permanently after creation or cancellation
 *  - Zero external network fetches or scripts (minimal CSP compliant), light & dark mode compatible
 */
export function buildTaskPreviewWidgetHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Ethinos Flow Pro — Task Preview</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px; background: #f8fafc; color: #0f172a; font-size: 13px; }
    body.dark-theme { background: #101010; color: #e8e8e8; color-scheme: dark; }
    body.light-theme { color-scheme: light; }
    body.dark-theme .card { background: #262626 !important; border-color: #404040 !important; }
    body.dark-theme .subcard, body.dark-theme .bulk-panel { background: #1a1a20 !important; border-color: #333333 !important; }
    body.dark-theme .header, body.dark-theme .footer { border-color: #404040 !important; }
    body.dark-theme input, body.dark-theme select, body.dark-theme textarea { background: #2c2c34 !important; color: #f2f2f5 !important; border-color: #4a4a58 !important; color-scheme: dark; }
    body.dark-theme .muted, body.dark-theme .defaults, body.dark-theme .date-fmt { color: #a5aecf !important; }
    body.dark-theme .badge-ok, body.dark-theme .banner-ok { background: #14331c !important; color: #5ee03e !important; border-color: #4ec32e !important; }
    body.dark-theme .badge-warn, body.dark-theme .banner-warn { background: #362f12 !important; color: #f1dd55 !important; border-color: #c9b53e !important; }
    body.dark-theme .banner-err, body.dark-theme .field-err { background: #3a1918 !important; color: #ff847a !important; border-color: #e65144 !important; }
    body.dark-theme .btn-secondary, body.dark-theme .btn-clear { background: #33333e !important; color: #e8e8e8 !important; border-color: #4a4a58 !important; }
    body.dark-theme .task-link { color: #7db4ff !important; }
    @media (prefers-color-scheme: dark) {
      body:not(.light-theme) { background: #101010; color: #e8e8e8; color-scheme: dark; }
      body:not(.light-theme) .card { background: #262626 !important; border-color: #404040 !important; }
      body:not(.light-theme) .subcard, body:not(.light-theme) .bulk-panel { background: #1a1a20 !important; border-color: #333333 !important; }
      body:not(.light-theme) .header, body:not(.light-theme) .footer { border-color: #404040 !important; }
      body:not(.light-theme) input, body:not(.light-theme) select, body:not(.light-theme) textarea { background: #2c2c34 !important; color: #f2f2f5 !important; border-color: #4a4a58 !important; color-scheme: dark; }
      body:not(.light-theme) .muted, body:not(.light-theme) .defaults, body:not(.light-theme) .date-fmt { color: #a5aecf !important; }
      body:not(.light-theme) .badge-ok, body:not(.light-theme) .banner-ok { background: #14331c !important; color: #5ee03e !important; border-color: #4ec32e !important; }
      body:not(.light-theme) .badge-warn, body:not(.light-theme) .banner-warn { background: #362f12 !important; color: #f1dd55 !important; border-color: #c9b53e !important; }
      body:not(.light-theme) .banner-err, body:not(.light-theme) .field-err { background: #3a1918 !important; color: #ff847a !important; border-color: #e65144 !important; }
      body:not(.light-theme) .btn-secondary, body:not(.light-theme) .btn-clear { background: #33333e !important; color: #e8e8e8 !important; border-color: #4a4a58 !important; }
      body:not(.light-theme) .task-link { color: #7db4ff !important; }
    }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px; max-width: 820px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; margin-bottom: 12px; flex-wrap: wrap; }
    .title { font-size: 15px; font-weight: 800; margin: 0; }
    .muted { color: #64748b; font-size: 11px; margin: 2px 0 0; }
    .badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
    .badge-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .badge-warn { background: #fffbeb; color: #92400e; border: 1px solid #fde68a; }
    .banner-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; }
    .banner-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; }
    .banner-err { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; }
    .bulk-panel { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
    .bulk-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
    .bulk-title { font-size: 12px; font-weight: 800; margin: 0; }
    .subcard { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; margin-bottom: 10px; }
    .subcard.deselected { opacity: 0.55; }
    .grid, .bulk-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
    @media (max-width: 520px) { .grid, .bulk-grid { grid-template-columns: 1fr; } }
    label.field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; font-weight: 600; }
    .field-label-row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .date-fmt { font-size: 10px; font-weight: 600; color: #475569; }
    .date-row { display: flex; align-items: center; gap: 4px; }
    .date-row input[type="date"] { flex: 1; min-width: 0; }
    .btn-clear { border: 1px solid #cbd5e1; background: #e2e8f0; color: #334155; border-radius: 6px; padding: 4px 7px; font-size: 11px; font-weight: 700; cursor: pointer; line-height: 1.2; }
    input, select, textarea { border: 1px solid #cbd5e1; border-radius: 7px; padding: 5px 8px; font-size: 12px; font-family: inherit; width: 100%; }
    input[type="date"] { color-scheme: light dark; }
    .field-err { margin-top: 2px; padding: 3px 6px; border-radius: 5px; font-size: 11px; font-weight: 500; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
    .footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 14px; padding-top: 10px; border-top: 1px solid #e2e8f0; flex-wrap: wrap; }
    button { border: none; border-radius: 8px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-primary { background: #2563eb; color: #ffffff; }
    .btn-create { background: #059669; color: #ffffff; }
    .btn-secondary { background: #e2e8f0; color: #1e293b; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .defaults { font-size: 11px; color: #64748b; margin-top: 6px; }
    .created-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding: 8px 0; border-bottom: 1px solid rgba(148,163,184,0.2); }
    .created-row:last-child { border-bottom: none; }
    .task-link { color: #2563eb; font-weight: 700; text-decoration: none; font-size: 12px; white-space: nowrap; }
    .task-link:hover { text-decoration: underline; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
  </style>
</head>
<body>
  <div id="root" class="card">
    <p class="muted">Loading Ethinos Flow Pro task preview...</p>
  </div>
  <script>
    (function () {
      var REPEAT_OPTIONS = ["Once", "Daily", "Weekly", "Monthly"];
      var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      var MONTH_LOOKUP = {
        jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
        jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
      };

      function blankBulk() {
        return {
          clientId: "",
          assigneeId: "",
          date: "",
          dueDate: "",
          clearDueDate: false,
          department: "",
          category: "",
          billable: "",
          qcEnabled: "",
          qcAssigneeId: "",
          repeatFrequency: "",
          repeatEnd: "",
          clearRepeatEnd: false
        };
      }

      var state = {
        data: null,
        selected: {},
        edits: {},
        bulk: blankBulk(),
        bulkErr: "",
        dirty: false,
        busy: false,
        locked: null,
        createdResult: null,
        statusMsg: "",
        errorMsg: "",
        dismissedUpdateNotice: false,
        mcpBridgeReady: false
      };

      var rpcNextId = 1;
      var rpcPending = {};

      function logError(context, err) {
        try {
          console.error("[ethinos-task-preview] " + context, err && err.message ? err.message : err);
        } catch (_) {}
      }

      function esc(v) {
        return String(v == null ? "" : v)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }

      // Pure string/integer date converters — zero Date() UTC timezone shifts
      function pmtDateToIso(raw) {
        if (typeof raw !== "string") return "";
        var s = raw.trim();
        if (!s) return "";
        if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
        var m = s.match(/^(\\d{1,2})(?:st|nd|rd|th)?\\s+([A-Za-z]{3})\\s+(\\d{4})$/i);
        if (!m) return "";
        var mon = MONTH_LOOKUP[m[2].toLowerCase()];
        if (!mon) return "";
        var dd = m[1].length === 1 ? ("0" + m[1]) : m[1];
        return m[3] + "-" + mon + "-" + dd;
      }

      function isoToDisplayDate(iso) {
        if (typeof iso !== "string") return "";
        var m = iso.trim().match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
        if (!m) return "";
        var idx = parseInt(m[2], 10) - 1;
        if (idx < 0 || idx > 11) return "";
        return m[3] + " " + MONTHS[idx] + " " + m[1];
      }

      function getLocalDateErrors(ed) {
        var errs = {};
        if (ed.dueDate && ed.date && ed.dueDate < ed.date) {
          errs.dueDate = "Due date cannot be earlier than the task start date.";
        }
        if ((ed.repeatFrequency || "Once") !== "Once" && ed.repeatEnd && ed.date && ed.repeatEnd < ed.date) {
          errs.repeatEnd = "Recurrence end date cannot be earlier than the task start date.";
        }
        return errs;
      }

      function getQcReviewers(opts, clientId) {
        if (!opts) return [];
        if (clientId && opts.qcReviewersByClient && Array.isArray(opts.qcReviewersByClient[clientId])) {
          return opts.qcReviewersByClient[clientId];
        }
        return Array.isArray(opts.qcReviewers) ? opts.qcReviewers : [];
      }

      function safeParseJson(text) {
        if (typeof text !== "string" || !text.trim()) return null;
        try {
          return JSON.parse(text);
        } catch (err) {
          logError("safeParseJson failed", err);
          return null;
        }
      }

      function extractToolPayload(res) {
        if (!res || typeof res !== "object") return null;
        if (res.structuredContent && typeof res.structuredContent === "object") {
          return res.structuredContent;
        }
        if (Array.isArray(res.content)) {
          for (var i = 0; i < res.content.length; i++) {
            var block = res.content[i];
            if (block && block.type === "text" && typeof block.text === "string") {
              var parsed = safeParseJson(block.text);
              if (parsed && typeof parsed === "object") return parsed;
            }
          }
        }
        if (typeof res.result === "string") {
          var parsedRes = safeParseJson(res.result);
          if (parsedRes && typeof parsedRes === "object") return parsedRes;
        }
        if (res.draftId || res.validation || res.createdTasks) return res;
        return null;
      }

      function applyHostTheme(theme) {
        if (theme === "dark") {
          document.body.classList.add("dark-theme");
          document.body.classList.remove("light-theme");
        } else if (theme === "light") {
          document.body.classList.add("light-theme");
          document.body.classList.remove("dark-theme");
        }
      }

      function sendMcpNotification(method, params) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ jsonrpc: "2.0", method: method, params: params || {} }, "*");
          }
        } catch (err) {
          logError("sendMcpNotification(" + method + ")", err);
        }
      }

      function sendMcpRequest(method, params) {
        return new Promise(function (resolve, reject) {
          if (!window.parent || window.parent === window) {
            reject(new Error("MCP Apps parent host unavailable"));
            return;
          }
          var id = rpcNextId++;
          var timer = setTimeout(function () {
            delete rpcPending[id];
            reject(new Error("Timed out waiting for host response to " + method));
          }, 30000);
          rpcPending[id] = {
            resolve: function (val) { clearTimeout(timer); resolve(val); },
            reject: function (err) { clearTimeout(timer); reject(err); }
          };
          try {
            window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: params || {} }, "*");
          } catch (err) {
            clearTimeout(timer);
            delete rpcPending[id];
            reject(err);
          }
        });
      }

      function notifySizeChanged() {
        try {
          var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
          var w = Math.ceil(window.innerWidth);
          if (state.mcpBridgeReady) {
            sendMcpNotification("ui/notifications/size-changed", { width: w, height: h });
          }
        } catch (_) {}
      }

      function initFromOutput(out) {
        if (!out || typeof out !== "object") return;
        if (out.created === true && Array.isArray(out.createdTasks)) {
          state.locked = "created";
          state.createdResult = out;
          state.busy = false;
          state.dirty = false;
          state.errorMsg = "";
          state.statusMsg = "";
          render();
          return;
        }
        if (out.cancelled === true || out.status === "cancelled") {
          state.locked = "cancelled";
          state.busy = false;
          state.dirty = false;
          state.errorMsg = "";
          state.statusMsg = "";
          render();
          return;
        }
        state.data = out;
        state.selected = {};
        state.edits = {};
        state.bulk = blankBulk();
        state.bulkErr = "";
        state.dirty = false;
        state.statusMsg = "";
        state.errorMsg = "";
        var defaultStartIso = (out.options && out.options.todayIso) || "";
        var list = (out.validation && out.validation.resolvedTasks && out.validation.resolvedTasks.length)
          ? out.validation.resolvedTasks
          : (out.tasks || []);
        list.forEach(function (t) {
          if (!t || !t.tempId) return;
          state.selected[t.tempId] = true;
          var primaryDept = Array.isArray(t.departments) && t.departments.length
            ? t.departments[0]
            : (t.department || "");
          state.edits[t.tempId] = {
            clientId: t.clientId || "",
            category: t.category || "",
            assigneeId: t.assigneeId == null ? "" : String(t.assigneeId),
            department: primaryDept,
            date: pmtDateToIso(t.date) || defaultStartIso,
            dueDate: pmtDateToIso(t.dueDate),
            repeatFrequency: t.repeatFrequency || "Once",
            repeatEnd: pmtDateToIso(t.repeatEnd),
            billable: t.billable === false ? false : true,
            qcEnabled: t.qcEnabled === true,
            qcAssigneeId: t.qcAssigneeId == null ? "" : String(t.qcAssigneeId),
            name: t.name || "",
            comment: t.comment || ""
          };
        });
        render();
      }

      function callTool(name, args) {
        if (state.locked) return Promise.resolve(null);
        state.busy = true;
        state.errorMsg = "";
        state.statusMsg = name === "create_tasks" ? "Creating tasks in Ethinos Flow Pro..." : "Updating draft...";
        render();

        var promise;
        if (state.mcpBridgeReady) {
          promise = sendMcpRequest("tools/call", { name: name, arguments: args });
        } else if (window.openai && typeof window.openai.callTool === "function") {
          promise = window.openai.callTool(name, args);
        } else {
          state.busy = false;
          state.statusMsg = "";
          state.errorMsg = "Interactive bridge unavailable. Please reply 'Confirm' in chat to proceed.";
          render();
          return Promise.resolve(null);
        }

        return promise.then(function (res) {
          state.busy = false;
          if (res && res.isError) {
            var errText = (res.content && res.content[0] && res.content[0].text) || "Tool call failed.";
            state.statusMsg = "";
            state.errorMsg = errText;
            logError("callTool(" + name + ") returned isError", errText);
            render();
            return null;
          }
          var payload = extractToolPayload(res);
          if (payload) {
            initFromOutput(payload);
            return payload;
          }
          state.statusMsg = "Completed " + name + ".";
          render();
          return res;
        }).catch(function (err) {
          state.busy = false;
          state.statusMsg = "";
          state.errorMsg = "Error: " + (err && err.message ? err.message : String(err));
          logError("callTool(" + name + ") rejected", err);
          render();
          return null;
        });
      }

      function openTaskLink(url) {
        if (!url) return;
        if (state.mcpBridgeReady) {
          sendMcpRequest("ui/open-link", { url: url }).catch(function () {
            window.open(url, "_blank", "noopener,noreferrer");
          });
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      }

      function renderCreatedState(root) {
        var res = state.createdResult || {};
        var list = res.createdTasks || [];
        var html = "";
        html += "<div class='header'><div><h2 class='title'>Ethinos Flow Pro · Tasks Created</h2>";
        html += "<p class='muted'>Draft " + esc(res.draftId) + " · Revision " + esc(res.revision) + (res.idempotentReplay ? " · Duplicate retry prevented" : "") + "</p></div>";
        html += "<span class='badge badge-ok'>Created (" + list.length + ")</span></div>";
        html += "<div class='banner-ok'>Successfully created " + list.length + " task" + (list.length === 1 ? "" : "s") + " in Ethinos Flow Pro. Further edits to this draft are locked.</div>";
        html += "<div class='subcard'>";
        list.forEach(function (t, idx) {
          var dueDisp = isoToDisplayDate(pmtDateToIso(t.dueDate));
          html += "<div class='created-row'>";
          html += "<div><div style='font-weight:700;'>" + (idx + 1) + ". " + esc(t.name) + "</div>";
          html += "<div class='muted'>Client: <strong>" + esc(t.clientName) + "</strong> · Assignee: <strong>" + esc(t.assigneeName) + "</strong>" + (dueDisp ? " · Due: " + esc(dueDisp) : "") + "</div>";
          html += "<div class='muted mono'>PMT Task ID: " + esc(t.id) + "</div></div>";
          if (t.taskUrl) {
            html += "<a href='" + esc(t.taskUrl) + "' target='_blank' rel='noopener noreferrer' class='task-link' data-open-url='" + esc(t.taskUrl) + "'>Open in Flow Pro ↗</a>";
          }
          html += "</div>";
        });
        html += "</div>";
        root.innerHTML = html;
        root.querySelectorAll("[data-open-url]").forEach(function (a) {
          a.addEventListener("click", function (ev) {
            ev.preventDefault();
            openTaskLink(a.getAttribute("data-open-url"));
          });
        });
        notifySizeChanged();
      }

      function renderCancelledState(root) {
        var d = state.data || {};
        var html = "";
        html += "<div class='header'><div><h2 class='title'>Ethinos Flow Pro · Draft Cancelled</h2>";
        html += "<p class='muted'>Draft " + esc(d.draftId || "") + "</p></div>";
        html += "<span class='badge badge-warn'>Cancelled</span></div>";
        html += "<div class='banner-warn'>This task draft was cancelled. No tasks were created in Ethinos Flow Pro, and further edits are locked.</div>";
        root.innerHTML = html;
        notifySizeChanged();
      }

      function renderBulkPanel(opts, selectedCount) {
        var b = state.bulk;
        var html = "";
        html += "<div class='bulk-panel' id='bulk-edit-panel'>";
        html += "<div class='bulk-header'>";
        html += "<h3 class='bulk-title'>Bulk Edit Selected Tasks (" + selectedCount + " selected)</h3>";
        html += "<button type='button' id='btn-bulk-apply' class='btn-primary' " + (state.busy || selectedCount === 0 ? "disabled" : "") + ">Apply to Selected (" + selectedCount + ")</button>";
        html += "</div>";
        if (state.bulkErr) {
          html += "<div class='banner-err' style='margin-bottom:8px;'>" + esc(state.bulkErr) + "</div>";
        }
        html += "<div class='bulk-grid'>";

        html += "<label class='field'>Client<select class='bulk-field' data-bulk='clientId'" + (state.busy ? " disabled" : "") + "><option value=''>— No change —</option>";
        (opts.clients || []).forEach(function (c) {
          html += "<option value='" + esc(c.id) + "' " + (String(b.clientId) === String(c.id) ? "selected" : "") + ">" + esc(c.name) + "</option>";
        });
        html += "</select></label>";

        html += "<label class='field'>Assignee<select class='bulk-field' data-bulk='assigneeId'" + (state.busy ? " disabled" : "") + "><option value=''>— No change —</option>";
        (opts.users || []).forEach(function (u) {
          html += "<option value='" + esc(u.id) + "' " + (String(b.assigneeId) === String(u.id) ? "selected" : "") + ">" + esc(u.name) + "</option>";
        });
        html += "</select></label>";

        html += "<label class='field'><span class='field-label-row'><span>Start Date</span><span class='date-fmt'>" + esc(b.date ? isoToDisplayDate(b.date) : "No change") + "</span></span>";
        html += "<input type='date' class='bulk-field' data-bulk='date' value='" + esc(b.date) + "'" + (state.busy ? " disabled" : "") + " /></label>";

        html += "<label class='field'><span class='field-label-row'><span>Due Date</span><span class='date-fmt'>" + esc(b.clearDueDate ? "Clear due date" : (b.dueDate ? isoToDisplayDate(b.dueDate) : "No change")) + "</span></span>";
        html += "<div class='date-row'><input type='date' class='bulk-field' data-bulk='dueDate' value='" + esc(b.dueDate) + "'" + (b.date ? " min='" + esc(b.date) + "'" : "") + (state.busy ? " disabled" : "") + " />";
        html += "<button type='button' class='btn-clear' id='bulk-clear-due' title='Clear due date for selected tasks'" + (state.busy ? " disabled" : "") + ">Clear</button></div></label>";

        html += "<label class='field'>Department<select class='bulk-field' data-bulk='department'" + (state.busy ? " disabled" : "") + "><option value=''>— No change —</option>";
        (opts.departments || []).forEach(function (dept) {
          html += "<option value='" + esc(dept) + "' " + (b.department === dept ? "selected" : "") + ">" + esc(dept) + "</option>";
        });
        html += "</select></label>";

        html += "<label class='field'>Category<select class='bulk-field' data-bulk='category'" + (state.busy ? " disabled" : "") + "><option value=''>— No change —</option>";
        (opts.categories || []).forEach(function (cat) {
          html += "<option value='" + esc(cat) + "' " + (b.category === cat ? "selected" : "") + ">" + esc(cat) + "</option>";
        });
        html += "</select></label>";

        html += "<label class='field'>Billable Status<select class='bulk-field' data-bulk='billable'" + (state.busy ? " disabled" : "") + ">";
        html += "<option value='' " + (b.billable === "" ? "selected" : "") + ">— No change —</option>";
        html += "<option value='true' " + (b.billable === "true" ? "selected" : "") + ">Billable</option>";
        html += "<option value='false' " + (b.billable === "false" ? "selected" : "") + ">Non-billable</option>";
        html += "</select></label>";

        html += "<label class='field'>QC Requirement<select class='bulk-field' data-bulk='qcEnabled'" + (state.busy ? " disabled" : "") + ">";
        html += "<option value='' " + (b.qcEnabled === "" ? "selected" : "") + ">— No change —</option>";
        html += "<option value='true' " + (b.qcEnabled === "true" ? "selected" : "") + ">QC Required</option>";
        html += "<option value='false' " + (b.qcEnabled === "false" ? "selected" : "") + ">No QC</option>";
        html += "</select></label>";

        if (b.qcEnabled === "true") {
          var bulkReviewers = getQcReviewers(opts, b.clientId);
          html += "<label class='field'>QC Reviewer<select class='bulk-field' data-bulk='qcAssigneeId'" + (state.busy ? " disabled" : "") + "><option value=''>Select QC reviewer (optional)</option>";
          bulkReviewers.forEach(function (r) {
            var label = r.name + (r.role ? " (" + r.role + ")" : "");
            html += "<option value='" + esc(r.id) + "' " + (String(b.qcAssigneeId) === String(r.id) ? "selected" : "") + ">" + esc(label) + "</option>";
          });
          html += "</select></label>";
        }

        html += "<label class='field'>Recurrence<select class='bulk-field' data-bulk='repeatFrequency'" + (state.busy ? " disabled" : "") + ">";
        html += "<option value='' " + (b.repeatFrequency === "" ? "selected" : "") + ">— No change —</option>";
        REPEAT_OPTIONS.forEach(function (rf) {
          html += "<option value='" + esc(rf) + "' " + (b.repeatFrequency === rf ? "selected" : "") + ">" + esc(rf) + "</option>";
        });
        html += "</select></label>";

        if (b.repeatFrequency && b.repeatFrequency !== "Once") {
          html += "<label class='field'><span class='field-label-row'><span>Recurrence End Date</span><span class='date-fmt'>" + esc(b.clearRepeatEnd ? "Clear end date" : (b.repeatEnd ? isoToDisplayDate(b.repeatEnd) : "Optional")) + "</span></span>";
          html += "<div class='date-row'><input type='date' class='bulk-field' data-bulk='repeatEnd' value='" + esc(b.repeatEnd) + "'" + (b.date ? " min='" + esc(b.date) + "'" : "") + (state.busy ? " disabled" : "") + " />";
          html += "<button type='button' class='btn-clear' id='bulk-clear-repeat-end' title='Clear recurrence end date'" + (state.busy ? " disabled" : "") + ">Clear</button></div></label>";
        }

        html += "</div></div>";
        return html;
      }

      function render() {
        try {
          var root = document.getElementById("root");
          if (!root) return;

          if (state.locked === "created") {
            renderCreatedState(root);
            return;
          }
          if (state.locked === "cancelled") {
            renderCancelledState(root);
            return;
          }

          var d = state.data;
          if (!d || !d.validation) {
            root.innerHTML = "<p class='muted'>Waiting for validated task draft...</p>";
            notifySizeChanged();
            return;
          }

          var v = d.validation;
          var opts = d.options || { clients: [], users: [], categories: [], departments: [], timezone: "Asia/Kolkata", todayIso: "" };
          var tasks = v.resolvedTasks && v.resolvedTasks.length ? v.resolvedTasks : (d.tasks || []);
          var issues = [].concat(v.missingFields || [], v.invalidFields || [], v.ambiguousFields || []);
          var dupes = v.duplicateWarnings || [];

          var issuesByTaskField = {};
          issues.forEach(function (iss) {
            var key = (iss.tempId || "draft") + "::" + (iss.field || "");
            if (!issuesByTaskField[key]) issuesByTaskField[key] = [];
            issuesByTaskField[key].push(iss.message);
          });

          var hasLocalDateError = false;
          function fieldErrHtml(tempId, field, localErr) {
            var msgs = (issuesByTaskField[tempId + "::" + field] || []).slice();
            if (localErr) {
              hasLocalDateError = true;
              msgs.push(localErr);
            }
            if (!msgs.length) return "";
            return "<div class='field-err'>" + esc(msgs.join(" ")) + "</div>";
          }

          var selectedCount = Object.keys(state.selected).filter(function (k) { return state.selected[k]; }).length;

          var html = "";
          html += "<div class='header'><div><h2 class='title'>Ethinos Flow Pro · Task Preview</h2>";
          html += "<p class='muted'>Draft " + esc(d.draftId) + " · Revision " + esc(d.revision) + " · Timezone: " + esc(opts.timezone || v.timezone || "Asia/Kolkata") + "</p></div>";
          html += "<span class='badge " + (v.valid && !state.dirty ? "badge-ok" : "badge-warn") + "'>" + (v.valid && !state.dirty ? "Ready to Create" : (state.dirty ? "Revalidation Needed" : "Needs Clarification")) + "</span></div>";

          if (d.pluginUpdateNotice && d.pluginUpdateNotice.updateRequired && !state.dismissedUpdateNotice) {
            html += "<div class='banner-warn' id='plugin-update-popup' style='display:flex;justify-content:space-between;align-items:flex-start;gap:10px;'>";
            html += "<div><strong>Plugin Update Required — Refresh or Reinstall Ethinos Flow Pro</strong><div style='margin-top:3px;'>" + esc(d.pluginUpdateNotice.releaseSummary) + " " + esc(d.pluginUpdateNotice.instructions) + "</div></div>";
            html += "<button type='button' id='btn-dismiss-update' class='btn-clear' title='Dismiss'>×</button></div>";
          }
          if (state.errorMsg) {
            html += "<div class='banner-err'>" + esc(state.errorMsg) + "</div>";
          }
          if (state.statusMsg) {
            html += "<div class='banner-warn'>" + esc(state.statusMsg) + "</div>";
          }
          if (state.dirty) {
            html += "<div class='banner-warn'>You have unapplied selection or field edits. Click <strong>Apply Edits</strong> to revalidate before creating tasks.</div>";
          }
          if (issues.length) {
            html += "<div class='banner-err'><strong>Validation issues (" + issues.length + "):</strong><ul style='margin:4px 0 0;padding-left:16px;'>";
            issues.forEach(function (i) {
              html += "<li><strong>" + esc(i.field) + ":</strong> " + esc(i.message) + "</li>";
            });
            html += "</ul></div>";
          }
          if (dupes.length) {
            html += "<div class='banner-warn'><strong>Duplicate warnings:</strong><ul style='margin:4px 0 0;padding-left:16px;'>";
            dupes.forEach(function (w) {
              html += "<li>" + esc(w.draftTaskName) + " resembles &quot;" + esc(w.existingTaskName) + "&quot; (" + esc(w.existingStatus) + ")</li>";
            });
            html += "</ul></div>";
          }

          if (tasks.length > 1) {
            html += renderBulkPanel(opts, selectedCount);
          }

          tasks.forEach(function (t, idx) {
            var ed = state.edits[t.tempId] || {};
            var isSelected = Boolean(state.selected[t.tempId]);
            var localErrs = getLocalDateErrors(ed);
            html += "<div class='subcard" + (isSelected ? "" : " deselected") + "' data-temp-id='" + esc(t.tempId) + "'>";
            html += "<label style='display:flex;align-items:center;gap:6px;font-weight:700;cursor:pointer;'>";
            html += "<input type='checkbox' class='sel-box' style='width:auto;' data-id='" + esc(t.tempId) + "' " + (isSelected ? "checked" : "") + (state.busy ? " disabled" : "") + " />";
            html += "Task #" + (idx + 1) + ": " + esc(ed.name || t.name || "Untitled") + (isSelected ? "" : " (will be removed)") + "</label>";
            html += "<div class='grid'>";

            html += "<label class='field'>Client<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='clientId'" + (state.busy ? " disabled" : "") + "><option value=''>Select client...</option>";
            (opts.clients || []).forEach(function (c) {
              html += "<option value='" + esc(c.id) + "' " + (String(ed.clientId) === String(c.id) ? "selected" : "") + ">" + esc(c.name) + "</option>";
            });
            html += "</select>" + fieldErrHtml(t.tempId, "clientId") + "</label>";

            html += "<label class='field'>Assignee<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='assigneeId'" + (state.busy ? " disabled" : "") + "><option value=''>Select assignee...</option>";
            (opts.users || []).forEach(function (u) {
              html += "<option value='" + esc(u.id) + "' " + (String(ed.assigneeId) === String(u.id) ? "selected" : "") + ">" + esc(u.name) + "</option>";
            });
            html += "</select>" + fieldErrHtml(t.tempId, "assigneeId") + "</label>";

            html += "<label class='field'>Department<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='department'" + (state.busy ? " disabled" : "") + "><option value=''>Select department...</option>";
            (opts.departments || []).forEach(function (dept) {
              html += "<option value='" + esc(dept) + "' " + (ed.department === dept ? "selected" : "") + ">" + esc(dept) + "</option>";
            });
            html += "</select>" + fieldErrHtml(t.tempId, "departments") + "</label>";

            html += "<label class='field'>Category<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='category'" + (state.busy ? " disabled" : "") + "><option value=''>Select category...</option>";
            (opts.categories || []).forEach(function (cat) {
              html += "<option value='" + esc(cat) + "' " + (ed.category === cat ? "selected" : "") + ">" + esc(cat) + "</option>";
            });
            html += "</select>" + fieldErrHtml(t.tempId, "category") + "</label>";

            html += "<label class='field'><span class='field-label-row'><span>Start Date</span><span class='date-fmt'>" + esc(isoToDisplayDate(ed.date) || "Not set") + "</span></span>";
            html += "<input type='date' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='date' value='" + esc(ed.date || "") + "'" + (state.busy ? " disabled" : "") + " />" + fieldErrHtml(t.tempId, "date") + "</label>";

            html += "<label class='field'><span class='field-label-row'><span>Due Date</span><span class='date-fmt'>" + esc(ed.dueDate ? isoToDisplayDate(ed.dueDate) : "Blank (optional)") + "</span></span>";
            html += "<div class='date-row'><input type='date' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='dueDate' value='" + esc(ed.dueDate || "") + "'" + (ed.date ? " min='" + esc(ed.date) + "'" : "") + (state.busy ? " disabled" : "") + " />";
            if (ed.dueDate) {
              html += "<button type='button' class='btn-clear clear-date-btn' data-id='" + esc(t.tempId) + "' data-field='dueDate' title='Clear due date'" + (state.busy ? " disabled" : "") + ">×</button>";
            }
            html += "</div>" + fieldErrHtml(t.tempId, "dueDate", localErrs.dueDate) + "</label>";

            html += "<label class='field'>Billable Status<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='billable'" + (state.busy ? " disabled" : "") + ">";
            html += "<option value='true' " + (ed.billable !== false ? "selected" : "") + ">Billable</option>";
            html += "<option value='false' " + (ed.billable === false ? "selected" : "") + ">Non-billable</option>";
            html += "</select></label>";

            html += "<label class='field'>QC Requirement<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='qcEnabled'" + (state.busy ? " disabled" : "") + ">";
            html += "<option value='false' " + (!ed.qcEnabled ? "selected" : "") + ">No QC</option>";
            html += "<option value='true' " + (ed.qcEnabled ? "selected" : "") + ">QC Required</option>";
            html += "</select></label>";

            if (ed.qcEnabled) {
              var taskReviewers = getQcReviewers(opts, ed.clientId);
              html += "<label class='field'>QC Reviewer<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='qcAssigneeId'" + (state.busy ? " disabled" : "") + "><option value=''>Select QC reviewer (optional)</option>";
              taskReviewers.forEach(function (r) {
                var rLabel = r.name + (r.role ? " (" + r.role + ")" : "");
                html += "<option value='" + esc(r.id) + "' " + (String(ed.qcAssigneeId) === String(r.id) ? "selected" : "") + ">" + esc(rLabel) + "</option>";
              });
              html += "</select>" + fieldErrHtml(t.tempId, "qcAssigneeId") + "</label>";
            }

            html += "<label class='field'>Recurrence<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='repeatFrequency'" + (state.busy ? " disabled" : "") + ">";
            REPEAT_OPTIONS.forEach(function (rf) {
              html += "<option value='" + esc(rf) + "' " + ((ed.repeatFrequency || "Once") === rf ? "selected" : "") + ">" + esc(rf) + "</option>";
            });
            html += "</select></label>";

            if ((ed.repeatFrequency || "Once") !== "Once") {
              html += "<label class='field'><span class='field-label-row'><span>Recurrence End Date</span><span class='date-fmt'>" + esc(ed.repeatEnd ? isoToDisplayDate(ed.repeatEnd) : "Optional") + "</span></span>";
              html += "<div class='date-row'><input type='date' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='repeatEnd' value='" + esc(ed.repeatEnd || "") + "'" + (ed.date ? " min='" + esc(ed.date) + "'" : "") + (state.busy ? " disabled" : "") + " />";
              if (ed.repeatEnd) {
                html += "<button type='button' class='btn-clear clear-date-btn' data-id='" + esc(t.tempId) + "' data-field='repeatEnd' title='Clear recurrence end date'" + (state.busy ? " disabled" : "") + ">×</button>";
              }
              html += "</div>" + fieldErrHtml(t.tempId, "repeatEnd", localErrs.repeatEnd) + "</label>";
            }

            html += "</div>";

            html += "<label class='field' style='margin-top:8px;'>Task Name<input type='text' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='name' value='" + esc(ed.name) + "'" + (state.busy ? " disabled" : "") + " />" + fieldErrHtml(t.tempId, "name") + "</label>";
            html += "<label class='field' style='margin-top:6px;'>Description<textarea rows='2' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='comment'" + (state.busy ? " disabled" : "") + ">" + esc(ed.comment) + "</textarea>" + fieldErrHtml(t.tempId, "comment") + "</label>";
            if (t.appliedDefaults && t.appliedDefaults.length) {
              html += "<p class='defaults'>Assumptions / Defaults: " + esc(t.appliedDefaults.join(" · ")) + "</p>";
            }
            html += "</div>";
          });

          html += "<div class='footer'>";
          html += "<button type='button' id='btn-cancel' class='btn-secondary' " + (state.busy ? "disabled" : "") + ">Cancel</button>";
          html += "<div style='display:flex;gap:8px;'>";
          html += "<button type='button' id='btn-update' class='btn-primary' " + (state.busy || hasLocalDateError ? "disabled" : "") + ">Apply Edits</button>";
          html += "<button type='button' id='btn-create' class='btn-create' " + (!d.readyForConfirmation || !d.confirmationToken || state.dirty || hasLocalDateError || selectedCount === 0 || state.busy ? "disabled" : "") + ">Create Selected Tasks (" + selectedCount + ")</button>";
          html += "</div></div>";

          root.innerHTML = html;

          var btnDismissUpdate = document.getElementById("btn-dismiss-update");
          if (btnDismissUpdate) btnDismissUpdate.addEventListener("click", function () {
            state.dismissedUpdateNotice = true;
            render();
          });

          // Bind bulk edit controls
          root.querySelectorAll(".bulk-field").forEach(function (el) {
            el.addEventListener("change", function (e) {
              var key = e.target.dataset.bulk;
              state.bulk[key] = e.target.value;
              if (key === "dueDate" && e.target.value) state.bulk.clearDueDate = false;
              if (key === "repeatEnd" && e.target.value) state.bulk.clearRepeatEnd = false;
              if (key === "repeatFrequency" && e.target.value === "Once") {
                state.bulk.repeatEnd = "";
                state.bulk.clearRepeatEnd = false;
              }
              if (key === "qcEnabled" && e.target.value !== "true") {
                state.bulk.qcAssigneeId = "";
              }
              state.bulkErr = "";
              render();
            });
          });

          var bulkClearDue = document.getElementById("bulk-clear-due");
          if (bulkClearDue) bulkClearDue.addEventListener("click", function () {
            state.bulk.dueDate = "";
            state.bulk.clearDueDate = true;
            state.bulkErr = "";
            render();
          });

          var bulkClearRepeatEnd = document.getElementById("bulk-clear-repeat-end");
          if (bulkClearRepeatEnd) bulkClearRepeatEnd.addEventListener("click", function () {
            state.bulk.repeatEnd = "";
            state.bulk.clearRepeatEnd = true;
            state.bulkErr = "";
            render();
          });

          var btnBulkApply = document.getElementById("btn-bulk-apply");
          if (btnBulkApply) btnBulkApply.addEventListener("click", function () {
            var b = state.bulk;
            if (b.date && b.dueDate && b.dueDate < b.date) {
              state.bulkErr = "Bulk due date cannot be earlier than bulk start date.";
              render();
              return;
            }
            if (b.date && b.repeatFrequency && b.repeatFrequency !== "Once" && b.repeatEnd && b.repeatEnd < b.date) {
              state.bulkErr = "Bulk recurrence end date cannot be earlier than bulk start date.";
              render();
              return;
            }
            var changed = false;
            Object.keys(state.selected).forEach(function (id) {
              if (!state.selected[id] || !state.edits[id]) return;
              var ed = state.edits[id];
              if (b.clientId) { ed.clientId = b.clientId; changed = true; }
              if (b.assigneeId) { ed.assigneeId = b.assigneeId; changed = true; }
              if (b.date) { ed.date = b.date; changed = true; }
              if (b.clearDueDate) { ed.dueDate = ""; changed = true; }
              else if (b.dueDate) { ed.dueDate = b.dueDate; changed = true; }
              if (b.department) { ed.department = b.department; changed = true; }
              if (b.category) { ed.category = b.category; changed = true; }
              if (b.billable === "true" || b.billable === "false") { ed.billable = b.billable === "true"; changed = true; }
              if (b.qcEnabled === "true" || b.qcEnabled === "false") {
                ed.qcEnabled = b.qcEnabled === "true";
                if (!ed.qcEnabled) ed.qcAssigneeId = "";
                changed = true;
              }
              if (b.qcAssigneeId && ed.qcEnabled) { ed.qcAssigneeId = b.qcAssigneeId; changed = true; }
              if (b.repeatFrequency) {
                ed.repeatFrequency = b.repeatFrequency;
                if (b.repeatFrequency === "Once") ed.repeatEnd = "";
                changed = true;
              }
              if (b.clearRepeatEnd) { ed.repeatEnd = ""; changed = true; }
              else if (b.repeatEnd && (ed.repeatFrequency || "Once") !== "Once") { ed.repeatEnd = b.repeatEnd; changed = true; }
            });
            if (changed) {
              state.dirty = true;
              state.bulkErr = "";
              state.statusMsg = "Bulk values applied to selected tasks. Click Apply Edits to revalidate before creating.";
            }
            render();
          });

          // Bind per-task controls
          root.querySelectorAll(".sel-box").forEach(function (el) {
            el.addEventListener("change", function (e) {
              state.selected[e.target.dataset.id] = e.target.checked;
              state.dirty = true;
              render();
            });
          });

          root.querySelectorAll(".clear-date-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
              var id = btn.dataset.id;
              var field = btn.dataset.field;
              if (state.edits[id]) {
                state.edits[id][field] = "";
                state.dirty = true;
                render();
              }
            });
          });

          root.querySelectorAll(".ed-field").forEach(function (el) {
            function onFieldEdit(e) {
              var id = e.target.dataset.id;
              var f = e.target.dataset.field;
              if (!state.edits[id]) state.edits[id] = {};
              if (f === "billable" || f === "qcEnabled") {
                state.edits[id][f] = e.target.value === "true";
                if (f === "qcEnabled" && !state.edits[id].qcEnabled) {
                  state.edits[id].qcAssigneeId = "";
                }
              } else {
                state.edits[id][f] = e.target.value;
                if (f === "repeatFrequency" && e.target.value === "Once") {
                  state.edits[id].repeatEnd = "";
                }
                if (f === "clientId" && state.edits[id].qcAssigneeId) {
                  var nextReviewers = getQcReviewers(opts, e.target.value);
                  var stillEligible = nextReviewers.some(function (r) { return String(r.id) === String(state.edits[id].qcAssigneeId); });
                  if (!stillEligible) state.edits[id].qcAssigneeId = "";
                }
              }
              if (!state.dirty) {
                state.dirty = true;
                var createBtn = document.getElementById("btn-create");
                if (createBtn) createBtn.disabled = true;
              }
            }
            el.addEventListener("input", onFieldEdit);
            el.addEventListener("change", function (e) {
              onFieldEdit(e);
              render();
            });
          });

          var btnCancel = document.getElementById("btn-cancel");
          if (btnCancel) btnCancel.addEventListener("click", function () {
            callTool("cancel_task_draft", { draftId: d.draftId });
          });

          var btnUpdate = document.getElementById("btn-update");
          if (btnUpdate) btnUpdate.addEventListener("click", function () {
            var removeTempIds = Object.keys(state.selected).filter(function (k) { return !state.selected[k]; });
            var selectedIds = Object.keys(state.edits).filter(function (k) { return state.selected[k]; });
            for (var i = 0; i < selectedIds.length; i++) {
              var errs = getLocalDateErrors(state.edits[selectedIds[i]]);
              if (errs.dueDate || errs.repeatEnd) {
                state.errorMsg = errs.dueDate || errs.repeatEnd;
                render();
                return;
              }
            }
            var taskUpdates = selectedIds.map(function (k) {
              var ed = state.edits[k];
              return {
                tempId: k,
                clientId: ed.clientId || null,
                category: ed.category || null,
                assigneeId: ed.assigneeId || null,
                departments: ed.department ? [ed.department] : null,
                date: ed.date || null,
                dueDate: ed.dueDate ? ed.dueDate : null,
                repeatFrequency: ed.repeatFrequency || "Once",
                repeatEnd: (ed.repeatFrequency || "Once") !== "Once" && ed.repeatEnd ? ed.repeatEnd : null,
                billable: ed.billable !== false,
                qcEnabled: Boolean(ed.qcEnabled),
                qcAssigneeId: ed.qcEnabled && ed.qcAssigneeId ? ed.qcAssigneeId : null,
                name: ed.name || "",
                comment: ed.comment || ""
              };
            });
            callTool("update_task_draft", { draftId: d.draftId, taskUpdates: taskUpdates, removeTempIds: removeTempIds })
              .then(function (updRes) {
                if (!updRes) return;
                return callTool("validate_task_draft", { draftId: d.draftId });
              });
          });

          var btnCreate = document.getElementById("btn-create");
          if (btnCreate) btnCreate.addEventListener("click", function () {
            if (state.busy || state.locked || state.dirty) return;
            callTool("create_tasks", {
              draftId: d.draftId,
              revision: d.revision,
              confirmationToken: d.confirmationToken,
              employeeConfirmed: true,
              idempotencyKey: d.draftId + ":rev:" + d.revision
            });
          });

          notifySizeChanged();
        } catch (err) {
          logError("render failed", err);
          var fallbackRoot = document.getElementById("root");
          if (fallbackRoot) {
            fallbackRoot.innerHTML = "<div class='banner-err'>Preview failed to render. Please review the text summary in chat and reply &quot;Confirm&quot; to create tasks.</div>";
          }
        }
      }

      // 1. MCP Apps JSON-RPC 2.0 postMessage listener
      window.addEventListener("message", function (ev) {
        var msg = ev && ev.data;
        if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;

        if (msg.id != null && rpcPending[msg.id]) {
          var pending = rpcPending[msg.id];
          delete rpcPending[msg.id];
          if (msg.error) {
            pending.reject(new Error(msg.error.message || "Host RPC error"));
          } else {
            pending.resolve(msg.result);
          }
          return;
        }

        if (msg.method === "ui/notifications/tool-result" && msg.params) {
          var payload = extractToolPayload(msg.params);
          if (payload) initFromOutput(payload);
        } else if (msg.method === "ui/notifications/host-context-changed" && msg.params && msg.params.theme) {
          applyHostTheme(msg.params.theme);
        } else if (msg.method === "ui/notifications/tool-cancelled") {
          state.busy = false;
          state.statusMsg = "Action cancelled by host.";
          render();
        }
      });

      // Perform MCP Apps ui/initialize handshake when inside an iframe host
      if (window.parent && window.parent !== window) {
        sendMcpRequest("ui/initialize", {
          protocolVersion: "2026-01-26",
          appInfo: { name: "ethinos-task-preview", version: "1.2.0" },
          appCapabilities: {}
        }).then(function (initRes) {
          state.mcpBridgeReady = true;
          if (initRes && initRes.hostContext && initRes.hostContext.theme) {
            applyHostTheme(initRes.hostContext.theme);
          }
          sendMcpNotification("ui/notifications/initialized", {});
          notifySizeChanged();
        }).catch(function () {
          // Host does not speak MCP Apps postMessage (e.g. legacy Skybridge-only host); window.openai fallback remains active.
        });
      }

      // 2. Legacy ChatGPT window.openai bridge fallback
      if (window.openai && window.openai.toolOutput) {
        initFromOutput(window.openai.toolOutput);
      }
      window.addEventListener("openai:set_globals", function (ev) {
        if (ev && ev.detail && ev.detail.globals && ev.detail.globals.toolOutput) {
          initFromOutput(ev.detail.globals.toolOutput);
        }
      });
    })();
  </script>
</body>
</html>`;
}
