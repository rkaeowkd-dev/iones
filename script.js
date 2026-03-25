// Constants & Data Model
const STORAGE_KEY = 'tech_team_requests_v1';
const MANUAL_PRIORITY_KEY = 'dashboard_manual_priority_v1';
const COMPLETED_FILES_KEY = 'tech_team_completed_files_v1';
const NEXT_TAB_AFTER_RELOAD_KEY = 'next_tab_after_reload_v1';
const COMPLETION_OVERRIDE_KEY = 'completion_override_v1';
const TARGET_TAT_DAYS = 30;
const GOOGLE_SHEETS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbxJcziCDzjc2gRLurpoMMFlBGWF9CsaOQNU-0rGy7Dbiy88qmgf1gsyHPaXSKTs1FELCA/exec';
let requests = JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
let manualPriorityMap = JSON.parse(localStorage.getItem(MANUAL_PRIORITY_KEY) || '{}');
let completedFilesMap = JSON.parse(localStorage.getItem(COMPLETED_FILES_KEY) || '{}');
let completionOverrideMap = JSON.parse(localStorage.getItem(COMPLETION_OVERRIDE_KEY) || '{}');
requests = requests
    .map(normalizeRequest)
    .map(applyCompletionOverride)
    .filter(req => !isLegacySampleRequest(req));
localStorage.setItem(STORAGE_KEY, JSON.stringify(requests));

// App State
let currentTab = 'dashboard';
let currentDate = new Date(2026, 2, 25); // Set to consistent date for demo (March 2026)
let isDetailReadOnly = false;
const DEFAULT_PROCESS_STEPS = ['Requirement Analysis', 'Design', 'Development', 'Testing', 'Deployment'];

function isLegacySampleRequest(req) {
    const sampleClients = ['A사 (삼성전자)', 'B사 (현대자동차)', 'C공사'];
    const sampleTitles = ['시스템 성능 분석 요청', '연동 모듈 신규 개발', '접속 불안정 고객 불만 접수'];
    return sampleClients.includes(req.client) && sampleTitles.includes(req.title);
}

async function saveRequestToGoogleSheets(requestItem) {
    if (!GOOGLE_SHEETS_WEBAPP_URL) {
        throw new Error('GOOGLE_SHEETS_WEBAPP_URL이 설정되지 않았습니다.');
    }

    await fetch(GOOGLE_SHEETS_WEBAPP_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
            'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(requestItem)
    });
}

async function updateRequestInGoogleSheets(requestItem) {
    if (!GOOGLE_SHEETS_WEBAPP_URL) return;
    await fetch(GOOGLE_SHEETS_WEBAPP_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
            'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({ action: 'update', ...requestItem })
    });
}

async function loadRequestsFromGoogleSheets() {
    if (!GOOGLE_SHEETS_WEBAPP_URL) return;

    const response = await fetch(`${GOOGLE_SHEETS_WEBAPP_URL}?action=list&t=${Date.now()}`);
    if (!response.ok) {
        throw new Error(`시트 조회 실패 (${response.status})`);
    }

    const data = await response.json();
    if (!data || data.ok !== true || !Array.isArray(data.items)) {
        throw new Error('시트 응답 형식이 올바르지 않습니다.');
    }

    requests = data.items.map(normalizeRequest).map(applyCompletionOverride);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(requests));
}

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    initTabs();
    initForm();
    initCalendarNav();
    initRequestDetailModal();
    initTatPptExport();
    try {
        await loadRequestsFromGoogleSheets();
    } catch (error) {
        console.warn('구글 스프레드시트 동기화 실패:', error.message);
    }
    renderApp();

    const nextTab = sessionStorage.getItem(NEXT_TAB_AFTER_RELOAD_KEY);
    if (nextTab) {
        sessionStorage.removeItem(NEXT_TAB_AFTER_RELOAD_KEY);
        const nextBtn = document.querySelector(`[data-tab="${nextTab}"]`);
        if (nextBtn) nextBtn.click();
    }
});

// Tab Management
function initTabs() {
    const btns = document.querySelectorAll('.nav-btn');
    btns.forEach(btn => {
        btn.addEventListener('click', () => {
            btns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            const tabId = btn.getAttribute('data-tab');
            document.querySelectorAll('.tab-section').forEach(p => p.classList.remove('active'));
            const targetTab = document.getElementById(`${tabId}-tab`);
            if (targetTab) targetTab.classList.add('active');
            
            currentTab = tabId;
            renderApp();
        });
    });
}

function normalizeRequest(req) {
    const inferredType = req.clientDueType || (req.clientDueDate || req.dueDate ? 'date' : 'undisclosed');
    const normalizedClientDueDate = req.clientDueDate || (inferredType === 'date' ? (req.dueDate || '') : '');
    const normalizedProcessDueDate = req.processDueDate || req.dueDate || '';
    const normalizedStatus = normalizeStatus(req.status);
    const fallbackCompletedAt = req.completedAt || (normalizedStatus === 'Completed' ? (req.processDueDate || req.createdAt || req.submittedAt || '') : '');

    const normalized = {
        ...req,
        status: normalizedStatus,
        clientDueType: inferredType,
        clientDueDate: normalizedClientDueDate,
        processDueDate: normalizedProcessDueDate,
        completedAt: fallbackCompletedAt,
        processPlan: Array.isArray(req.processPlan) ? req.processPlan : []
    };
    return { ...normalized, rowKey: buildRequestRowKey(normalized) };
}

function buildRequestRowKey(req) {
    return [
        req.id || '',
        req.submittedAt || '',
        req.createdAt || '',
        req.processDueDate || '',
        req.clientDueDate || '',
        normalizeStatus(req.status)
    ].map(v => String(v)).join('|');
}

function normalizeStatus(status) {
    const raw = String(status || '').trim().toLowerCase();
    if (raw === 'completed' || raw === '완료') return 'Completed';
    if (raw === 'in progress' || raw === '진행중' || raw === '진행 중') return 'In Progress';
    if (raw === 'reviewing' || raw === '검토중' || raw === '검토 중') return 'Reviewing';
    return 'Pending';
}

function isCompletedStatus(status) {
    return normalizeStatus(status) === 'Completed';
}

function dedupeRequestsById(acc, req) {
    const next = normalizeRequest(req);
    const nextId = String(next.id || '').trim();
    if (!nextId) {
        acc.push(next);
        return acc;
    }
    const idx = acc.findIndex(item => String(item.id || '').trim() === nextId);
    if (idx < 0) {
        acc.push(next);
        return acc;
    }

    const prev = acc[idx];
    const merged = { ...prev, ...next };
    if (isCompletedStatus(prev.status) || isCompletedStatus(next.status)) {
        merged.status = 'Completed';
        merged.completedAt = next.completedAt || prev.completedAt || new Date().toISOString().split('T')[0];
    }
    acc[idx] = merged;
    return acc;
}

function getClientDueLabel(req) {
    if (req.clientDueType === 'asap') return 'ASAP';
    if (req.clientDueType === 'undisclosed') return '미공유';
    return formatDateOnly(req.clientDueDate);
}

function formatDateOnly(value) {
    if (!value) return '미정';
    const raw = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

    const isoDateMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoDateMatch) return isoDateMatch[1];

    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
    return raw;
}

function persistCompletionOverrides() {
    localStorage.setItem(COMPLETION_OVERRIDE_KEY, JSON.stringify(completionOverrideMap));
}

