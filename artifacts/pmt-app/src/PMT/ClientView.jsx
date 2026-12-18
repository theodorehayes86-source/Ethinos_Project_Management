import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useToast } from '../hooks/use-toast';
import TaskViewToggle from './shared/TaskViewToggle';
import WeeklyTaskBoard from './shared/WeeklyTaskBoard';
import { Search, ChevronLeft, ChevronDown, Plus, Clock, Activity, CheckCircle, X, Star, Edit2, Trash2, Eye, EyeOff, Crown, AlertCircle, AlertTriangle, Calendar, Play, Pause, Square, Check, Users, ShieldCheck, RotateCcw, ThumbsUp, ThumbsDown, Send, UserPlus, Hourglass, Archive, ArchiveRestore, LayoutGrid, LayoutList, ClipboardList, LayoutTemplate, CheckSquare, Upload, Copy, Type, ToggleLeft, Sparkles } from 'lucide-react';
import UserPickerModal from './UserPickerModal';
import AiTaskImportModal, { copyDynamicAiPrompt } from './AiTaskImportModal';
import DatePicker from "react-datepicker";
import { format, subDays, parse, addDays, differenceInCalendarDays, isBefore } from 'date-fns';
import "react-datepicker/dist/react-datepicker.css";
import TaskDetailPanel from './TaskDetailPanel';
import ChecklistGroupDetailPanel from './ChecklistGroupDetailPanel';
import { sendNotification } from '../utils/notify';
import { formatRepeatLabel, formatWeekendRuleLabel, repeatBadgeColor } from '../utils/repeatLabel';
import { generateRecurringDates, formatOrdinal, WEEKDAY_SHORT, WEEKDAY_FULL, WEEK_ORDINALS } from '../utils/recurrence';
import { ReminderPills } from './ReminderPills';
import DueDateInput from './DueDateInput';
import LeaveConflictModal from './LeaveConflictModal';
import { checkLeaveConflict, toDateKey } from '../utils/leaveConflict';
import CsvImportModal from './CsvImportModal';
import { templateAppliesToClient } from './shared/checklistApplicability';
import SharingFields from '../lib/clientPortal/SharingFields.jsx';
import ShareWithClientDialog from './ShareWithClientDialog.jsx';
import TaskCollaboration from '../lib/clientPortal/TaskCollaboration.jsx';
import { auth } from '../firebase.js';
import { sharingFields, isNewlyShared, sharingConfirmMessage, isRealClientId, normalizeVisibility, planClientShare, applyClientShare, createPortalApi, isCollaborationEligible, previewPortalApi, clientSafeTask } from '../lib/clientPortal/core.js';
import ClientTasks from '../lib/clientPortal/ClientTasks.jsx';

const CROSS_DEPT_ROLES = ['Super Admin', 'Admin', 'Business Head'];
const CLIENT_OWNER_ROLES = ['Business Head', 'CSM'];

const ROLE_RANK = {
  'Super Admin':    100,
  'Director':        90,
  'Admin':           85,
  'Business Head':   80,
  'Snr Manager':     70,
  'Manager':         60,
  'Project Manager': 55,
  'CSM':             55,
  'Snr Executive':   40,
  'Executive':       30,
  'Employee':        25,
  'Intern':          20,
};
const roleRank = (role) => ROLE_RANK[role] ?? 10;

const isTaskVisible = (task, currentUser) => {
  if (CROSS_DEPT_ROLES.includes(currentUser?.role)) return true;
  if (!Array.isArray(task.departments)) return true;
  return task.departments.includes(currentUser?.department);
};

