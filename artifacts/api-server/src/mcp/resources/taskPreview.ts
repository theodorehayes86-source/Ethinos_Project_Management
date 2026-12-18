import type { DraftValidationResult } from "../services/validationService";

export const TASK_PREVIEW_RESOURCE_URI = "ui://widget/ethinos-task-preview.html";
export const TASK_PREVIEW_MIME_TYPE = "text/html+skybridge";

/**
 * Clean Markdown/text fallback preview for MCP clients that do not render Apps SDK widgets.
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
      lines.push(
        `${idx + 1}. **${t.name}** [${t.clientName}] — Assignee: ${t.assigneeName} | Category: ${t.category} | Start: ${t.date}${t.dueDate ? ` | Due: ${t.dueDate}` : ""} | Repeat: ${t.repeatFrequency}`,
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
      lines.push(`- [${iss.kind.toUpperCase()}] ${iss.field}: ${iss.message}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

/**
 * Self-contained OpenAI Apps SDK interactive task preview widget (text/html+skybridge).
 * Reads toolOutput from window.openai, populates dropdowns strictly from authorised PMT options,
 * supports task selection, inline editing, Cancel, and revision-bound Create Selected Tasks.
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
    body { margin: 0; padding: 14px; background: #f8fafc; color: #0f172a; font-size: 13px; }
    @media (prefers-color-scheme: dark) {
      body { background: #101010; color: #e8e8e8; }
      .card { background: #262626 !important; border-color: #404040 !important; }
      .subcard { background: #1a1a20 !important; border-color: #333333 !important; }
      .header, .footer { border-color: #404040 !important; }
      input, select, textarea { background: #2c2c34 !important; color: #f2f2f5 !important; border-color: #4a4a58 !important; }
      .muted, .defaults { color: #a5aecf !important; }
      .badge-ok { background: #14331c !important; color: #5ee03e !important; border-color: #4ec32e !important; }
      .badge-warn, .banner-warn { background: #362f12 !important; color: #f1dd55 !important; border-color: #c9b53e !important; }
      .banner-err { background: #3a1918 !important; color: #ff847a !important; border-color: #e65144 !important; }
      .btn-secondary { background: #33333e !important; color: #e8e8e8 !important; }
    }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px; max-width: 780px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; margin-bottom: 12px; }
    .title { font-size: 15px; font-weight: 800; margin: 0; }
    .muted { color: #64748b; font-size: 11px; margin: 2px 0 0; }
    .badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .badge-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .badge-warn { background: #fffbeb; color: #92400e; border: 1px solid #fde68a; }
    .banner-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; }
    .banner-err { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; font-size: 12px; }
    .subcard { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; margin-bottom: 10px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
    label.field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; font-weight: 600; }
    input, select, textarea { border: 1px solid #cbd5e1; border-radius: 7px; padding: 5px 8px; font-size: 12px; font-family: inherit; }
    .footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 14px; padding-top: 10px; border-top: 1px solid #e2e8f0; }
    button { border: none; border-radius: 8px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-primary { background: #2563eb; color: #ffffff; }
    .btn-create { background: #059669; color: #ffffff; }
    .btn-secondary { background: #e2e8f0; color: #1e293b; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .defaults { font-size: 11px; color: #64748b; margin-top: 6px; }
  </style>
</head>
<body>
  <div id="root" class="card">
    <p class="muted">Loading Ethinos Flow Pro task preview...</p>
  </div>
  <script>
    (function () {
      var state = { data: null, selected: {}, edits: {}, dirty: false, busy: false, statusMsg: "" };

      function esc(v) {
        return String(v == null ? "" : v)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      }

      function initFromOutput(out) {
        if (!out) return;
        state.data = out;
        state.selected = {};
        state.edits = {};
        state.dirty = false;
        state.statusMsg = "";
        var list = (out.validation && out.validation.resolvedTasks) || out.tasks || [];
        list.forEach(function (t) {
          state.selected[t.tempId] = true;
          state.edits[t.tempId] = {
            clientId: t.clientId || "",
            category: t.category || "",
            assigneeId: t.assigneeId == null ? "" : String(t.assigneeId),
            dueDate: t.dueDate || "",
            name: t.name || "",
            comment: t.comment || ""
          };
        });
        render();
      }

      function callTool(name, args) {
        if (!window.openai || typeof window.openai.callTool !== "function") {
          state.statusMsg = "Interactive actions require ChatGPT Apps SDK. Confirm in chat instead.";
          render();
          return Promise.resolve(null);
        }
        state.busy = true;
        state.statusMsg = "Working...";
        render();
        return window.openai.callTool(name, args).then(function (res) {
          state.busy = false;
          if (res && res.structuredContent) {
            initFromOutput(res.structuredContent);
          } else {
            state.statusMsg = "Completed " + name + ".";
            render();
          }
          return res;
        }).catch(function (err) {
          state.busy = false;
          state.statusMsg = "Error: " + (err && err.message ? err.message : String(err));
          render();
          return null;
        });
      }

      function render() {
        var root = document.getElementById("root");
        var d = state.data;
        if (!d || !d.validation) {
          root.innerHTML = "<p class='muted'>Waiting for validated task draft...</p>";
          return;
        }
        var v = d.validation;
        var opts = d.options || { clients: [], users: [], categories: [] };
        var tasks = v.resolvedTasks && v.resolvedTasks.length ? v.resolvedTasks : (d.tasks || []);
        var issues = [].concat(v.missingFields || [], v.invalidFields || [], v.ambiguousFields || []);
        var dupes = v.duplicateWarnings || [];

        var html = "";
        html += "<div class='header'><div><h2 class='title'>Ethinos Flow Pro · Task Preview</h2>";
        html += "<p class='muted'>Draft " + esc(d.draftId) + " · Revision " + esc(d.revision) + "</p></div>";
        html += "<span class='badge " + (v.valid ? "badge-ok" : "badge-warn") + "'>" + (v.valid ? "Ready to Create" : "Needs Clarification") + "</span></div>";

        if (state.statusMsg) {
          html += "<div class='banner-warn'>" + esc(state.statusMsg) + "</div>";
        }
        if (state.dirty) {
          html += "<div class='banner-warn'>You have unapplied selection or field edits. Click <strong>Apply Edits</strong> to revalidate and refresh confirmation before creating tasks.</div>";
        }
        if (issues.length) {
          html += "<div class='banner-err'><strong>Validation issues:</strong><ul style='margin:4px 0 0;padding-left:16px;'>";
          issues.forEach(function (i) { html += "<li><strong>" + esc(i.field) + ":</strong> " + esc(i.message) + "</li>"; });
          html += "</ul></div>";
        }
        if (dupes.length) {
          html += "<div class='banner-warn'><strong>Duplicate warnings:</strong><ul style='margin:4px 0 0;padding-left:16px;'>";
          dupes.forEach(function (w) { html += "<li>" + esc(w.draftTaskName) + " resembles \"" + esc(w.existingTaskName) + "\" (" + esc(w.existingStatus) + ")</li>"; });
          html += "</ul></div>";
        }

        tasks.forEach(function (t, idx) {
          var ed = state.edits[t.tempId] || {};
          html += "<div class='subcard' data-temp-id='" + esc(t.tempId) + "'>";
          html += "<label style='display:flex;align-items:center;gap:6px;font-weight:700;'>";
          html += "<input type='checkbox' class='sel-box' data-id='" + esc(t.tempId) + "' " + (state.selected[t.tempId] ? "checked" : "") + " />";
          html += "Task #" + (idx + 1) + ": " + esc(ed.name || t.name || "Untitled") + "</label>";
          html += "<div class='grid'>";
          html += "<label class='field'>Client<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='clientId'><option value=''>Select client...</option>";
          opts.clients.forEach(function (c) {
            html += "<option value='" + esc(c.id) + "' " + (String(ed.clientId) === String(c.id) ? "selected" : "") + ">" + esc(c.name) + "</option>";
          });
          html += "</select></label>";
          html += "<label class='field'>Category<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='category'><option value=''>Select category...</option>";
          opts.categories.forEach(function (cat) {
            html += "<option value='" + esc(cat) + "' " + (ed.category === cat ? "selected" : "") + ">" + esc(cat) + "</option>";
          });
          html += "</select></label>";
          html += "<label class='field'>Assignee<select class='ed-field' data-id='" + esc(t.tempId) + "' data-field='assigneeId'><option value=''>Select assignee...</option>";
          opts.users.forEach(function (u) {
            html += "<option value='" + esc(u.id) + "' " + (String(ed.assigneeId) === String(u.id) ? "selected" : "") + ">" + esc(u.name) + "</option>";
          });
          html += "</select></label>";
          html += "<label class='field'>Due Date<input type='text' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='dueDate' value='" + esc(ed.dueDate) + "' placeholder='YYYY-MM-DD' /></label>";
          html += "</div>";
          html += "<label class='field' style='margin-top:8px;'>Task Name<input type='text' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='name' value='" + esc(ed.name) + "' /></label>";
          html += "<label class='field' style='margin-top:6px;'>Description<textarea rows='2' class='ed-field' data-id='" + esc(t.tempId) + "' data-field='comment'>" + esc(ed.comment) + "</textarea></label>";
          if (t.appliedDefaults && t.appliedDefaults.length) {
            html += "<p class='defaults'>Assumptions / Defaults: " + esc(t.appliedDefaults.join(" · ")) + "</p>";
          }
          html += "</div>";
        });

        var selectedCount = Object.keys(state.selected).filter(function (k) { return state.selected[k]; }).length;
        html += "<div class='footer'>";
        html += "<button type='button' id='btn-cancel' class='btn-secondary' " + (state.busy ? "disabled" : "") + ">Cancel</button>";
        html += "<div style='display:flex;gap:8px;'>";
        html += "<button type='button' id='btn-update' class='btn-primary' " + (state.busy ? "disabled" : "") + ">Apply Edits</button>";
        html += "<button type='button' id='btn-create' class='btn-create' " + (!d.readyForConfirmation || !d.confirmationToken || state.dirty || selectedCount === 0 || state.busy ? "disabled" : "") + ">Create Selected Tasks (" + selectedCount + ")</button>";
        html += "</div></div>";

        root.innerHTML = html;

        root.querySelectorAll(".sel-box").forEach(function (el) {
          el.addEventListener("change", function (e) {
            state.selected[e.target.dataset.id] = e.target.checked;
            state.dirty = true;
            render();
          });
        });
        root.querySelectorAll(".ed-field").forEach(function (el) {
          function onFieldEdit(e) {
            var id = e.target.dataset.id;
            var f = e.target.dataset.field;
            if (!state.edits[id]) state.edits[id] = {};
            state.edits[id][f] = e.target.value;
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
          var taskUpdates = Object.keys(state.edits).filter(function (k) { return state.selected[k]; }).map(function (k) {
            var ed = state.edits[k];
            return {
              tempId: k,
              clientId: ed.clientId || null,
              category: ed.category || null,
              assigneeId: ed.assigneeId || null,
              dueDate: ed.dueDate || null,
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
          callTool("create_tasks", {
            draftId: d.draftId,
            revision: d.revision,
            confirmationToken: d.confirmationToken,
            employeeConfirmed: true,
            idempotencyKey: d.draftId + ":rev:" + d.revision
          });
        });
      }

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