function setCompletionOverride(id, completedAt) {
    const key = String(id || '').trim();
    if (!key) return;
    completionOverrideMap[key] = {
        status: 'Completed',
        completedAt: formatDateOnly(completedAt || new Date().toISOString().split('T')[0])
    };
    persistCompletionOverrides();
}

function clearCompletionOverride(id) {
    const key = String(id || '').trim();
    if (!key) return;
    delete completionOverrideMap[key];
    persistCompletionOverrides();
}

function applyCompletionOverride(req) {
    const key = String(req.rowKey || '').trim();
    const override = key ? completionOverrideMap[key] : null;
    if (!override) return req;
    return {
        ...req,
        status: 'Completed',
        completedAt: override.completedAt || req.completedAt || new Date().toISOString().split('T')[0]
    };
}

function withTimeout(promise, ms) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toDateValue(value) {
    if (!value) return null;
    const raw = formatDateOnly(value);
    const parsed = new Date(`${raw}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfWeekMonday(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

function endOfWeekMonday(date) {
    const d = startOfWeekMonday(date);
    d.setDate(d.getDate() + 6);
    return d;
}

function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
}

function diffWeeks(startDate, endDate) {
    const ms = endDate.getTime() - startDate.getTime();
    return Math.floor(ms / (7 * 24 * 60 * 60 * 1000));
}

function getWeekOfMonth(date) {
    const first = new Date(date.getFullYear(), date.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    return Math.floor((date.getDate() + offset - 1) / 7) + 1;
}

function getWeekLabel(date) {
    const month = date.getMonth() + 1;
    const week = getWeekOfMonth(date);
    const end = endOfWeekMonday(date);
    const startDay = date.getDate();
    const endDay = end.getDate();
    return `${month}월 ${week}W<small>${startDay}~${endDay}</small>`;
}

function getStatusLabelKo(status) {
    const normalized = normalizeStatus(status);
    const map = {
        Pending: '대기',
        'In Progress': '진행중',
        Reviewing: '검토중',
        Completed: '완료'
    };
    return map[normalized] || '대기';
}

function persistCompletedFiles() {
    localStorage.setItem(COMPLETED_FILES_KEY, JSON.stringify(completedFilesMap));
}

function getCompletedFile(id) {
    return completedFilesMap[String(id)] || null;
}

function removeCompletedFile(id) {
    delete completedFilesMap[String(id)];
    persistCompletedFiles();
}

function setCompletedFile(id, filePayload) {
    completedFilesMap[String(id)] = filePayload;
    persistCompletedFiles();
}

function isPptFile(file) {
    if (!file) return false;
    const name = String(file.name || '').toLowerCase();
    const type = String(file.type || '').toLowerCase();
    return (
        name.endsWith('.ppt') ||
        name.endsWith('.pptx') ||
        type === 'application/vnd.ms-powerpoint' ||
        type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('파일을 읽는 중 오류가 발생했습니다.'));
        reader.readAsDataURL(file);
    });
}

function triggerCompletedFileDownload(requestId) {
    const file = getCompletedFile(requestId);
    if (!file || !file.dataUrl) {
        alert('다운로드할 PPT가 없습니다.');
        return;
    }

    const a = document.createElement('a');
    a.href = file.dataUrl;
    a.download = file.name || `completed-${requestId}.pptx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function updateDetailCompletedFileUI(requestId) {
    const wrap = document.getElementById('detail-completed-file-wrap');
    const statusField = document.getElementById('detail-status');
    const nameEl = document.getElementById('detail-completed-file-name');
    const input = document.getElementById('detail-completed-file');
    if (!wrap || !statusField || !nameEl || !input) return;

    const isCompleted = isCompletedStatus(statusField.value);
    const existing = getCompletedFile(requestId);
    const statusGuide = isCompleted ? '' : ' (상태를 완료로 바꾸면 업로드할 수 있습니다)';
    nameEl.textContent = existing ? `업로드됨: ${existing.name}${statusGuide}` : `업로드된 파일 없음${statusGuide}`;
    input.disabled = !isCompleted;
    if (!isCompleted) input.value = '';
}

function getStatusClass(status) {
    const normalized = normalizeStatus(status);
    const map = {
        Pending: 'status-pending',
        'In Progress': 'status-progress',
        Reviewing: 'status-review',
        Completed: 'status-completed'
    };
    return map[normalized] || 'status-pending';
}

function getManualPriority(id) {
    return manualPriorityMap[String(id)] || 'normal';
}

function setManualPriority(id, priority) {
    manualPriorityMap[String(id)] = priority;
    localStorage.setItem(MANUAL_PRIORITY_KEY, JSON.stringify(manualPriorityMap));
}

function getManualPriorityRank(priority) {
    if (priority === 'urgent') return 2;
    if (priority === 'high') return 1;
    return 0;
}

function getManualPriorityLabel(priority) {
    const labels = {
        urgent: '긴급',
        high: '높음',
        normal: '일반'
    };
    return labels[priority] || '일반';
}

function getScheduleDueDate(req) {
    return req.processDueDate || '';
}

function isCompletedArchived(req) {
    return isCompletedStatus(req.status) || !!String(req.completedAt || '').trim();
}

function getDashboardRequests() {
    return requests.filter(req => !isCompletedArchived(req));
}

function findRequestByKeyOrId(rowKey, id) {
    if (rowKey) {
        const byKey = requests.find(r => r.rowKey === rowKey);
        if (byKey) return byKey;
    }
    return requests.find(r => String(r.id) === String(id));
}

function initRequestDetailModal() {
    const dashboardTbody = document.querySelector('#priority-table tbody');
    const completedTbody = document.querySelector('#completed-table tbody');
    const modal = document.getElementById('request-detail-modal');
    const closeBtn = document.getElementById('close-request-detail');
    const form = document.getElementById('request-detail-form');
    const dueTypeField = document.getElementById('detail-client-due-type');
    const dueDateField = document.getElementById('detail-client-due-date');
    const saveStatus = document.getElementById('detail-save-status');
    const addBtn = document.getElementById('detail-add-process-step');
    const loadBtn = document.getElementById('detail-load-default-process');
    const clearBtn = document.getElementById('detail-clear-process-steps');
    const stepsWrap = document.getElementById('detail-process-steps');
    const completedFileInput = document.getElementById('detail-completed-file');

    if (
        !dashboardTbody || !completedTbody || !modal || !form || !closeBtn ||
        !dueTypeField || !dueDateField || !saveStatus ||
        !addBtn || !loadBtn || !clearBtn || !stepsWrap || !completedFileInput ||
        modal.dataset.detailBound === 'true'
    ) return;
    modal.dataset.detailBound = 'true';

    dashboardTbody.addEventListener('click', (e) => {
        const trigger = e.target.closest('.req-link');
        if (!trigger) return;
        const rowKey = trigger.getAttribute('data-key');
        const reqId = trigger.getAttribute('data-id');
        openRequestDetailModal(rowKey || reqId, { readOnly: false });
    });

    completedTbody.addEventListener('click', (e) => {
        const dlBtn = e.target.closest('.completed-file-download');
        if (dlBtn) {
            triggerCompletedFileDownload(dlBtn.getAttribute('data-id'));
            return;
        }
        const trigger = e.target.closest('.req-link');
        if (!trigger) return;
        const rowKey = trigger.getAttribute('data-key');
        const reqId = trigger.getAttribute('data-id');
        openRequestDetailModal(rowKey || reqId, { readOnly: true });
    });

    dashboardTbody.addEventListener('change', (e) => {
        const select = e.target.closest('.manual-priority-select');
        if (!select) return;
        const reqId = select.getAttribute('data-id');
        setManualPriority(reqId, select.value);
        renderApp();
    });

    closeBtn.addEventListener('click', closeRequestDetailModal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeRequestDetailModal();
    });

    dueTypeField.addEventListener('change', () => {
        const isDate = dueTypeField.value === 'date';
        dueDateField.required = isDate;
        dueDateField.classList.toggle('is-hidden', !isDate);
        if (!isDate) dueDateField.value = '';
    });

    const statusField = document.getElementById('detail-status');
    const completedField = document.getElementById('detail-completed-at');
    if (statusField && completedField) {
        statusField.addEventListener('change', () => {
            const currentId = document.getElementById('detail-id').value;
            if (isCompletedStatus(statusField.value)) {
                if (!completedField.value) {
                    completedField.value = new Date().toISOString().split('T')[0];
                }
            } else {
                completedField.value = '';
            }
            updateDetailCompletedFileUI(currentId);
        });
    }

    completedFileInput.addEventListener('change', () => {
        const id = document.getElementById('detail-id').value;
        updateDetailCompletedFileUI(id);
    });

    addBtn.addEventListener('click', () => {
        addDetailProcessStep();
        updateDetailProcessPlanSummary();
    });

    loadBtn.addEventListener('click', () => {
        stepsWrap.innerHTML = '';
        DEFAULT_PROCESS_STEPS.forEach(name => addDetailProcessStep({ name }));
        updateDetailProcessPlanSummary();
    });

    clearBtn.addEventListener('click', () => {
        resetDetailProcessPlanner();
        updateDetailProcessPlanSummary();
    });

    stepsWrap.addEventListener('click', (e) => {
        if (!e.target.classList.contains('detail-remove-step-btn')) return;
        const row = e.target.closest('.detail-process-step-row');
        if (row) row.remove();
        if (stepsWrap.children.length === 0) addDetailProcessStep();
        refreshDetailProcessStepOrder();
        updateDetailProcessPlanSummary();
    });

    stepsWrap.addEventListener('input', updateDetailProcessPlanSummary);
    stepsWrap.addEventListener('change', updateDetailProcessPlanSummary);

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isDetailReadOnly) return;
        const id = document.getElementById('detail-id').value;
        const rowKey = modal.dataset.rowKey || '';
        const target = findRequestByKeyOrId(rowKey, id);
        if (!target) return;

        const clientDueType = dueTypeField.value;
        const clientDueDate = clientDueType === 'date' ? dueDateField.value : '';
        const detailPlan = getDetailProcessPlan();
        const detailPlanStats = getDetailProcessPlanStats(detailPlan);
        if (detailPlanStats.hasInvalidRange) {
            alert('종료일이 시작일보다 빠른 공정이 있습니다. 수정 후 저장해 주세요.');
            return;
        }

        target.client = document.getElementById('detail-client').value.trim();
        target.category = document.getElementById('detail-category').value;
        target.title = document.getElementById('detail-title').value.trim();
        target.description = document.getElementById('detail-description').value;
        target.clientDueType = clientDueType;
        target.clientDueDate = clientDueDate;
        target.processPlan = detailPlan;
        target.processDueDate = detailPlanStats.finalDueDate || '';
        target.status = normalizeStatus(document.getElementById('detail-status').value);
        target.completedAt = document.getElementById('detail-completed-at').value || '';
        const completedFile = completedFileInput.files && completedFileInput.files[0] ? completedFileInput.files[0] : null;
        const existingCompletedFile = getCompletedFile(target.id);
        if (isCompletedStatus(target.status) && !target.completedAt) {
            target.completedAt = new Date().toISOString().split('T')[0];
            document.getElementById('detail-completed-at').value = target.completedAt;
        }
        if (isCompletedStatus(target.status) && completedFile) {
            if (!isPptFile(completedFile)) {
                alert('PPT/PPTX 파일만 업로드할 수 있습니다.');
                return;
            }
            if (completedFile.size > 4 * 1024 * 1024) {
                alert('파일 용량은 4MB 이하만 업로드할 수 있습니다.');
                return;
            }
            const dataUrl = await readFileAsDataUrl(completedFile);
            try {
                setCompletedFile(target.id, {
                    name: completedFile.name,
                    type: completedFile.type || '',
                    size: completedFile.size,
                    dataUrl,
                    uploadedAt: new Date().toISOString()
                });
            } catch (error) {
                alert('파일 저장에 실패했습니다. 브라우저 저장 공간을 확인해 주세요.');
                return;
            }
        }
        if (isCompletedStatus(target.status) && !completedFile && !existingCompletedFile) {
            // 완료 처리 시점에 파일이 없어도 저장은 허용하되 사용자에게 안내한다.
            saveStatus.textContent = '완료 처리되었습니다. 필요하면 PPT를 추가 업로드해 주세요.';
        }
        if (!isCompletedStatus(target.status)) {
            target.completedAt = '';
            removeCompletedFile(target.id);
            clearCompletionOverride(rowKey || target.rowKey || buildRequestRowKey(target));
        } else {
            setCompletionOverride(rowKey || target.rowKey || buildRequestRowKey(target), target.completedAt);
        }
        const shouldOpenCompletedTab = isCompletedStatus(target.status);
        target.dueDate = target.processDueDate || target.clientDueDate || '';

        localStorage.setItem(STORAGE_KEY, JSON.stringify(requests));
        const targetSnapshot = { ...target };
        saveStatus.textContent = '수정 내용을 저장했습니다.';
        closeRequestDetailModal();
        sessionStorage.setItem(
            NEXT_TAB_AFTER_RELOAD_KEY,
            shouldOpenCompletedTab ? 'completed' : 'dashboard'
        );

        try {
            await withTimeout(updateRequestInGoogleSheets(target), 1200);
            await withTimeout(loadRequestsFromGoogleSheets(), 1200);
            const refreshed = requests.find(r => String(r.id) === String(targetSnapshot.id));
            const shouldKeepLocal =
                !refreshed ||
                normalizeStatus(refreshed.status) !== normalizeStatus(targetSnapshot.status) ||
                formatDateOnly(refreshed.completedAt) !== formatDateOnly(targetSnapshot.completedAt);

            if (shouldKeepLocal) {
                if (refreshed) {
                    Object.assign(refreshed, targetSnapshot);
                } else {
                    requests.push(normalizeRequest(targetSnapshot));
                }
                localStorage.setItem(STORAGE_KEY, JSON.stringify(requests));
            }
        } catch (error) {
            console.warn('구글 스프레드시트 수정 동기화 실패:', error.message);
        }
        window.location.reload();
    });
}

