---
name: query-pmt
description: Answer overdue, workload, due-this-week, QC-pending, template, and client operational questions using deterministic read-only Ethinos Flow Pro tools.
---

# Ethinos Flow Pro Operational Queries

## Mandatory Rules
- Use dedicated read-only query tools (`get_overdue_tasks`, `get_due_tasks`, `get_workload_summary`, `get_qc_pending_tasks`, `get_client_operational_summary`, `search_tasks`, `get_checklist_templates`, `get_task_templates`) rather than estimating counts manually.
- Report exact server-calculated totals, dates, and timezone from tool output.
- Never claim access to clients or records outside the employee's authorised PMT scope.