function formatDurationMs(ms = 0) {
  const total = Math.floor(ms / 1000);
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

const LiveElapsed = React.memo(function LiveElapsed({ startedAt, elapsedMs }) {
  const [tick, setTick] = React.useState(Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <>{formatDurationMs(elapsedMs + Math.max(0, tick - startedAt))}</>;
});

const ClientView = ({ 
  selectedClient, setSelectedClient, clients = [], setClients, 
  clientLogs = {}, setClientLogs, clientSearch = "", setClientSearch,
  users = [], setUsers, currentUser, taskCategories = [], taskTemplates = [], setNotifications = () => {},
  departments = [], regions = [], accessibleClients = [], syntheticClients = [],
  taskGroups = [],
  setTaskGroups = () => {},
  checklistTemplates = [],
  canCreateChecklists = false,
  persistTaskCreate = null,
  persistTaskDelete = null,
}) => {
  const managementRoles = ['Super Admin', 'Admin', 'Director', 'Business Head', 'Snr Manager', 'Manager', 'Project Manager', 'CSM'];
  const executionRoles = ['Employee', 'Snr Executive', 'Executive', 'Intern'];
  
  const { toast } = useToast();

  const taskListRef = useRef(null);
  // P3: guards the high-value persist callers against double-submit.
  const savingRef = useRef(false);
  // Mirrors savingRef as React state so buttons can react to it.
  const [saving, setSaving] = useState(false);
  const checklistGroupsRef = useRef(null);

  /** Wraps a fire-and-forget setClientLogs call so its rejection is captured
   *  rather than propagating as an unhandled promise rejection. The save-error
   *  toast is displayed by the persistence layer; this just prevents the
   *  browser from treating the rejection as unhandled. */
  const runTaskMutation = (mutation) => {
    Promise.resolve().then(mutation).catch(err => {
      console.error('[PMT] Task mutation failed', err);
    });
  };

  const [showClientAddMenu, setShowClientAddMenu] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [showAiImportModal, setShowAiImportModal] = useState(false);
  const clientAddMenuRef = useRef(null);
  const scrollToTaskTable = () => setTimeout(() => taskListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  const scrollToGroups = () => setTimeout(() => checklistGroupsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);

  const [detailGroup, setDetailGroup] = useState(null);

  const childrenByGroupId = useMemo(() => {
    const map = new Map();
    Object.values(clientLogs).forEach(logs => {
      Object.values(logs || {}).forEach(t => {
        if (t.taskGroupId) {
          const arr = map.get(t.taskGroupId);
          if (arr) arr.push(t);
          else map.set(t.taskGroupId, [t]);
        }
      });
    });
    return map;
  }, [clientLogs]);

  const handleUpdateGroupChildTask = (updatedTask) => {
    const cid = updatedTask.taskGroupId
      ? (taskGroups.find(g => g.id === updatedTask.taskGroupId)?.clientId)
      : updatedTask.cid;
    if (!cid) return;
    const updated = (clientLogs[cid] || []).map(t =>
      t.id === updatedTask.id ? { ...t, ...updatedTask } : t
    );
    runTaskMutation(() => setClientLogs({ ...clientLogs, [cid]: updated }));
  };

  const handleUpdateGroup = (updatedGroup) => {
    setTaskGroups(taskGroups.map(g => g.id === updatedGroup.id ? updatedGroup : g));
  };

  const handleArchiveChecklistFromTaskList = (group) => {
    if (group.status !== 'done') return;
    if (!window.confirm(`Archive "${group.title || group.name || 'this checklist'}" from the task list? It will remain available in the Checklist tab.`)) return;
    setTaskGroups(taskGroups.map(g =>
      g.id === group.id
        ? { ...g, archived: true, archivedFromTaskList: true }
        : g
    ));
    if (detailGroup?.id === group.id) setDetailGroup(null);
  };

  const handleDeleteGroup = (group) => {
    setTaskGroups(taskGroups.filter(g => g.id !== group.id));
    const cid = group.clientId;
    if (cid) {
      const remaining = (clientLogs[cid] || []).filter(t => t.taskGroupId !== group.id);
      runTaskMutation(() => setClientLogs({ ...clientLogs, [cid]: remaining }));
    }
  };

  const handleBatchDelete = async (clientId) => {
    if (selectedTaskIds.size === 0 || !clientId) return;
    if (!window.confirm(`Delete ${selectedTaskIds.size} selected task${selectedTaskIds.size > 1 ? 's' : ''}? This cannot be undone.`)) return;
    const toDelete = (clientLogs[clientId] || []).filter(t => selectedTaskIds.has(String(t.id)));
    const updated = (clientLogs[clientId] || []).filter(t => !selectedTaskIds.has(String(t.id)));
    const affectedGroupIds = new Set(toDelete.filter(t => t.taskGroupId).map(t => t.taskGroupId));
    // Optimistic update — Firebase write handled by diff writer inside persistClientLogs
    runTaskMutation(() => setClientLogs({ ...clientLogs, [clientId]: updated }));
    if (affectedGroupIds.size > 0) {
      const emptyGroupIds = [...affectedGroupIds].filter(gid => !updated.some(t => t.taskGroupId === gid));
      if (emptyGroupIds.length > 0) setTaskGroups(taskGroups.filter(g => !emptyGroupIds.includes(g.id)));
    }
    setSelectedTaskIds(new Set());
  };

  const handleBatchArchive = async (clientId) => {
    if (selectedTaskIds.size === 0 || !clientId || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = (clientLogs[clientId] || []).map(t =>
        selectedTaskIds.has(String(t.id)) ? { ...t, archived: true } : t
      );
      await setClientLogs({ ...clientLogs, [clientId]: updated });
      setSelectedTaskIds(new Set());
    } catch (err) {
      console.error('[PMT] handleBatchArchive: Firebase write failed', err);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleBatchStatus = async (clientId, newStatus) => {
    if (selectedTaskIds.size === 0 || !clientId || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const updated = (clientLogs[clientId] || []).map(t =>
        selectedTaskIds.has(String(t.id)) ? { ...t, status: newStatus } : t
      );
      await setClientLogs({ ...clientLogs, [clientId]: updated });
      setSelectedTaskIds(new Set());
    } catch (err) {
      console.error('[PMT] handleBatchStatus: Firebase write failed', err);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleBulkCopy = (sourceClientId, targetClientId, assigneeOverrideId) => {
    if (!targetClientId) return;
    const sourceTasks = (clientLogs[sourceClientId] || []).filter(t => selectedTaskIds.has(String(t.id)));
    if (sourceTasks.length === 0) return;
    const overrideUser = assigneeOverrideId && assigneeOverrideId !== 'keep'
      ? (users || []).find(u => String(u.id) === String(assigneeOverrideId))
      : null;
    const copies = sourceTasks.map((t) => ({
      ...t,
      // P5: clear id and taskKey so the diff writer assigns fresh push keys
      // instead of treating the copies as updates to the source tasks.
      id: undefined,
      taskKey: undefined,
      status: 'Pending',
      timerState: 'idle',
      timerStartedAt: null,
      elapsedMs: 0,
      timeTaken: null,
      result: '',
      qcStatus: null,
      qcRating: null,
      qcFeedback: null,
      qcReviewedAt: null,
      taskGroupId: undefined,
      visibility: 'internal',
      clientDescription: null,
      creatorId: currentUser?.id || null,
      creatorName: currentUser?.name || 'Unassigned',
      creatorRole: currentUser?.role || 'Employee',
      date: format(new Date(), 'do MMM yyyy'),
      ...(overrideUser ? { assigneeId: overrideUser.id, assigneeName: overrideUser.name, assigneeEmail: overrideUser.email || '' } : {}),
    }));
    runTaskMutation(() => setClientLogs({
      ...clientLogs,
      [targetClientId]: [...copies, ...(clientLogs[targetClientId] || [])],
    }));
    setSelectedTaskIds(new Set());
    setShowBulkCopyModal(false);
  };

  const handleCreateTaskFromGroupItem = ({ taskName, category, dueDate, comment, clientId, clientName, assigneeId, assigneeName }) => {
    const newTask = {
      // P5: no id/taskKey — the diff writer assigns a stable push key.
      name: taskName,
      date: format(new Date(), 'do MMM yyyy'),
      comment: comment || '',
      result: '',
      status: 'Pending',
      assigneeId: assigneeId || currentUser?.id || null,
      assigneeName: assigneeName || currentUser?.name || null,
      creatorId: currentUser?.id || null,
      creatorName: currentUser?.name || 'Unassigned',
      creatorRole: currentUser?.role || 'Employee',
      category: category || '',
      repeatFrequency: 'Once',
      repeatEnd: null,
      // Created from a checklist item: deliberately internal-only.
      visibility: 'internal',
      clientDescription: null,
      dueDate: dueDate ? format(parse(dueDate, 'yyyy-MM-dd', new Date()), 'do MMM yyyy') : null,
      timerState: 'idle',
      timerStartedAt: null,
      elapsedMs: 0,
      timeTaken: null,
    };
    const targetClientId = clientId || selectedClient.id;
    runTaskMutation(() => setClientLogs({ ...clientLogs, [targetClientId]: [newTask, ...(clientLogs[targetClientId] || [])] }));
  };

  const [showTaskForm, setShowTaskForm] = useState(false);
  const [newTaskName, setNewTaskName] = useState("");

  // Edit Task modal state
  const [editingTask, setEditingTask] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [editDraftClientId, setEditDraftClientId] = useState(null);
  const [editDraftCategoryQuery, setEditDraftCategoryQuery] = useState('');
  const [editDraftShowCategoryMenu, setEditDraftShowCategoryMenu] = useState(false);
  const [editDraftAssigneeQuery, setEditDraftAssigneeQuery] = useState('');
  const [editDraftShowAssigneeMenu, setEditDraftShowAssigneeMenu] = useState(false);
  const [editDraftError, setEditDraftError] = useState('');
  const [editScope, setEditScope] = useState('one');
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [taskDueDate, setTaskDueDate] = useState(null);
  const [newTaskComment, setNewTaskComment] = useState("");
  const [newTaskVisibility, setNewTaskVisibility] = useState('internal');
  const [newTaskClientDescription, setNewTaskClientDescription] = useState('');
  const [detailViewMode, setDetailViewMode] = useState('internal'); // internal | client preview
  const [editingId, setEditingId] = useState(null);
  const [editField, setEditField] = useState(""); 
  const [tempValue, setTempValue] = useState("");
  const [taskStatusFilter, setTaskStatusFilter] = useState('All');
  const [newTaskCategory, setNewTaskCategory] = useState("");
  const [taskCategoryQuery, setTaskCategoryQuery] = useState("");
  const [showCategoryMenu, setShowCategoryMenu] = useState(false);
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState("");
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [showAssigneeMenu, setShowAssigneeMenu] = useState(false);
  const [taskFormError, setTaskFormError] = useState("");
  const [newTaskRepeat, setNewTaskRepeat] = useState('Once');
  const [showReportsModal, setShowReportsModal] = useState(false);
  const [reportUrlInput, setReportUrlInput] = useState("");
  const [isEditingReportLink, setIsEditingReportLink] = useState(false);
  const [showAddCustomReport, setShowAddCustomReport] = useState(false);
  const [customReportName, setCustomReportName] = useState("");
  const [customReportUrl, setCustomReportUrl] = useState("");
  const [editingCustomReportId, setEditingCustomReportId] = useState(null);
  const [activePicker, setActivePicker] = useState(null); // 'addLeadership'|'addTeam'|'qcReviewer'
  const [pickerSearch, setPickerSearch] = useState("");
  const [clientViewFilter, setClientViewFilter] = useState('mine'); // 'mine' | 'available'
  const [clientDisplayMode, setClientDisplayMode] = useState(() => localStorage.getItem('clientDisplayMode') || 'cards');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState(new Set());
  const [showBulkCopyModal, setShowBulkCopyModal] = useState(false);

  // --- Card Dashboard view state ---
  const [clientView, setClientView] = useState(() => {
    try { return localStorage.getItem('pmt_view_client') || 'list'; } catch { return 'list'; }
  });
  const [clientWeekOffset, setClientWeekOffset] = useState(0);
  const [copyClientQuery, setCopyClientQuery] = useState('');
  const [copyTargetClientId, setCopyTargetClientId] = useState('');
  const [copyAssigneeOverride, setCopyAssigneeOverride] = useState('keep');
  const [copyAssigneeQuery, setCopyAssigneeQuery] = useState('');

  // Ethinos internal client filters (Super Admin only)
  const [ethinosDeptFilter, setEthinosDeptFilter] = useState('All');
  const [ethinosRegionFilter, setEthinosRegionFilter] = useState('All');
  const [ethinosUserFilter, setEthinosUserFilter] = useState('All');

  // Task detail panel state
  const [detailTask, setDetailTask] = useState(null);

  useEffect(() => { setSelectedTaskIds(new Set()); setDetailViewMode('internal'); }, [selectedClient?.id]);

  // Auto-clean orphaned task groups whose client's logs have loaded but contain no tasks for that group
  useEffect(() => {
    if (!taskGroups.length) return;
    const emptyGroups = taskGroups.filter(g => {
      const logs = clientLogs[g.clientId];
      if (!Array.isArray(logs)) return false; // data not yet loaded — skip
      return !logs.some(t => t.taskGroupId === g.id);
    });
    if (emptyGroups.length > 0) {
      const emptyIds = new Set(emptyGroups.map(g => g.id));
      setTaskGroups(taskGroups.filter(g => !emptyIds.has(g.id)));
    }
  }, [taskGroups, clientLogs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leave conflict check state (for new task creation)
  const [leaveConflict, setLeaveConflict] = useState(null);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const acknowledgedLeaveRef = useRef(null);

  // Leave conflict check state (for edit task modal)
  const [editLeaveConflict, setEditLeaveConflict] = useState(null);
  const editAcknowledgedLeaveRef = useRef(null);

  useEffect(() => {
    const id = String(editDraft?.assigneeId || '');
    if (!id || !editDraft?.dueDate) { setEditLeaveConflict(null); return; }
    const dateKey = toDateKey(editDraft.dueDate);
    if (!dateKey) return;
    const comboKey = `${id}__${dateKey}`;
    if (editAcknowledgedLeaveRef.current === comboKey) return;
    let cancelled = false;
    checkLeaveConflict(id, editDraft.dueDate).then(conflict => {
      if (!cancelled) setEditLeaveConflict(conflict);
    });
    return () => { cancelled = true; };
  }, [editDraft?.assigneeId, editDraft?.dueDate]);

  useEffect(() => {
    const handler = (e) => { if (clientAddMenuRef.current && !clientAddMenuRef.current.contains(e.target)) setShowClientAddMenu(false); };
    if (showClientAddMenu) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showClientAddMenu]);

  useEffect(() => {
    const id = (newTaskAssigneeId || '').toString();
    if (!id || !taskDueDate) { setLeaveConflict(null); setLeaveModalOpen(false); return; }
    const dateKey = toDateKey(taskDueDate);
    if (!dateKey) return;
    const comboKey = `${id}__${dateKey}`;
    let cancelled = false;
    checkLeaveConflict(id, taskDueDate).then(conflict => {
      if (!cancelled) {
        setLeaveConflict(conflict);
        if (conflict && acknowledgedLeaveRef.current !== comboKey) {
          setLeaveModalOpen(true);
        }
      }
    });
    return () => { cancelled = true; };
  }, [newTaskAssigneeId, taskDueDate]);

  // QC form state (for new task creation)
  const [qcEnabled, setQcEnabled] = useState(true);
  const [qcAssigneeId, setQcAssigneeId] = useState('');
  const [qcAssigneeName, setQcAssigneeName] = useState('');
  // Department selection for new task
  const [newTaskDepartments, setNewTaskDepartments] = useState([]);
  // Billable toggle for new task
  const [newTaskBillable, setNewTaskBillable] = useState(true);
  // Reminder offsets for new task
  const [newTaskReminders, setNewTaskReminders] = useState([]);
  const [newTaskReminderTime, setNewTaskReminderTime] = useState('09:00');
  const [newTaskReminderTimezone, setNewTaskReminderTimezone] = useState('Asia/Kolkata');
  // Repeat end date for new task
  const [newTaskRepeatEnd, setNewTaskRepeatEnd] = useState(null);
  // Weekly day picker (0=Mon … 4=Fri)
  const [newTaskRepeatDays, setNewTaskRepeatDays] = useState([0, 1, 2, 3, 4]);
  // Monthly nth-weekday picker
  const [newTaskRepeatMonthlyWeek, setNewTaskRepeatMonthlyWeek] = useState(1);
  const [newTaskRepeatMonthlyDay, setNewTaskRepeatMonthlyDay] = useState(0);
  const [newTaskRepeatMonthlyMode, setNewTaskRepeatMonthlyMode] = useState('nth-weekday'); // 'nth-weekday' | 'specific-date'
  const [newTaskRepeatDayOfMonth, setNewTaskRepeatDayOfMonth] = useState('');
  const [newTaskRepeatWeekendRule, setNewTaskRepeatWeekendRule] = useState('none');
  // Estimated time for new task (hours + minutes inputs)
  const [newTaskEstimatedHrs, setNewTaskEstimatedHrs] = useState('');
  const [newTaskEstimatedMins, setNewTaskEstimatedMins] = useState('');

  // --- NEW CHECKLIST MODAL STATE ---
  const [showNewChecklistModal, setShowNewChecklistModal] = useState(false);
  const [clSelectedTemplateId, setClSelectedTemplateId] = useState('');
  const [clSelectedDate, setClSelectedDate] = useState(new Date());
  const [clRepeatFreq, setClRepeatFreq] = useState('Once');
  const [clRepeatEnd, setClRepeatEnd] = useState(null);
  const [clAssigneeId, setClAssigneeId] = useState('');
  const [clAssigneeName, setClAssigneeName] = useState('');
  const [clAssigneeQuery, setClAssigneeQuery] = useState('');
  const [clShowAssigneeMenu, setClShowAssigneeMenu] = useState(false);
  const [clError, setClError] = useState('');
  const [clShowTemplatePreview, setClShowTemplatePreview] = useState(false);

  // QC review state (for management reviewing a sent task)
  const [qcReviewingTaskId, setQcReviewingTaskId] = useState(null);
  const [qcReviewRating, setQcReviewRating] = useState('');
  const [qcReviewFeedback, setQcReviewFeedback] = useState('');
  const [qcReviewDecision, setQcReviewDecision] = useState('approved'); // 'approved' | 'rejected'

  // --- TEMPLATE APPLY STATE ---
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  const [templateStep, setTemplateStep] = useState(1); // 1 = pick template, 2 = set date + assignee
  const [templateApplyError, setTemplateApplyError] = useState('');
  // Per-task config array: one entry per task in selected template
  const [perTaskConfig, setPerTaskConfig] = useState([]);
  // "Set all" defaults row state
  const [setAllStartDate, setSetAllStartDate] = useState(new Date());
  const [setAllDueDate, setSetAllDueDate] = useState(null);
  const [setAllAssigneeId, setSetAllAssigneeId] = useState('');
  const [setAllAssigneeQuery, setSetAllAssigneeQuery] = useState('');
  const [setAllQcAssigneeId, setSetAllQcAssigneeId] = useState('');
  const [setAllQcAssigneeQuery, setSetAllQcAssigneeQuery] = useState('');

  const isManagement = managementRoles.includes(currentUser?.role);

  // True when the selected client is a real client (not personal / ethinos-internal).
  // Employees may not edit time, delete or archive tasks on real client accounts.
  const isRealClient = (clientId) =>
    clientId && clientId !== '__personal__' && clientId !== '__ethinos__';

  // Whether the current user may edit time, delete or archive a task.
  // Management always can. Non-management only can on personal / ethinos-internal.
  const canModifyTaskMeta = () => {
    if (isManagement) return true;
    return !isRealClient(selectedClient?.id);
  };

  // Permission helpers for task-level access
  const canFullyEditTask = (log) => {
    if (!currentUser) return false;
    // Management roles can always edit any task
    if (managementRoles.includes(currentUser.role)) return true;
    // Execution roles: cannot edit a task if the creator outranks them
    const myLevel = roleRank(currentUser.role);
    const creatorLevel = roleRank(log?.creatorRole);
    if (creatorLevel > myLevel) return false;
    // Same level or unranked creator: only the creator themselves can edit
    return String(log?.creatorId) === String(currentUser.id);
  };
  // Shared client collaboration uses the same portal endpoints with the staff ID token.
  const collabApi = useMemo(() => createPortalApi({
    base: import.meta.env.VITE_API_BASE_URL || '/api',
    getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null),
  }), []);
  // Staff "Client preview": real portal ClientTasks over the server's client projection, read-only.
  // In DEV Test Mode (no Firebase Auth session), fall back to clientSafeTask over local clientLogs so preview still loads.
  const clientLogsRef = useRef(clientLogs);
  clientLogsRef.current = clientLogs;
  const previewTaskApi = useMemo(() => {
    const serverPreview = previewPortalApi(collabApi);
    if (!import.meta.env.DEV) return serverPreview;
    return {
      listTasks: async (clientId) => {
        if (auth.currentUser) return serverPreview.listTasks(clientId);
        const list = (clientLogsRef.current?.[clientId] || [])
          .filter(t => t && !t.taskGroupId && t.taskType !== 'checklist' && !t.archived && normalizeVisibility(t.visibility) === 'client')
          .map(clientSafeTask);
        return { tasks: list };
      },
      getTaskCollaboration: async (clientId, taskId) => {
        if (auth.currentUser) return serverPreview.getTaskCollaboration(clientId, taskId);
        return { entries: [], subtasks: [], links: [], readOnly: true };
      },
    };
  }, [collabApi]);
  // ---- Share / Unshare with client (bulk toolbar + task row + task detail). Permission = canFullyEditTask.
  const [shareDialog, setShareDialog] = useState(null); // { ids: string[], source: 'bulk' | 'detail', plan }
  const [shareError, setShareError] = useState('');
  const handleRemoveClientVisibility = async (ids, source = 'row') => {
    const cid = selectedClient?.id;
    const idSet = new Set((ids || []).map(String));
    if (!cid || idSet.size === 0 || savingRef.current) return;
    const currentLogs = clientLogs[cid] || [];
    let removedCount = 0;
    const updated = currentLogs.map(t => {
      if (!t || !idSet.has(String(t.id))) return t;
      if (normalizeVisibility(t.visibility) !== 'client' || !canFullyEditTask(t)) return t;
      removedCount += 1;
      return { ...t, visibility: 'internal', clientDescription: null };
    });
    if (removedCount === 0) return;
    savingRef.current = true;
    setSaving(true);
    setShareError('');
    try {
      await setClientLogs({ ...clientLogs, [cid]: updated });
      if (source === 'bulk') setSelectedTaskIds(new Set());
      if (detailTask && idSet.has(String(detailTask.id))) {
        const fresh = updated.find(t => String(t.id) === String(detailTask.id));
        if (fresh) setDetailTask(fresh);
      }
      if (shareDialog) {
        const remainingIds = shareDialog.ids.filter(id => !idSet.has(String(id)));
        if (remainingIds.length === 0 || source === 'dialog-all') setShareDialog(null);
        else setShareDialog({
          ...shareDialog,
          ids: remainingIds,
          plan: planClientShare(updated, remainingIds, { clientId: cid, canEdit: canFullyEditTask }),
        });
      }
      toast({
        title: `Removed client visibility for ${removedCount} task${removedCount > 1 ? 's' : ''}`,
        description: `${selectedClient.name} can no longer see ${removedCount > 1 ? 'these tasks' : 'this task'} in the client portal.`,
      });
    } catch (err) {
      console.error('[PMT] remove client visibility failed', err);
      toast({ title: 'Could not remove client visibility', description: err?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const openShareDialog = (ids, source) => {
    const cid = selectedClient?.id;
    setShareError('');
    setShareDialog({ clientId: cid, ids: ids.map(String), source, plan: planClientShare(clientLogs[cid] || [], ids, { clientId: cid, canEdit: canFullyEditTask }) });
  };
  const handleConfirmShare = async (drafts) => {
    const cid = selectedClient?.id;
    if (!shareDialog || !cid || savingRef.current) return;
    if (String(cid) !== String(shareDialog.clientId)) {
      setShareError('The selected client changed. Close this dialog and select the tasks again.');
      return;
    }
    const eligibleIds = new Set(shareDialog.plan.eligible.map(e => e.id));
    const scoped = Object.fromEntries(Object.entries(drafts || {}).filter(([id]) => eligibleIds.has(id)));
    // Re-check existence, eligibility and permission against the latest data.
    const { updated, shared, skipped } = applyClientShare(clientLogs[cid] || [], scoped, { clientId: cid, canEdit: canFullyEditTask });
    if (shared.length === 0) { setShareError(skipped.length ? `Nothing shared: ${skipped[0].label.toLowerCase()}.` : 'Nothing to share.'); return; }
    savingRef.current = true;
    setSaving(true);
    setShareError('');
    try {
      await setClientLogs({ ...clientLogs, [cid]: updated });
      if (shareDialog.source === 'bulk') setSelectedTaskIds(new Set());
      if (shareDialog.source === 'detail' && detailTask) {
        const fresh = updated.find(t => String(t.id) === String(detailTask.id));
        if (fresh) setDetailTask(fresh);
      }
      setShareDialog(null);
      toast({ title: `Shared ${shared.length} task${shared.length > 1 ? 's' : ''} with ${selectedClient.name}`, description: skipped.length ? `${skipped.length} skipped because they changed.` : undefined });
    } catch (err) {
      console.error('[PMT] share with client failed', err);
      setShareError(err?.message || 'Sharing could not be confirmed. Refresh the tasks before trying again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const canChangeTaskStatus = (log) => {
    if (canFullyEditTask(log)) return true;
    return String(log.assigneeId) === String(currentUser?.id);
  };

  // True if the current user is the assigned employee, or management (who can always interact)
  const isAssignedToTask = (log) => {
    if (isManagement) return true;
    return String(log.assigneeId) === String(currentUser?.id);
  };

  // True if the current user has already sent an assignment request for this task
  const hasRequestedAssignment = (log) => {
    return (log.assignmentRequests || []).some(r => String(r.requesterId) === String(currentUser?.id));
  };

  // Employee requests to be assigned — stores on task + notifies client leadership
  const handleRequestAssignment = (log) => {
    if (!currentUser || hasRequestedAssignment(log)) return;
    const request = { requesterId: currentUser.id, requesterName: currentUser.name, timestamp: Date.now() };
    const updated = (clientLogs[selectedClient.id] || []).map(l =>
      l.id === log.id ? { ...l, assignmentRequests: [...(l.assignmentRequests || []), request] } : l
    );
    runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updated }));

    // Fire a notification visible to client leadership
    const leaders = getProjectStaff(selectedClient.name).admins;
    setNotifications(prev => [
      {
        id: `req-assign-${Date.now()}`,
        text: `${currentUser.name} is requesting to be assigned to: "${log.comment || log.name}"`,
        time: 'Just now',
        type: 'assignment-request',
        read: false,
        clientId: selectedClient.id,
        clientName: selectedClient.name,
        taskId: log.id,
        requesterId: currentUser.id,
        requesterName: currentUser.name,
        leaderIds: leaders.map(l => l.id),
      },
      ...prev
    ]);

    const leaderEmails = leaders.map(l => l.email).filter(Boolean);
    if (leaderEmails.length > 0) {
      sendNotification('approval-required', {
        recipientEmails: leaderEmails,
        requesterName: currentUser.name,
        taskName: log.comment || log.name,
        clientName: selectedClient.name,
      });
    }
  };

  const openEditModal = (log) => {
    const tryParse = (str) => {
      if (!str) return null;
      try { return parse(str, 'do MMM yyyy', new Date()); } catch { return null; }
    };
    const estMs = log.estimatedMs || 0;
    const estTotalMins = Math.round(estMs / 60000);
    const estHrs = Math.floor(estTotalMins / 60);
    const estMins = estTotalMins % 60;
    setEditingTask(log);
    setEditDraftClientId(log.cid || selectedClient?.id || null);
    setEditDraft({
      name: log.name || '',
      comment: log.comment || '',
      category: log.category || '',
      assigneeId: log.assigneeId || '',
      assigneeName: log.assigneeName || '',
      date: tryParse(log.date) || new Date(),
      dueDate: tryParse(log.dueDate) || null,
      repeatFrequency: log.repeatFrequency || 'Once',
      repeatEnd: tryParse(log.repeatEnd) || null,
      repeatDayOfMonth: log.repeatDayOfMonth ?? null,
      repeatMonthlyWeek: log.repeatMonthlyWeek ?? null,
      repeatMonthlyDay: log.repeatMonthlyDay ?? null,
      repeatWeekendRule: log.repeatWeekendRule ?? null,
      status: log.status || 'Pending',
      qcEnabled: log.qcEnabled ?? true,
      qcAssigneeId: log.qcAssigneeId || '',
      qcAssigneeName: log.qcAssigneeName || '',
      billable: log.billable ?? true,
      estimatedHrs: estMs > 0 ? String(estHrs) : '',
      estimatedMins: estMs > 0 ? String(estMins) : '',
      reminderOffsets: log.reminderOffsets || [],
      reminderTime: log.reminderTime || '09:00',
      reminderTimezone: log.reminderTimezone || 'Asia/Kolkata',
      visibility: normalizeVisibility(log.visibility),
      clientDescription: log.clientDescription || '',
    });
    setEditDraftCategoryQuery(log.category || '');
    setEditDraftAssigneeQuery(log.assigneeName || '');
    setEditDraftShowCategoryMenu(false);
    setEditDraftShowAssigneeMenu(false);
    setEditDraftError('');
    setEditScope('one');
  };

  const handleSaveEditTask = () => {
    if (!editDraft) return;
    // Client-created requests arrive with a blank internal comment; their brief lives in clientDescription.
    const hasDescription = editDraft.comment.trim() || (editDraft.visibility === 'client' && (editDraft.clientDescription || '').trim());
    if (!editDraft.name.trim() || !hasDescription || !editDraft.category || !editDraft.assigneeId) {
      setEditDraftError('Task name, description (internal or client), category and assignee are all required.');
      return;
    }
    const assignee = (users || []).find(u => String(u.id) === String(editDraft.assigneeId));
    const editEstHrs = parseInt(editDraft.estimatedHrs || '0', 10) || 0;
    const editEstMins = parseInt(editDraft.estimatedMins || '0', 10) || 0;
    const editEstimatedMs = (editEstHrs * 60 + editEstMins) > 0 ? (editEstHrs * 3600000 + editEstMins * 60000) : null;

    const updateAll = editScope === 'all' && editingTask.repeatGroupId;
    const targetCidForSharing = editDraftClientId || selectedClient.id;
    const sharing = isRealClientId(targetCidForSharing)
      ? sharingFields(editDraft.visibility, editDraft.clientDescription)
      : sharingFields('internal');
    if (isNewlyShared(editingTask, sharing.visibility)) {
      const msg = sharingConfirmMessage(editingTask, { name: editDraft.name.trim(), status: editDraft.status, dueDate: editDraft.dueDate ? format(editDraft.dueDate, 'do MMM yyyy') : null, clientDescription: sharing.clientDescription })
        + (updateAll ? '\n\nThis applies to every occurrence in the series.' : '');
      if (!window.confirm(msg)) return;
    }

    // Shared fields applied to all occurrences; assignee names fall back to
    // each log's existing value if the user lookup fails (e.g. deleted user)
    const sharedFields = (l) => ({
      name: editDraft.name.trim(),
      comment: editDraft.comment.trim(),
      category: editDraft.category,
      assigneeId: editDraft.assigneeId,
      assigneeName: assignee?.name || l.assigneeName,
      assigneeEmail: assignee?.email || l.assigneeEmail,
      billable: editDraft.billable ?? true,
      estimatedMs: editEstimatedMs,
      qcEnabled: editDraft.qcEnabled,
      qcAssigneeId: editDraft.qcEnabled && editDraft.qcAssigneeId ? editDraft.qcAssigneeId : null,
      qcAssigneeName: editDraft.qcEnabled && editDraft.qcAssigneeName ? editDraft.qcAssigneeName : null,
      reminderOffsets: editDraft.reminderOffsets?.length > 0 ? editDraft.reminderOffsets : null,
      reminderTime: editDraft.reminderOffsets?.length > 0 ? editDraft.reminderTime || '09:00' : null,
      reminderTimezone: editDraft.reminderOffsets?.length > 0 ? editDraft.reminderTimezone || 'Asia/Kolkata' : null,
      ...sharing,
    });

    const oldCid = selectedClient.id;
    const newCid = editDraftClientId || oldCid;
    const isCrossClientMove = newCid !== oldCid && !editingTask.elapsedMs;

    const updatedTask = {
      ...editingTask,
      ...sharedFields(editingTask),
      date: format(editDraft.date || new Date(), 'do MMM yyyy'),
      dueDate: editDraft.dueDate ? format(editDraft.dueDate, 'do MMM yyyy') : null,
      repeatFrequency: editDraft.repeatFrequency,
      repeatEnd: editDraft.repeatFrequency !== 'Once' && editDraft.repeatEnd ? format(editDraft.repeatEnd, 'do MMM yyyy') : null,
      status: editDraft.status,
      cid: newCid,
    };

    if (isCrossClientMove) {
      // Remove from current client list, add to target client list
      const srcList = (clientLogs[oldCid] || []).filter(l => l.id !== editingTask.id);
      const dstList = [...(clientLogs[newCid] || []), updatedTask];
      runTaskMutation(() => setClientLogs({ ...clientLogs, [oldCid]: srcList, [newCid]: dstList }));
    } else {
      const updated = (clientLogs[oldCid] || []).map(l => {
        if (updateAll && l.repeatGroupId === editingTask.repeatGroupId && l.id !== editingTask.id) {
          return { ...l, ...sharedFields(l) };
        }
        if (l.id === editingTask.id) return updatedTask;
        return l;
      });
      runTaskMutation(() => setClientLogs({ ...clientLogs, [oldCid]: updated }));
    }
    setEditingTask(null);
    setEditDraft(null);
    setEditDraftClientId(null);
  };

  /** Reschedule a task from the board view. Called after user confirms the move modal. */
  const handleClientReschedule = useCallback(async (task, newDate, scope) => {
    const cid = selectedClient?.id;
    if (!cid) return;
    const dateStr = format(newDate, 'do MMM yyyy');
    const updated = (clientLogs[cid] || []).map(t => {
      if (scope === 'all' && task.repeatGroupId && t.repeatGroupId === task.repeatGroupId) {
        return { ...t, dueDate: dateStr };
      }
      if (String(t.id) === String(task.id)) return { ...t, dueDate: dateStr };
      return t;
    });
    try {
      await setClientLogs({ ...clientLogs, [cid]: updated });
      toast({ title: 'Task moved', description: `Due date set to ${dateStr}` });
    } catch (err) {
      toast({ title: 'Failed to move task', variant: 'destructive' });
      throw err;
    }
  }, [selectedClient?.id, clientLogs, setClientLogs, toast]);

  const formatDuration = (milliseconds = 0) => {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  };

  const formatEstimatedTime = (ms) => {
    if (!ms || ms <= 0) return null;
    const totalMins = Math.round(ms / 60000);
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  };

  const updateTaskLog = (logId, updater) => {
    const updatedLogs = (clientLogs[selectedClient.id] || []).map(log =>
      log.id === logId ? updater(log) : log
    );
    runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updatedLogs }));
  };

  const startTaskTimer = (logId) => {
    updateTaskLog(logId, (log) => {
      return {
        ...log,
        status: 'WIP',
        timerState: 'running',
        timerStartedAt: Date.now(),
        elapsedMs: log.elapsedMs || 0,
      };
    });
  };

  const pauseTaskTimer = (logId) => {
    updateTaskLog(logId, (log) => {
      if (log.timerState !== 'running' || !log.timerStartedAt) return log;
      const elapsedMs = (log.elapsedMs || 0) + (Date.now() - log.timerStartedAt);
      return {
        ...log,
        timerState: 'paused',
        timerStartedAt: null,
        elapsedMs,
        timeTaken: formatDuration(elapsedMs)
      };
    });
  };

  const stopTaskTimer = (logId) => {
    updateTaskLog(logId, (log) => {
      const elapsedMs = log.timerState === 'running' && log.timerStartedAt
        ? (log.elapsedMs || 0) + (Date.now() - log.timerStartedAt)
        : (log.elapsedMs || 0);

      return {
        ...log,
        timerState: 'stopped',
        timerStartedAt: null,
        elapsedMs,
        timeTaken: formatDuration(elapsedMs)
      };
    });
  };

  // --- CORE LOGIC (UNCHANGED) ---
  const handleSaveInline = (logId) => {
    const log = (clientLogs[selectedClient?.id] || []).find(l => l.id === logId);
    if (!log || !canFullyEditTask(log)) { setEditingId(null); return; }
    const updated = (clientLogs[selectedClient.id] || []).map(l =>
      l.id === logId ? { ...l, [editField]: tempValue } : l
    );
    runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updated }));
    setEditingId(null);
  };

  const getProjectStaff = (clientName) => {
    const staff = (users || []).filter(u => u.assignedProjects?.includes(clientName));
    return {
      admins: staff.filter(u => managementRoles.includes(u.role)),
      employees: staff.filter(u => executionRoles.includes(u.role))
    };
  };

  const handleRequestClientAssignment = (client) => {
    if (!currentUser) return;
    const alreadyRequested = (client.joinRequests || []).some(r => r.requesterId === currentUser.id);
    if (alreadyRequested) return;
    const newRequest = { requesterId: currentUser.id, requesterName: currentUser.name, timestamp: Date.now() };
    const updatedClient = { ...client, joinRequests: [...(client.joinRequests || []), newRequest] };
    const updatedClients = clients.map(c => c.id === client.id ? updatedClient : c);
    setClients(updatedClients);
    const leaders = getProjectStaff(client.name).admins;
    const superAdmins = (users || []).filter(u => u.role === 'Super Admin');
    const notifyIds = [...new Set([...leaders.map(l => l.id), ...superAdmins.map(u => u.id)])];
    notifyIds.forEach(recipientId => {
      setNotifications(prev => [{
        id: Date.now() + Math.random(),
        type: 'client-join-request',
        text: `${currentUser.name} requested to be assigned to ${client.name}`,
        clientId: client.id,
        clientName: client.name,
        requesterId: currentUser.id,
        requesterName: currentUser.name,
        recipientId,
        timestamp: new Date().toISOString(),
        read: false,
      }, ...prev]);
    });
  };

  const getNameSearchScore = (name = '', query = '') => {
    const normalizedName = String(name).toLowerCase();
    const normalizedQuery = String(query).trim().toLowerCase();
    if (!normalizedQuery) return Number.POSITIVE_INFINITY;

    const compactName = normalizedName.replace(/\s+/g, '');
    const compactQuery = normalizedQuery.replace(/\s+/g, '');

    if (normalizedName === normalizedQuery) return 0;
    if (normalizedName.startsWith(normalizedQuery)) return 1;
    if (normalizedName.includes(normalizedQuery)) return 2;
    if (compactName.includes(compactQuery)) return 3;

    const nameTokens = normalizedName.split(/\s+/);
    if (nameTokens.some(token => token.startsWith(normalizedQuery))) return 4;

    let queryIndex = 0;
    for (const char of compactName) {
      if (char === compactQuery[queryIndex]) queryIndex += 1;
      if (queryIndex === compactQuery.length) return 5;
    }

    return Number.POSITIVE_INFINITY;
  };

  const getUserSuggestionsByRole = (roleList, query) => {
    const normalizedQuery = String(query || '').trim();
    if (!normalizedQuery) return [];

    return (users || [])
      .filter(user => roleList.includes(user.role))
      .map(user => ({ user, score: getNameSearchScore(user.name, normalizedQuery) }))
      .filter(item => Number.isFinite(item.score))
      .sort((left, right) => left.score - right.score || left.user.name.localeCompare(right.user.name))
      .slice(0, 10)
      .map(item => item.user);
  };

  const getTaskCounts = (clientId) => {
    // Checklist child tasks (taskGroupId) are counted via their groups, not
    // as ordinary tasks.
    const logs = (clientLogs[clientId] || []).filter(t => !t.taskGroupId && isTaskVisible(t, currentUser) && !t.archived);
    const twoDaysAgo = subDays(new Date(), 2);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const clientGroups = taskGroups.filter(g => g.clientId === clientId && g.status !== 'done');

    const overdueGroups = clientGroups.filter(g => {
      if (!g.date) return false;
      try { const d = parse(g.date, 'do MMM yyyy', new Date()); d.setHours(0,0,0,0); return d < today; } catch { return false; }
    });
    const dueTodayGroups = clientGroups.filter(g => {
      if (!g.date) return false;
      try { const d = parse(g.date, 'do MMM yyyy', new Date()); d.setHours(0,0,0,0); return d.getTime() === today.getTime(); } catch { return false; }
    });

    return {
      open: logs.filter(l => l.status === 'Pending').length,
      wip: logs.filter(l => l.timerState === 'running').length,
      done: logs.filter(l => l.status === 'Done').length,
      recentPending: logs.filter(l => {
        if (l.status === 'Done') return false;
        try {
          const taskDate = parse(l.date, 'do MMM yyyy', new Date());
          return taskDate <= twoDaysAgo;
        } catch (e) { return false; }
      }).length,
      overdue: logs.filter(l => {
        if (l.status === 'Done' || !l.dueDate) return false;
        try {
          const d = parse(l.dueDate, 'do MMM yyyy', new Date());
          d.setHours(0, 0, 0, 0);
          return d < today;
        } catch (e) { return false; }
      }).length,
      overdueGroups: overdueGroups.length,
      dueToday: logs.filter(l => {
        if (l.status === 'Done' || !l.dueDate) return false;
        try {
          const d = parse(l.dueDate, 'do MMM yyyy', new Date());
          d.setHours(0, 0, 0, 0);
          return d.getTime() === today.getTime();
        } catch (e) { return false; }
      }).length,
      dueTodayGroups: dueTodayGroups.length,
      awaitingQC: logs.filter(l => l.qcEnabled && l.qcStatus === 'sent').length,
    };
  };

  const addTaskEntry = (e) => {
    e.preventDefault();
    const trimmedComment = newTaskComment.trim();
    const selectedAssignee = (users || []).find(u => String(u.id) === String(newTaskAssigneeId));
    if (!newTaskName.trim() || !trimmedComment || !newTaskCategory || !selectedAssignee) {
      setTaskFormError('Task name, description, category and assignee are all required.');
      return;
    }
    if (newTaskRepeat === 'Monthly' && newTaskRepeatMonthlyMode === 'specific-date' && !newTaskRepeatDayOfMonth) {
      setTaskFormError('Please enter a day of month (1–28) for the Specific date monthly schedule.');
      return;
    }
    if (newTaskRepeat !== 'Once' && newTaskRepeatEnd && isBefore(newTaskRepeatEnd, selectedDate)) {
      setTaskFormError('Repeat end date must be on or after the task start date.');
      return;
    }
    const newEstHrs = parseInt(newTaskEstimatedHrs || '0', 10) || 0;
    const newEstMins = parseInt(newTaskEstimatedMins || '0', 10) || 0;
    const newEstimatedMs = (newEstHrs * 60 + newEstMins) > 0 ? (newEstHrs * 3600000 + newEstMins * 60000) : null;
    const newLogRepeatGroupId = newTaskRepeat !== 'Once'
      ? `rg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      : undefined;
    const newLog = {
      // P5: no id/taskKey — the diff writer assigns a stable push key.
      name: newTaskName.trim(),
      date: format(selectedDate, 'do MMM yyyy'),
      dueDate: taskDueDate ? format(taskDueDate, 'do MMM yyyy') : null,
      comment: trimmedComment, result: '', status: 'Pending',
      creatorId: currentUser?.id || null,
      creatorName: currentUser?.name || 'Unassigned',
      creatorRole: currentUser?.role || 'Employee',
      assigneeId: selectedAssignee.id,
      assigneeName: selectedAssignee.name,
      assigneeEmail: selectedAssignee.email || '',
      category: newTaskCategory,
      repeatFrequency: newTaskRepeat,
      repeatEnd: newTaskRepeat !== 'Once' && newTaskRepeatEnd ? format(newTaskRepeatEnd, 'do MMM yyyy') : null,
      repeatDays: newTaskRepeat === 'Weekly' ? newTaskRepeatDays : null,
      repeatMonthlyWeek: (newTaskRepeat === 'Monthly' && newTaskRepeatMonthlyMode === 'nth-weekday') ? newTaskRepeatMonthlyWeek : null,
      repeatMonthlyDay: (newTaskRepeat === 'Monthly' && newTaskRepeatMonthlyMode === 'nth-weekday') ? newTaskRepeatMonthlyDay : null,
      repeatDayOfMonth: (newTaskRepeat === 'Monthly' && newTaskRepeatMonthlyMode === 'specific-date' && newTaskRepeatDayOfMonth) ? parseInt(newTaskRepeatDayOfMonth, 10) : null,
      repeatWeekendRule: (newTaskRepeat === 'Monthly' && newTaskRepeatMonthlyMode === 'specific-date' && newTaskRepeatDayOfMonth) ? newTaskRepeatWeekendRule : null,
      lastSpawnedDate: null,
      timerState: 'idle',
      timerStartedAt: null,
      elapsedMs: 0,
      timeTaken: null,
      qcEnabled: qcEnabled,
      qcAssigneeId: qcEnabled && qcAssigneeId ? qcAssigneeId : null,
      qcAssigneeName: qcEnabled && qcAssigneeName ? qcAssigneeName : null,
      qcStatus: null,
      qcRating: null,
      qcFeedback: null,
      qcReviewedAt: null,
      departments: newTaskDepartments.length > 0 ? newTaskDepartments : (currentUser?.department ? [currentUser.department] : null),
      billable: newTaskBillable,
      estimatedMs: newEstimatedMs,
      reminderOffsets: newTaskReminders.length > 0 ? newTaskReminders : null,
      reminderTime: newTaskReminders.length > 0 ? newTaskReminderTime : null,
      reminderTimezone: newTaskReminders.length > 0 ? newTaskReminderTimezone : null,
      ...(isRealClientId(selectedClient?.id) ? sharingFields(newTaskVisibility, newTaskClientDescription) : sharingFields('internal')),
      ...(newLogRepeatGroupId ? { repeatGroupId: newLogRepeatGroupId } : {}),
    };

    setNotifications(prev => [
      {
        id: `assign-${Date.now()}`,
        text: `Task assigned to ${selectedAssignee.name}: ${trimmedComment}`,
        time: 'Just now',
        type: 'assignment',
        read: false,
        clientId: selectedClient.id,
        clientName: selectedClient.name,
        assigneeId: selectedAssignee.id,
        assigneeName: selectedAssignee.name,
        assigneeEmail: selectedAssignee.email || ''
      },
      ...prev
    ]);

    // Generate all occurrences if repeating with an end date
    const dueDateOffsetDays = taskDueDate && selectedDate
      ? differenceInCalendarDays(taskDueDate, selectedDate)
      : null;
    let logsToAdd = [newLog];
    if (newTaskRepeat !== 'Once' && newTaskRepeatEnd) {
      const dates = generateRecurringDates(
        selectedDate, newTaskRepeatEnd, newTaskRepeat,
        newTaskRepeatDays,
        newTaskRepeatMonthlyMode === 'nth-weekday' ? newTaskRepeatMonthlyWeek : null,
        newTaskRepeatMonthlyMode === 'nth-weekday' ? newTaskRepeatMonthlyDay : null,
        newTaskRepeatMonthlyMode === 'specific-date' ? newTaskRepeatDayOfMonth : null,
        newTaskRepeatMonthlyMode === 'specific-date' ? newTaskRepeatWeekendRule : null
      );
      if (dates.length === 0) {
        setTaskFormError('No valid dates found for this repeat schedule. Try extending the end date or adjusting your settings.');
        return;
      }
      if (dates.length > 1) {
        logsToAdd = dates.map((dt) => ({
          ...newLog,
          // P5: no id/taskKey — diff writer assigns push keys per occurrence.
          date: format(dt, 'do MMM yyyy'),
          dueDate: dueDateOffsetDays !== null ? format(addDays(dt, dueDateOffsetDays), 'do MMM yyyy') : null,
        }));
      }
    }
    runTaskMutation(() => setClientLogs({
      ...clientLogs,
      [selectedClient.id]: [...logsToAdd, ...(clientLogs[selectedClient.id] || [])]
    }));

    if (selectedAssignee.email && String(selectedAssignee.id) !== String(currentUser?.id)) {
      sendNotification('task-assigned', {
        assigneeEmail: selectedAssignee.email,
        assigneeName: selectedAssignee.name,
        taskName: newTaskName.trim(),
        taskDescription: trimmedComment,
        clientName: selectedClient.name,
        dueDate: taskDueDate ? format(taskDueDate, 'do MMM yyyy') : null,
        creatorName: currentUser?.name,
      });
    }

    setNewTaskName("");
    setNewTaskComment("");
    setNewTaskVisibility('internal');
    setNewTaskClientDescription('');
    setNewTaskCategory("");
    setTaskCategoryQuery("");
    setShowCategoryMenu(false);
    setNewTaskAssigneeId("");
    setAssigneeQuery("");
    setShowAssigneeMenu(false);
    setTaskFormError("");
    setNewTaskRepeat('Once');
    setNewTaskRepeatEnd(null);
    setNewTaskRepeatDays([0, 1, 2, 3, 4]);
    setNewTaskRepeatMonthlyWeek(1);
    setNewTaskRepeatMonthlyDay(0);
    setTaskDueDate(null);
    setQcEnabled(true);
    setQcAssigneeId('');
    setQcAssigneeName('');
    setNewTaskDepartments(currentUser?.department ? [currentUser.department] : []);
    setNewTaskBillable(true);
    setNewTaskReminders([]);
    setNewTaskReminderTime('09:00');
    setNewTaskReminderTimezone('Asia/Kolkata');
    setNewTaskEstimatedHrs('');
    setNewTaskEstimatedMins('');
    acknowledgedLeaveRef.current = null;
    setLeaveConflict(null);
    setLeaveModalOpen(false);
    setShowTaskForm(false);
  };

  // --- TEMPLATE APPLY HELPERS ---
  const resetPerTaskDefaults = () => {
    setSetAllStartDate(new Date());
    setSetAllDueDate(null);
    setSetAllAssigneeId('');
    setSetAllAssigneeQuery('');
    setSetAllQcAssigneeId('');
    setSetAllQcAssigneeQuery('');
  };

  // --- NEW CHECKLIST MODAL HELPERS ---
  const resetClModal = () => {
    setClSelectedTemplateId('');
    setClSelectedDate(new Date());
    setClRepeatFreq('Once');
    setClRepeatEnd(null);
    setClAssigneeId(isManagement ? '' : (currentUser?.id || ''));
    setClAssigneeName(isManagement ? '' : (currentUser?.name || ''));
    setClAssigneeQuery(isManagement ? '' : (currentUser?.name || ''));
    setClShowAssigneeMenu(false);
    setClError('');
    setClShowTemplatePreview(false);
  };
  const openNewChecklistModal = () => { setDetailGroup(null); resetClModal(); setShowNewChecklistModal(true); };
  const closeNewChecklistModal = () => { setShowNewChecklistModal(false); resetClModal(); };

  const handleCreateChecklistGroup = () => {
    if (!clSelectedTemplateId) { setClError('Please select a checklist template.'); return; }
    const effectiveAssigneeId   = isManagement ? clAssigneeId   : (currentUser?.id   || '');
    const effectiveAssigneeName = isManagement ? clAssigneeName : (currentUser?.name || '');
    if (!effectiveAssigneeId) { setClError('Please select an assignee.'); return; }

    const template = checklistTemplates.find(t => t.id === clSelectedTemplateId);
    if (!template) { setClError('Template not found.'); return; }
    if (!template.questions || template.questions.length === 0) { setClError('This template has no questions.'); return; }
    if (!templateAppliesToClient(template, selectedClient?.id)) { setClSelectedTemplateId(''); setClError('This template is not applicable to this client. Please pick another template.'); return; }

    const clientId = selectedClient?.id;
    const clientName = selectedClient?.name || '';
    const formattedDate = format(clSelectedDate, 'do MMM yyyy');
    const groupId = `tg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const repeatGroupId = clRepeatFreq !== 'Once' ? `rg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}` : undefined;

    const newGroup = {
      id: groupId,
      name: template.name,
      templateId: template.id,
      templateName: template.name,
      questions: (template.questions || []).map(q => ({
        id: q.id, text: q.text, requiresInput: q.requiresInput || false, inputLabel: q.inputLabel || '', order: q.order ?? 0,
      })),
      clientId,
      clientName,
      date: formattedDate,
      dueDate: null,
      repeatFrequency: clRepeatFreq,
      repeatEnd: clRepeatFreq !== 'Once' ? (clRepeatEnd ? format(clRepeatEnd, 'do MMM yyyy') : null) : null,
      assigneeId: effectiveAssigneeId,
      assigneeName: effectiveAssigneeName,
      creatorId: currentUser?.id || null,
      creatorName: currentUser?.name || '',
      creatorRole: currentUser?.role || '',
      status: 'Pending',
      archived: false,
      ...(repeatGroupId ? { repeatGroupId } : {}),
    };

    const childTasks = (template.questions || []).map((q, i) => ({
      taskGroupId: groupId,
      taskType: 'checklist',
      questionText: q.text,
      requiresInput: q.requiresInput || false,
      inputLabel: q.inputLabel || '',
      name: q.text,
      comment: '',
      date: formattedDate,
      status: 'Pending',
      assigneeId: effectiveAssigneeId,
      assigneeName: effectiveAssigneeName,
      creatorId: currentUser?.id || null,
      creatorName: currentUser?.name || '',
      creatorRole: currentUser?.role || '',
      category: 'Checklist',
      repeatFrequency: 'Once',
      checklistAnswer: null,
      checklistNote: null,
      timerState: 'idle',
      timerStartedAt: null,
      elapsedMs: 0,
      billable: false,
      departments: currentUser?.department ? [currentUser.department] : [],
    }));

    runTaskMutation(() => setClientLogs({
      ...clientLogs,
      [clientId]: [...childTasks, ...(clientLogs[clientId] || [])],
    }));
    setTaskGroups([newGroup, ...taskGroups]);
    closeNewChecklistModal();
  };

  const openTemplateModal = () => {
    setTemplateSearch('');
    setSelectedTemplateId(null);
    setTemplateStep(1);
    setPerTaskConfig([]);
    resetPerTaskDefaults();
    setTemplateApplyError('');
    setShowTemplateModal(true);
  };

  const closeTemplateModal = () => {
    setShowTemplateModal(false);
    setSelectedTemplateId(null);
    setTemplateStep(1);
    setTemplateSearch('');
    setPerTaskConfig([]);
    resetPerTaskDefaults();
    setTemplateApplyError('');
  };

  const handleApplyTemplate = () => {
    if (!selectedTemplateId || !selectedClient) return;
    const tpl = taskTemplates.find(t => t.id === selectedTemplateId);
    if (!tpl) return;

    const clientTeam = getProjectStaff(selectedClient.name);
    const clientMemberIds = new Set([
      ...clientTeam.admins.map(u => String(u.id)),
      ...clientTeam.employees.map(u => String(u.id)),
    ]);

    // Validate each task has an assignee
    const missingAssignee = perTaskConfig.some(cfg => !cfg.assigneeId);
    if (missingAssignee) {
      setTemplateApplyError('Please select an assignee for every task.');
      return;
    }

    // Validate all assignees are on the client team
    const badAssignee = perTaskConfig.find(cfg => !clientMemberIds.has(String(cfg.assigneeId)));
    if (badAssignee) {
      setTemplateApplyError('One or more assignees are not on this client\'s team.');
      return;
    }

    // Validate QC assignees (if set) are also on the client team
    const badQcAssignee = perTaskConfig.find(cfg => cfg.qcAssigneeId && !clientMemberIds.has(String(cfg.qcAssigneeId)));
    if (badQcAssignee) {
      setTemplateApplyError('One or more QC assignees are not on this client\'s team.');
      return;
    }

    // Validate specific-date monthly tasks have a day-of-month set
    const missingDay = tpl.tasks.some((taskItem, idx) => {
      const cfg = perTaskConfig[idx] || {};
      return (taskItem.repeatFrequency || 'Once') === 'Monthly'
        && cfg.repeatMonthlyMode === 'specific-date'
        && !cfg.repeatDayOfMonth;
    });
    if (missingDay) {
      setTemplateApplyError('Please enter a day of month (1–28) for every Specific date monthly task.');
      return;
    }

    const creatorDept = currentUser?.department;
    const newTasks = [];
    // Use for...of so that `return` on an error truly aborts handleApplyTemplate.
    // forEach callbacks cannot abort the outer function.
    for (let idx = 0; idx < tpl.tasks.length; idx++) {
      const taskItem = tpl.tasks[idx];
      const cfg = perTaskConfig[idx] || {};
      const assignee = (users || []).find(u => String(u.id) === String(cfg.assigneeId));
      const qcAssignee = cfg.qcAssigneeId ? (users || []).find(u => String(u.id) === String(cfg.qcAssigneeId)) : null;
      const hasQc = !!qcAssignee;
      const freq = taskItem.repeatFrequency || 'Once';
      const baseTask = {
        name: taskItem.name || taskItem.comment,
        dueDate: cfg.dueDate ? format(cfg.dueDate, 'do MMM yyyy') : null,
        comment: taskItem.comment,
        result: '',
        status: 'Pending',
        creatorId: currentUser?.id || null,
        creatorName: currentUser?.name || 'Unassigned',
        creatorRole: currentUser?.role || 'Employee',
        assigneeId: assignee?.id || null,
        assigneeName: assignee?.name || '',
        assigneeEmail: assignee?.email || '',
        category: taskItem.category || '',
        repeatFrequency: freq,
        repeatDays: freq === 'Weekly' ? (cfg.repeatDays || [0,1,2,3,4]) : null,
        repeatMonthlyWeek: (freq === 'Monthly' && (cfg.repeatMonthlyMode || 'nth-weekday') === 'nth-weekday') ? (cfg.repeatMonthlyWeek || 1) : null,
        repeatMonthlyDay: (freq === 'Monthly' && (cfg.repeatMonthlyMode || 'nth-weekday') === 'nth-weekday') ? (cfg.repeatMonthlyDay !== undefined ? cfg.repeatMonthlyDay : 0) : null,
        repeatDayOfMonth: (freq === 'Monthly' && cfg.repeatMonthlyMode === 'specific-date' && cfg.repeatDayOfMonth) ? parseInt(String(cfg.repeatDayOfMonth), 10) : null,
        repeatWeekendRule: (freq === 'Monthly' && cfg.repeatMonthlyMode === 'specific-date' && cfg.repeatDayOfMonth) ? (cfg.repeatWeekendRule || 'none') : null,
        repeatEnd: freq !== 'Once' && cfg.repeatEnd ? format(cfg.repeatEnd, 'do MMM yyyy') : null,
        lastSpawnedDate: null,
        timerState: 'idle',
        timerStartedAt: null,
        elapsedMs: 0,
        timeTaken: null,
        departments: creatorDept ? [creatorDept] : [],
        qcEnabled: hasQc,
        qcAssigneeId: hasQc ? qcAssignee.id : null,
        qcAssigneeName: hasQc ? qcAssignee.name : null,
        billable: true,
        visibility: 'internal',
        clientDescription: null,
      };

      // Generate all occurrences if repeating with an end date
      const tplDueDateOffset = (cfg.dueDate && cfg.startDate)
        ? differenceInCalendarDays(cfg.dueDate, cfg.startDate)
        : null;
      if (freq !== 'Once' && cfg.repeatEnd && cfg.startDate) {
        const tplMode = cfg.repeatMonthlyMode || 'nth-weekday';
        const dates = generateRecurringDates(
          cfg.startDate, cfg.repeatEnd, freq,
          cfg.repeatDays,
          tplMode === 'nth-weekday' ? (cfg.repeatMonthlyWeek || 1) : null,
          tplMode === 'nth-weekday' ? (cfg.repeatMonthlyDay !== undefined ? cfg.repeatMonthlyDay : 0) : null,
          tplMode === 'specific-date' ? cfg.repeatDayOfMonth : null,
          tplMode === 'specific-date' ? (cfg.repeatWeekendRule || 'none') : null
        );
        if (dates.length === 0) {
          // Abort the entire apply — return here exits handleApplyTemplate
          setTemplateApplyError(`"${taskItem.name || taskItem.comment}" generated no dates — try extending the end date or adjusting the repeat settings.`);
          return;
        }
        for (const dt of dates) {
          newTasks.push({
            ...baseTask,
            date: format(dt, 'do MMM yyyy'),
            dueDate: tplDueDateOffset !== null ? format(addDays(dt, tplDueDateOffset), 'do MMM yyyy') : null,
          });
        }
      } else {
        newTasks.push({
          ...baseTask,
          date: cfg.startDate ? format(cfg.startDate, 'do MMM yyyy') : format(new Date(), 'do MMM yyyy'),
        });
      }
    }

    runTaskMutation(() => setClientLogs({
      ...clientLogs,
      [selectedClient.id]: [...newTasks, ...(clientLogs[selectedClient.id] || [])],
    }));

    setNotifications(prev => [
      {
        id: `tpl-${Date.now()}`,
        text: `Applied template "${tpl.name}" to ${selectedClient.name} — ${newTasks.length} task${newTasks.length !== 1 ? 's' : ''} created`,
        time: 'Just now',
        type: 'assignment',
        read: false,
        clientId: selectedClient.id,
        clientName: selectedClient.name,
      },
      ...prev,
    ]);

    closeTemplateModal();
  };

  const handleSaveDailyReportLink = () => {
    if (!selectedClient) return;
    const trimmed = reportUrlInput.trim();
    if (!trimmed) return;

    const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const updatedClients = clients.map(client =>
      client.id === selectedClient.id ? { ...client, dailyReportUrl: normalizedUrl } : client
    );

    setClients(updatedClients);
    const updatedSelected = updatedClients.find(client => client.id === selectedClient.id);
    if (updatedSelected) setSelectedClient(updatedSelected);
    setIsEditingReportLink(false);
  };

  const handleSaveCustomReport = () => {
    if (!selectedClient) return;
    const trimmedName = customReportName.trim();
    const trimmedUrl = customReportUrl.trim();
    if (!trimmedName || !trimmedUrl) return;

    const normalizedUrl = /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : `https://${trimmedUrl}`;
    const selectedClientRecord = clients.find(client => client.id === selectedClient.id) || selectedClient;
    const existingReports = selectedClientRecord.customReports || [];

    let nextReports = existingReports;
    if (editingCustomReportId) {
      nextReports = existingReports.map(report =>
        report.id === editingCustomReportId ? { ...report, name: trimmedName, url: normalizedUrl } : report
      );
    } else {
      if (existingReports.length >= 7) return;
      nextReports = [...existingReports, { id: `report-${Date.now()}`, name: trimmedName, url: normalizedUrl }];
    }

    const updatedClients = clients.map(client =>
      client.id === selectedClient.id ? { ...client, customReports: nextReports } : client
    );

    setClients(updatedClients);
    const updatedSelected = updatedClients.find(client => client.id === selectedClient.id);
    if (updatedSelected) setSelectedClient(updatedSelected);

    setShowAddCustomReport(false);
    setCustomReportName("");
    setCustomReportUrl("");
    setEditingCustomReportId(null);
  };

  // --- 1. DEEP VIEW (SINGLE CLIENT) ---
  if (selectedClient) {
    const stats = getTaskCounts(selectedClient.id);
    const isSuperAdmin = currentUser?.role === 'Super Admin';
    const visibleTaskLogs = (clientLogs[selectedClient.id] || []).filter(log => {
      // Checklist child tasks are represented by their group card, never as
      // ordinary task rows or counts.
      if (log.taskGroupId) return false;
      if (selectedClient.isEthinos) {
        if (!isSuperAdmin && String(log.assigneeId) !== String(currentUser?.id)) return false;
        // Super Admin Ethinos filters
        if (isSuperAdmin) {
          if (ethinosUserFilter !== 'All' && String(log.assigneeId) !== ethinosUserFilter) return false;
          if (ethinosDeptFilter !== 'All') {
            const assignee = users.find(u => String(u.id) === String(log.assigneeId));
            if (!assignee || assignee.department !== ethinosDeptFilter) return false;
          }
          if (ethinosRegionFilter !== 'All') {
            const assignee = users.find(u => String(u.id) === String(log.assigneeId));
            if (!assignee || assignee.region !== ethinosRegionFilter) return false;
          }
        }
      }
      return isTaskVisible(log, currentUser);
    });
    const archivedCount = visibleTaskLogs.filter(log => log.archived).length;
    const filteredTaskLogs = visibleTaskLogs.filter(log => {
      if (!showArchived && log.archived) return false;
      if (showArchived) return !!log.archived;
      if (taskStatusFilter.startsWith('cl-')) return false; // checklist-only view
      if (taskStatusFilter === 'All') return true;
      if (taskStatusFilter === 'Overdue') {
        if (log.status === 'Done' || !log.dueDate) return false;
        try {
          const tod = new Date(); tod.setHours(0, 0, 0, 0);
          const d = parse(log.dueDate, 'do MMM yyyy', new Date()); d.setHours(0, 0, 0, 0);
          return d < tod;
        } catch { return false; }
      }
      if (taskStatusFilter === 'Today') {
        if (log.status === 'Done' || !log.dueDate) return false;
        try {
          const tod = new Date(); tod.setHours(0, 0, 0, 0);
          const d = parse(log.dueDate, 'do MMM yyyy', new Date()); d.setHours(0, 0, 0, 0);
          return d.getTime() === tod.getTime();
        } catch { return false; }
      }
      if (taskStatusFilter === '48H+') {
        if (log.status === 'Done') return false;
        try {
          const twoDaysAgo = subDays(new Date(), 2);
          const taskDate = parse(log.date, 'do MMM yyyy', new Date());
          return taskDate <= twoDaysAgo;
        } catch { return false; }
      }
      if (taskStatusFilter === 'AwaitingQC') {
        return log.qcEnabled && log.qcStatus === 'sent';
      }
      return log.status === taskStatusFilter;
    });
    const clToday = new Date(); clToday.setHours(0, 0, 0, 0);
    const allClientGroups = (taskGroups || []).filter(g =>
      g.clientId === selectedClient.id && !g.archived
    );
    const openClientGroups = allClientGroups.filter(g => g.status !== 'done');
    const completedClientGroups = allClientGroups.filter(g => g.status === 'done');
    const displayedChecklistGroups = taskStatusFilter === 'cl-Overdue'
      ? openClientGroups.filter(g => { if (!g.date) return false; try { const d = parse(g.date, 'do MMM yyyy', new Date()); d.setHours(0,0,0,0); return d < clToday; } catch { return false; } })
      : taskStatusFilter === 'cl-Today'
        ? openClientGroups.filter(g => { if (!g.date) return false; try { const d = parse(g.date, 'do MMM yyyy', new Date()); d.setHours(0,0,0,0); return d.getTime() === clToday.getTime(); } catch { return false; } })
        : taskStatusFilter === 'cl-All'
          ? openClientGroups
          : taskStatusFilter === 'Done'
            ? completedClientGroups
          : taskStatusFilter === 'All' && !showArchived
            ? openClientGroups
            : [];
    const selectedClientRecord = clients.find(client => client.id === selectedClient.id) || selectedClient;
    const dailyReportUrl = selectedClientRecord?.dailyReportUrl || '';
    const customReports = selectedClientRecord?.customReports || [];
    const availableTaskCategories = taskCategories.length ? taskCategories : ['General'];
    const filteredTaskCategories = availableTaskCategories.filter(category =>
      category.toLowerCase().includes(taskCategoryQuery.toLowerCase())
    );
    const projectStaff = getProjectStaff(selectedClient.name);
    const assignableUsers = [...projectStaff.admins, ...projectStaff.employees];
    const filteredAssignees = assignableUsers.filter(user =>
      `${user.name} ${user.email || ''}`.toLowerCase().includes(assigneeQuery.toLowerCase())
    );
    if (detailViewMode === 'client' && isRealClientId(selectedClient.id)) {
      return (
        <div className="min-h-full p-4 font-sans animate-in fade-in duration-500 text-left space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <button onClick={() => setSelectedClient(null)} className="p-2 bg-white hover:bg-slate-50 rounded-xl transition-all border border-slate-100 shadow-sm">
                <ChevronLeft size={18} className="text-slate-600"/>
              </button>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">{selectedClient.name}</h2>
              <div className="flex gap-0.5 p-0.5 bg-white border border-slate-200 rounded-lg ml-1">
                {[['internal', 'Internal'], ['client', 'Client preview']].map(([id, label]) => (
                  <button key={id} data-testid={`button-view-mode-${id}`} onClick={() => setDetailViewMode(id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-all ${detailViewMode === id ? (id === 'client' ? 'bg-indigo-600 text-white' : 'bg-slate-700 text-white') : 'text-slate-500 hover:bg-slate-50'}`}>{label}</button>
                ))}
              </div>
            </div>
            <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 border border-indigo-100 px-3 py-2 rounded-lg flex items-center gap-1.5"><Eye size={13}/> Read-only: exactly what the client sees</span>
          </div>
          <div data-testid="panel-client-preview">
            <ClientTasks key={selectedClient.id} client={{ id: String(selectedClient.id), name: selectedClient.name }} api={previewTaskApi} auth={auth} readOnly />
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-full p-4 font-sans animate-in fade-in duration-500 text-left space-y-3">
        {/* Header Row */}
        <div className="flex items-center justify-between relative z-30">
          <div className="flex items-center gap-3">
            <button onClick={() => setSelectedClient(null)} className="p-2 bg-white hover:bg-slate-50 rounded-xl transition-all border border-slate-100 shadow-sm">
              <ChevronLeft size={18} className="text-slate-600"/>
            </button>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">{selectedClient.name}</h2>
            {isRealClientId(selectedClient.id) && (
              <div className="flex gap-0.5 p-0.5 bg-white border border-slate-200 rounded-lg ml-1" role="tablist">
                {[['internal', 'Internal'], ['client', 'Client preview']].map(([id, label]) => (
                  <button key={id} data-testid={`button-view-mode-${id}`} onClick={() => setDetailViewMode(id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-all ${detailViewMode === id ? (id === 'client' ? 'bg-indigo-600 text-white' : 'bg-slate-700 text-white') : 'text-slate-500 hover:bg-slate-50'}`}>{label}</button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setReportUrlInput(dailyReportUrl);
                setIsEditingReportLink(!dailyReportUrl);
                setShowReportsModal(true);
              }}
              className="bg-white border border-slate-200 text-slate-700 px-3.5 py-2 rounded-lg font-semibold text-xs hover:bg-slate-50 transition-all"
            >
              Reports
            </button>
            <button
              onClick={() => setShowArchived(v => !v)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold text-xs border transition-all ${
                showArchived
                  ? 'bg-amber-50 border-amber-300 text-amber-700'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title={showArchived ? 'Hide archived tasks' : 'Show archived tasks'}
            >
              {showArchived ? <ArchiveRestore size={13}/> : <Archive size={13}/>}
              {showArchived ? 'Hide Archived' : `Archived${archivedCount > 0 ? ` (${archivedCount})` : ''}`}
            </button>
            {!showArchived && (
              <select
                value={taskStatusFilter}
                onChange={(e) => setTaskStatusFilter(e.target.value)}
                className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
              >
                <option value="All">All Tasks</option>
                <option value="Pending">Pending</option>
                <option value="WIP">WIP</option>
                <option value="Done">Completed</option>
                <option value="Today">Due Today</option>
                <option value="Overdue">Overdue</option>
                <option value="48H+">48H+ Not Done</option>
                <option value="AwaitingQC">Awaiting QC</option>
              </select>
            )}
            {['Super Admin', 'Admin', 'Manager', 'Snr Manager'].includes(currentUser?.role) && (
              <button
                onClick={() => setShowCsvImport(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold text-xs border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-all"
              >
                <Upload size={13}/> Import Tasks
              </button>
            )}
            <TaskViewToggle
              view={clientView}
              onChange={setClientView}
              storageKey="pmt_view_client"
            />
            <div className="relative" ref={clientAddMenuRef}>
              <button
                onClick={() => setShowClientAddMenu(v => !v)}
                className="bg-slate-900 text-white px-3.5 py-2 rounded-lg font-semibold text-xs hover:bg-slate-800 transition-all flex items-center gap-1.5 shadow-sm"
              >
                <Plus size={13} /> Add
                <ChevronDown size={11} className={`transition-transform ${showClientAddMenu ? 'rotate-180' : ''}`} />
              </button>
              {showClientAddMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-44 bg-white border border-slate-200 rounded-xl shadow-lg z-50 py-1 overflow-hidden">
                  <button
                    onClick={() => {
                      setNewTaskName(''); setSelectedDate(new Date()); setNewTaskComment(''); setNewTaskCategory('');
                      setTaskCategoryQuery(''); setShowCategoryMenu(false); setNewTaskAssigneeId(''); setAssigneeQuery('');
                      setShowAssigneeMenu(false); setTaskFormError(''); setNewTaskRepeat('Once'); setNewTaskRepeatEnd(null);
                      setNewTaskRepeatDays([0, 1, 2, 3, 4]); setNewTaskRepeatMonthlyWeek(1); setNewTaskRepeatMonthlyDay(0);
                      setTaskDueDate(null); setQcEnabled(true); setQcAssigneeId(''); setQcAssigneeName('');
                      setNewTaskDepartments(currentUser?.department ? [currentUser.department] : []);
                      setNewTaskBillable(true); setNewTaskReminders([]); setNewTaskReminderTime('09:00'); setNewTaskReminderTimezone('Asia/Kolkata'); acknowledgedLeaveRef.current = null;
                      setLeaveConflict(null); setLeaveModalOpen(false); setShowTaskForm(true);
                      setShowClientAddMenu(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-all"
                  >
                    <Plus size={13} className="text-slate-500" /> Add Task
                  </button>
                  {isManagement && (
                    <button
                      onClick={() => { openTemplateModal(); setShowClientAddMenu(false); }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-all"
                    >
                      <LayoutTemplate size={13} className="text-indigo-500" /> Use Template
                    </button>
                  )}
                  {checklistTemplates.length > 0 && canCreateChecklists && (
                    <button
                      onClick={() => { openNewChecklistModal(); setShowClientAddMenu(false); }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-all"
                    >
                      <ClipboardList size={13} className="text-teal-500" /> New Checklist
                    </button>
                  )}
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    onClick={() => {
                      setShowClientAddMenu(false);
                      copyDynamicAiPrompt({
                        clientId: selectedClient?.id,
                        department: currentUser?.department,
                        toast,
                      }).catch((e) => {
                        toast({ title: 'Could not copy prompt', description: e.message, variant: 'destructive' });
                      });
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-all"
                  >
                    <Copy size={13} className="text-indigo-500" /> Copy AI Task Prompt
                  </button>
                  <button
                    onClick={() => { setShowAiImportModal(true); setShowClientAddMenu(false); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-all"
                  >
                    <Sparkles size={13} className="text-indigo-500" /> Import AI Tasks
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* --- ETHINOS SUPER ADMIN FILTERS --- */}
        {selectedClient.isEthinos && isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-600 mr-1">Filter by:</span>
            {/* Department */}
            <select
              value={ethinosDeptFilter}
              onChange={e => setEthinosDeptFilter(e.target.value)}
              className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:ring-2 ring-indigo-500/20"
            >
              <option value="All">All Departments</option>
              {departments.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            {/* Region */}
            <select
              value={ethinosRegionFilter}
              onChange={e => setEthinosRegionFilter(e.target.value)}
              className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:ring-2 ring-indigo-500/20"
            >
              <option value="All">All Regions</option>
              {regions.map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            {/* User */}
            <select
              value={ethinosUserFilter}
              onChange={e => setEthinosUserFilter(e.target.value)}
              className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:ring-2 ring-indigo-500/20"
            >
              <option value="All">All Users</option>
              {users.filter(u => u.email?.endsWith('@ethinos.com')).sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(u => (
                <option key={u.id} value={String(u.id)}>{u.name}</option>
              ))}
            </select>
            {/* Reset */}
            {(ethinosDeptFilter !== 'All' || ethinosRegionFilter !== 'All' || ethinosUserFilter !== 'All') && (
              <button
                onClick={() => { setEthinosDeptFilter('All'); setEthinosRegionFilter('All'); setEthinosUserFilter('All'); }}
                className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 underline ml-1"
              >
                Clear
              </button>
            )}
            <span className="ml-auto text-[11px] font-semibold text-indigo-500">
              {visibleTaskLogs.length} task{visibleTaskLogs.length !== 1 ? 's' : ''} shown
            </span>
          </div>
        )}

        {/* --- OVERALL NUMBERS ROW --- */}
        <div className="grid grid-cols-2 md:grid-cols-7 gap-2">
          {[
            { label: 'Total Pending', filterKey: 'Pending', taskVal: stats.open, clVal: null, icon: <Clock size={12} className="text-orange-500"/>, iconBg: 'bg-orange-50', border: 'border-slate-100', labelColor: 'text-slate-500', valColor: 'text-slate-900' },
            { label: 'WIP Tasks',     filterKey: 'WIP',     taskVal: stats.wip,  clVal: null, icon: <Activity size={12} className="text-blue-500"/>, iconBg: 'bg-blue-50', border: 'border-slate-100', labelColor: 'text-slate-500', valColor: 'text-slate-900' },
            { label: 'Completed',     filterKey: 'Done',    taskVal: stats.done, clVal: null, icon: <CheckCircle size={12} className="text-emerald-500"/>, iconBg: 'bg-emerald-50', border: 'border-slate-100', labelColor: 'text-slate-500', valColor: 'text-slate-900' },
            { label: '48H+ Not Done', filterKey: '48H+',   taskVal: stats.recentPending, clVal: null, icon: <AlertCircle size={12} className="text-red-500"/>, iconBg: 'bg-red-50', border: 'border-red-100', labelColor: 'text-red-500', valColor: 'text-red-600' },
            {
              label: 'Overdue', filterKey: 'Overdue',
              taskVal: stats.overdue, clVal: stats.overdueGroups,
              icon: <AlertTriangle size={12} className={stats.overdue + stats.overdueGroups > 0 ? 'text-red-500' : 'text-slate-400'}/>,
              iconBg: stats.overdue + stats.overdueGroups > 0 ? 'bg-red-50' : 'bg-slate-50',
              border: stats.overdue + stats.overdueGroups > 0 ? 'border-red-200' : 'border-slate-100',
              labelColor: stats.overdue + stats.overdueGroups > 0 ? 'text-red-500' : 'text-slate-500',
              valColor: stats.overdue + stats.overdueGroups > 0 ? 'text-red-600' : 'text-slate-900',
            },
            {
              label: 'Due Today', filterKey: 'Today',
              taskVal: stats.dueToday, clVal: stats.dueTodayGroups,
              icon: <Calendar size={12} className={stats.dueToday + stats.dueTodayGroups > 0 ? 'text-amber-500' : 'text-slate-400'}/>,
              iconBg: stats.dueToday + stats.dueTodayGroups > 0 ? 'bg-amber-50' : 'bg-slate-50',
              border: stats.dueToday + stats.dueTodayGroups > 0 ? 'border-amber-200' : 'border-slate-100',
              labelColor: stats.dueToday + stats.dueTodayGroups > 0 ? 'text-amber-600' : 'text-slate-500',
              valColor: stats.dueToday + stats.dueTodayGroups > 0 ? 'text-amber-700' : 'text-slate-900',
            },
            {
              label: 'Awaiting QC', filterKey: 'AwaitingQC',
              taskVal: stats.awaitingQC, clVal: null,
              icon: <ShieldCheck size={12} className={stats.awaitingQC > 0 ? 'text-indigo-500' : 'text-slate-400'}/>,
              iconBg: stats.awaitingQC > 0 ? 'bg-indigo-50' : 'bg-slate-50',
              border: stats.awaitingQC > 0 ? 'border-indigo-200' : 'border-slate-100',
              labelColor: stats.awaitingQC > 0 ? 'text-indigo-600' : 'text-slate-500',
              valColor: stats.awaitingQC > 0 ? 'text-indigo-700' : 'text-slate-900',
            },
          ].map(({ label, filterKey, taskVal, clVal, icon, iconBg, border, labelColor, valColor }) => {
            const total = taskVal + (clVal || 0);
            const isActive = (taskStatusFilter === filterKey || taskStatusFilter === 'cl-' + filterKey) && !showArchived;
            const handleClick = () => { setShowArchived(false); setTaskStatusFilter(isActive ? 'All' : filterKey); scrollToTaskTable(); };
            return (
              <button
                key={label}
                type="button"
                onClick={handleClick}
                className={`bg-white p-2 rounded-lg border shadow-sm flex items-center justify-between min-h-[62px] w-full text-left transition-all hover:shadow-md hover:scale-[1.02] cursor-pointer ${isActive ? 'ring-2 ring-offset-1 ring-slate-700 border-slate-300' : border}`}
              >
                <div>
                  <p className={`text-[10px] font-semibold uppercase tracking-wider ${labelColor}`}>{label}</p>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <p className={`text-base font-bold ${valColor}`}>{taskVal}</p>
                    {clVal > 0 && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={e => { e.stopPropagation(); setShowArchived(false); setTaskStatusFilter('cl-' + filterKey); scrollToGroups(); }}
                        className="relative z-10 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-white/80 text-slate-600 ring-1 ring-slate-400 hover:bg-white hover:scale-105 transition-all cursor-pointer"
                      >+{clVal} Checklists</span>
                    )}
                  </div>
                </div>
                <div className={`p-1 rounded-md ${iconBg}`}>{icon}</div>
              </button>
            );
          })}
        </div>

        {/* Checklist Groups — shown in checklist-only mode, and in the default
            All view whenever this client has checklist groups */}
        {(taskStatusFilter.startsWith('cl-')
          || ((taskStatusFilter === 'All' || taskStatusFilter === 'Done')
            && !showArchived
            && displayedChecklistGroups.length > 0)) && (
          <div ref={checklistGroupsRef} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-700">Checklist Groups</span>
              <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{displayedChecklistGroups.length}</span>
              <button type="button" onClick={() => setTaskStatusFilter('All')} className="ml-auto text-xs text-slate-400 hover:text-slate-600 underline">Show all tasks</button>
            </div>
            {displayedChecklistGroups.length === 0 ? (
              <p className="text-center text-slate-400 text-sm py-8">No checklist groups found</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {displayedChecklistGroups.map(group => {
                  const children = childrenByGroupId.get(group.id) ?? [];
                  const clItems = children.filter(t => t.taskType === 'checklist');
                  const done = clItems.filter(t =>
                    t.requiresInput ? t.checklistNote?.trim() : t.checklistAnswer != null
                  ).length;
                  const total = clItems.length;
                  return (
                    <div
                      key={group.id}
                      onClick={() => setDetailGroup(group)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setDetailGroup(group);
                        }
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-slate-800">{group.title || group.name || 'Checklist Group'}</p>
                        <p className="text-xs text-slate-400 mt-0.5">{group.date}{total > 0 ? ` · ${done}/${total} completed` : ''}</p>
                      </div>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${group.status === 'done' ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'}`}>
                        {group.status || 'Pending'}
                      </span>
                      {group.status === 'done' && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            handleArchiveChecklistFromTaskList(group);
                          }}
                          title="Archive from task list"
                          aria-label={`Archive ${group.title || group.name || 'completed checklist'} from task list`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-colors flex-shrink-0"
                        >
                          <Archive size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Batch Action Bar */}
        {!taskStatusFilter.startsWith('cl-') && selectedTaskIds.size > 0 && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 rounded-xl text-white shadow-lg mb-2">
            <span className="text-sm font-bold flex-shrink-0">{selectedTaskIds.size} task{selectedTaskIds.size > 1 ? 's' : ''} selected</span>
            <div className="flex-1" />
            <button
              onClick={() => {
                const all = new Set(filteredTaskLogs.filter(l => !l.archived).map(l => String(l.id)));
                setSelectedTaskIds(all);
              }}
              className="px-3 py-1 rounded-lg text-xs font-semibold bg-blue-500 hover:bg-blue-400 transition-all whitespace-nowrap"
            >
              Select All ({filteredTaskLogs.filter(l => !l.archived).length})
            </button>
            <div className="flex items-center gap-1">
              {['Pending','WIP','Done'].map(s => (
                <button
                  key={s}
                  onClick={() => handleBatchStatus(selectedClient.id, s)}
                  disabled={saving}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                    s === 'Done' ? 'bg-emerald-500 hover:bg-emerald-400' :
                    s === 'WIP' ? 'bg-sky-500 hover:bg-sky-400' : 'bg-orange-500 hover:bg-orange-400'
                  }`}
                >
                  {saving ? '…' : `→ ${s}`}
                </button>
              ))}
            </div>
            {isRealClientId(selectedClient?.id) && (
              <>
                <button
                  data-testid="button-bulk-share-client"
                  onClick={() => openShareDialog([...selectedTaskIds], 'bulk')}
                  disabled={saving}
                  className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-500 hover:bg-indigo-400 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Eye size={11} /> Share with client
                </button>
                {(() => {
                  const selectedSharedIds = (clientLogs[selectedClient.id] || [])
                    .filter(t => t && selectedTaskIds.has(t.id) && normalizeVisibility(t.visibility) === 'client' && canFullyEditTask(t))
                    .map(t => t.id);
                  if (selectedSharedIds.length === 0) return null;
                  return (
                    <button
                      data-testid="button-bulk-unshare-client"
                      onClick={() => handleRemoveClientVisibility(selectedSharedIds, 'bulk')}
                      disabled={saving}
                      className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-rose-500 hover:bg-rose-400 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Hide selected tasks from the client portal"
                    >
                      <EyeOff size={11} /> Remove client visibility
                    </button>
                  );
                })()}
              </>
            )}
            <button
              onClick={() => handleBatchArchive(selectedClient.id)}
              disabled={saving}
              className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-slate-600 hover:bg-slate-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Archive size={11} /> {saving ? 'Saving…' : 'Archive'}
            </button>
            <button
              onClick={() => {
                setCopyClientQuery('');
                setCopyTargetClientId('');
                setCopyAssigneeOverride('keep');
                setCopyAssigneeQuery('');
                setShowBulkCopyModal(true);
              }}
              className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-violet-500 hover:bg-violet-400 transition-all"
            >
              <Copy size={11} /> Copy to…
            </button>
            {isManagement && (
              <button
                onClick={() => handleBatchDelete(selectedClient.id)}
                className="flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-red-500 hover:bg-red-400 transition-all"
              >
                <Trash2 size={11} /> Delete
              </button>
            )}
            <button
              onClick={() => setSelectedTaskIds(new Set())}
              className="p-1 rounded-lg hover:bg-blue-500 transition-all"
              title="Cancel selection"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Bulk Copy Modal */}
        {showBulkCopyModal && (() => {
          const filteredClients = (clients || [])
            .filter(c => c.id !== selectedClient.id && c.name?.toLowerCase().includes(copyClientQuery.toLowerCase()))
            .sort((a, b) => a.name.localeCompare(b.name));
          const targetClient = filteredClients.find(c => String(c.id) === String(copyTargetClientId)) ||
            (clients || []).find(c => String(c.id) === String(copyTargetClientId));
          const filteredUsers = (users || [])
            .filter(u => u.name?.toLowerCase().includes(copyAssigneeQuery.toLowerCase()))
            .sort((a, b) => a.name.localeCompare(b.name));
          return (
            <div className="fixed inset-0 z-[800] flex items-center justify-center bg-slate-900/30 backdrop-blur-sm p-4" onClick={() => setShowBulkCopyModal(false)}>
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-5" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Copy tasks</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Copying {selectedTaskIds.size} task{selectedTaskIds.size > 1 ? 's' : ''} as new Pending tasks</p>
                  </div>
                  <button onClick={() => setShowBulkCopyModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100 transition-all"><X size={16} className="text-slate-500" /></button>
                </div>

                {/* Target client */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">Destination client</label>
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      autoFocus
                      type="text"
                      placeholder="Search clients…"
                      value={copyClientQuery}
                      onChange={e => { setCopyClientQuery(e.target.value); setCopyTargetClientId(''); }}
                      className="w-full pl-7 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>
                  {copyClientQuery && !copyTargetClientId && (
                    <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 shadow-sm">
                      {filteredClients.length === 0 ? (
                        <p className="text-xs text-slate-400 px-3 py-2">No clients found</p>
                      ) : filteredClients.slice(0, 8).map(c => (
                        <button
                          key={c.id}
                          onClick={() => { setCopyTargetClientId(String(c.id)); setCopyClientQuery(c.name); }}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-violet-50 text-slate-800"
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {copyTargetClientId && targetClient && (
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-violet-50 rounded-xl border border-violet-200">
                      <CheckCircle size={13} className="text-violet-500 flex-shrink-0" />
                      <span className="text-sm font-medium text-violet-800 truncate">{targetClient.name}</span>
                      <button onClick={() => { setCopyTargetClientId(''); setCopyClientQuery(''); }} className="ml-auto p-0.5 rounded hover:bg-violet-200 transition-all"><X size={11} className="text-violet-500" /></button>
                    </div>
                  )}
                </div>

                {/* Assignee override */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">Assignee</label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setCopyAssigneeOverride('keep')}
                      className={`flex-1 py-1.5 rounded-xl text-xs font-semibold border transition-all ${copyAssigneeOverride === 'keep' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'}`}
                    >
                      Keep original
                    </button>
                    <button
                      onClick={() => setCopyAssigneeOverride('override')}
                      className={`flex-1 py-1.5 rounded-xl text-xs font-semibold border transition-all ${copyAssigneeOverride === 'override' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'}`}
                    >
                      Change assignee
                    </button>
                  </div>
                  {copyAssigneeOverride === 'override' && (
                    <div className="space-y-1">
                      <div className="relative">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                        <input
                          type="text"
                          placeholder="Search users…"
                          value={copyAssigneeQuery}
                          onChange={e => setCopyAssigneeQuery(e.target.value)}
                          className="w-full pl-7 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-400"
                        />
                      </div>
                      <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 shadow-sm">
                        {filteredUsers.length === 0 ? (
                          <p className="text-xs text-slate-400 px-3 py-2">No users found</p>
                        ) : filteredUsers.slice(0, 8).map(u => (
                          <button
                            key={u.id}
                            onClick={() => { setCopyAssigneeOverride(String(u.id)); setCopyAssigneeQuery(u.name); }}
                            className="w-full text-left px-3 py-2 text-sm hover:bg-violet-50 text-slate-800 flex items-center gap-2"
                          >
                            <span className="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600 flex-shrink-0">{u.name?.[0]}</span>
                            {u.name}
                            {u.role && <span className="ml-auto text-[10px] text-slate-400">{u.role}</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {copyAssigneeOverride !== 'keep' && copyAssigneeOverride !== 'override' && (() => {
                    const u = (users || []).find(x => String(x.id) === String(copyAssigneeOverride));
                    return u ? (
                      <div className="flex items-center gap-2 px-3 py-1.5 bg-violet-50 rounded-xl border border-violet-200">
                        <span className="w-5 h-5 rounded-full bg-violet-200 flex items-center justify-center text-[10px] font-bold text-violet-700 flex-shrink-0">{u.name?.[0]}</span>
                        <span className="text-sm font-medium text-violet-800 truncate">{u.name}</span>
                        <button onClick={() => { setCopyAssigneeOverride('override'); setCopyAssigneeQuery(''); }} className="ml-auto p-0.5 rounded hover:bg-violet-200 transition-all"><X size={11} className="text-violet-500" /></button>
                      </div>
                    ) : null;
                  })()}
                </div>

                <button
                  disabled={!copyTargetClientId}
                  onClick={() => handleBulkCopy(selectedClient.id, copyTargetClientId, copyAssigneeOverride)}
                  className="w-full py-2.5 rounded-xl text-sm font-bold transition-all bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <Copy size={14} />
                  Copy {selectedTaskIds.size} task{selectedTaskIds.size > 1 ? 's' : ''}
                  {targetClient ? ` → ${targetClient.name}` : ''}
                </button>
              </div>
            </div>
          );
        })()}

        {/* CARD DASHBOARD VIEW */}
        {clientView === 'card' && !taskStatusFilter.startsWith('cl-') && !showArchived && (
          <WeeklyTaskBoard
            tasks={filteredTaskLogs}
            weekOffset={clientWeekOffset}
            onWeekOffsetChange={setClientWeekOffset}
            mode="client"
            canEditTask={canFullyEditTask}
            onOpenTask={setDetailTask}
            onRescheduleConfirmed={handleClientReschedule}
          />
        )}

        {/* Task Table */}
        <div ref={taskListRef} className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden${taskStatusFilter.startsWith('cl-') || (clientView === 'card' && !showArchived) ? ' hidden' : ''}`}>
          <div className="max-h-[68vh] overflow-auto">
            <table className="w-full min-w-[1100px] border-collapse table-fixed">
              <colgroup>
                <col className="w-[3%]" />
                <col className="w-[6%]" />
                <col className="w-[10%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
                <col className="w-[10%]" />
                <col className="w-[21%]" />
                <col className="w-[7%]" />
                <col className="w-[7%]" />
                <col className="w-[20%]" />
              </colgroup>
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-700">
                  <th className="px-1.5 py-2 text-center">
                    <input
                      type="checkbox"
                      className="w-3.5 h-3.5 accent-blue-600 cursor-pointer rounded"
                      checked={filteredTaskLogs.filter(l => !l.archived).length > 0 && filteredTaskLogs.filter(l => !l.archived).every(l => selectedTaskIds.has(String(l.id)))}
                      onChange={e => {
                        if (e.target.checked) {
                          setSelectedTaskIds(new Set(filteredTaskLogs.filter(l => !l.archived).map(l => String(l.id))));
                        } else {
                          setSelectedTaskIds(new Set());
                        }
                      }}
                    />
                  </th>
                  <th className="px-1.5 py-2 text-left">Date</th>
                  <th className="px-1.5 py-2 text-left">Task</th>
                  <th className="px-1.5 py-2 text-left">Category</th>
                  <th className="px-1.5 py-2 text-left">Due Date</th>
                  <th className="px-1.5 py-2 text-left">Assigned To</th>
                  <th className="px-2 py-2 text-left">Description</th>
                  <th className="px-2 py-2 text-center">Edit</th>
                  <th className="px-1.5 py-2 text-right">Timer</th>
                  <th className="px-2 py-2 text-left">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTaskLogs.map(log => {
                  const timerState = log.timerState || (log.elapsedMs > 0 ? 'paused' : 'idle');

                  const isSelected = selectedTaskIds.has(String(log.id));
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setDetailTask(log)}
                      className={`transition-all group align-top cursor-pointer ${isSelected ? 'bg-blue-50 hover:bg-blue-100' : 'hover:bg-slate-50'}`}
                    >
                      {/* Checkbox */}
                      <td className="px-1.5 py-2 text-center" onClick={e => e.stopPropagation()}>
                        {!log.archived && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={e => {
                              e.stopPropagation();
                              setSelectedTaskIds(prev => {
                                const next = new Set(prev);
                                const sid = String(log.id);
                                next.has(sid) ? next.delete(sid) : next.add(sid);
                                return next;
                              });
                            }}
                            className="w-3.5 h-3.5 accent-blue-600 cursor-pointer rounded"
                          />
                        )}
                      </td>
                      {/* Date */}
                      <td className="px-1.5 py-2 text-xs font-medium text-slate-600 whitespace-nowrap">{String(log.date || '').replace(/\s+\d{4}$/, '')}</td>

                      {/* Task name */}
                      <td className="px-1.5 py-2">
                        <p className="text-xs font-semibold text-slate-800 leading-4 break-words line-clamp-2">{log.name || '—'}</p>
                        {log.visibility === 'client' && (
                          <span className="inline-flex items-center gap-1 mt-0.5">
                            <span data-testid={`badge-client-shared-${log.id}`} className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600 border border-indigo-100"><Eye size={8}/> Client</span>
                            {canFullyEditTask(log) && (
                              <button
                                type="button"
                                data-testid={`button-row-unshare-${log.id}`}
                                disabled={saving}
                                onClick={(e) => { e.stopPropagation(); handleRemoveClientVisibility([log.id], 'row'); }}
                                className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 transition-colors disabled:opacity-50"
                                title="Remove client visibility (make internal only)"
                              >
                                <EyeOff size={8}/> Hide
                              </button>
                            )}
                          </span>
                        )}
                        {Array.isArray(log.departments) && log.departments.length > 0 && (
                          <div className="flex flex-wrap gap-0.5 mt-0.5">
                            {log.departments.map(dept => (
                              <span key={dept} className="text-[8px] font-semibold text-purple-600 bg-purple-50 px-1 py-0.5 rounded">{dept}</span>
                            ))}
                          </div>
                        )}
                        {log.repeatFrequency && log.repeatFrequency !== 'Once' && log.repeatFrequency !== 'One-time' && (
                          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                            <span className={`text-[8px] font-semibold px-1.5 py-0.5 rounded-full flex items-center gap-0.5 ${repeatBadgeColor(log.repeatFrequency)}`}>
                              <RotateCcw size={7} /> {formatRepeatLabel(log)}
                            </span>
                            {formatWeekendRuleLabel(log) && (
                              <span className="text-[8px] font-medium text-slate-400">{formatWeekendRuleLabel(log)}</span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Category */}
                      <td className="px-1.5 py-2">
                        <span className="text-[10px] font-semibold text-slate-600">{log.category || 'General'}</span>
                      </td>

                      {/* Due Date */}
                      <td className="px-1.5 py-2 text-xs font-medium whitespace-nowrap">
                        {log.dueDate ? (
                          <span className={`px-1.5 py-0.5 rounded-md font-semibold text-[9px] ${
                            new Date(log.dueDate) < new Date() && log.status !== 'Done'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}>{log.dueDate}</span>
                        ) : (
                          <span className="text-slate-400 text-[9px]">—</span>
                        )}
                      </td>

                      {/* Assigned To */}
                      <td className="px-1.5 py-2 text-xs text-slate-600">
                        <div className="leading-4">
                          <p className="font-semibold text-slate-700 truncate">{log.assigneeName || 'Unassigned'}</p>
                        </div>
                      </td>

                      {/* Description */}
                      <td className="px-2 py-2">
                        <p className="text-xs text-slate-600 leading-4 break-words line-clamp-2">{log.comment || (log.clientDescription ? <span className="text-indigo-600"><span className="font-bold">Client brief:</span> {log.clientDescription}</span> : null)}</p>
                        {log.qcEnabled && log.qcAssigneeName && (
                          <p className="text-[10px] text-indigo-500 font-medium mt-0.5">QC: {log.qcAssigneeName}</p>
                        )}
                        {log.qcEnabled && log.qcStatus === 'rejected' && log.qcFeedback && (
                          <div className="mt-1.5 flex items-start gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2 py-1.5">
                            <ThumbsDown size={10} className="text-red-500 mt-0.5 flex-shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[10px] font-semibold text-red-700">Feedback{log.qcRating ? ` · ${log.qcRating}/10` : ''}:</p>
                              <p className="text-[10px] text-red-600 break-words">{log.qcFeedback}</p>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Edit / Delete / Archive */}
                      <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                        {(canFullyEditTask(log) || String(log.assigneeId) === String(currentUser?.id)) && (
                          <div className="flex items-center justify-center gap-1">
                            {!log.archived && canFullyEditTask(log) && (
                              <button
                                onClick={() => openEditModal(log)}
                                className="p-1.5 text-blue-400 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-all"
                                title="Edit task"
                              >
                                <Edit2 size={12}/>
                              </button>
                            )}
                            {(canModifyTaskMeta() || String(log.assigneeId) === String(currentUser?.id)) && (
                              <button
                                onClick={() => {
                                  const upd = (clientLogs[selectedClient.id] || []).map(l =>
                                    l.id === log.id ? { ...l, archived: !l.archived } : l
                                  );
                                  runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: upd }));
                                }}
                                className={`p-1.5 rounded-md transition-all ${
                                  log.archived
                                    ? 'text-amber-500 hover:text-amber-700 hover:bg-amber-50'
                                    : 'text-slate-300 hover:text-amber-500 hover:bg-amber-50'
                                }`}
                                title={log.archived ? 'Unarchive task' : 'Archive task'}
                              >
                                {log.archived ? <ArchiveRestore size={12}/> : <Archive size={12}/>}
                              </button>
                            )}
                            {!log.archived && canModifyTaskMeta() && (
                              <button
                                onClick={async () => {
                                  if (!window.confirm('Are you sure you want to delete this task?')) return;
                                  if (persistTaskDelete && log.taskKey) {
                                    // Awaited delete: task stays visible until Firebase confirms,
                                    // so it naturally reappears if the write is rejected.
                                    try {
                                      await persistTaskDelete(selectedClient.id, log.taskKey);
                                      if (log.taskGroupId) {
                                        const remaining = (clientLogs[selectedClient.id] || []).filter(l => l.id !== log.id);
                                        if (!remaining.some(t => t.taskGroupId === log.taskGroupId)) {
                                          setTaskGroups(prev => (prev || []).filter(g => g.id !== log.taskGroupId));
                                        }
                                      }
                                    } catch (err) {
                                      console.error('[PMT] Task delete failed:', err);
                                      toast({ title: 'Delete failed', description: 'Could not remove task — please try again.', variant: 'destructive' });
                                    }
                                  } else {
                                    // Fallback for legacy tasks without push key
                                    const upd = (clientLogs[selectedClient.id] || []).filter(l => l.id !== log.id);
                                    runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: upd }));
                                    if (log.taskGroupId && !upd.some(t => t.taskGroupId === log.taskGroupId)) {
                                      setTaskGroups(taskGroups.filter(g => g.id !== log.taskGroupId));
                                    }
                                  }
                                }}
                                className="p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-md transition-all"
                                title="Delete task"
                              >
                                <Trash2 size={12}/>
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Timer display */}
                      <td className="px-1.5 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[10px] font-semibold text-slate-700">
                            {log.timerState === 'running' && log.timerStartedAt
                              ? <LiveElapsed startedAt={log.timerStartedAt} elapsedMs={log.elapsedMs || 0} />
                              : formatDuration(log.elapsedMs || 0)}
                          </span>
                          {timerState === 'stopped' && log.timeTaken && (
                            <span className="text-[8px] font-medium text-emerald-600">Time: {log.timeTaken}</span>
                          )}
                          {formatEstimatedTime(log.estimatedMs) && (
                            <span className="text-[8px] font-medium text-amber-600 flex items-center gap-0.5">
                              <Hourglass size={7} /> {formatEstimatedTime(log.estimatedMs)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Actions: status + QC + timer controls */}
                      <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-col gap-1">
                          {/* Status */}
                          {canChangeTaskStatus(log) ? (
                            <select
                              className={`w-full text-[10px] border-none rounded-md px-1.5 py-1 font-semibold outline-none cursor-pointer ${
                                log.status === 'Done' ? 'bg-emerald-100 text-emerald-600' :
                                log.status === 'WIP' ? 'bg-blue-100 text-blue-600' : 'bg-orange-100 text-orange-600'
                              }`}
                              value={log.status}
                              onChange={e => {
                                const newStatus = e.target.value;
                                const updated = (clientLogs[selectedClient.id] || []).map(l => {
                                  if (l.id !== log.id) return l;
                                  let timerUpdate = {};
                                  if (newStatus === 'Done' && (l.timerState === 'running' || l.timerState === 'paused')) {
                                    const elapsedMs = l.timerState === 'running' && l.timerStartedAt
                                      ? (l.elapsedMs || 0) + (Date.now() - l.timerStartedAt)
                                      : (l.elapsedMs || 0);
                                    timerUpdate = { timerState: 'stopped', timerStartedAt: null, elapsedMs, timeTaken: formatDuration(elapsedMs) };
                                  }
                                  return {
                                    ...l,
                                    status: newStatus,
                                    qcStatus: newStatus !== 'Done' && l.qcStatus === 'sent' ? null : l.qcStatus,
                                    ...timerUpdate
                                  };
                                });
                                runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updated }));
                                if ((newStatus === 'WIP' || newStatus === 'Done') && newStatus !== log.status) {
                                  const assignee = log.assigneeId
                                    ? (users || []).find(u => String(u.id) === String(log.assigneeId))
                                    : null;
                                  if (assignee?.email && String(assignee.id) !== String(currentUser?.id)) {
                                    sendNotification('task-status-changed', {
                                      assigneeEmail: assignee.email,
                                      assigneeName: assignee.name,
                                      taskName: log.name || log.comment,
                                      clientName: selectedClient?.name,
                                      newStatus,
                                      changerName: currentUser?.name,
                                    });
                                  }
                                }
                              }}
                            >
                              <option value="Pending">Pending</option>
                              <option value="WIP">WIP</option>
                              <option value="Done">Done</option>
                            </select>
                          ) : (
                            <span className={`inline-block text-[10px] rounded-md px-1.5 py-1 font-semibold ${
                              log.status === 'Done' ? 'bg-emerald-100 text-emerald-600' :
                              log.status === 'WIP' ? 'bg-blue-100 text-blue-600' : 'bg-orange-100 text-orange-600'
                            }`}>{log.status}</span>
                          )}
                          {/* QC badges */}
                          {log.qcEnabled && log.status === 'Done' && (!log.qcStatus || log.qcStatus === 'rejected') && canChangeTaskStatus(log) && (
                            <button
                              onClick={() => {
                                const updated = (clientLogs[selectedClient.id] || []).map(l =>
                                  l.id === log.id ? { ...l, qcStatus: 'sent' } : l
                                );
                                runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updated }));
                                const qcReviewer = log.qcAssigneeId ? (users || []).find(u => String(u.id) === String(log.qcAssigneeId)) : null;
                                if (qcReviewer?.email) {
                                  sendNotification('qc-submitted', {
                                    reviewerEmail: qcReviewer.email,
                                    reviewerName: qcReviewer.name,
                                    submitterName: currentUser?.name,
                                    taskName: log.name || log.comment,
                                    clientName: selectedClient?.name,
                                  });
                                }
                              }}
                              className="flex items-center gap-0.5 text-[9px] font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200 rounded px-1 py-0.5 hover:bg-indigo-100 transition-all whitespace-nowrap"
                              title="Send for Quality Check"
                            >
                              <Send size={8} /> Send for QC
                            </button>
                          )}
                          {log.qcEnabled && log.qcStatus === 'sent' && !isManagement && (
                            <span className="flex items-center gap-0.5 text-[9px] font-semibold bg-amber-50 text-amber-600 border border-amber-200 rounded px-1 py-0.5 whitespace-nowrap">
                              <ShieldCheck size={8} /> Pending QC
                            </span>
                          )}
                          {log.qcEnabled && log.qcStatus === 'sent' && isManagement && (
                            <button
                              onClick={() => {
                                setQcReviewingTaskId(log.id);
                                setQcReviewDecision('approved');
                                setQcReviewRating('');
                                setQcReviewFeedback('');
                              }}
                              className="flex items-center gap-0.5 text-[9px] font-semibold bg-amber-50 text-amber-600 border border-amber-200 rounded px-1 py-0.5 hover:bg-amber-100 transition-all whitespace-nowrap"
                              title="Review QC submission"
                            >
                              <ShieldCheck size={8} /> Review QC
                            </button>
                          )}
                          {log.qcEnabled && log.qcStatus === 'approved' && (
                            <span className="flex items-center gap-0.5 text-[9px] font-semibold bg-emerald-50 text-emerald-600 border border-emerald-200 rounded px-1 py-0.5 whitespace-nowrap">
                              <ThumbsUp size={8} /> Approved{log.qcRating ? ` · ${log.qcRating}/10` : ''}
                            </span>
                          )}
                          {log.qcEnabled && log.qcStatus === 'rejected' && (
                            <button
                              onClick={() => {
                                const updated = (clientLogs[selectedClient.id] || []).map(l =>
                                  l.id === log.id ? { ...l, qcStatus: 'sent' } : l
                                );
                                runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updated }));
                              }}
                              className="flex items-center gap-0.5 text-[9px] font-semibold bg-red-50 text-red-600 border border-red-200 rounded px-1 py-0.5 hover:bg-red-100 transition-all whitespace-nowrap"
                              title="Resubmit for QC"
                            >
                              <RotateCcw size={8} /> Returned
                            </button>
                          )}
                          {/* Timer controls — hidden when Done */}
                          {log.status !== 'Done' && (
                            isAssignedToTask(log) ? (
                              <div className="flex items-center gap-1 mt-0.5">
                                {(timerState === 'idle' || timerState === 'stopped') && (
                                  <button onClick={() => startTaskTimer(log.id)} className="p-1 rounded border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all" title="Start timer">
                                    <Play size={11} />
                                  </button>
                                )}
                                {timerState === 'running' && (
                                  <>
                                    <button onClick={() => pauseTaskTimer(log.id)} className="p-1 rounded border border-amber-200 text-amber-700 bg-amber-50 hover:bg-amber-100 transition-all" title="Pause timer">
                                      <Pause size={11} />
                                    </button>
                                    <button onClick={() => stopTaskTimer(log.id)} className="p-1 rounded border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-all" title="Stop timer">
                                      <Square size={11} />
                                    </button>
                                  </>
                                )}
                                {timerState === 'paused' && (
                                  <>
                                    <button onClick={() => startTaskTimer(log.id)} className="p-1 rounded border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all" title="Resume timer">
                                      <Play size={11} />
                                    </button>
                                    <button onClick={() => stopTaskTimer(log.id)} className="p-1 rounded border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-all" title="Stop timer">
                                      <Square size={11} />
                                    </button>
                                  </>
                                )}
                              </div>
                            ) : (
                              hasRequestedAssignment(log) ? (
                                <span className="flex items-center gap-0.5 text-[9px] font-semibold bg-slate-50 text-slate-400 border border-slate-200 rounded px-1.5 py-0.5 mt-0.5 whitespace-nowrap">
                                  <UserPlus size={8} /> Requested
                                </span>
                              ) : (
                                <button
                                  onClick={() => handleRequestAssignment(log)}
                                  className="flex items-center gap-0.5 text-[9px] font-semibold bg-violet-50 text-violet-600 border border-violet-200 rounded px-1.5 py-0.5 mt-0.5 hover:bg-violet-100 transition-all whitespace-nowrap"
                                  title="Request to be assigned to this task"
                                >
                                  <UserPlus size={8} /> Ask to assign
                                </button>
                              )
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {showReportsModal && (
          <div className="fixed inset-0 z-[650] flex items-center justify-center bg-slate-900/20 backdrop-blur-sm p-4">
            <div className="bg-white w-full max-w-2xl border border-slate-200 rounded-2xl shadow-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h4 className="text-lg font-semibold text-slate-900">{selectedClient.name} Reports</h4>
                <button
                  onClick={() => setShowReportsModal(false)}
                  className="p-2 bg-slate-100 hover:bg-slate-200 rounded-lg transition-all"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Daily Reports</p>

                  {!isEditingReportLink && dailyReportUrl && (
                    <div className="flex items-center gap-2">
                      <a
                        href={dailyReportUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        View Report
                      </a>
                      <button
                        type="button"
                        onClick={() => setIsEditingReportLink(true)}
                        className="p-1.5 text-slate-500 hover:text-blue-600 transition-all"
                      >
                        <Edit2 size={14} />
                      </button>
                    </div>
                  )}

                  {!isEditingReportLink && !dailyReportUrl && (
                    <button
                      type="button"
                      onClick={() => setIsEditingReportLink(true)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      Add Link
                    </button>
                  )}
                </div>

                {isEditingReportLink && (
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      type="url"
                      value={reportUrlInput}
                      onChange={(e) => setReportUrlInput(e.target.value)}
                      placeholder="Paste report URL"
                      className="flex-1 bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                    />
                    <button
                      type="button"
                      onClick={handleSaveDailyReportLink}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-all"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingReportLink(false);
                        setReportUrlInput(dailyReportUrl);
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-3 border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Custom Reports</p>
                  {!showAddCustomReport && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddCustomReport(true);
                        setEditingCustomReportId(null);
                        setCustomReportName('');
                        setCustomReportUrl('');
                      }}
                      disabled={customReports.length >= 7}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Add Report
                    </button>
                  )}
                </div>

                {showAddCustomReport && (
                  <div className="grid grid-cols-1 md:grid-cols-[1fr,1.2fr,auto,auto] gap-2">
                    <input
                      type="text"
                      value={customReportName}
                      onChange={(e) => setCustomReportName(e.target.value)}
                      placeholder="Report name"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                    />
                    <input
                      type="url"
                      value={customReportUrl}
                      onChange={(e) => setCustomReportUrl(e.target.value)}
                      placeholder="Report URL"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomReport}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-all"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddCustomReport(false);
                        setCustomReportName('');
                        setCustomReportUrl('');
                        setEditingCustomReportId(null);
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  {customReports.length > 0 ? (
                    customReports.map(report => (
                      <div key={report.id} className="flex items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg">
                        <span className="text-sm font-semibold text-slate-700 truncate">{report.name}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={report.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                          >
                            View Report
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setShowAddCustomReport(true);
                              setEditingCustomReportId(report.id);
                              setCustomReportName(report.name);
                              setCustomReportUrl(report.url);
                            }}
                            className="p-1.5 text-slate-500 hover:text-blue-600 transition-all"
                          >
                            <Edit2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs font-medium text-slate-500">No custom reports added yet.</p>
                  )}
                </div>

                <p className="text-[11px] font-medium text-slate-500">You can add up to 7 reports.</p>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Add Task */}
        {showTaskForm && (
          <div className="fixed inset-0 z-[600] flex items-center justify-center bg-slate-900/10 backdrop-blur-md p-4">
            <div className="bg-white w-full max-w-5xl border border-slate-200 shadow-xl rounded-2xl animate-in zoom-in-95 flex flex-col" style={{maxHeight:'92vh'}}>
              {/* Sticky header */}
              <div className="flex-shrink-0 flex justify-between items-center px-8 pt-7 pb-5 border-b border-slate-100">
                <h4 className="text-lg font-semibold text-slate-900">New Task</h4>
                <button
                  onClick={() => {
                    setShowTaskForm(false);
                    setTaskFormError('');
                    setShowCategoryMenu(false);
                    setShowAssigneeMenu(false);
                    setTaskDueDate(null);
                  }}
                  className="p-2 bg-slate-100 hover:bg-slate-200 rounded-lg transition-all"
                >
                  <X size={18}/>
                </button>
              </div>
              <form onSubmit={addTaskEntry} className="flex-1 overflow-y-auto space-y-6 px-8 py-6">
                <div className="grid grid-cols-1 lg:grid-cols-[320px,1fr] gap-6">
                  <div className="space-y-3">
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 flex items-start gap-3">
                      <DatePicker
                        selected={selectedDate}
                        onChange={(date) => {
                          setSelectedDate(date);
                          if (taskDueDate && date && date > taskDueDate) setTaskDueDate(null);
                        }}
                        inline
                      />
                      <div className="flex flex-col gap-1.5 pt-1 min-w-[90px]">
                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400 px-1 mb-0.5">Quick</p>
                        {[
                          { label: 'Today', days: 0 },
                          { label: 'Tomorrow', days: 1 },
                          { label: 'Next Week', days: 7 },
                          { label: 'Next Month', days: 30 },
                        ].map(({ label, days }) => {
                          const target = new Date();
                          target.setDate(target.getDate() + days);
                          const isActive = selectedDate && selectedDate.toDateString() === target.toDateString();
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => {
                                setSelectedDate(target);
                                if (taskDueDate && target > taskDueDate) setTaskDueDate(null);
                              }}
                              className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-all text-left ${isActive ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600'}`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Repeat + Due Date — fills whitespace to the right of Quick buttons */}
                      <div className="flex-1 flex flex-col gap-3 pt-1 min-w-0">
                        <div className="space-y-1.5">
                          <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Repeat</p>
                          <div className="flex gap-1">
                            {['Once', 'Daily', 'Weekly', 'Monthly'].map(freq => (
                              <button key={freq} type="button"
                                onClick={() => { setNewTaskRepeat(freq); if (freq === 'Once') { setNewTaskRepeatEnd(null); setNewTaskRepeatDays([0,1,2,3,4]); } if (freq !== 'Monthly') { setNewTaskRepeatMonthlyMode('nth-weekday'); setNewTaskRepeatDayOfMonth(''); setNewTaskRepeatWeekendRule('none'); } }}
                                className={`flex-1 py-1.5 text-[11px] font-semibold rounded-lg border transition-all ${newTaskRepeat === freq ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600'}`}
                              >{freq}</button>
                            ))}
                          </div>
                          {newTaskRepeat === 'Weekly' && (
                            <div className="space-y-1">
                              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Repeat on Days</p>
                              <div className="flex gap-1 flex-wrap">
                                {WEEKDAY_SHORT.map((d, i) => (
                                  <button key={i} type="button"
                                    onClick={() => setNewTaskRepeatDays(prev => prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i])}
                                    className={`px-2 py-1 rounded text-[11px] font-semibold border transition-all ${newTaskRepeatDays.includes(i) ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'}`}
                                  >{d}</button>
                                ))}
                              </div>
                              {newTaskRepeatDays.length === 0 && <p className="text-[10px] text-red-500 font-medium">Select at least one day</p>}
                            </div>
                          )}
                          {newTaskRepeat === 'Monthly' && (
                            <div className="space-y-1">
                              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Repeat on</p>
                              {/* Mode toggle */}
                              <div className="flex rounded-lg border border-slate-200 overflow-hidden text-[10px] font-semibold">
                                {[['nth-weekday', 'Nth weekday'], ['specific-date', 'Specific date']].map(([mode, label]) => (
                                  <button key={mode} type="button"
                                    onClick={() => setNewTaskRepeatMonthlyMode(mode)}
                                    className={`flex-1 py-1.5 transition-all ${newTaskRepeatMonthlyMode === mode ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                                  >{label}</button>
                                ))}
                              </div>
                              {newTaskRepeatMonthlyMode === 'nth-weekday' ? (
                                <>
                                  <div className="flex gap-2">
                                    <select value={newTaskRepeatMonthlyWeek} onChange={e => setNewTaskRepeatMonthlyWeek(Number(e.target.value))}
                                      className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 bg-white">
                                      {WEEK_ORDINALS.map((w, i) => <option key={i} value={i + 1}>{w}</option>)}
                                    </select>
                                    <select value={newTaskRepeatMonthlyDay} onChange={e => setNewTaskRepeatMonthlyDay(Number(e.target.value))}
                                      className="flex-1 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 bg-white">
                                      {WEEKDAY_FULL.map((d, i) => <option key={i} value={i}>{d}</option>)}
                                    </select>
                                  </div>
                                  <p className="text-[10px] text-blue-600 font-medium">{WEEK_ORDINALS[newTaskRepeatMonthlyWeek - 1]} {WEEKDAY_FULL[newTaskRepeatMonthlyDay]} of each month</p>
                                </>
                              ) : (
                                <>
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="number" min="1" max="28"
                                      value={newTaskRepeatDayOfMonth}
                                      onChange={e => {
                                        const v = e.target.value;
                                        if (v === '' || (parseInt(v, 10) >= 1 && parseInt(v, 10) <= 28)) setNewTaskRepeatDayOfMonth(v);
                                      }}
                                      placeholder="e.g. 5"
                                      className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 bg-white"
                                    />
                                    <span className="text-[10px] text-slate-500 font-medium">of every month</span>
                                  </div>
                                  {newTaskRepeatDayOfMonth && (
                                    <div className="space-y-1">
                                      <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">If it falls on a weekend</p>
                                      <select value={newTaskRepeatWeekendRule} onChange={e => setNewTaskRepeatWeekendRule(e.target.value)}
                                        className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 bg-white">
                                        <option value="none">Keep date as-is</option>
                                        <option value="prev-friday">Move to previous Friday (same week)</option>
                                        <option value="next-monday">Move to next Monday (next week)</option>
                                      </select>
                                      <p className="text-[10px] text-blue-600 font-medium">
                                        {formatOrdinal(parseInt(newTaskRepeatDayOfMonth,10))} of each month
                                        {newTaskRepeatWeekendRule !== 'none' ? ` · ${newTaskRepeatWeekendRule === 'prev-friday' ? 'moves to Friday if weekend' : 'moves to Monday if weekend'}` : ''}
                                      </p>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                          {newTaskRepeat !== 'Once' && (
                            <div className="space-y-1">
                              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Repeat Until <span className="normal-case font-normal">(end date)</span></p>
                              <DatePicker
                                selected={newTaskRepeatEnd}
                                onChange={date => setNewTaskRepeatEnd(date)}
                                placeholderText="No end date"
                                dateFormat="do MMM yyyy"
                                minDate={taskDueDate || selectedDate || new Date()}
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                              />
                              {newTaskRepeatEnd && (() => {
                                const previewDates = generateRecurringDates(
                                  selectedDate || new Date(), newTaskRepeatEnd, newTaskRepeat,
                                  newTaskRepeatDays,
                                  newTaskRepeatMonthlyMode === 'nth-weekday' ? newTaskRepeatMonthlyWeek : null,
                                  newTaskRepeatMonthlyMode === 'nth-weekday' ? newTaskRepeatMonthlyDay : null,
                                  newTaskRepeatMonthlyMode === 'specific-date' ? newTaskRepeatDayOfMonth : null,
                                  newTaskRepeatMonthlyMode === 'specific-date' ? newTaskRepeatWeekendRule : null
                                );
                                return <p className="text-[10px] text-blue-600 font-medium">Will create {previewDates.length} task{previewDates.length !== 1 ? 's' : ''}</p>;
                              })()}
                              {newTaskRepeatEnd && (
                                <button type="button" onClick={() => setNewTaskRepeatEnd(null)} className="text-xs font-semibold text-red-600 hover:text-red-700">Clear End Date</button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Due Date</p>
                          <DueDateInput
                            startDate={selectedDate || new Date()}
                            value={taskDueDate}
                            onChange={setTaskDueDate}
                            minDate={selectedDate || new Date()}
                          />
                          {taskDueDate && (
                            <button type="button" onClick={() => setTaskDueDate(null)} className="text-xs font-semibold text-red-600 hover:text-red-700">Clear Due Date</button>
                          )}
                          {leaveConflict && taskDueDate && (() => {
                            const t = leaveConflict.type;
                            const isHard = t === 'full-leave' || t === 'holiday';
                            const isPending = t === 'pending-leave';
                            const bg = isHard ? 'bg-red-50 border-red-200 text-red-700' : isPending ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-amber-50 border-amber-200 text-amber-700';
                            const uName = (users || []).find(u => String(u.id) === String(newTaskAssigneeId))?.name || 'Assignee';
                            const label = t === 'holiday' ? `Public holiday: ${leaveConflict.holidayName || 'Holiday'}` : t === 'full-leave' ? `${uName} is on full-day leave` : t === 'half-leave' ? `${uName} is on half-day leave (${leaveConflict.session})` : `${uName} has a pending leave request`;
                            return (
                              <div className={`mt-1.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${bg}`}>
                                <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                                <span>{label}</span>
                              </div>
                            );
                          })()}
                        </div>

                        {taskDueDate && (
                          <div className="space-y-1.5">
                            <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                              Reminders <span className="normal-case font-normal text-slate-400">— "after" go to QC too</span>
                            </p>
                            <ReminderPills
                              selected={newTaskReminders}
                              onChange={setNewTaskReminders}
                              time={newTaskReminderTime}
                              onTimeChange={setNewTaskReminderTime}
                              timezone={newTaskReminderTimezone}
                              onTimezoneChange={setNewTaskReminderTimezone}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 space-y-5">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Name <span className="text-red-500">*</span></label>
                      <input
                        type="text"
                        placeholder="Short title for this task"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                        value={newTaskName}
                        onChange={e => setNewTaskName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Category <span className="text-red-500">*</span></label>
                      <div className="relative">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search and select category"
                          className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                          value={taskCategoryQuery}
                          onFocus={() => setShowCategoryMenu(true)}
                          onChange={(e) => {
                            setTaskCategoryQuery(e.target.value);
                            setNewTaskCategory('');
                            setShowCategoryMenu(true);
                            if (taskFormError) setTaskFormError('');
                          }}
                        />
                        {showCategoryMenu && (
                          <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-44 overflow-y-auto">
                            {filteredTaskCategories.length ? (
                              filteredTaskCategories.map(category => (
                                <button
                                  key={category}
                                  type="button"
                                  onClick={() => {
                                    setNewTaskCategory(category);
                                    setTaskCategoryQuery(category);
                                    setShowCategoryMenu(false);
                                    if (taskFormError) setTaskFormError('');
                                  }}
                                  className="w-full text-left px-3 py-2 text-sm font-medium text-black bg-white hover:bg-slate-50 transition-all"
                                >
                                  {category}
                                </button>
                              ))
                            ) : (
                              <p className="px-3 py-2 text-sm text-slate-500">No categories found</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign To <span className="text-red-500">*</span></label>
                      <div className="relative">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search assignee"
                          className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                          value={assigneeQuery}
                          onFocus={() => setShowAssigneeMenu(true)}
                          onChange={(e) => {
                            setAssigneeQuery(e.target.value);
                            setNewTaskAssigneeId('');
                            setShowAssigneeMenu(true);
                            if (taskFormError) setTaskFormError('');
                          }}
                        />
                        {showAssigneeMenu && (
                          <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-44 overflow-y-auto">
                            {filteredAssignees.length ? (
                              filteredAssignees.map(user => (
                                <button
                                  key={user.id}
                                  type="button"
                                  onClick={() => {
                                    setNewTaskAssigneeId(user.id);
                                    setAssigneeQuery(user.name);
                                    setShowAssigneeMenu(false);
                                    if (taskFormError) setTaskFormError('');
                                  }}
                                  className="w-full text-left px-3 py-2 bg-white hover:bg-slate-50 transition-all"
                                >
                                  <p className="text-sm font-semibold text-slate-700">{user.name}</p>
                                  <p className="text-xs text-slate-500">{user.email || 'No email'}</p>
                                </button>
                              ))
                            ) : (
                              <p className="px-3 py-2 text-sm text-slate-500">
                                {assignableUsers.length ? 'No matching assignee found' : 'No team members assigned to this client'}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Description <span className="text-red-500">*</span></label>
                      <textarea
                        placeholder="Describe the task details"
                        className="w-full h-40 p-4 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 resize-none bg-slate-100"
                        value={newTaskComment}
                        onChange={e => {
                          setNewTaskComment(e.target.value);
                          if (taskFormError) setTaskFormError('');
                        }}
                      />
                    </div>
                    <SharingFields
                      testIdPrefix="new-task"
                      visibility={newTaskVisibility}
                      clientDescription={newTaskClientDescription}
                      onVisibilityChange={setNewTaskVisibility}
                      onClientDescriptionChange={setNewTaskClientDescription}
                      disabled={!isRealClientId(selectedClient?.id)}
                      disabledReason="Personal and internal workspaces cannot be shared"
                    />
                    {/* Billable Toggle */}
                    <div className="flex items-center justify-between border border-slate-200 rounded-xl px-4 py-3 bg-slate-50/60">
                      <div>
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Billable</span>
                        <p className="text-[10px] text-slate-400 mt-0.5">{newTaskBillable ? 'This task is client-chargeable' : 'This task is internal / non-billable'}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={newTaskBillable}
                        aria-label="Toggle billable"
                        onClick={() => setNewTaskBillable(b => !b)}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${newTaskBillable ? 'bg-emerald-500' : 'bg-slate-300'}`}
                      >
                        <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${newTaskBillable ? 'translate-x-4' : 'translate-x-1'}`} />
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Estimated Time</label>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="number"
                            min="0"
                            max="999"
                            placeholder="0"
                            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            value={newTaskEstimatedHrs}
                            onChange={e => setNewTaskEstimatedHrs(e.target.value)}
                          />
                          <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">hrs</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="number"
                            min="0"
                            max="59"
                            placeholder="0"
                            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            value={newTaskEstimatedMins}
                            onChange={e => setNewTaskEstimatedMins(e.target.value)}
                          />
                          <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">mins</span>
                        </div>
                      </div>
                    </div>
                    {/* QC Section */}
                    <div className="space-y-3 border border-slate-200 rounded-xl p-4 bg-slate-50/60">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ShieldCheck size={15} className="text-indigo-600" />
                          <label className="text-xs font-semibold uppercase tracking-wide text-slate-600">Quality Check</label>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={qcEnabled}
                          aria-label="Enable Quality Check"
                          onClick={() => {
                            setQcEnabled(!qcEnabled);
                            if (qcEnabled) { setQcAssigneeId(''); setQcAssigneeName(''); }
                          }}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${qcEnabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
                        >
                          <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${qcEnabled ? 'translate-x-4' : 'translate-x-1'}`} />
                        </button>
                      </div>
                      {qcEnabled && (
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-slate-500">QC Reviewer</label>
                          <button
                            type="button"
                            onClick={() => { setPickerSearch(''); setActivePicker('qcReviewer'); }}
                            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-all ${qcAssigneeId ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-white border-slate-200 text-slate-500 hover:border-indigo-300 hover:bg-indigo-50/40'}`}
                          >
                            <Users size={13} className={qcAssigneeId ? 'text-indigo-600' : 'text-slate-400'} />
                            {qcAssigneeId ? qcAssigneeName : 'Select a reviewer (optional)'}
                            {qcAssigneeId && (
                              <span
                                role="button"
                                onClick={(e) => { e.stopPropagation(); setQcAssigneeId(''); setQcAssigneeName(''); }}
                                className="ml-auto text-indigo-400 hover:text-indigo-600 cursor-pointer flex items-center"
                              >
                                <X size={12} />
                              </span>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                    {/* Departments */}
                    {departments.length > 0 && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Departments</label>
                        <div className="flex flex-wrap gap-2">
                          {departments.map(dept => {
                            const isSelected = newTaskDepartments.includes(dept);
                            const isCreatorDept = dept === currentUser?.department;
                            return (
                              <button
                                key={dept}
                                type="button"
                                disabled={isCreatorDept}
                                onClick={() => {
                                  if (isCreatorDept) return;
                                  setNewTaskDepartments(prev =>
                                    prev.includes(dept) ? prev.filter(d => d !== dept) : [...prev, dept]
                                  );
                                }}
                                className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-all ${
                                  isSelected
                                    ? 'bg-purple-100 border-purple-300 text-purple-700'
                                    : 'bg-white border-slate-200 text-slate-500 hover:border-purple-300 hover:text-purple-600'
                                } ${isCreatorDept ? 'cursor-default ring-1 ring-purple-400' : 'cursor-pointer'}`}
                                title={isCreatorDept ? 'Your department (always included)' : undefined}
                              >
                                {dept}{isCreatorDept ? ' ✓' : ''}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-[10px] text-slate-400">Your department is pre-selected and cannot be removed.</p>
                      </div>
                    )}
                  </div>
                </div>
                {taskFormError && (
                  <p className="text-sm font-medium text-red-600">{taskFormError}</p>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="bg-blue-600 text-white px-5 py-2.5 rounded-lg text-sm font-semibold hover:bg-blue-700 transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
                    disabled={!availableTaskCategories.length || !assignableUsers.length}
                  >
                    Add to Log
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Edit Task Modal */}
        {editingTask && editDraft && (() => {
          const editFilteredCategories = availableTaskCategories.filter(c =>
            c.toLowerCase().includes(editDraftCategoryQuery.toLowerCase())
          );
          const editFilteredAssignees = assignableUsers.filter(u =>
            `${u.name} ${u.email || ''}`.toLowerCase().includes(editDraftAssigneeQuery.toLowerCase())
          );
          const managementUsersForQC = assignableUsers.filter(u => managementRoles.includes(u.role));
          return (
            <div className="fixed inset-0 z-[700] flex items-center justify-center bg-slate-900/20 backdrop-blur-md p-4">
              <div className="bg-white w-full max-w-5xl border border-slate-200 shadow-xl rounded-2xl animate-in zoom-in-95 flex flex-col" style={{maxHeight:'92vh'}}>
                {/* Header */}
                <div className="flex-shrink-0 flex justify-between items-center px-8 pt-7 pb-5 border-b border-slate-100">
                  <div>
                    <h4 className="text-lg font-semibold text-slate-900">Edit Task</h4>
                    {editingTask.name && <p className="text-xs text-slate-500 mt-0.5">{editingTask.name}</p>}
                  </div>
                  <button
                    onClick={() => { setEditingTask(null); setEditDraft(null); }}
                    className="p-2 bg-slate-100 hover:bg-slate-200 rounded-lg transition-all"
                  >
                    <X size={18}/>
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto space-y-6 px-8 py-6">
                  <div className="grid grid-cols-1 lg:grid-cols-[300px,1fr] gap-6">
                    {/* Left column: dates + status */}
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Date</label>
                        <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
                          <DatePicker
                            selected={editDraft.date}
                            onChange={date => setEditDraft(d => ({
                              ...d,
                              date: date || new Date(),
                              dueDate: d.dueDate && date && date > d.dueDate ? null : d.dueDate,
                            }))}
                            inline
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Due Date</label>
                        <DueDateInput
                          key={editingTask?.id}
                          startDate={editDraft.date || new Date()}
                          value={editDraft.dueDate}
                          onChange={date => setEditDraft(d => ({ ...d, dueDate: date }))}
                          minDate={editDraft.date || new Date()}
                        />
                        {editDraft.dueDate && (
                          <button type="button" onClick={() => setEditDraft(d => ({ ...d, dueDate: null, reminderOffsets: [] }))} className="text-xs font-semibold text-red-600 hover:text-red-700">
                            Clear Due Date
                          </button>
                        )}
                      </div>
                      {editDraft.dueDate && (
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Email Reminders
                            <span className="ml-1.5 text-slate-400 normal-case font-normal">— "after" reminders go to QC manager too</span>
                          </label>
                          <ReminderPills
                            selected={editDraft.reminderOffsets || []}
                            onChange={offsets => setEditDraft(d => ({ ...d, reminderOffsets: offsets }))}
                            time={editDraft.reminderTime || '09:00'}
                            onTimeChange={reminderTime => setEditDraft(d => ({ ...d, reminderTime }))}
                            timezone={editDraft.reminderTimezone || 'Asia/Kolkata'}
                            onTimezoneChange={reminderTimezone => setEditDraft(d => ({ ...d, reminderTimezone }))}
                          />
                        </div>
                      )}
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Status</label>
                        <select
                          value={editDraft.status}
                          onChange={e => setEditDraft(d => ({ ...d, status: e.target.value }))}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 bg-white"
                        >
                          <option value="Pending">Pending</option>
                          <option value="WIP">WIP</option>
                          <option value="Done">Done</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Repeat Frequency</label>
                        <div className="flex flex-wrap gap-2">
                          {['Once','Daily','Weekly','Monthly'].map(freq => (
                            <label key={freq} className="flex items-center gap-1.5 px-3 py-2 border rounded-lg cursor-pointer text-xs font-semibold transition-all"
                              style={editDraft.repeatFrequency === freq ? {borderColor:'#2563eb',backgroundColor:'#eff6ff',color:'#1d4ed8'} : {borderColor:'#e2e8f0',color:'#374151'}}
                            >
                              <input type="radio" name="editRepeat" value={freq} checked={editDraft.repeatFrequency === freq}
                                onChange={() => setEditDraft(d => ({ ...d, repeatFrequency: freq }))}
                                className="w-3.5 h-3.5 accent-blue-600"
                              />
                              {freq}
                            </label>
                          ))}
                        </div>
                        {editDraft.repeatFrequency !== 'Once' && (
                          <div className="mt-2 space-y-1.5">
                            <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Repeat Until <span className="text-slate-400 font-normal normal-case">(optional)</span>
                            </label>
                            <DatePicker
                              selected={editDraft.repeatEnd || null}
                              onChange={(date) => setEditDraft(d => ({ ...d, repeatEnd: date }))}
                              placeholderText="No end date"
                              dateFormat="do MMM yyyy"
                              minDate={editDraft.dueDate || new Date()}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            />
                            {editDraft.repeatEnd && (
                              <button type="button" onClick={() => setEditDraft(d => ({ ...d, repeatEnd: null }))} className="text-xs font-semibold text-red-600 hover:text-red-700 transition-all">
                                Clear End Date
                              </button>
                            )}
                          </div>
                        )}
                        {/* Repeat schedule */}
                        {editDraft.repeatFrequency && editDraft.repeatFrequency !== 'Once' && (() => {
                          const previewTask = {
                            repeatFrequency: editDraft.repeatFrequency,
                            repeatDayOfMonth: editDraft.repeatDayOfMonth,
                            repeatMonthlyWeek: editDraft.repeatMonthlyWeek,
                            repeatMonthlyDay: editDraft.repeatMonthlyDay,
                            repeatWeekendRule: editDraft.repeatWeekendRule,
                          };
                          const label = formatRepeatLabel(previewTask);
                          const weekendLabel = formatWeekendRuleLabel(previewTask);
                          return (
                            <div className="flex items-center gap-2 flex-wrap mt-2">
                              <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${repeatBadgeColor(editDraft.repeatFrequency)}`}>
                                <RotateCcw size={10} />
                                {label || editDraft.repeatFrequency}
                              </span>
                              {weekendLabel && (
                                <span className="text-xs font-medium text-slate-400">{weekendLabel}</span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                    {/* Right column: all text fields */}
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Name <span className="text-red-500">*</span></label>
                        <input
                          type="text"
                          placeholder="Short title for this task"
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                          value={editDraft.name}
                          onChange={e => setEditDraft(d => ({ ...d, name: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Description <span className="text-red-500">*</span></label>
                        <textarea
                          placeholder="Describe the task details"
                          className="w-full h-28 p-4 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20 resize-none bg-slate-50"
                          value={editDraft.comment}
                          onChange={e => { setEditDraft(d => ({ ...d, comment: e.target.value })); setEditDraftError(''); }}
                        />
                      </div>
                      <SharingFields
                        testIdPrefix="edit-task"
                        visibility={editDraft.visibility}
                        clientDescription={editDraft.clientDescription}
                        onVisibilityChange={v => setEditDraft(d => ({ ...d, visibility: v }))}
                        onClientDescriptionChange={v => setEditDraft(d => ({ ...d, clientDescription: v }))}
                        disabled={!isRealClientId(editDraftClientId || selectedClient.id)}
                        disabledReason="Personal and internal workspaces cannot be shared"
                      />
                      {/* Move to another client — only when no time has been logged */}
                      {!editingTask.elapsedMs && (() => {
                        const allClientOptions = [
                          ...clients.map(c => ({ id: c.id, label: c.name })),
                          ...(syntheticClients || []).map(c => ({ id: c.id, label: c.isEthinos ? 'Ethinos (Internal)' : c.isPersonal ? 'Personal (My Tasks)' : c.name })),
                        ];
                        const isDifferentClient = editDraftClientId && editDraftClientId !== selectedClient.id;
                        return (
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Client</label>
                            <select
                              value={editDraftClientId || selectedClient.id}
                              onChange={e => setEditDraftClientId(e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            >
                              {allClientOptions.map(c => (
                                <option key={c.id} value={c.id}>{c.label}</option>
                              ))}
                            </select>
                            {isDifferentClient && (
                              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                <AlertTriangle size={13} className="text-amber-500 flex-shrink-0 mt-0.5" />
                                <p className="text-[11px] font-medium text-amber-700 leading-snug">
                                  This task will be moved to <strong>{allClientOptions.find(c => c.id === editDraftClientId)?.label}</strong>. It will disappear from this client on save.
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Task Category <span className="text-red-500">*</span></label>
                        <div className="relative">
                          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            placeholder="Search and select category"
                            className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            value={editDraftCategoryQuery}
                            onFocus={() => setEditDraftShowCategoryMenu(true)}
                            onChange={e => { setEditDraftCategoryQuery(e.target.value); setEditDraft(d => ({ ...d, category: '' })); setEditDraftShowCategoryMenu(true); setEditDraftError(''); }}
                          />
                          {editDraftShowCategoryMenu && (
                            <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-40 overflow-y-auto">
                              {editFilteredCategories.length ? editFilteredCategories.map(c => (
                                <button key={c} type="button"
                                  onClick={() => { setEditDraft(d => ({ ...d, category: c })); setEditDraftCategoryQuery(c); setEditDraftShowCategoryMenu(false); setEditDraftError(''); }}
                                  className="w-full text-left px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                                >{c}</button>
                              )) : <p className="px-3 py-2 text-sm text-slate-500">No categories found</p>}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign To <span className="text-red-500">*</span></label>
                        <div className="relative">
                          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            placeholder="Search assignee"
                            className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                            value={editDraftAssigneeQuery}
                            onFocus={() => setEditDraftShowAssigneeMenu(true)}
                            onChange={e => { setEditDraftAssigneeQuery(e.target.value); setEditDraft(d => ({ ...d, assigneeId: '', assigneeName: '' })); setEditDraftShowAssigneeMenu(true); setEditDraftError(''); }}
                          />
                          {editDraftShowAssigneeMenu && (
                            <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-40 overflow-y-auto">
                              {editFilteredAssignees.length ? editFilteredAssignees.map(u => (
                                <button key={u.id} type="button"
                                  onClick={() => { setEditDraft(d => ({ ...d, assigneeId: u.id, assigneeName: u.name })); setEditDraftAssigneeQuery(u.name); setEditDraftShowAssigneeMenu(false); setEditDraftError(''); }}
                                  className="w-full text-left px-3 py-2 hover:bg-slate-50"
                                >
                                  <p className="text-sm font-semibold text-slate-700">{u.name}</p>
                                  <p className="text-xs text-slate-500">{u.email || ''}</p>
                                </button>
                              )) : <p className="px-3 py-2 text-sm text-slate-500">{assignableUsers.length ? 'No match' : 'No team members on this client'}</p>}
                            </div>
                          )}
                        </div>
                      </div>
                      {/* Billable Toggle (Edit) */}
                      <div className="flex items-center justify-between border border-slate-200 rounded-xl px-4 py-3 bg-slate-50/60">
                        <div>
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Billable</span>
                          <p className="text-[10px] text-slate-400 mt-0.5">{editDraft.billable !== false ? 'This task is client-chargeable' : 'This task is internal / non-billable'}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={editDraft.billable !== false}
                          aria-label="Toggle billable"
                          onClick={() => setEditDraft(d => ({ ...d, billable: !(d.billable ?? true) }))}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${editDraft.billable !== false ? 'bg-emerald-500' : 'bg-slate-300'}`}
                        >
                          <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${editDraft.billable !== false ? 'translate-x-4' : 'translate-x-1'}`} />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Estimated Time</label>
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1.5 flex-1">
                            <input
                              type="number"
                              min="0"
                              max="999"
                              placeholder="0"
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                              value={editDraft.estimatedHrs || ''}
                              onChange={e => setEditDraft(d => ({ ...d, estimatedHrs: e.target.value }))}
                            />
                            <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">hrs</span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-1">
                            <input
                              type="number"
                              min="0"
                              max="59"
                              placeholder="0"
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                              value={editDraft.estimatedMins || ''}
                              onChange={e => setEditDraft(d => ({ ...d, estimatedMins: e.target.value }))}
                            />
                            <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">mins</span>
                          </div>
                        </div>
                      </div>
                      {/* QC Section */}
                      <div className="space-y-3 border border-slate-200 rounded-xl p-4 bg-slate-50/60">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <ShieldCheck size={15} className="text-indigo-600" />
                            <label className="text-xs font-semibold uppercase tracking-wide text-slate-600">Quality Check</label>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={editDraft.qcEnabled}
                            onClick={() => setEditDraft(d => ({
                              ...d,
                              qcEnabled: !d.qcEnabled,
                              qcAssigneeId: d.qcEnabled ? '' : d.qcAssigneeId,
                              qcAssigneeName: d.qcEnabled ? '' : d.qcAssigneeName,
                            }))}
                            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${editDraft.qcEnabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
                          >
                            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${editDraft.qcEnabled ? 'translate-x-4' : 'translate-x-1'}`} />
                          </button>
                        </div>
                        {editDraft.qcEnabled && (
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-slate-500">QC Reviewer</label>
                            <div className="relative">
                              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                              <input
                                type="text"
                                placeholder="Search management reviewer..."
                                className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-xs font-medium text-slate-700 outline-none focus:ring-2 ring-indigo-500/20"
                                value={editDraft.qcAssigneeName || ''}
                                onChange={e => {
                                  const q = e.target.value.toLowerCase();
                                  const match = managementUsersForQC.find(u => u.name.toLowerCase() === q);
                                  setEditDraft(d => ({ ...d, qcAssigneeName: e.target.value, qcAssigneeId: match ? String(match.id) : '' }));
                                }}
                              />
                              {editDraft.qcAssigneeName && (
                                <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-36 overflow-y-auto">
                                  {managementUsersForQC.filter(u => u.name.toLowerCase().includes((editDraft.qcAssigneeName || '').toLowerCase())).map(u => (
                                    <button key={u.id} type="button"
                                      onClick={() => setEditDraft(d => ({ ...d, qcAssigneeId: String(u.id), qcAssigneeName: u.name }))}
                                      className="w-full text-left px-3 py-2 text-xs font-medium text-slate-700 hover:bg-indigo-50"
                                    >{u.name} <span className="text-slate-400">· {u.role}</span></button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  {editDraftError && <p className="text-sm font-medium text-red-600">{editDraftError}</p>}
                  {editingTask.repeatGroupId && (
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Update:</span>
                      {[
                        { id: 'one', label: 'This task only' },
                        { id: 'all', label: 'All tasks in this series' },
                      ].map(opt => (
                        <label
                          key={opt.id}
                          className={`flex items-center gap-1.5 px-3 py-2 border rounded-lg cursor-pointer text-xs font-semibold transition-all select-none ${
                            editScope === opt.id
                              ? opt.id === 'all'
                                ? 'border-amber-400 bg-amber-50 text-amber-800'
                                : 'border-blue-500 bg-blue-50 text-blue-700'
                              : 'border-slate-200 text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          <input
                            type="radio"
                            name="editScope"
                            value={opt.id}
                            checked={editScope === opt.id}
                            onChange={() => setEditScope(opt.id)}
                            className="w-3.5 h-3.5 accent-blue-600"
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => { setEditingTask(null); setEditDraft(null); }}
                      className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEditTask}
                      className="bg-blue-600 text-white px-5 py-2.5 rounded-lg text-sm font-semibold hover:bg-blue-700 transition-all shadow-md"
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* QC Review Modal (management only) */}
        {qcReviewingTaskId && (() => {
          const reviewingTask = (clientLogs[selectedClient.id] || []).find(l => l.id === qcReviewingTaskId);
          if (!reviewingTask) return null;
          const handleSubmitReview = async () => {
            if (savingRef.current) return;
            const ratingNum = parseInt(qcReviewRating, 10);
            const validRating = !isNaN(ratingNum) && ratingNum >= 1 && ratingNum <= 10 ? ratingNum : null;
            if (qcReviewDecision === 'rejected' && !qcReviewFeedback.trim()) return;
            const feedbackText = qcReviewFeedback.trim();
            const updated = (clientLogs[selectedClient.id] || []).map(l => {
              if (l.id !== qcReviewingTaskId) return l;
              const existing = Array.isArray(l.feedbackThread) ? l.feedbackThread : [];
              const entry = feedbackText ? {
                id: `fb-${Date.now()}`,
                authorId: currentUser?.id || null,
                authorName: currentUser?.name || 'Reviewer',
                text: feedbackText,
                type: qcReviewDecision,
                timestamp: new Date().toISOString(),
              } : null;
              return {
                ...l,
                status: qcReviewDecision === 'rejected' ? 'Pending' : l.status,
                qcStatus: qcReviewDecision,
                qcRating: validRating,
                qcFeedback: feedbackText || null,
                qcReviewedAt: new Date().toISOString(),
                qcReviewerName: currentUser?.name || null,
                feedbackThread: entry ? [...existing, entry] : existing,
              };
            });
            // P3: await Firebase confirmation before sending notifications or
            // closing the modal. On failure the rollback toast is shown and we
            // return early — no notifications, modal stays open.
            savingRef.current = true;
            setSaving(true);
            try {
              await setClientLogs({ ...clientLogs, [selectedClient.id]: updated });
            } catch {
              savingRef.current = false;
              setSaving(false);
              return; // Write failed and rolled back — keep modal open.
            }
            savingRef.current = false;
            setSaving(false);
            const taskAssignee = reviewingTask.assigneeId
              ? (users || []).find(u => String(u.id) === String(reviewingTask.assigneeId))
              : null;
            if (qcReviewDecision === 'rejected' && feedbackText) {
              if (taskAssignee?.email) {
                sendNotification('qc-returned', {
                  assigneeEmail: taskAssignee.email,
                  assigneeName: taskAssignee.name,
                  reviewerName: currentUser?.name,
                  taskName: reviewingTask.name || reviewingTask.comment,
                  clientName: selectedClient?.name,
                  feedbackText,
                });
              }
            }
            if (qcReviewDecision === 'approved') {
              if (taskAssignee?.email) {
                sendNotification('qc-approved', {
                  assigneeEmail: taskAssignee.email,
                  assigneeName: taskAssignee.name,
                  reviewerName: currentUser?.name,
                  taskName: reviewingTask.name || reviewingTask.comment,
                  clientName: selectedClient?.name,
                  rating: validRating,
                });
              }
            }
            setQcReviewingTaskId(null);
            setQcReviewRating('');
            setQcReviewFeedback('');
          };
          return (
            <div className="fixed inset-0 z-[700] flex items-center justify-center bg-slate-900/30 backdrop-blur-sm p-4">
              <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={17} className="text-indigo-600" />
                    <h3 className="text-base font-bold text-slate-800">QC Review</h3>
                  </div>
                  <button onClick={() => setQcReviewingTaskId(null)} className="p-1.5 hover:bg-slate-100 rounded-lg transition-all"><X size={16}/></button>
                </div>
                <div className="px-6 py-4 space-y-4">
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1">Task</p>
                    <p className="text-sm font-medium text-slate-700 line-clamp-3">{reviewingTask.comment}</p>
                    <p className="text-[10px] text-slate-500 mt-1">Assigned to: {reviewingTask.assigneeName}</p>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Decision</label>
                    <div className="flex gap-3">
                      <label className={`flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer transition-all flex-1 justify-center ${qcReviewDecision === 'approved' ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                        <input type="radio" name="qcDecision" value="approved" checked={qcReviewDecision === 'approved'} onChange={() => setQcReviewDecision('approved')} className="sr-only" />
                        <ThumbsUp size={14} /> <span className="text-xs font-semibold">Approve</span>
                      </label>
                      <label className={`flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer transition-all flex-1 justify-center ${qcReviewDecision === 'rejected' ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                        <input type="radio" name="qcDecision" value="rejected" checked={qcReviewDecision === 'rejected'} onChange={() => setQcReviewDecision('rejected')} className="sr-only" />
                        <ThumbsDown size={14} /> <span className="text-xs font-semibold">Return</span>
                      </label>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Rating (1–10) <span className="text-slate-400 font-normal normal-case">optional</span></label>
                    <div className="flex gap-1.5 flex-wrap">
                      {[1,2,3,4,5,6,7,8,9,10].map(n => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setQcReviewRating(String(n) === qcReviewRating ? '' : String(n))}
                          className={`w-8 h-8 rounded-lg text-xs font-bold border transition-all ${String(n) === qcReviewRating ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50'}`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Feedback {qcReviewDecision === 'rejected' && <span className="text-red-500">*</span>}
                    </label>
                    <textarea
                      className="w-full h-24 p-3 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-indigo-500/20 resize-none bg-slate-50"
                      placeholder={qcReviewDecision === 'rejected' ? 'Describe what needs to be fixed...' : 'Optional comments...'}
                      value={qcReviewFeedback}
                      onChange={e => setQcReviewFeedback(e.target.value)}
                    />
                    {qcReviewDecision === 'rejected' && !qcReviewFeedback.trim() && (
                      <p className="text-[10px] text-red-500 font-medium">Feedback is required when returning a task.</p>
                    )}
                  </div>
                </div>
                <div className="px-6 py-4 border-t border-slate-100 flex gap-3 justify-end">
                  <button
                    type="button"
                    onClick={() => setQcReviewingTaskId(null)}
                    className="px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmitReview}
                    disabled={saving || (qcReviewDecision === 'rejected' && !qcReviewFeedback.trim())}
                    className={`px-4 py-2 rounded-lg text-sm font-semibold text-white transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed ${qcReviewDecision === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}
                  >
                    {saving ? 'Saving…' : qcReviewDecision === 'approved' ? 'Approve Task' : 'Return to Employee'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Checklist Group Detail Panel */}
        {detailGroup && (
          <ChecklistGroupDetailPanel
            group={detailGroup}
            childTasks={childrenByGroupId.get(detailGroup?.id) ?? []}
            currentUser={currentUser}
            users={users}
            taskCategories={taskCategories}
            onClose={() => setDetailGroup(null)}
            onUpdateChildTask={handleUpdateGroupChildTask}
            onUpdateGroup={(updatedGroup) => {
              handleUpdateGroup(updatedGroup);
              setDetailGroup(updatedGroup);
            }}
            onOpenTask={(task) => {
              setDetailGroup(null);
              setDetailTask(task);
            }}
            onCreateTaskFromItem={handleCreateTaskFromGroupItem}
            onDeleteGroup={handleDeleteGroup}
          />
        )}

        {/* Task Detail Panel */}
        {detailTask && (
          <TaskDetailPanel
            task={detailTask}
            currentUser={currentUser}
            users={users}
            canEdit={canFullyEditTask(detailTask) && canModifyTaskMeta()}
            clientName={selectedClient?.name || ''}
            setNotifications={setNotifications}
            onShare={isRealClientId(selectedClient?.id) && canFullyEditTask(detailTask) && !detailTask.taskGroupId && detailTask.taskType !== 'checklist' && !detailTask.archived
              ? () => openShareDialog([detailTask.id], 'detail') : undefined}
            onUnshare={isRealClientId(selectedClient?.id) && canFullyEditTask(detailTask) && normalizeVisibility(detailTask.visibility) === 'client'
              ? () => handleRemoveClientVisibility([detailTask.id], 'detail') : undefined}
            collaboration={isCollaborationEligible(detailTask, selectedClient?.id) && (clientLogs[selectedClient.id] || []).some(t => String(t.id) === String(detailTask.id)) ? (
              <TaskCollaboration
                key={`${selectedClient.id}:${detailTask.id}`}
                api={collabApi}
                clientId={selectedClient.id}
                taskId={detailTask.id}
                viewer="staff"
              />
            ) : null}
            onClose={() => setDetailTask(null)}
            onUpdate={(updatedTask) => {
              const updatedLogs = (clientLogs[selectedClient.id] || []).map(l =>
                l.id === updatedTask.id ? { ...l, ...updatedTask } : l
              );
              runTaskMutation(() => setClientLogs({ ...clientLogs, [selectedClient.id]: updatedLogs }));
              setDetailTask(updatedTask);
            }}
          />
        )}

        {shareDialog && (
          <ShareWithClientDialog
            key={shareDialog.ids.join(',')}
            clientName={selectedClient?.name}
            plan={shareDialog.plan}
            saving={saving}
            error={shareError}
            onConfirm={handleConfirmShare}
            onUnshare={(ids, all) => handleRemoveClientVisibility(ids, all ? 'dialog-all' : 'dialog')}
            onCancel={() => { setShareDialog(null); setShareError(''); }}
          />
        )}

        {/* ─── TEMPLATE PICKER MODAL ─── */}
        {showTemplateModal && (() => {
          const projectStaffForTpl = getProjectStaff(selectedClient.name);
          const assignableForTpl = [...projectStaffForTpl.admins, ...projectStaffForTpl.employees];
          const filteredTpls = templateSearch.trim()
            ? taskTemplates.filter(t => t.name.toLowerCase().includes(templateSearch.toLowerCase()))
            : taskTemplates;
          const selectedTpl = taskTemplates.find(t => t.id === selectedTemplateId) || null;
          const repeatBadge = (freq) => {
            if (freq === 'Daily') return 'bg-rose-100 text-rose-700';
            if (freq === 'Weekly') return 'bg-amber-100 text-amber-700';
            if (freq === 'Monthly') return 'bg-blue-100 text-blue-700';
            return 'bg-slate-100 text-slate-600';
          };

          // Per-task config helpers
          const updateTaskConfig = (idx, field, value) => {
            setPerTaskConfig(prev => {
              const next = [...prev];
              next[idx] = { ...next[idx], [field]: value };
              return next;
            });
            setTemplateApplyError('');
          };

          // "Set all" filtered lists
          const filteredSetAllAssignees = setAllAssigneeQuery.trim()
            ? assignableForTpl.filter(u => u.name.toLowerCase().includes(setAllAssigneeQuery.toLowerCase()))
            : assignableForTpl;
          const filteredSetAllQc = setAllQcAssigneeQuery.trim()
            ? assignableForTpl.filter(u => u.name.toLowerCase().includes(setAllQcAssigneeQuery.toLowerCase()))
            : assignableForTpl;
          return (
            <div className="fixed inset-0 z-[700] flex items-center justify-center bg-slate-900/30 backdrop-blur-sm p-4">
              <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl border border-slate-200 flex flex-col" style={{maxHeight:'88vh'}}>
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
                  <div>
                    <h3 className="text-base font-bold text-slate-800">
                      {templateStep === 1 ? 'Choose a Template' : `Apply "${selectedTpl?.name}"`}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {templateStep === 1
                        ? 'Select a template to preview its tasks, then continue.'
                        : 'Configure dates and assignees for each task individually.'}
                    </p>
                  </div>
                  <button onClick={closeTemplateModal} className="p-1.5 hover:bg-slate-100 rounded-lg transition-all"><X size={16}/></button>
                </div>

                {/* Step 1: Template list + preview */}
                {templateStep === 1 && (
                  <div className="flex flex-1 min-h-0 overflow-hidden">
                    {/* Left: template list */}
                    <div className="w-1/2 border-r border-slate-100 flex flex-col">
                      <div className="p-3 border-b border-slate-100">
                        <div className="relative">
                          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
                          <input
                            value={templateSearch}
                            onChange={e => setTemplateSearch(e.target.value)}
                            placeholder="Search templates..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-sm outline-none focus:ring-2 ring-blue-500/20"
                          />
                        </div>
                      </div>
                      <div className="flex-1 overflow-y-auto p-2 space-y-1">
                        {filteredTpls.length === 0 && (
                          <p className="text-center text-sm text-slate-400 py-6">No templates found</p>
                        )}
                        {filteredTpls.map(tpl => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => setSelectedTemplateId(tpl.id)}
                            className={`w-full text-left p-3 rounded-xl border transition-all ${
                              selectedTemplateId === tpl.id
                                ? 'bg-blue-50 border-blue-200'
                                : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className={`text-sm font-semibold ${selectedTemplateId === tpl.id ? 'text-blue-700' : 'text-slate-800'}`}>{tpl.name}</p>
                              {tpl.isPrebuilt && (
                                <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">Prebuilt</span>
                              )}
                            </div>
                            {tpl.description && (
                              <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{tpl.description}</p>
                            )}
                            <p className="text-[10px] text-slate-400 mt-1">{(tpl.tasks || []).length} tasks</p>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Right: preview */}
                    <div className="w-1/2 flex flex-col">
                      {!selectedTpl ? (
                        <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
                          Select a template to preview
                        </div>
                      ) : (
                        <div className="flex-1 overflow-y-auto p-4 space-y-2">
                          <p className="text-xs font-bold text-slate-700 mb-2">Tasks in this template</p>
                          {(selectedTpl.tasks || []).map((task, idx) => (
                            <div key={idx} className="flex items-start gap-2 p-2.5 bg-white rounded-lg border border-slate-200">
                              <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-500 text-[9px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">{idx + 1}</span>
                              <div className="flex-1 min-w-0">
                                {task.name && <p className="text-xs font-semibold text-slate-800 leading-snug">{task.name}</p>}
                                <p className="text-xs text-slate-700 leading-snug mt-0.5">{task.comment}</p>
                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                  {task.category && (
                                    <span className="text-[9px] font-medium text-slate-500 bg-slate-50 border border-slate-200 px-1.5 py-0.5 rounded-full">{task.category}</span>
                                  )}
                                  <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${repeatBadgeColor(task.repeatFrequency)}`}>
                                    {formatRepeatLabel(task) || task.repeatFrequency}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Step 2: Per-task configuration */}
                {templateStep === 2 && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">

                    {/* "Set all" defaults row */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                      <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Set All (apply defaults to every task)</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-slate-500">Start Date</label>
                          <DatePicker
                            selected={setAllStartDate}
                            onChange={date => {
                              setSetAllStartDate(date);
                              if (setAllDueDate && date && date > setAllDueDate) setSetAllDueDate(null);
                              setPerTaskConfig(prev => prev.map(cfg => ({
                                ...cfg,
                                startDate: date,
                                dueDate: cfg.dueDate && date && date > cfg.dueDate ? null : cfg.dueDate,
                              })));
                            }}
                            dateFormat="do MMM yyyy"
                            className="w-full border border-slate-200 bg-white rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-slate-500">Due Date</label>
                          <DatePicker
                            selected={setAllDueDate}
                            onChange={date => {
                              setSetAllDueDate(date);
                              setPerTaskConfig(prev => prev.map(cfg => ({ ...cfg, dueDate: date })));
                            }}
                            dateFormat="do MMM yyyy"
                            isClearable
                            placeholderText="Optional"
                            minDate={setAllStartDate || new Date()}
                            className="w-full border border-slate-200 bg-white rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-slate-500">Assignee</label>
                          <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400"/>
                            <input
                              value={setAllAssigneeQuery}
                              onChange={e => { setSetAllAssigneeQuery(e.target.value); setSetAllAssigneeId(''); }}
                              placeholder="Search..."
                              className="w-full bg-white border border-slate-200 rounded-lg pl-6 pr-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                            />
                          </div>
                          {setAllAssigneeQuery.trim() && (
                            <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg bg-white shadow-sm">
                              {filteredSetAllAssignees.map(u => (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => {
                                    setSetAllAssigneeId(u.id);
                                    setSetAllAssigneeQuery(u.name);
                                    setPerTaskConfig(prev => prev.map(cfg => ({ ...cfg, assigneeId: u.id })));
                                  }}
                                  className={`w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs hover:bg-slate-50 ${String(setAllAssigneeId) === String(u.id) ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-slate-700'}`}
                                >
                                  <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(u.name||'?')[0].toUpperCase()}</span>
                                  {u.name}
                                </button>
                              ))}
                              {filteredSetAllAssignees.length === 0 && <p className="text-xs text-slate-400 text-center py-2">No results</p>}
                            </div>
                          )}
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-slate-500">QC Assignee <span className="text-slate-400">(optional)</span></label>
                          <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400"/>
                            <input
                              value={setAllQcAssigneeQuery}
                              onChange={e => { setSetAllQcAssigneeQuery(e.target.value); setSetAllQcAssigneeId(''); }}
                              placeholder="Search..."
                              className="w-full bg-white border border-slate-200 rounded-lg pl-6 pr-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                            />
                          </div>
                          {setAllQcAssigneeQuery.trim() && (
                            <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg bg-white shadow-sm">
                              {filteredSetAllQc.map(u => (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => {
                                    setSetAllQcAssigneeId(u.id);
                                    setSetAllQcAssigneeQuery(u.name);
                                    setPerTaskConfig(prev => prev.map(cfg => ({ ...cfg, qcAssigneeId: u.id })));
                                  }}
                                  className={`w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs hover:bg-slate-50 ${String(setAllQcAssigneeId) === String(u.id) ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-slate-700'}`}
                                >
                                  <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(u.name||'?')[0].toUpperCase()}</span>
                                  {u.name}
                                </button>
                              ))}
                              {filteredSetAllQc.length === 0 && <p className="text-xs text-slate-400 text-center py-2">No results</p>}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Per-task rows */}
                    <div className="space-y-3">
                      {(selectedTpl?.tasks || []).map((taskItem, idx) => {
                        const cfg = perTaskConfig[idx] || {};
                        const assignee = assignableForTpl.find(u => String(u.id) === String(cfg.assigneeId));
                        const qcAssignee = cfg.qcAssigneeId ? assignableForTpl.find(u => String(u.id) === String(cfg.qcAssigneeId)) : null;
                        const rowAssigneeQuery = cfg._assigneeQuery || (assignee ? assignee.name : '');
                        const rowQcQuery = cfg._qcQuery || (qcAssignee ? qcAssignee.name : '');
                        const filteredRowAssignees = (cfg._assigneeQuery || '') !== '' && !assignee
                          ? assignableForTpl.filter(u => u.name.toLowerCase().includes((cfg._assigneeQuery||'').toLowerCase()))
                          : [];
                        const filteredRowQc = (cfg._qcQuery || '') !== '' && !qcAssignee
                          ? assignableForTpl.filter(u => u.name.toLowerCase().includes((cfg._qcQuery||'').toLowerCase()))
                          : [];
                        const missingAssignee = !cfg.assigneeId;

                        return (
                          <div key={idx} className={`border rounded-xl p-3 space-y-2 ${missingAssignee ? 'border-red-200 bg-red-50/30' : 'border-slate-200 bg-white'}`}>
                            {/* Task header */}
                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-500 text-[9px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">{idx + 1}</span>
                              <div className="flex-1 min-w-0">
                                {taskItem.name && <p className="text-xs font-semibold text-slate-800 leading-snug">{taskItem.name}</p>}
                                <p className="text-xs font-medium text-slate-500 leading-snug mt-0.5">{taskItem.comment}</p>
                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                  {taskItem.category && (
                                    <span className="text-[9px] font-medium text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded-full">{taskItem.category}</span>
                                  )}
                                  <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${repeatBadgeColor(taskItem.repeatFrequency)}`}>
                                    {formatRepeatLabel(taskItem) || taskItem.repeatFrequency}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Row controls */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-slate-500">Start Date</label>
                                <DatePicker
                                  selected={cfg.startDate || null}
                                  onChange={date => {
                                    updateTaskConfig(idx, 'startDate', date);
                                    if (cfg.dueDate && date && date > cfg.dueDate) updateTaskConfig(idx, 'dueDate', null);
                                  }}
                                  dateFormat="do MMM yyyy"
                                  placeholderText="Pick date"
                                  className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-slate-500">Due Date</label>
                                <DatePicker
                                  selected={cfg.dueDate || null}
                                  onChange={date => updateTaskConfig(idx, 'dueDate', date)}
                                  dateFormat="do MMM yyyy"
                                  isClearable
                                  placeholderText="Optional"
                                  minDate={cfg.startDate || new Date()}
                                  className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              {/* Assignee picker per task */}
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-slate-500">Assignee <span className="text-red-500">*</span></label>
                                <div className="relative">
                                  <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400"/>
                                  <input
                                    value={rowAssigneeQuery}
                                    onChange={e => {
                                      updateTaskConfig(idx, '_assigneeQuery', e.target.value);
                                      updateTaskConfig(idx, 'assigneeId', '');
                                    }}
                                    placeholder="Search..."
                                    className={`w-full border rounded-lg pl-6 pr-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20 ${missingAssignee ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'}`}
                                  />
                                </div>
                                {(cfg._assigneeQuery || '') !== '' && !cfg.assigneeId && (
                                  <div className="max-h-24 overflow-y-auto border border-slate-200 rounded-lg bg-white shadow-sm">
                                    {filteredRowAssignees.map(u => (
                                      <button
                                        key={u.id}
                                        type="button"
                                        onClick={() => {
                                          updateTaskConfig(idx, 'assigneeId', u.id);
                                          updateTaskConfig(idx, '_assigneeQuery', u.name);
                                        }}
                                        className="w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs hover:bg-slate-50 text-slate-700"
                                      >
                                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(u.name||'?')[0].toUpperCase()}</span>
                                        {u.name}
                                      </button>
                                    ))}
                                    {filteredRowAssignees.length === 0 && <p className="text-xs text-slate-400 text-center py-2">No results</p>}
                                  </div>
                                )}
                                {assignee && (
                                  <div className="flex items-center gap-1.5 mt-1">
                                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(assignee.name||'?')[0].toUpperCase()}</span>
                                    <span className="text-[10px] font-semibold text-blue-700">{assignee.name}</span>
                                    <button type="button" onClick={() => { updateTaskConfig(idx, 'assigneeId', ''); updateTaskConfig(idx, '_assigneeQuery', ''); }} className="ml-auto text-slate-400 hover:text-red-500"><X size={10}/></button>
                                  </div>
                                )}
                              </div>

                              {/* QC picker per task */}
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-slate-500">QC Assignee <span className="text-slate-400">(optional)</span></label>
                                <div className="relative">
                                  <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400"/>
                                  <input
                                    value={rowQcQuery}
                                    onChange={e => {
                                      updateTaskConfig(idx, '_qcQuery', e.target.value);
                                      updateTaskConfig(idx, 'qcAssigneeId', '');
                                    }}
                                    placeholder="Search..."
                                    className="w-full border border-slate-200 bg-white rounded-lg pl-6 pr-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                                  />
                                </div>
                                {(cfg._qcQuery || '') !== '' && !cfg.qcAssigneeId && (
                                  <div className="max-h-24 overflow-y-auto border border-slate-200 rounded-lg bg-white shadow-sm">
                                    {filteredRowQc.map(u => (
                                      <button
                                        key={u.id}
                                        type="button"
                                        onClick={() => {
                                          updateTaskConfig(idx, 'qcAssigneeId', u.id);
                                          updateTaskConfig(idx, '_qcQuery', u.name);
                                        }}
                                        className="w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs hover:bg-slate-50 text-slate-700"
                                      >
                                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(u.name||'?')[0].toUpperCase()}</span>
                                        {u.name}
                                      </button>
                                    ))}
                                    {filteredRowQc.length === 0 && <p className="text-xs text-slate-400 text-center py-2">No results</p>}
                                  </div>
                                )}
                                {qcAssignee && (
                                  <div className="flex items-center gap-1.5 mt-1">
                                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[9px] font-bold flex items-center justify-center flex-shrink-0">{(qcAssignee.name||'?')[0].toUpperCase()}</span>
                                    <span className="text-[10px] font-semibold text-indigo-700">{qcAssignee.name}</span>
                                    <button type="button" onClick={() => { updateTaskConfig(idx, 'qcAssigneeId', ''); updateTaskConfig(idx, '_qcQuery', ''); }} className="ml-auto text-slate-400 hover:text-red-500"><X size={10}/></button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Recurrence controls for repeating tasks */}
                            {taskItem.repeatFrequency === 'Weekly' && (
                              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Repeat on Days</label>
                                <div className="flex gap-1.5 flex-wrap">
                                  {WEEKDAY_SHORT.map((d, i) => (
                                    <button
                                      key={i} type="button"
                                      onClick={() => updateTaskConfig(idx, 'repeatDays',
                                        (cfg.repeatDays || []).includes(i)
                                          ? (cfg.repeatDays || []).filter(x => x !== i)
                                          : [...(cfg.repeatDays || []), i]
                                      )}
                                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-all ${(cfg.repeatDays || []).includes(i) ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'}`}
                                    >{d}</button>
                                  ))}
                                </div>
                              </div>
                            )}
                            {taskItem.repeatFrequency === 'Monthly' && (
                              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Repeat on</label>
                                {/* Mode toggle */}
                                <div className="flex rounded-lg border border-slate-200 overflow-hidden text-[10px] font-semibold">
                                  {[['nth-weekday', 'Nth weekday'], ['specific-date', 'Specific date']].map(([mode, label]) => (
                                    <button key={mode} type="button"
                                      onClick={() => updateTaskConfig(idx, 'repeatMonthlyMode', mode)}
                                      className={`flex-1 py-1.5 transition-all ${(cfg.repeatMonthlyMode || 'nth-weekday') === mode ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                                    >{label}</button>
                                  ))}
                                </div>
                                {(cfg.repeatMonthlyMode || 'nth-weekday') === 'nth-weekday' ? (
                                  <>
                                    <div className="flex gap-2">
                                      <select
                                        value={cfg.repeatMonthlyWeek || 1}
                                        onChange={e => updateTaskConfig(idx, 'repeatMonthlyWeek', Number(e.target.value))}
                                        className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 outline-none bg-white"
                                      >
                                        {WEEK_ORDINALS.map((w, i) => <option key={i} value={i + 1}>{w}</option>)}
                                      </select>
                                      <select
                                        value={cfg.repeatMonthlyDay !== undefined ? cfg.repeatMonthlyDay : 0}
                                        onChange={e => updateTaskConfig(idx, 'repeatMonthlyDay', Number(e.target.value))}
                                        className="flex-1 border border-slate-200 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 outline-none bg-white"
                                      >
                                        {WEEKDAY_FULL.map((d, i) => <option key={i} value={i}>{d}</option>)}
                                      </select>
                                    </div>
                                    <p className="text-[10px] text-blue-600 font-medium">
                                      {WEEK_ORDINALS[(cfg.repeatMonthlyWeek || 1) - 1]} {WEEKDAY_FULL[cfg.repeatMonthlyDay !== undefined ? cfg.repeatMonthlyDay : 0]} of each month
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="number" min="1" max="28"
                                        value={cfg.repeatDayOfMonth || ''}
                                        onChange={e => {
                                          const v = e.target.value;
                                          if (v === '' || (parseInt(v, 10) >= 1 && parseInt(v, 10) <= 28)) updateTaskConfig(idx, 'repeatDayOfMonth', v);
                                        }}
                                        placeholder="e.g. 5"
                                        className="w-20 border border-slate-200 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 outline-none bg-white"
                                      />
                                      <span className="text-[10px] text-slate-500 font-medium">of every month</span>
                                    </div>
                                    {cfg.repeatDayOfMonth && (
                                      <div className="space-y-1">
                                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">If it falls on a weekend</p>
                                        <select
                                          value={cfg.repeatWeekendRule || 'none'}
                                          onChange={e => updateTaskConfig(idx, 'repeatWeekendRule', e.target.value)}
                                          className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 outline-none bg-white"
                                        >
                                          <option value="none">Keep date as-is</option>
                                          <option value="prev-friday">Move to previous Friday</option>
                                          <option value="next-monday">Move to next Monday</option>
                                        </select>
                                        <p className="text-[10px] text-blue-600 font-medium">
                                          {formatOrdinal(parseInt(String(cfg.repeatDayOfMonth), 10))} of each month
                                          {(cfg.repeatWeekendRule || 'none') !== 'none' ? ` · ${cfg.repeatWeekendRule === 'prev-friday' ? 'moves to Friday if weekend' : 'moves to Monday if weekend'}` : ''}
                                        </p>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                            {taskItem.repeatFrequency !== 'Once' && (
                              <div className="space-y-1 pt-1 border-t border-slate-100">
                                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  Repeat Until <span className="text-slate-400 font-normal normal-case">(contract end date)</span>
                                </label>
                                <DatePicker
                                  selected={cfg.repeatEnd || null}
                                  onChange={date => updateTaskConfig(idx, 'repeatEnd', date)}
                                  dateFormat="do MMM yyyy"
                                  isClearable
                                  placeholderText="No end date"
                                  minDate={cfg.startDate || new Date()}
                                  className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-blue-500/20"
                                />
                                {cfg.repeatEnd && cfg.startDate && (() => {
                                  const _tplMode = cfg.repeatMonthlyMode || 'nth-weekday';
                                  const cnt = generateRecurringDates(
                                    cfg.startDate, cfg.repeatEnd, taskItem.repeatFrequency,
                                    cfg.repeatDays,
                                    _tplMode === 'nth-weekday' ? (cfg.repeatMonthlyWeek || 1) : null,
                                    _tplMode === 'nth-weekday' ? (cfg.repeatMonthlyDay !== undefined ? cfg.repeatMonthlyDay : 0) : null,
                                    _tplMode === 'specific-date' ? cfg.repeatDayOfMonth : null,
                                    _tplMode === 'specific-date' ? (cfg.repeatWeekendRule || 'none') : null
                                  ).length;
                                  return <p className="text-[10px] text-blue-600 font-medium">Will create {cnt} task{cnt !== 1 ? 's' : ''}</p>;
                                })()}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {templateApplyError && (
                      <p className="text-xs font-semibold text-red-500">{templateApplyError}</p>
                    )}
                  </div>
                )}

                {/* Footer */}
                <div className="flex items-center justify-between gap-2 px-6 py-4 border-t border-slate-100">
                  <button
                    onClick={templateStep === 1 ? closeTemplateModal : () => setTemplateStep(1)}
                    className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-all"
                  >
                    {templateStep === 1 ? 'Cancel' : 'Back'}
                  </button>
                  {templateStep === 1 ? (
                    <button
                      disabled={!selectedTemplateId}
                      onClick={() => {
                        const tpl = taskTemplates.find(t => t.id === selectedTemplateId);
                        if (tpl) {
                          resetPerTaskDefaults();
                          setPerTaskConfig((tpl.tasks || []).map((taskItem) => ({
                            startDate: new Date(),
                            dueDate: null,
                            repeatEnd: null,
                            repeatDays: [0, 1, 2, 3, 4],
                            repeatMonthlyWeek: 1,
                            repeatMonthlyDay: 0,
                            repeatMonthlyMode: 'nth-weekday',
                            repeatDayOfMonth: '',
                            repeatWeekendRule: 'none',
                            assigneeId: '',
                            qcAssigneeId: '',
                            _assigneeQuery: '',
                            _qcQuery: '',
                          })));
                        }
                        setTemplateStep(2);
                      }}
                      className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Continue
                    </button>
                  ) : (
                    <button
                      onClick={handleApplyTemplate}
                      className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-all shadow-sm"
                    >
                      Apply Template
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* QC Reviewer Picker — rendered inside selectedClient view so it mounts when the Add Task form is open */}
      {activePicker === 'qcReviewer' && (() => {
        const clientStaff = getProjectStaff(selectedClient.name);
        const reviewerUsers = clientStaff.admins.length
          ? clientStaff.admins
          : (users || []).filter(u => managementRoles.includes(u.role));
        return (
          <UserPickerModal
            title="Select QC Reviewer"
            users={reviewerUsers}
            selected={qcAssigneeId ? [qcAssigneeId] : []}
            onToggle={id => {
              const picked = reviewerUsers.find(u => u.id === id);
              if (picked) {
                setQcAssigneeId(qcAssigneeId === id ? '' : id);
                setQcAssigneeName(qcAssigneeId === id ? '' : picked.name);
              }
              setActivePicker(null);
            }}
            onClose={() => setActivePicker(null)}
            pickerSearch={pickerSearch}
            setPickerSearch={setPickerSearch}
          />
        );
      })()}

      {/* ---- NEW CHECKLIST MODAL ---- */}
      {showNewChecklistModal && (
        <div className="fixed inset-0 z-[850] flex items-center justify-center bg-slate-900/10 backdrop-blur-md p-4">
          <div className="bg-white w-full max-w-lg border border-slate-200 shadow-xl rounded-2xl animate-in zoom-in-95 flex flex-col" style={{ maxHeight: '90vh' }}>
            <div className="flex-shrink-0 flex justify-between items-center px-6 pt-6 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-teal-100 flex items-center justify-center">
                  <ClipboardList size={16} className="text-teal-600" />
                </div>
                <div>
                  <h4 className="text-base font-bold text-slate-900">New Checklist Group</h4>
                  <p className="text-xs text-slate-500">{selectedClient?.name || 'This client'}</p>
                </div>
              </div>
              <button onClick={closeNewChecklistModal} className="p-2 bg-slate-100 hover:bg-slate-200 rounded-lg transition-all">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Template */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Checklist Template <span className="text-red-500">*</span></label>
                <select
                  value={clSelectedTemplateId}
                  onChange={e => { setClSelectedTemplateId(e.target.value); if (clError) setClError(''); }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                >
                  <option value="">— Select template —</option>
                  {checklistTemplates.filter(tpl => templateAppliesToClient(tpl, selectedClient?.id)).map(tpl => (
                    <option key={tpl.id} value={tpl.id}>{tpl.name} ({tpl.departmentId || tpl.cadence})</option>
                  ))}
                </select>
                {clSelectedTemplateId && (() => {
                  const tpl = checklistTemplates.find(t => t.id === clSelectedTemplateId);
                  return tpl ? (
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] text-slate-500">{(tpl.questions || []).length} question{(tpl.questions || []).length !== 1 ? 's' : ''} · {tpl.cadence}</p>
                      <button
                        type="button"
                        onClick={() => setClShowTemplatePreview(true)}
                        className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 hover:underline transition-colors"
                      >
                        <Eye size={11} /> Preview
                      </button>
                    </div>
                  ) : null;
                })()}
              </div>

              {/* Assignee */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign To <span className="text-red-500">*</span></label>
                {!isManagement ? (
                  <div className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 flex items-center gap-2 select-none">
                    <Users size={14} className="text-slate-400 flex-shrink-0" />
                    <span className="flex-1">{currentUser?.name || 'You'}</span>
                    <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wide">Self only</span>
                  </div>
                ) : (
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search assignee"
                      className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                      value={clAssigneeQuery}
                      onFocus={() => setClShowAssigneeMenu(true)}
                      onChange={e => { setClAssigneeQuery(e.target.value); setClAssigneeId(''); setClShowAssigneeMenu(true); if (clError) setClError(''); }}
                    />
                    {clShowAssigneeMenu && (
                      <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-44 overflow-y-auto">
                        {users.filter(u => !clAssigneeQuery.trim() || (u.name || '').toLowerCase().includes(clAssigneeQuery.toLowerCase())).length
                          ? users.filter(u => !clAssigneeQuery.trim() || (u.name || '').toLowerCase().includes(clAssigneeQuery.toLowerCase())).map(u => (
                            <button key={u.id} type="button"
                              onClick={() => { setClAssigneeId(u.id); setClAssigneeName(u.name); setClAssigneeQuery(u.name); setClShowAssigneeMenu(false); if (clError) setClError(''); }}
                              className="w-full text-left px-3 py-2 bg-white hover:bg-slate-50 transition-all"
                            >
                              <p className="text-sm font-semibold text-slate-700">{u.name}</p>
                              <p className="text-xs text-slate-500">{u.email || u.role || ''}</p>
                            </button>
                          ))
                          : <p className="px-3 py-2 text-sm text-slate-500">No users found</p>
                        }
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Date */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Date</label>
                <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
                  <DatePicker
                    selected={clSelectedDate}
                    onChange={date => setClSelectedDate(date)}
                    inline
                  />
                </div>
              </div>

              {/* Repeat Frequency */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Repeat Frequency</label>
                <div className="flex flex-wrap gap-2">
                  {['Once', 'Daily', 'Weekly', 'Monthly'].map(freq => (
                    <label key={freq} className="flex items-center gap-2 px-3 py-2 border rounded-lg cursor-pointer hover:bg-slate-50 transition-all"
                      style={clRepeatFreq === freq ? { borderColor: '#2563eb', backgroundColor: '#eff6ff' } : { borderColor: '#e2e8f0' }}
                    >
                      <input type="radio" name="cvClRepeatFreq" value={freq} checked={clRepeatFreq === freq}
                        onChange={e => { setClRepeatFreq(e.target.value); if (e.target.value === 'Once') setClRepeatEnd(null); }}
                        className="w-4 h-4 accent-blue-600 cursor-pointer"
                      />
                      <span className="text-xs font-semibold text-slate-700">{freq}</span>
                    </label>
                  ))}
                </div>
                {clRepeatFreq !== 'Once' && (
                  <div className="mt-2 space-y-1">
                    <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Repeat Until</label>
                    <DatePicker
                      selected={clRepeatEnd}
                      onChange={date => setClRepeatEnd(date)}
                      placeholderText="Select end date"
                      dateFormat="do MMM yyyy"
                      minDate={clSelectedDate || new Date()}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 ring-blue-500/20"
                    />
                  </div>
                )}
              </div>

              {clError && (
                <p className="text-xs font-semibold text-red-500">{clError}</p>
              )}
            </div>

            <div className="flex-shrink-0 flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100">
              <button onClick={closeNewChecklistModal} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-all">
                Cancel
              </button>
              <button
                onClick={handleCreateChecklistGroup}
                className="px-5 py-2 bg-teal-600 text-white text-sm font-semibold rounded-lg hover:bg-teal-700 transition-all shadow-sm"
              >
                Create Group
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CHECKLIST TEMPLATE PREVIEW MODAL */}
      {clShowTemplatePreview && (() => {
        const tpl = checklistTemplates.find(t => t.id === clSelectedTemplateId);
        if (!tpl) return null;
        return (
          <div className="fixed inset-0 z-[900] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
            <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 flex flex-col" style={{ maxHeight: '85vh' }}>
              {/* Header */}
              <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100 flex-shrink-0">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <Eye size={15} className="text-teal-600" />
                    <h4 className="text-sm font-bold text-slate-800">{tpl.name}</h4>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-100 text-teal-700">{tpl.cadence}</span>
                    {tpl.departmentId && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{tpl.departmentId}</span>}
                    <span className="text-[10px] text-slate-400">{(tpl.questions || []).length} question{(tpl.questions || []).length !== 1 ? 's' : ''}</span>
                  </div>
                </div>
                <button onClick={() => setClShowTemplatePreview(false)} className="p-1.5 hover:bg-slate-100 rounded-lg transition-all flex-shrink-0">
                  <X size={15} />
                </button>
              </div>
              {/* Question list */}
              <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
                {(tpl.questions || []).length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-8">This template has no questions yet.</p>
                ) : (tpl.questions || []).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((q, idx) => (
                  <div key={q.id || idx} className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-xl px-4 py-3">
                    <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-700 text-[10px] font-bold flex items-center justify-center flex-shrink-0 mt-0.5">{idx + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-800 leading-snug">{q.text}</p>
                      {q.requiresInput ? (
                        <div className="flex items-center gap-1 mt-1">
                          <Type size={10} className="text-blue-500" />
                          <span className="text-[10px] font-semibold text-blue-600">{q.inputLabel || 'Text input'}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 mt-1">
                          <ToggleLeft size={10} className="text-emerald-500" />
                          <span className="text-[10px] font-semibold text-emerald-600">Yes / No</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {/* Footer */}
              <div className="px-6 py-4 border-t border-slate-100 flex-shrink-0">
                <button
                  onClick={() => setClShowTemplatePreview(false)}
                  className="w-full py-2 text-sm font-semibold text-slate-700 border border-slate-200 rounded-xl hover:bg-slate-50 transition-all"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <AiTaskImportModal
        open={showAiImportModal}
        onClose={() => setShowAiImportModal(false)}
        defaultClientId={selectedClient?.id || ''}
        currentUser={currentUser}
        clients={accessibleClients}
        users={users}
        taskCategories={taskCategories}
      />

      {showCsvImport && (
        <CsvImportModal
          mode="tasks"
          onClose={(result) => {
            setShowCsvImport(false);
            if (result?.imported > 0) {
              const clientName = selectedClient?.name || 'client';
              const skippedPart = result.skipped > 0 ? `, ${result.skipped} skipped` : '';
              toast({
                title: `${result.imported} task${result.imported !== 1 ? 's' : ''} imported to ${clientName}${skippedPart}`,
              });
            }
          }}
          validate={(row) => {
            const errs = [];
            if (!row.taskName || !row.taskName.trim()) errs.push('Task name is required');
            if (!row.assigneeEmail || !row.assigneeEmail.trim()) {
              errs.push('Assignee email is required');
            } else {
              const matched = (users || []).find(u => (u.email || '').toLowerCase() === row.assigneeEmail.trim().toLowerCase());
              if (!matched) errs.push(`Unknown assignee: ${row.assigneeEmail.trim()}`);
            }
            if (!row.category || !row.category.trim()) {
              errs.push('Category is required');
            } else {
              const matched = (taskCategories || []).find(c => {
                const name = typeof c === 'string' ? c : c.name;
                return name.toLowerCase() === row.category.trim().toLowerCase();
              });
              if (!matched) errs.push(`Unknown category: ${row.category.trim()}`);
            }
            if (row.dueDate && row.dueDate.trim()) {
              const parsed = parse(row.dueDate.trim(), 'dd/MM/yyyy', new Date());
              if (isNaN(parsed.getTime())) errs.push('Invalid dueDate — use dd/MM/yyyy');
            }
            return errs;
          }}
          onImport={async (validRows) => {
            const results = [];
            const newTasks = [];
            for (const row of validRows) {
              const assignee = (users || []).find(u => (u.email || '').toLowerCase() === row.assigneeEmail.trim().toLowerCase());
              const categoryObj = (taskCategories || []).find(c => {
                const name = typeof c === 'string' ? c : c.name;
                return name.toLowerCase() === row.category.trim().toLowerCase();
              });
              const categoryName = categoryObj ? (typeof categoryObj === 'string' ? categoryObj : categoryObj.name) : row.category.trim();
              let parsedDueDate = null;
              if (row.dueDate && row.dueDate.trim()) {
                const d = parse(row.dueDate.trim(), 'dd/MM/yyyy', new Date());
                if (!isNaN(d.getTime())) parsedDueDate = format(d, 'do MMM yyyy');
              }
              const statusMap = { 'in progress': 'WIP', 'wip': 'WIP', 'pending': 'Pending', 'done': 'Done', 'completed': 'Done', 'rejected': 'Rejected' };
              const taskStatus = statusMap[(row.status || '').toLowerCase()] || 'Pending';
              const newTask = {
                name: row.taskName.trim(),
                date: format(new Date(), 'do MMM yyyy'),
                dueDate: parsedDueDate,
                comment: (row.description || '').trim(),
                visibility: 'internal',
                clientDescription: null,
                result: '',
                status: taskStatus,
                creatorId: currentUser?.id || null,
                creatorName: currentUser?.name || 'Unassigned',
                creatorRole: currentUser?.role || 'Employee',
                assigneeId: assignee.id,
                assigneeName: assignee.name,
                assigneeEmail: assignee.email || '',
                category: categoryName,
                repeatFrequency: 'Once',
                repeatEnd: null,
                repeatDays: null,
                repeatMonthlyWeek: null,
                repeatMonthlyDay: null,
                lastSpawnedDate: null,
                timerState: 'idle',
                timerStartedAt: null,
                elapsedMs: 0,
                timeTaken: null,
                qcEnabled: false,
                qcAssigneeId: null,
                qcAssigneeName: null,
                qcStatus: null,
                qcRating: null,
                qcFeedback: null,
                qcReviewedAt: null,
                departments: currentUser?.department ? [currentUser.department] : null,
                billable: true,
                estimatedMs: null,
                reminderOffsets: null,
              };
              newTasks.push(newTask);
              results.push({ success: true, label: `${row.taskName.trim()} → ${assignee.name}` });
            }
            if (newTasks.length > 0) {
              runTaskMutation(() => setClientLogs({
                ...clientLogs,
                [selectedClient.id]: [...newTasks, ...(clientLogs[selectedClient.id] || [])],
              }));
              for (const task of newTasks) {
                if (task.assigneeEmail && String(task.assigneeId) !== String(currentUser?.id)) {
                  sendNotification('task-assigned', {
                    assigneeEmail: task.assigneeEmail,
                    assigneeName: task.assigneeName,
                    taskName: task.name,
                    taskDescription: task.comment,
                    clientName: selectedClient.name,
                    dueDate: task.dueDate,
                    creatorName: currentUser?.name,
                  });
                }
              }
            }
            return results;
          }}
        />
      )}
      </div>
    );
  }

  // --- GRID VIEW ---
  const isSuperAdmin = currentUser?.role === 'Super Admin';

  // "My Clients" includes explicit project assignments and, for BH/CSM users,
  // clients where they are listed as an owner. Ownership is a valid access path
  // throughout the app and must not require a separate team/leadership link.
  const explicitlyAssignedIds = new Set(
    clients
      .filter(c =>
        currentUser?.assignedProjects?.includes(c.name) ||
        (CLIENT_OWNER_ROLES.includes(currentUser?.role) &&
          (c.ownerIds || []).map(String).includes(String(currentUser?.id)))
      )
      .map(c => c.id)
  );

  // "Available" for non-Super-Admin: clients represented by the user's
  // department. CSMs can request to join any client.
  const departmentClientNames = isSuperAdmin
    ? null
    : new Set(
        (users || [])
          .filter(u => u.department === currentUser?.department && u.active !== false)
          .flatMap(u => u.assignedProjects || [])
      );
  const canRequestAnyClient = currentUser?.role === 'CSM';

  const searchLower = clientSearch.toLowerCase();

  const myClients = clients.filter(c =>
    explicitlyAssignedIds.has(c.id) && c.name.toLowerCase().includes(searchLower)
  );
  const pendingClients = clients.filter(c =>
    !explicitlyAssignedIds.has(c.id) &&
    (c.joinRequests || []).some(r => r.requesterId === currentUser?.id) &&
    c.name.toLowerCase().includes(searchLower)
  );
  const pendingClientIds = new Set(pendingClients.map(c => c.id));
  const availableClients = clients.filter(c => {
    if (explicitlyAssignedIds.has(c.id)) return false;
    if (pendingClientIds.has(c.id)) return false;
    if (!c.name.toLowerCase().includes(searchLower)) return false;
    // Super Admins and CSMs see all non-assigned clients as Available.
    if (isSuperAdmin || canRequestAnyClient) return true;
    return departmentClientNames?.has(c.name) ?? false;
  });
  const filteredClients = clientViewFilter === 'mine' ? myClients : clientViewFilter === 'pending' ? pendingClients : availableClients;

  // --- PICKER CONFIG (only qcReviewer remains here) ---
  const pickerAllUsers = users || [];

  return (
    <div className="p-3 space-y-5 animate-in fade-in duration-500 text-left min-h-full">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="relative w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" placeholder="Filter Clients..." className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-xs font-medium outline-none focus:ring-2 ring-blue-500/20 shadow-sm text-slate-700" value={clientSearch} onChange={(e) => setClientSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
            <button
              onClick={() => setClientViewFilter('mine')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${clientViewFilter === 'mine' ? 'bg-white text-blue-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
            >My Clients <span className="ml-1 text-[10px] font-bold text-blue-500">{myClients.length}</span></button>
            {pendingClients.length > 0 && (
              <button
                onClick={() => setClientViewFilter('pending')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${clientViewFilter === 'pending' ? 'bg-white text-amber-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
              >Waiting for Approval <span className="ml-1 text-[10px] font-bold text-amber-500">{pendingClients.length}</span></button>
            )}
            <button
              onClick={() => setClientViewFilter('available')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${clientViewFilter === 'available' ? 'bg-white text-violet-700 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
            >Available <span className="ml-1 text-[10px] font-bold text-violet-500">{availableClients.length}</span></button>
          </div>
          <div className="flex gap-0.5 bg-slate-100 rounded-lg p-1">
            <button
              onClick={() => { setClientDisplayMode('cards'); localStorage.setItem('clientDisplayMode', 'cards'); }}
              title="Card view"
              className={`p-1.5 rounded-md transition-all ${clientDisplayMode === 'cards' ? 'bg-white text-blue-600 shadow-sm border border-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
            ><LayoutGrid size={14} /></button>
            <button
              onClick={() => { setClientDisplayMode('list'); localStorage.setItem('clientDisplayMode', 'list'); }}
              title="List view"
              className={`p-1.5 rounded-md transition-all ${clientDisplayMode === 'list' ? 'bg-white text-blue-600 shadow-sm border border-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
            ><LayoutList size={14} /></button>
          </div>
        </div>
      </div>

      {filteredClients.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-slate-400">
          <Users size={36} className="mb-3 opacity-40" />
          <p className="text-sm font-medium">
            {clientViewFilter === 'mine' ? 'No clients assigned to you yet.' : clientViewFilter === 'pending' ? 'No pending requests.' : 'No available clients to request.'}
          </p>
        </div>
      )}

      {clientDisplayMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Always show Ethinos internal client in My Clients — card */}
          {clientViewFilter === 'mine' && (() => {
            const ethinos = syntheticClients.find(c => c.isEthinos);
            if (!ethinos) return null;
            if (clientSearch && !'ethinos'.includes(clientSearch.toLowerCase())) return null;
            const myEthinosTasks = (clientLogs['__ethinos__'] || []).filter(t => String(t.assigneeId) === String(currentUser?.id));
            const eOpen = myEthinosTasks.filter(t => t.status === 'Pending' && !t.archived).length;
            const eWip = myEthinosTasks.filter(t => t.status === 'WIP' && !t.archived).length;
            const eDone = myEthinosTasks.filter(t => t.status === 'Done' && !t.archived).length;
            return (
              <div
                key="__ethinos__"
                onClick={() => setSelectedClient(ethinos)}
                className="group bg-gradient-to-br from-indigo-50 to-white border-2 border-indigo-200 hover:border-indigo-400 hover:shadow-lg rounded-2xl p-4 shadow-sm transition-all cursor-pointer"
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold uppercase tracking-tight text-indigo-900 group-hover:text-indigo-700 transition-all">Ethinos Internal</h3>
                    <p className="text-[10px] text-indigo-500 font-medium mt-0.5">Your internal tasks only</p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 flex-shrink-0">Internal</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="bg-orange-50 px-2 py-2 rounded-xl border border-orange-200 text-center">
                    <Clock size={14} className="text-orange-500 mx-auto mb-0.5" />
                    <p className="text-xs font-bold text-orange-600">{eOpen}</p>
                    <p className="text-[9px] text-orange-500 font-medium">Pending</p>
                  </div>
                  <div className="bg-blue-50 px-2 py-2 rounded-xl border border-blue-200 text-center">
                    <Activity size={14} className="text-blue-500 mx-auto mb-0.5" />
                    <p className="text-xs font-bold text-blue-600">{eWip}</p>
                    <p className="text-[9px] text-blue-500 font-medium">WIP</p>
                  </div>
                  <div className="bg-emerald-50 px-2 py-2 rounded-xl border border-emerald-200 text-center">
                    <CheckCircle size={14} className="text-emerald-500 mx-auto mb-0.5" />
                    <p className="text-xs font-bold text-emerald-600">{eDone}</p>
                    <p className="text-[9px] text-emerald-500 font-medium">Done</p>
                  </div>
                </div>
              </div>
            );
          })()}
          {filteredClients.map(c => {
            const counts = getTaskCounts(c.id);
            const staff = getProjectStaff(c.name);
            const isAvailable = clientViewFilter === 'available';
            const isPending = clientViewFilter === 'pending';

            let avgTimeStr = '—';
            if (!isAvailable && !isPending) {
              const projectLogs = (clientLogs[c.id] || []).filter(t => isTaskVisible(t, currentUser));
              const dailyTotals = {};
              projectLogs.forEach(log => {
                if (!dailyTotals[log.date]) dailyTotals[log.date] = 0;
                dailyTotals[log.date] += log.elapsedMs || 0;
              });
              const uniqueDays = Object.keys(dailyTotals).length || 1;
              const totalMs = Object.values(dailyTotals).reduce((sum, ms) => sum + ms, 0);
              const avgMs = totalMs / uniqueDays;
              const avgHours = Math.floor(avgMs / 3600000);
              const avgMinutes = Math.floor((avgMs % 3600000) / 60000);
              avgTimeStr = avgHours > 0 ? `${avgHours}h ${avgMinutes}m` : `${avgMinutes}m`;
            }

            return (
              <div
                key={c.id}
                onClick={!isAvailable && !isPending ? () => { setTaskStatusFilter('All'); setSelectedClient(c); } : undefined}
                className={`group bg-white border-2 rounded-2xl p-4 shadow-sm transition-all ${
                  isPending
                    ? 'border-amber-200 bg-amber-50/30'
                    : isAvailable
                      ? 'border-slate-200 hover:border-violet-300 hover:shadow-md'
                      : 'border-slate-200 hover:shadow-lg hover:border-blue-400 cursor-pointer'
                }`}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <h3 className={`text-base font-bold uppercase tracking-tight transition-all ${isAvailable || isPending ? 'text-slate-700' : 'text-slate-900 group-hover:text-blue-600'}`}>{c.name}</h3>
                  {!isAvailable && !isPending && (
                    <div className="bg-purple-50 px-1.5 py-0.5 rounded-md border border-purple-200 flex-shrink-0">
                      <p className="text-[8px] font-semibold text-purple-600">AVG</p>
                      <p className="text-xs font-bold text-purple-700">{avgTimeStr}</p>
                    </div>
                  )}
                  {isAvailable && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-600 border border-violet-200">Unassigned</span>
                  )}
                  {isPending && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-600 border border-amber-300 flex items-center gap-1">
                      <Hourglass size={9} /> Pending
                    </span>
                  )}
                </div>
                {staff.admins.length > 0 && (
                  <div className="mb-3 pb-3 border-b border-slate-100">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Leadership</p>
                    <div className="flex flex-wrap gap-1.5">
                      {staff.admins.map(admin => (
                        <div key={admin.id} className="flex items-center gap-1 bg-blue-100 px-2 py-0.5 rounded-full border border-blue-300">
                          <Crown size={10} className="text-blue-600 fill-blue-600" />
                          <span className="text-xs font-semibold text-blue-700">{admin.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {staff.employees.length > 0 && (
                  <div className="mb-3 pb-3 border-b border-slate-100">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Team</p>
                    <div className="flex flex-wrap gap-1.5">
                      {staff.employees.map(emp => (
                        <div key={emp.id} className="px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 shadow-sm">
                          <span className="text-xs font-semibold text-slate-600">{emp.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {!isAvailable && !isPending && (
                  <div className="grid grid-cols-3 gap-1.5 mb-3">
                    {[
                      { label: 'Pending',  value: counts.open,          clVal: null,                filter: 'Pending', icon: <Clock size={13} className="text-orange-500 mx-auto mb-0.5"/>,   bg: 'bg-orange-50',  border: 'border-orange-200',  text: 'text-orange-600',  subtext: 'text-orange-400' },
                      { label: 'WIP',      value: counts.wip,           clVal: null,                filter: 'WIP',     icon: <Activity size={13} className="text-blue-500 mx-auto mb-0.5"/>,    bg: 'bg-blue-50',    border: 'border-blue-200',    text: 'text-blue-600',    subtext: 'text-blue-400' },
                      { label: 'Done',     value: counts.done,          clVal: null,                filter: 'Done',    icon: <CheckCircle size={13} className="text-emerald-500 mx-auto mb-0.5"/>, bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-600', subtext: 'text-emerald-400' },
                      { label: 'Today',    value: counts.dueToday,      clVal: counts.dueTodayGroups, filter: 'Today', icon: <Calendar size={13} className="text-amber-500 mx-auto mb-0.5"/>,    bg: (counts.dueToday + (counts.dueTodayGroups||0)) > 0 ? 'bg-amber-50' : 'bg-slate-50',  border: (counts.dueToday + (counts.dueTodayGroups||0)) > 0 ? 'border-amber-300' : 'border-slate-200', text: (counts.dueToday + (counts.dueTodayGroups||0)) > 0 ? 'text-amber-600' : 'text-slate-400',  subtext: (counts.dueToday + (counts.dueTodayGroups||0)) > 0 ? 'text-amber-400' : 'text-slate-300' },
                      { label: 'Overdue',  value: counts.overdue,       clVal: counts.overdueGroups,  filter: 'Overdue', icon: <AlertTriangle size={13} className={`${(counts.overdue + (counts.overdueGroups||0)) > 0 ? 'text-red-500' : 'text-slate-400'} mx-auto mb-0.5`}/>, bg: (counts.overdue + (counts.overdueGroups||0)) > 0 ? 'bg-red-50' : 'bg-slate-50', border: (counts.overdue + (counts.overdueGroups||0)) > 0 ? 'border-red-300' : 'border-slate-200', text: (counts.overdue + (counts.overdueGroups||0)) > 0 ? 'text-red-600' : 'text-slate-400', subtext: (counts.overdue + (counts.overdueGroups||0)) > 0 ? 'text-red-400' : 'text-slate-300' },
                      { label: '48H+',     value: counts.recentPending, clVal: null,                filter: '48H+',    icon: <Hourglass size={13} className={`${counts.recentPending > 0 ? 'text-rose-500' : 'text-slate-400'} mx-auto mb-0.5`}/>, bg: counts.recentPending > 0 ? 'bg-rose-50' : 'bg-slate-50', border: counts.recentPending > 0 ? 'border-rose-300' : 'border-slate-200', text: counts.recentPending > 0 ? 'text-rose-600' : 'text-slate-400', subtext: counts.recentPending > 0 ? 'text-rose-400' : 'text-slate-300' },
                    ].map(({ label, value, clVal, filter, icon, bg, border, text, subtext }) => {
                      const total = value + (clVal || 0);
                      return (
                        <button
                          key={label}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTaskStatusFilter(filter);
                            setSelectedClient(c);
                          }}
                          className={`${bg} px-2 py-1.5 rounded-xl border ${border} text-center transition-all hover:opacity-80 hover:scale-[1.03] active:scale-95 cursor-pointer`}
                        >
                          {icon}
                          <div className="flex items-baseline justify-center gap-1 flex-wrap">
                            <p className={`text-xs font-bold ${text}`}>{value}</p>
                            {clVal > 0 && (
                              <span className="text-[9px] font-semibold px-1 py-0.5 rounded-full bg-white/80 text-slate-600">+{clVal} CL</span>
                            )}
                          </div>
                          <p className={`text-[9px] font-medium ${subtext}`}>{label}</p>
                        </button>
                      );
                    })}
                  </div>
                )}
                {isPending ? (
                  <button disabled className="w-full py-2.5 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 bg-amber-50 text-amber-600 border border-amber-300 cursor-default">
                    <Hourglass size={14} /> Waiting for Approval
                  </button>
                ) : isAvailable ? (
                  <button
                    onClick={() => handleRequestClientAssignment(c)}
                    className="w-full py-2.5 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 transition-all shadow-sm bg-gradient-to-r from-violet-600 to-violet-500 text-white hover:from-violet-700 hover:to-violet-600 shadow-md"
                  >
                    <UserPlus size={14} /> Request to Join
                  </button>
                ) : (
                  <button
                    onClick={() => setSelectedClient(c)}
                    className="w-full bg-gradient-to-r from-blue-600 to-blue-500 text-white py-2.5 rounded-lg font-semibold text-sm flex items-center justify-center gap-2 hover:from-blue-700 hover:to-blue-600 transition-all shadow-md group-hover:shadow-lg"
                  >
                    <Eye size={15} /> View Tasks
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ── LIST VIEW ── */
        <div className="flex flex-col divide-y divide-slate-100 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          {/* Ethinos internal — list row */}
          {clientViewFilter === 'mine' && (() => {
            const ethinos = syntheticClients.find(c => c.isEthinos);
            if (!ethinos) return null;
            if (clientSearch && !'ethinos'.includes(clientSearch.toLowerCase())) return null;
            const myEthinosTasks = (clientLogs['__ethinos__'] || []).filter(t => String(t.assigneeId) === String(currentUser?.id));
            const eOpen = myEthinosTasks.filter(t => t.status === 'Pending' && !t.archived).length;
            const eWip = myEthinosTasks.filter(t => t.status === 'WIP' && !t.archived).length;
            const eDone = myEthinosTasks.filter(t => t.status === 'Done' && !t.archived).length;
            return (
              <div
                key="__ethinos__"
                onClick={() => setSelectedClient(ethinos)}
                className="group flex items-center gap-3 px-4 py-3 hover:bg-indigo-50/60 cursor-pointer transition-all"
              >
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-bold uppercase tracking-tight text-indigo-900 group-hover:text-indigo-700 transition-all">Ethinos Internal</span>
                  <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-600 border border-indigo-200">Internal</span>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-50 text-orange-600 border border-orange-200">
                    <Clock size={10}/> {eOpen}
                  </span>
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-600 border border-blue-200">
                    <Activity size={10}/> {eWip}
                  </span>
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-600 border border-emerald-200">
                    <CheckCircle size={10}/> {eDone}
                  </span>
                </div>
                <button
                  onClick={() => setSelectedClient(ethinos)}
                  className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-all shadow-sm"
                >
                  <Eye size={12}/> View
                </button>
              </div>
            );
          })()}
          {filteredClients.length === 0 && !syntheticClients.find(c => c.isEthinos) && (
            <div className="py-10 text-center text-slate-400 text-sm">No clients found.</div>
          )}
          {filteredClients.map(c => {
            const counts = getTaskCounts(c.id);
            const staff = getProjectStaff(c.name);
            const isAvailable = clientViewFilter === 'available';
            const isPending = clientViewFilter === 'pending';

            let avgTimeStr = null;
            if (!isAvailable && !isPending) {
              const projectLogs = (clientLogs[c.id] || []).filter(t => isTaskVisible(t, currentUser));
              const dailyTotals = {};
              projectLogs.forEach(log => {
                if (!dailyTotals[log.date]) dailyTotals[log.date] = 0;
                dailyTotals[log.date] += log.elapsedMs || 0;
              });
              const uniqueDays = Object.keys(dailyTotals).length || 1;
              const totalMs = Object.values(dailyTotals).reduce((sum, ms) => sum + ms, 0);
              const avgMs = totalMs / uniqueDays;
              const avgHours = Math.floor(avgMs / 3600000);
              const avgMinutes = Math.floor((avgMs % 3600000) / 60000);
              avgTimeStr = avgHours > 0 ? `${avgHours}h ${avgMinutes}m` : `${avgMinutes}m`;
            }

            const leaderNames = staff.admins.slice(0, 2).map(a => a.name);
            const extraLeaders = staff.admins.length > 2 ? staff.admins.length - 2 : 0;

            return (
              <div
                key={c.id}
                onClick={!isAvailable && !isPending ? () => { setTaskStatusFilter('All'); setSelectedClient(c); } : undefined}
                className={`group flex items-center gap-3 px-4 py-3 transition-all ${
                  isPending
                    ? 'bg-amber-50/40'
                    : isAvailable
                      ? 'hover:bg-slate-50'
                      : 'hover:bg-blue-50/40 cursor-pointer'
                }`}
              >
                {/* Name + leadership */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-sm font-bold uppercase tracking-tight truncate transition-all ${isAvailable || isPending ? 'text-slate-700' : 'text-slate-900 group-hover:text-blue-700'}`}>
                      {c.name}
                    </span>
                    {isPending && (
                      <span className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-600 border border-amber-300 flex-shrink-0">
                        <Hourglass size={8}/> Pending
                      </span>
                    )}
                    {isAvailable && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-violet-50 text-violet-600 border border-violet-200 flex-shrink-0">Unassigned</span>
                    )}
                  </div>
                  {leaderNames.length > 0 && (
                    <div className="flex items-center gap-1 mt-0.5">
                      <Crown size={9} className="text-blue-400 flex-shrink-0"/>
                      <span className="text-[11px] text-slate-400 truncate">
                        {leaderNames.join(', ')}{extraLeaders > 0 ? ` +${extraLeaders}` : ''}
                      </span>
                    </div>
                  )}
                </div>

                {/* Status pills — only for assigned clients */}
                {!isAvailable && !isPending && (
                  <div className="hidden sm:flex items-center gap-1.5 flex-shrink-0">
                    <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('Pending'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-50 text-orange-600 border border-orange-200 hover:bg-orange-100 transition-all">
                      <Clock size={10}/> {counts.open}
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('WIP'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 transition-all">
                      <Activity size={10}/> {counts.wip}
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('Done'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-600 border border-emerald-200 hover:bg-emerald-100 transition-all">
                      <CheckCircle size={10}/> {counts.done}
                    </button>
                    {counts.dueToday > 0 && (
                      <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('Today'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-600 border border-amber-300 hover:bg-amber-100 transition-all">
                        <Calendar size={10}/> {counts.dueToday}
                      </button>
                    )}
                    {counts.overdue > 0 && (
                      <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('Overdue'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-600 border border-red-300 hover:bg-red-100 transition-all">
                        <AlertTriangle size={10}/> {counts.overdue}
                      </button>
                    )}
                    {counts.recentPending > 0 && (
                      <button onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('48H+'); setSelectedClient(c); }} className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-600 border border-rose-300 hover:bg-rose-100 transition-all">
                        <Hourglass size={10}/> {counts.recentPending}
                      </button>
                    )}
                    {avgTimeStr && (
                      <span className="ml-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-600 border border-purple-200 flex-shrink-0">
                        {avgTimeStr} avg
                      </span>
                    )}
                  </div>
                )}

                {/* Action */}
                <div className="flex-shrink-0">
                  {isPending ? (
                    <span className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-amber-600 bg-amber-50 border border-amber-300 rounded-lg cursor-default">
                      <Hourglass size={11}/> Pending
                    </span>
                  ) : isAvailable ? (
                    <button
                      onClick={(e) => { e.stopPropagation(); handleRequestClientAssignment(c); }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-violet-600 text-white rounded-lg text-xs font-semibold hover:bg-violet-700 transition-all shadow-sm"
                    >
                      <UserPlus size={12}/> Request
                    </button>
                  ) : (
                    <button
                      onClick={(e) => { e.stopPropagation(); setTaskStatusFilter('All'); setSelectedClient(c); }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition-all shadow-sm"
                    >
                      <Eye size={12}/> View
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* QC Reviewer Picker (single-select, management only) */}
      {activePicker === 'qcReviewer' && selectedClient && (() => {
        const clientStaff = getProjectStaff(selectedClient.name);
        const managementUsers = clientStaff.admins;
        return (
          <UserPickerModal
            title="Select QC Reviewer"
            users={managementUsers.length ? managementUsers : (users || []).filter(u => managementRoles.includes(u.role))}
            selected={qcAssigneeId ? [qcAssigneeId] : []}
            onToggle={id => {
              const picked = (managementUsers.length ? managementUsers : (users || []).filter(u => managementRoles.includes(u.role))).find(u => u.id === id);
              if (picked) {
                setQcAssigneeId(qcAssigneeId === id ? '' : id);
                setQcAssigneeName(qcAssigneeId === id ? '' : picked.name);
              }
              setActivePicker(null);
            }}
            onClose={() => setActivePicker(null)}
            pickerSearch={pickerSearch}
            setPickerSearch={setPickerSearch}
          />
        );
      })()}

      {leaveConflict && leaveModalOpen && (
        <LeaveConflictModal
          conflict={leaveConflict}
          userName={(users || []).find(u => String(u.id) === String(newTaskAssigneeId))?.name || 'Assignee'}
          onProceed={() => {
            const id = (newTaskAssigneeId || '').toString();
            const dateKey = toDateKey(taskDueDate);
            acknowledgedLeaveRef.current = `${id}__${dateKey}`;
            setLeaveModalOpen(false);
          }}
          onCancel={() => {
            setLeaveConflict(null);
            setLeaveModalOpen(false);
            setTaskDueDate(null);
          }}
        />
      )}

      {editLeaveConflict && editDraft && (
        <LeaveConflictModal
          conflict={editLeaveConflict}
          userName={(users || []).find(u => String(u.id) === String(editDraft.assigneeId))?.name || 'Assignee'}
          onProceed={() => {
            const id = String(editDraft.assigneeId || '');
            const dateKey = toDateKey(editDraft.dueDate);
            editAcknowledgedLeaveRef.current = `${id}__${dateKey}`;
            setEditLeaveConflict(null);
          }}
          onCancel={() => {
            setEditLeaveConflict(null);
            setEditDraft(prev => prev ? { ...prev, dueDate: null } : prev);
          }}
        />
      )}

    </div>
  );
};

export default ClientView;