function setRequestDetailReadOnly(readOnly) {
    isDetailReadOnly = !!readOnly;
    const form = document.getElementById('request-detail-form');
    const saveStatus = document.getElementById('detail-save-status');
    const saveButton = form ? form.querySelector('button[type="submit"]') : null;
    if (!form) return;

    const controls = form.querySelectorAll('input, select, textarea, button');
    controls.forEach(control => {
        if (control.id === 'detail-id') return;
        if (isDetailReadOnly && control.dataset.readonlyKeep === 'true') return;
        control.disabled = isDetailReadOnly;
    });

    if (saveStatus) {
        saveStatus.textContent = isDetailReadOnly ? '완료 목록에서는 조회만 가능합니다.' : '';
    }
    if (saveButton) {
        saveButton.style.display = isDetailReadOnly ? 'none' : '';
    }
}

function openRequestDetailModal(requestId, options = {}) {
    const req = findRequestByKeyOrId(requestId, requestId);
    const modal = document.getElementById('request-detail-modal');
    const readOnly = !!options.readOnly;
    if (!req || !modal) return;

    document.getElementById('detail-id').value = req.id;
    modal.dataset.rowKey = req.rowKey || buildRequestRowKey(req);
    document.getElementById('detail-client').value = req.client || '';
    document.getElementById('detail-category').value = req.category || '분석';
    document.getElementById('detail-title').value = req.title || '';
    document.getElementById('detail-description').value = req.description || '';
    document.getElementById('detail-client-due-type').value = req.clientDueType || 'date';
    document.getElementById('detail-client-due-date').value = req.clientDueDate || '';
    document.getElementById('detail-status').value = normalizeStatus(req.status);
    document.getElementById('detail-completed-at').value = req.completedAt ? formatDateOnly(req.completedAt) : '';
    document.getElementById('detail-completed-file').value = '';
    document.getElementById('detail-save-status').textContent = '';

    const dueTypeField = document.getElementById('detail-client-due-type');
    const dueDateField = document.getElementById('detail-client-due-date');
    const isDate = dueTypeField.value === 'date';
    dueDateField.required = isDate;
    dueDateField.classList.toggle('is-hidden', !isDate);
    fillDetailProcessPlanner(req.processPlan || []);
    updateDetailProcessPlanSummary();
    updateDetailCompletedFileUI(req.id);
    setRequestDetailReadOnly(readOnly);

    modal.classList.add('open');
}

function closeRequestDetailModal() {
    const modal = document.getElementById('request-detail-modal');
    if (modal) modal.classList.remove('open');
    if (modal) modal.dataset.rowKey = '';
    setRequestDetailReadOnly(false);
}

function resetDetailProcessPlanner() {
    const stepsWrap = document.getElementById('detail-process-steps');
    if (!stepsWrap) return;
    stepsWrap.innerHTML = '';
    addDetailProcessStep();
    const summary = document.getElementById('detail-process-plan-summary');
    const finalDue = document.getElementById('detail-process-final-due-date');
    summary.classList.remove('warning');
    summary.textContent = '';
    finalDue.textContent = '미정';
}

function fillDetailProcessPlanner(plan) {
    const stepsWrap = document.getElementById('detail-process-steps');
    if (!stepsWrap) return;
    stepsWrap.innerHTML = '';

    if (!Array.isArray(plan) || plan.length === 0) {
        addDetailProcessStep();
        return;
    }
    plan.forEach(step => addDetailProcessStep(step));
}

function addDetailProcessStep(stepData = {}) {
    const stepsWrap = document.getElementById('detail-process-steps');
    if (!stepsWrap) return;
    const row = document.createElement('div');
    row.className = 'detail-process-step-row process-step-row';
    row.innerHTML = `
        <div class="step-index"></div>
        <input type="text" class="step-input detail-step-name" placeholder="예: API 연동 개발" value="${stepData.name || ''}">
        <input type="date" class="step-input detail-step-start" value="${stepData.start || ''}">
        <input type="date" class="step-input detail-step-end" value="${stepData.end || ''}">
        <input type="text" class="step-input detail-step-owner" placeholder="담당자/메모 (선택)" value="${stepData.ownerNote || ''}">
        <button type="button" class="detail-remove-step-btn remove-step-btn">삭제</button>
    `;
    stepsWrap.appendChild(row);
    refreshDetailProcessStepOrder();
}

function refreshDetailProcessStepOrder() {
    document.querySelectorAll('#detail-process-steps .detail-process-step-row').forEach((row, idx) => {
        row.querySelector('.step-index').textContent = `${idx + 1}단계`;
    });
}

function getDetailProcessPlan() {
    const rows = [...document.querySelectorAll('#detail-process-steps .detail-process-step-row')];
    return rows
        .map((row, idx) => ({
            order: idx + 1,
            name: row.querySelector('.detail-step-name').value.trim(),
            start: row.querySelector('.detail-step-start').value,
            end: row.querySelector('.detail-step-end').value,
            ownerNote: row.querySelector('.detail-step-owner').value.trim()
        }))
        .filter(step => step.name || step.start || step.end || step.ownerNote);
}

function getDetailProcessPlanStats(plan = getDetailProcessPlan()) {
    return getProcessPlanStats(plan);
}

function updateDetailProcessPlanSummary() {
    const rows = [...document.querySelectorAll('#detail-process-steps .detail-process-step-row')];
    const summary = document.getElementById('detail-process-plan-summary');
    const finalDue = document.getElementById('detail-process-final-due-date');
    const detailPlan = getDetailProcessPlan();
    const stats = getDetailProcessPlanStats(detailPlan);
    renderDetailProcessTimeline(detailPlan);

    rows.forEach(row => {
        row.classList.remove('invalid');
        const start = row.querySelector('.detail-step-start').value;
        const end = row.querySelector('.detail-step-end').value;
        if (start && end && new Date(end) < new Date(start)) row.classList.add('invalid');
    });

    if (stats.hasInvalidRange) {
        summary.classList.add('warning');
        summary.textContent = '종료일이 시작일보다 빠른 공정이 있습니다.';
        finalDue.textContent = '계산 불가';
        return;
    }

    if (stats.validRanges.length === 0) {
        summary.classList.remove('warning');
        summary.textContent = '공정명을 입력하고 시작일/종료일을 지정하면 요약이 표시됩니다.';
        finalDue.textContent = '미정';
        return;
    }

    summary.classList.remove('warning');
    summary.textContent = `총 ${stats.validRanges.length}개 공정, 전체 ${stats.totalDays}일 일정입니다.`;
    finalDue.textContent = stats.finalDueDate;
}

function renderDetailProcessTimeline(plan = getDetailProcessPlan()) {
    const wrap = document.getElementById('detail-process-timeline');
    if (!wrap) return;

    const normalized = (Array.isArray(plan) ? plan : [])
        .map((step, idx) => {
            const startDate = toDateValue(step.start);
            const endDate = toDateValue(step.end);
            return {
                order: step.order || (idx + 1),
                name: step.name || `${idx + 1}단계`,
                start: step.start,
                end: step.end,
                startDate,
                endDate
            };
        })
        .filter(step => step.startDate && step.endDate && step.endDate >= step.startDate);

    if (normalized.length === 0) {
        wrap.innerHTML = '<div class="detail-timeline-empty">공정 시작일/종료일을 입력하면 달력형 일정 보기가 표시됩니다.</div>';
        return;
    }

    const rangeStart = new Date(Math.min(...normalized.map(step => startOfWeekMonday(step.startDate).getTime())));
    const rangeEnd = new Date(Math.max(...normalized.map(step => endOfWeekMonday(step.endDate).getTime())));
    const weekCount = diffWeeks(rangeStart, rangeEnd) + 1;
    const colsStyle = `grid-template-columns: repeat(${weekCount}, minmax(86px, 1fr));`;

    let weekCells = '';
    for (let i = 0; i < weekCount; i += 1) {
        const weekDate = addDays(rangeStart, i * 7);
        weekCells += `<div class="detail-timeline-week">${getWeekLabel(weekDate)}</div>`;
    }

    let rowsHtml = '';
    normalized.forEach(step => {
        const stepStart = startOfWeekMonday(step.startDate);
        const stepEnd = startOfWeekMonday(step.endDate);
        const startIdx = diffWeeks(rangeStart, stepStart);
        const endIdx = diffWeeks(rangeStart, stepEnd);
        const barStart = Math.max(1, startIdx + 1);
        const barEnd = Math.max(barStart + 1, endIdx + 2);
        const cellHtml = '<div class="detail-timeline-cell"></div>'.repeat(weekCount);

        rowsHtml += `
            <div class="detail-timeline-row">
                <div class="detail-timeline-item">${escapeHtml(String(step.order))}</div>
                <div class="detail-timeline-track" style="${colsStyle}">
                    ${cellHtml}
                    <div class="detail-timeline-bar" style="grid-column: ${barStart} / ${barEnd};">
                        ${escapeHtml(step.name)}
                    </div>
                </div>
            </div>
        `;
    });

    wrap.innerHTML = `
        <div class="detail-timeline-head">
            <div class="detail-timeline-item-head">Item</div>
            <div class="detail-timeline-weeks" style="${colsStyle}">
                ${weekCells}
            </div>
        </div>
        ${rowsHtml}
    `;
}

function initClientDueControls(clientDueTypeField, clientDueDateField, defaultDate) {
    clientDueTypeField.value = 'date';
    clientDueDateField.value = defaultDate;
    clientDueDateField.required = true;
    clientDueDateField.classList.remove('is-hidden');

    if (clientDueTypeField.dataset.bound === 'true') return;
    clientDueTypeField.dataset.bound = 'true';

    clientDueTypeField.addEventListener('change', () => {
        const isDateType = clientDueTypeField.value === 'date';
        clientDueDateField.required = isDateType;
        clientDueDateField.classList.toggle('is-hidden', !isDateType);
        if (!isDateType) clientDueDateField.value = '';
        if (isDateType && !clientDueDateField.value) clientDueDateField.value = defaultDate;
    });
}

// Form Handling
function initForm() {
    const form = document.getElementById('request-form');
    const descriptionField = document.getElementById('description');
    const clientDueTypeField = document.getElementById('clientDueType');
    const clientDueDateField = document.getElementById('clientDueDate');
    const saveStatus = document.getElementById('save-status');
    const submitButton = form.querySelector('button[type="submit"]');

    // Ensure technical detail field remains unlimited even if a maxlength is added later.
    descriptionField.removeAttribute('maxlength');

    // Set default client due date to 3 days from now when date mode is selected.
    const today = new Date();
    const threeDaysLater = new Date(today.setDate(today.getDate() + 3)).toISOString().split('T')[0];
    initClientDueControls(clientDueTypeField, clientDueDateField, threeDaysLater);
    initProcessPlanner();

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const processPlan = getProcessPlan();
        const planStats = getProcessPlanStats(processPlan);
        if (planStats.hasInvalidRange) {
            alert('종료일이 시작일보다 빠른 공정이 있어 등록할 수 없습니다.');
            return;
        }

        const clientDueType = clientDueTypeField.value;
        const clientDueDate = clientDueType === 'date' ? clientDueDateField.value : '';
        if (clientDueType === 'date' && !clientDueDate) {
            alert('고객사 요청 납기(날짜 지정)를 입력해 주세요.');
            return;
        }
        
        const newReq = {
            id: Date.now(),
            client: document.getElementById('clientName').value,
            category: document.getElementById('category').value,
            title: document.getElementById('title').value,
            description: document.getElementById('description').value,
            processPlan,
            clientDueType,
            clientDueDate,
            processDueDate: planStats.finalDueDate || '',
            impact: 3, // Default value as the field is removed from form
            urgency: 3, // Default value as the field is removed from form
            dueDate: planStats.finalDueDate || clientDueDate || '',
            status: 'Pending',
            completedAt: '',
            createdAt: new Date().toISOString().split('T')[0],
            submittedAt: new Date().toISOString()
        };
        saveStatus.textContent = '저장 중입니다...';
        submitButton.disabled = true;

        try {
            await saveRequestToGoogleSheets(newReq);
        } catch (error) {
            saveStatus.textContent = `구글 스프레드시트 저장 실패: ${error.message}`;
            submitButton.disabled = false;
            return;
        }

        try {
            await loadRequestsFromGoogleSheets();
        } catch (error) {
            // Fallback to local update if sheet read-back fails.
            requests.push(normalizeRequest(newReq));
            localStorage.setItem(STORAGE_KEY, JSON.stringify(requests));
        }
        
        form.reset();
        initClientDueControls(clientDueTypeField, clientDueDateField, threeDaysLater);
        resetProcessPlanner();
        updateProcessPlanSummary();
        saveStatus.textContent = '요청이 구글 스프레드시트에 저장되었습니다.';
        submitButton.disabled = false;
        
        // Show success and move to dashboard
        const navBtn = document.querySelector('[data-tab="dashboard"]');
        navBtn.click();
        
        renderApp();
    });
}

function initProcessPlanner() {
    const addBtn = document.getElementById('add-process-step');
    const loadBtn = document.getElementById('load-default-process');
    const clearBtn = document.getElementById('clear-process-steps');
    const stepsWrap = document.getElementById('process-steps');

    addBtn.addEventListener('click', () => {
        addProcessStep();
        updateProcessPlanSummary();
    });

    loadBtn.addEventListener('click', () => {
        stepsWrap.innerHTML = '';
        DEFAULT_PROCESS_STEPS.forEach(name => addProcessStep({ name }));
        updateProcessPlanSummary();
    });

    clearBtn.addEventListener('click', () => {
        resetProcessPlanner();
        updateProcessPlanSummary();
    });

    stepsWrap.addEventListener('click', (e) => {
        if (!e.target.classList.contains('remove-step-btn')) return;
        const row = e.target.closest('.process-step-row');
        if (row) row.remove();
        if (stepsWrap.children.length === 0) addProcessStep();
        refreshProcessStepOrder();
        updateProcessPlanSummary();
    });

    stepsWrap.addEventListener('input', () => {
        updateProcessPlanSummary();
    });
    stepsWrap.addEventListener('change', () => {
        updateProcessPlanSummary();
    });

    addProcessStep();
    updateProcessPlanSummary();
}

function resetProcessPlanner() {
    const stepsWrap = document.getElementById('process-steps');
    stepsWrap.innerHTML = '';
    addProcessStep();
    const summary = document.getElementById('process-plan-summary');
    const processFinalDue = document.getElementById('process-final-due-date');
    summary.classList.remove('warning');
    processFinalDue.textContent = '미정';
}

function addProcessStep(stepData = {}) {
    const stepsWrap = document.getElementById('process-steps');
    const row = document.createElement('div');
    row.className = 'process-step-row';
    row.innerHTML = `
        <div class="step-index"></div>
        <input type="text" class="step-input step-name" placeholder="예: API 연동 개발" value="${stepData.name || ''}">
        <input type="date" class="step-input step-start" value="${stepData.start || ''}">
        <input type="date" class="step-input step-end" value="${stepData.end || ''}">
        <input type="text" class="step-input step-owner" placeholder="담당자/메모 (선택)" value="${stepData.ownerNote || ''}">
        <button type="button" class="remove-step-btn">삭제</button>
    `;
    stepsWrap.appendChild(row);
    refreshProcessStepOrder();
}

function refreshProcessStepOrder() {
    document.querySelectorAll('#process-steps .process-step-row').forEach((row, idx) => {
        const indexCell = row.querySelector('.step-index');
        indexCell.textContent = `${idx + 1}단계`;
    });
}

function getProcessPlan() {
    const rows = [...document.querySelectorAll('#process-steps .process-step-row')];
    return rows
        .map((row, idx) => ({
            order: idx + 1,
            name: row.querySelector('.step-name').value.trim(),
            start: row.querySelector('.step-start').value,
            end: row.querySelector('.step-end').value,
            ownerNote: row.querySelector('.step-owner').value.trim()
        }))
        .filter(step => step.name || step.start || step.end || step.ownerNote);
}

function getProcessPlanStats(plan = getProcessPlan()) {
    const validRanges = [];
    let hasInvalidRange = false;

    plan.forEach(step => {
        if (!step.start || !step.end) return;
        if (new Date(step.end) < new Date(step.start)) {
            hasInvalidRange = true;
            return;
        }
        validRanges.push({ start: step.start, end: step.end });
    });

    if (hasInvalidRange || validRanges.length === 0) {
        return {
            hasInvalidRange,
            validRanges,
            totalDays: 0,
            finalDueDate: ''
        };
    }

    const starts = validRanges.map(r => new Date(r.start));
    const ends = validRanges.map(r => new Date(r.end));
    const minStart = new Date(Math.min(...starts));
    const maxEnd = new Date(Math.max(...ends));
    const totalDays = Math.ceil((maxEnd - minStart) / (1000 * 60 * 60 * 24)) + 1;

    return {
        hasInvalidRange: false,
        validRanges,
        totalDays,
        finalDueDate: maxEnd.toISOString().split('T')[0]
    };
}

function updateProcessPlanSummary() {
    const rows = [...document.querySelectorAll('#process-steps .process-step-row')];
    const summary = document.getElementById('process-plan-summary');
    const processFinalDue = document.getElementById('process-final-due-date');
    const plan = getProcessPlan();
    const stats = getProcessPlanStats(plan);

    rows.forEach(row => {
        row.classList.remove('invalid');
        const start = row.querySelector('.step-start').value;
        const end = row.querySelector('.step-end').value;
        if (start && end && new Date(end) < new Date(start)) {
            row.classList.add('invalid');
        }
    });

    if (stats.hasInvalidRange) {
        summary.classList.add('warning');
        processFinalDue.textContent = '계산 불가';
        summary.textContent = '종료일이 시작일보다 빠른 공정이 있습니다. 일정을 다시 확인해 주세요.';
        return;
    }

    if (stats.validRanges.length === 0) {
        summary.classList.remove('warning');
        processFinalDue.textContent = '미정';
        summary.textContent = '공정명을 입력하고 시작일/종료일을 지정하면 전체 일정 요약이 표시됩니다.';
        return;
    }

    processFinalDue.textContent = stats.finalDueDate;
    summary.classList.remove('warning');
    summary.textContent = `총 ${stats.validRanges.length}개 공정, 전체 ${stats.totalDays}일 일정입니다. 공정은 같은 날짜에 여러 개를 배치할 수 있습니다.`;
}

// Priority Calculation
function calculateTP(req) {
    // Technical Priority Score (Higher is more urgent)
    // Formula: (Impact * 2) + (Urgency * 3) + customer due pressure
    const impact = req.impact || 0;
    const urgency = req.urgency || 0;
    const clientDueType = req.clientDueType || 'undisclosed';
    const today = new Date('2026-03-25');
    let diffDays = 14;

    if (clientDueType === 'asap') {
        diffDays = 0;
    } else if (clientDueType === 'date' && req.clientDueDate) {
        const clientDue = new Date(req.clientDueDate);
        diffDays = Math.max(0, Math.ceil((clientDue - today) / (1000 * 60 * 60 * 24)));
    }

    // Closer customer due date increases priority; ASAP gets extra boost.
    const urgencyScore = (14 - diffDays) * 0.5 + (clientDueType === 'asap' ? 3 : 0);
    const score = (impact * 2) + (urgency * 3) + urgencyScore;
    
    return Math.round(score * 10) / 10;
}

// Rendering Logic
function renderApp() {
    if (currentTab === 'dashboard') {
        renderDashboardTat();
        renderPriorityTable();
    } else if (currentTab === 'requests') {
        renderHistoryList();
    } else if (currentTab === 'calendar') {
        renderCalendar();
    } else if (currentTab === 'completed') {
        renderCompletedTable();
    }
}

function toCalcDate(value) {
    if (!value) return null;
    const raw = formatDateOnly(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const parsed = new Date(`${raw}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function calculateTatDays(req) {
    const start = toCalcDate(req.createdAt);
    const end = toCalcDate(req.completedAt);
    if (!start || !end || end < start) return null;
    return Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
}

function getQuarterInfo(date) {
    const year = date.getFullYear();
    const quarter = Math.floor(date.getMonth() / 3) + 1;
    return { year, quarter, key: `${year} Q${quarter}` };
}

function calcPercentile(sortedValues, percentile) {
    if (!sortedValues.length) return 0;
    const idx = Math.max(0, Math.ceil(sortedValues.length * percentile) - 1);
    return sortedValues[idx];
}

function formatTat(value) {
    return Number.isFinite(value) ? value.toFixed(1) : '0.0';
}

function buildQuarterTatStats() {
    const rows = requests
        .filter(isCompletedArchived)
        .map(req => {
            const completedDate = toCalcDate(req.completedAt);
            const tat = calculateTatDays(req);
            if (!completedDate || tat === null) return null;
            return { completedDate, tat };
        })
        .filter(Boolean);

    const years = [...new Set(rows.map(item => item.completedDate.getFullYear()))].sort((a, b) => a - b);
    const quarterMap = new Map();
    years.forEach(year => {
        for (let quarter = 1; quarter <= 4; quarter += 1) {
            const key = `${year} Q${quarter}`;
            quarterMap.set(key, {
                key,
                year,
                quarter,
                count: 0,
                totalTat: 0,
                tats: [],
                slaCount: 0
            });
        }
    });

    rows.forEach(item => {
        const { key } = getQuarterInfo(item.completedDate);
        const bucket = quarterMap.get(key);
        if (!bucket) return;
        bucket.count += 1;
        bucket.totalTat += item.tat;
        bucket.tats.push(item.tat);
        if (item.tat <= TARGET_TAT_DAYS) bucket.slaCount += 1;
    });

    return [...quarterMap.values()]
        .map(bucket => {
            const sortedTats = [...bucket.tats].sort((a, b) => a - b);
            const median = calcPercentile(sortedTats, 0.5);
            const p90 = calcPercentile(sortedTats, 0.9);
            const avg = bucket.count > 0 ? (bucket.totalTat / bucket.count) : 0;
            const slaRate = bucket.count > 0 ? ((bucket.slaCount / bucket.count) * 100) : 0;
            return { ...bucket, avg, median, p90, slaRate };
        })
        .sort((a, b) => {
            if (a.year !== b.year) return a.year - b.year;
            return a.quarter - b.quarter;
        });
}

function renderDashboardTat() {
    const totalEl = document.querySelector('#tat-total-card .count');
    const avgEl = document.querySelector('#tat-avg-card .count');
    const slaEl = document.querySelector('#tat-sla-card .count');
    const tbody = document.querySelector('#tat-quarter-table tbody');
    if (!totalEl || !avgEl || !slaEl || !tbody) return;

    const rows = buildQuarterTatStats();
    const allTats = rows.flatMap(row => row.tats);
    const overallAvg = allTats.length ? allTats.reduce((a, b) => a + b, 0) / allTats.length : 0;
    const overallSla = allTats.length
        ? (allTats.filter(v => v <= TARGET_TAT_DAYS).length / allTats.length) * 100
        : 0;

    totalEl.textContent = String(allTats.length);
    avgEl.textContent = formatTat(overallAvg);
    slaEl.textContent = `${overallSla.toFixed(1)}%`;

    tbody.innerHTML = '';
    if (rows.length === 0) {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td colspan="6" style="color:#666;">완료 데이터가 없어 분기 TAT를 계산할 수 없습니다.</td>';
        tbody.appendChild(tr);
        return;
    }

    rows.forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${row.key}</td>
            <td>${row.count}</td>
            <td>${formatTat(row.avg)}</td>
            <td>${formatTat(row.median)}</td>
            <td>${formatTat(row.p90)}</td>
            <td>${row.slaRate.toFixed(1)}%</td>
        `;
        tbody.appendChild(tr);
    });
}

function initTatPptExport() {
    const exportBtn = document.getElementById('export-tat-ppt');
    if (!exportBtn || exportBtn.dataset.bound === 'true') return;
    exportBtn.dataset.bound = 'true';
    exportBtn.addEventListener('click', exportTatPptReport);
}

function getTatOverviewStats(rows) {
    const allTats = rows.flatMap(row => row.tats || []);
    const total = allTats.length;
    const avg = total > 0 ? (allTats.reduce((sum, value) => sum + value, 0) / total) : 0;
    const sla = total > 0
        ? ((allTats.filter(value => value <= TARGET_TAT_DAYS).length / total) * 100)
        : 0;
    return { total, avg, sla };
}

function getTatDetailRows() {
    return requests
        .filter(isCompletedArchived)
        .map(req => {
            const createdDate = formatDateOnly(req.createdAt);
            const completedDate = formatDateOnly(req.completedAt);
            const tat = calculateTatDays(req);
            if (!createdDate || !completedDate || tat === null) return null;
            return {
                client: req.client || '-',
                title: req.title || '-',
                createdDate,
                completedDate,
                tat
            };
        })
        .filter(Boolean)
        .sort((a, b) => new Date(b.completedDate).getTime() - new Date(a.completedDate).getTime());
}

async function exportTatPptReport() {
    const PptxGenJSRef = window.PptxGenJS;
    if (!PptxGenJSRef) {
        alert('PPT 라이브러리를 불러오지 못했습니다. 인터넷 연결 후 다시 시도해 주세요.');
        return;
    }

    const quarterRows = buildQuarterTatStats();
    const overview = getTatOverviewStats(quarterRows);
    const detailRows = getTatDetailRows();

    const pptx = new PptxGenJSRef();
    pptx.layout = 'LAYOUT_WIDE';
    pptx.author = 'Hansol ECHO';
    pptx.company = 'Hansol';
    pptx.subject = 'TAT Dashboard Report';
    pptx.title = 'TAT Summary Report';

    const today = new Date().toISOString().split('T')[0];

    const cover = pptx.addSlide();
    cover.background = { color: 'F8FAFC' };
    cover.addText('TAT 요약 리포트', { x: 0.6, y: 0.7, w: 9.5, h: 0.6, fontSize: 30, bold: true, color: '0F172A' });
    cover.addText(`생성일: ${today}`, { x: 0.6, y: 1.45, w: 9.5, h: 0.3, fontSize: 13, color: '334155' });
    cover.addText(`완료 건수: ${overview.total}건`, { x: 0.8, y: 2.4, w: 4.0, h: 0.4, fontSize: 18, color: '0F172A', bold: true });
    cover.addText(`평균 TAT: ${formatTat(overview.avg)}일`, { x: 0.8, y: 2.9, w: 4.0, h: 0.4, fontSize: 18, color: '0F172A', bold: true });
    cover.addText(`목표 준수율(${TARGET_TAT_DAYS}일): ${overview.sla.toFixed(1)}%`, { x: 0.8, y: 3.4, w: 6.0, h: 0.4, fontSize: 18, color: '0F172A', bold: true });

    const quarterSlide = pptx.addSlide();
    quarterSlide.background = { color: 'FFFFFF' };
    quarterSlide.addText('분기별 TAT 통계', { x: 0.6, y: 0.45, w: 6.0, h: 0.4, fontSize: 22, bold: true, color: '0F172A' });
    const quarterTableRows = [
        [
            { text: '분기', options: { bold: true } },
            { text: '완료 건수', options: { bold: true } },
            { text: '평균 TAT(일)', options: { bold: true } },
            { text: '중앙값 TAT(일)', options: { bold: true } },
            { text: 'P90 TAT(일)', options: { bold: true } },
            { text: `목표 준수율(${TARGET_TAT_DAYS}일)`, options: { bold: true } }
        ]
    ];

    quarterRows.forEach(row => {
        quarterTableRows.push([
            row.key,
            String(row.count),
            formatTat(row.avg),
            formatTat(row.median),
            formatTat(row.p90),
            `${row.slaRate.toFixed(1)}%`
        ]);
    });

    quarterSlide.addTable(quarterTableRows, {
        x: 0.6,
        y: 1.0,
        w: 12.0,
        fontSize: 10,
        border: { type: 'solid', color: 'CBD5E1', pt: 1 },
        fill: 'F8FAFC',
        color: '0F172A',
        valign: 'middle',
        margin: 0.06
    });

    const detailHeader = [
        { text: '고객', options: { bold: true } },
        { text: '요청 제목', options: { bold: true } },
        { text: '작성일', options: { bold: true } },
        { text: '완료일', options: { bold: true } },
        { text: 'TAT(일)', options: { bold: true } }
    ];
    const rowsPerSlide = 18;
    const detailChunks = detailRows.length
        ? Array.from({ length: Math.ceil(detailRows.length / rowsPerSlide) }, (_, idx) =>
            detailRows.slice(idx * rowsPerSlide, (idx + 1) * rowsPerSlide))
        : [[]];

    detailChunks.forEach((chunk, idx) => {
        const detailSlide = pptx.addSlide();
        detailSlide.background = { color: 'FFFFFF' };
        detailSlide.addText(
            `완료 건 전체 TAT 상세${detailChunks.length > 1 ? ` (${idx + 1}/${detailChunks.length})` : ''}`,
            { x: 0.6, y: 0.45, w: 8.0, h: 0.4, fontSize: 22, bold: true, color: '0F172A' }
        );

        const detailTableRows = [[...detailHeader]];
        if (chunk.length === 0) {
            detailTableRows.push(['-', '완료 데이터가 없습니다.', '-', '-', '-']);
        } else {
            chunk.forEach(row => {
                detailTableRows.push([
                    row.client,
                    row.title,
                    row.createdDate,
                    row.completedDate,
                    String(row.tat)
                ]);
            });
        }

        detailSlide.addTable(detailTableRows, {
            x: 0.6,
            y: 1.0,
            w: 12.0,
            fontSize: 10,
            border: { type: 'solid', color: 'CBD5E1', pt: 1 },
            fill: 'FFFFFF',
            color: '0F172A',
            valign: 'middle',
            margin: 0.06
        });
    });

    await pptx.writeFile({ fileName: `TAT_Report_${today}.pptx` });
}

function renderPriorityTable() {
    const tbody = document.querySelector('#priority-table tbody');
    tbody.innerHTML = '';

    // 수동 우선순위(긴급/높음/일반) 우선, 그 다음 TP 내림차순.
    const sorted = [...getDashboardRequests()]
        .map(req => {
            const manualPriority = getManualPriority(req.id);
            return {
                ...req,
                tp: calculateTP(req),
                manualPriority,
                manualPriorityRank: getManualPriorityRank(manualPriority)
            };
        })
        .sort((a, b) => {
            if (b.manualPriorityRank !== a.manualPriorityRank) {
                return b.manualPriorityRank - a.manualPriorityRank;
            }
            return b.tp - a.tp;
        });

    sorted.forEach((req, idx) => {
        const tr = document.createElement('tr');
        const clientDueLabel = getClientDueLabel(req);
        const processDueLabel = formatDateOnly(req.processDueDate);
        const statusLabel = getStatusLabelKo(req.status);
        const statusClass = getStatusClass(req.status);

        tr.innerHTML = `
            <td>${idx + 1}</td>
            <td>
                <button type="button" class="req-link" data-id="${req.id}" data-key="${escapeHtml(req.rowKey || buildRequestRowKey(req))}">
                    <div class="req-client">${req.client}</div>
                    <div class="req-title">${req.title}</div>
                </button>
            </td>
            <td><span style="font-size: 0.8rem; border: 1px solid #ddd; padding: 1px 6px;">${req.category}</span></td>
            <td>
                <select class="manual-priority-select" data-id="${req.id}" style="font-size: 0.8rem; padding: 4px 6px;">
                    <option value="urgent" ${req.manualPriority === 'urgent' ? 'selected' : ''}>긴급</option>
                    <option value="high" ${req.manualPriority === 'high' ? 'selected' : ''}>높음</option>
                    <option value="normal" ${req.manualPriority === 'normal' ? 'selected' : ''}>일반</option>
                </select>
            </td>
            <td class="due-cell">
                <div class="due-item due-client">
                    <span class="due-label">고객 요청</span>
                    <span class="due-value">${clientDueLabel}</span>
                </div>
                <div class="due-item due-process">
                    <span class="due-label">공정 납기</span>
                    <span class="due-value">${processDueLabel}</span>
                </div>
            </td>
            <td><span class="status-badge ${statusClass}">${statusLabel}</span></td>
        `;
        tbody.appendChild(tr);
    });
}

function renderCompletedTable() {
    const tbody = document.querySelector('#completed-table tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const completedList = requests
        .filter(isCompletedArchived)
        .sort((a, b) => {
            const aTime = new Date(a.createdAt || a.submittedAt || 0).getTime();
            const bTime = new Date(b.createdAt || b.submittedAt || 0).getTime();
            return bTime - aTime;
        });

    completedList.forEach((req, idx) => {
        const completedDate = formatDateOnly(req.completedAt || req.createdAt);
        const completedFile = getCompletedFile(req.id);
        const fileCell = completedFile
            ? `<button type="button" class="mini-btn secondary completed-file-download" data-id="${req.id}">다운로드</button>`
            : '<span style="font-size: 0.8rem; color: #999;">없음</span>';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${idx + 1}</td>
            <td>
                <button type="button" class="req-link" data-id="${req.id}" data-key="${escapeHtml(req.rowKey || buildRequestRowKey(req))}">
                    <div class="req-client">${req.client}</div>
                    <div class="req-title">${req.title}</div>
                </button>
            </td>
            <td><span style="font-size: 0.8rem; border: 1px solid #ddd; padding: 1px 6px;">${req.category}</span></td>
            <td>${formatDateOnly(req.createdAt)}</td>
            <td>${completedDate}</td>
            <td>${fileCell}</td>
            <td><span class="status-badge status-completed">완료</span></td>
        `;
        tbody.appendChild(tr);
    });
}

function renderHistoryList() {
    const list = document.getElementById('history-list');
    if (!list) return;
    list.innerHTML = '';
    
    const sorted = [...requests].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    
    sorted.slice(0, 10).forEach(req => {
        const li = document.createElement('li');
        li.innerHTML = `
            <div class="history-item-top">
                <span class="history-client">${req.client}</span>
                <span class="history-date">${req.createdAt}</span>
            </div>
            <div class="history-title">${req.title}</div>
        `;
        list.appendChild(li);
    });
}

// Calendar Navigation
function initCalendarNav() {
    document.getElementById('prev-month').addEventListener('click', () => {
        currentDate.setMonth(currentDate.getMonth() - 1);
        renderCalendar();
    });
    document.getElementById('next-month').addEventListener('click', () => {
        currentDate.setMonth(currentDate.getMonth() + 1);
        renderCalendar();
    });
}

function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    const title = document.getElementById('current-month-year');
    
    grid.innerHTML = '';
    
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    
    title.textContent = `${year}년 ${month + 1}월`;

    // Day Headers
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    days.forEach(day => {
        const d = document.createElement('div');
        d.className = 'cal-head-cell';
        d.textContent = day;
        grid.appendChild(d);
    });

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    // Fill Prev Month dates
    for (let i = firstDay - 1; i >= 0; i--) {
        const cell = createCalCell(daysInPrevMonth - i, true);
        grid.appendChild(cell);
    }

    // Fill Current Month dates
    const todayStr = '2026-03-25'; // Simulated today
    for (let i = 1; i <= daysInMonth; i++) {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
        const isToday = dateStr === todayStr;
        const cell = createCalCell(i, false, isToday, dateStr);
        grid.appendChild(cell);
    }

    // Fill Next Month dates
    const remaining = 42 - (firstDay + daysInMonth);
    for (let i = 1; i <= remaining; i++) {
        const cell = createCalCell(i, true);
        grid.appendChild(cell);
    }
}

function createCalCell(num, isOtherMonth, isToday, dateStr) {
    const div = document.createElement('div');
    div.className = `cal-day-cell ${isOtherMonth ? 'other-month' : ''} ${isToday ? 'today' : ''}`;
    
    div.innerHTML = `<span class="cal-day-num">${num}</span>`;
    
    if (!isOtherMonth) {
        const dayEvents = requests.filter(r => getScheduleDueDate(r) === dateStr);
        if (dayEvents.length > 0) {
            dayEvents.forEach(req => {
                const ev = document.createElement('div');
                const isUrgent = req.urgency >= 5;
                ev.className = `cal-event-item ${isUrgent ? 'urgent' : ''}`;
                ev.textContent = req.title;
                ev.title = `${req.client}: ${req.title} (공정 납기 ${formatDateOnly(getScheduleDueDate(req))})`;
                div.appendChild(ev);
            });
        }
    }
    
    return div;
}

