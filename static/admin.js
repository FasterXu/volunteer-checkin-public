(() => {
  const config = window.SIGNIN_CONFIG;
  const columnCount = 11 + Number(Boolean(config.locationEnabled)) + Number(Boolean(config.credentialEnabled));
  let currentFilter = "all";
  let searchTimer;
  let participantCache = new Map();
  let participantList = [];
  let sortKey = null;
  let sortDirection = "asc";
  let latestLoadRequest = 0;
  const groupSelections = {
    shift: new Set(),
    position: new Set()
  };

  const rows = document.getElementById("participantRows");
  const search = document.getElementById("searchInput");
  const shiftFilter = document.getElementById("shiftFilter");
  const positionFilter = document.getElementById("positionFilter");
  const exportLink = document.getElementById("exportLink");
  const participantDialog = document.getElementById("participantDialog");
  const participantEditForm = document.getElementById("participantEditForm");
  const sidePanel = document.querySelector(".side-panel");
  const desktopSidebar = window.matchMedia("(min-width: 992px)");
  let sidebarLayoutFrame = 0;

  function updateSidePanelHeight() {
    sidebarLayoutFrame = 0;
    if (!sidePanel || !desktopSidebar.matches) {
      sidePanel?.style.removeProperty("--side-panel-max-height");
      return;
    }
    const stickyTop = 16;
    const panelTop = Math.max(stickyTop, sidePanel.getBoundingClientRect().top);
    const availableHeight = Math.max(180, window.innerHeight - panelTop - stickyTop);
    sidePanel.style.setProperty("--side-panel-max-height", `${availableHeight}px`);
  }

  function scheduleSidePanelLayout() {
    if (sidebarLayoutFrame) return;
    sidebarLayoutFrame = window.requestAnimationFrame(updateSidePanelHeight);
  }

  window.addEventListener("resize", scheduleSidePanelLayout);
  window.addEventListener("scroll", scheduleSidePanelLayout, { passive: true });
  desktopSidebar.addEventListener("change", scheduleSidePanelLayout);
  sidePanel?.querySelector(".create-box")?.addEventListener("toggle", scheduleSidePanelLayout);
  scheduleSidePanelLayout();

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    }[char]));
  }

  function formatTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  function phoneLinkMarkup(value) {
    const phone = String(value ?? "").trim();
    if (!phone) return "—";

    const digits = phone.replace(/\D/g, "");
    if (!digits) return escapeHtml(phone);

    const dialNumber = phone.startsWith("+") ? `+${digits}` : digits;
    const safePhone = escapeHtml(phone);
    return `<a class="phone-link" href="tel:${dialNumber}" aria-label="拨打 ${safePhone}">${safePhone}</a>`;
  }

  function updateSummary(summary) {
    document.getElementById("statTotal").textContent = summary.total;
    document.getElementById("statSigned").textContent = summary.signed;
    document.getElementById("statUnsigned").textContent = summary.unsigned;
    document.getElementById("statRate").textContent = `${summary.rate}%`;
    document.getElementById("rateBar").style.width = `${summary.rate}%`;
  }

  function syncGroupOptions(select, groups, kind, label) {
    const selectedValues = groupSelections[kind];
    select.innerHTML = "";
    const promptOption = document.createElement("option");
    promptOption.value = "";
    promptOption.textContent = selectedValues.size
      ? `${label}已选 ${selectedValues.size} 项`
      : `选择${label}筛选`;
    promptOption.disabled = true;
    promptOption.selected = true;
    select.appendChild(promptOption);
    if (selectedValues.size) {
      const clearOption = document.createElement("option");
      clearOption.value = "__clear__";
      clearOption.textContent = `清空全部${label}筛选`;
      select.appendChild(clearOption);
    }
    groups.forEach(group => {
      const option = document.createElement("option");
      option.value = group.value || "__empty__";
      const marker = selectedValues.has(option.value) ? "✓ " : "";
      option.textContent = `${marker}${group.label}（${group.signed}/${group.total}）`;
      select.appendChild(option);
    });
  }

  function renderGroupList(containerId, groups, kind) {
    const container = document.getElementById(containerId);
    if (!groups.length) {
      container.innerHTML = '<div class="group-summary-empty">暂无分组数据</div>';
      return;
    }
    const selectedValues = groupSelections[kind];
    container.innerHTML = groups.map(group => {
      const value = group.value || "__empty__";
      return `
      <button class="group-summary-item ${selectedValues.has(value) ? "active" : ""}" type="button" data-group-kind="${kind}" data-group-value="${escapeHtml(value)}" aria-pressed="${selectedValues.has(value)}">
        <span><strong>${escapeHtml(group.label)}</strong><small>${group.late ? `迟到 ${group.late} 人` : "无迟到"}</small></span>
        <span class="group-attendance"><b>${group.signed}/${group.total}</b><small>${group.rate}%</small></span>
        <i><em style="width:${group.rate}%"></em></i>
      </button>
    `;
    }).join("");
  }

  function updateGroupSelectionControls(kind) {
    const count = groupSelections[kind].size;
    const countLabel = document.getElementById(`${kind}SelectionCount`);
    const clearButton = document.querySelector(`[data-clear-group="${kind}"]`);
    countLabel.textContent = count ? `· 已选 ${count} 项` : "";
    clearButton.hidden = count === 0;
  }

  function updateGroups(groups) {
    syncGroupOptions(shiftFilter, groups.shifts, "shift", "班次");
    syncGroupOptions(positionFilter, groups.positions, "position", "岗位");
    renderGroupList("shiftGroupSummary", groups.shifts, "shift");
    renderGroupList("positionGroupSummary", groups.positions, "position");
    updateGroupSelectionControls("shift");
    updateGroupSelectionControls("position");
  }

  function appendGroupFilters(params) {
    groupSelections.shift.forEach(value => params.append("shift", value));
    groupSelections.position.forEach(value => params.append("position", value));
  }

  function toggleGroupSelection(kind, value) {
    const selectedValues = groupSelections[kind];
    if (selectedValues.has(value)) selectedValues.delete(value);
    else selectedValues.add(value);
  }

  function updateExportLink() {
    const params = new URLSearchParams();
    if (currentFilter !== "all") params.set("status", currentFilter);
    appendGroupFilters(params);
    if (search.value.trim()) params.set("q", search.value.trim());
    const query = params.toString();
    exportLink.href = query ? `${config.exportUrl}?${query}` : config.exportUrl;
  }

  function sortEntries(participants) {
    const entries = participants.map((person, sourceIndex) => ({ person, sourceIndex }));
    if (!sortKey) return entries;

    function valueFor(entry) {
      if (sortKey === "index") return entry.sourceIndex;
      if (sortKey === "source_note") {
        return [entry.person.source, entry.person.note].filter(Boolean).join(" ");
      }
      if (sortKey === "sign_time" || sortKey === "credential_verified_at") {
        return entry.person[sortKey] ? Date.parse(entry.person[sortKey]) : null;
      }
      if (sortKey === "signed_in") return Number(Boolean(entry.person.signed_in));
      return entry.person[sortKey] ?? "";
    }

    entries.sort((left, right) => {
      const leftValue = valueFor(left);
      const rightValue = valueFor(right);
      const leftEmpty = leftValue === "" || leftValue === null || Number.isNaN(leftValue);
      const rightEmpty = rightValue === "" || rightValue === null || Number.isNaN(rightValue);
      if (leftEmpty !== rightEmpty) return leftEmpty ? 1 : -1;

      let comparison = 0;
      if (!leftEmpty) {
        comparison = typeof leftValue === "number"
          ? leftValue - rightValue
          : String(leftValue).localeCompare(String(rightValue), "zh-CN", { numeric: true, sensitivity: "base" });
      }
      if (comparison === 0) comparison = left.sourceIndex - right.sourceIndex;
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return entries;
  }

  function updateSortHeaders() {
    document.querySelectorAll("[data-sort-column]").forEach(header => {
      const active = header.dataset.sortColumn === sortKey;
      header.setAttribute("aria-sort", active ? (sortDirection === "asc" ? "ascending" : "descending") : "none");
      const button = header.querySelector("[data-sort]");
      button.classList.toggle("active", active);
      button.querySelector("span").textContent = active ? (sortDirection === "asc" ? "↑" : "↓") : "↕";
    });
  }

  function locationCheckMarkup(person) {
    if (!person.signed_in) return '<span class="location-check muted">—</span>';
    if (person.location_status === "verified") {
      const distance = person.location_distance == null ? "—" : `${Math.round(person.location_distance)}m`;
      const accuracy = person.location_accuracy == null ? "—" : `精度 ${Math.round(person.location_accuracy)}m`;
      return `<span class="location-check verified">✓ 范围内<small>${distance} · ${accuracy}</small></span>`;
    }
    if (person.location_status === "manual") {
      return '<span class="location-check manual">人工补签</span>';
    }
    return '<span class="location-check muted">未启用</span>';
  }

  function attendanceStatusMarkup(person) {
    if (!person.signed_in) return '<span class="attendance-state muted">—</span>';
    if (person.attendance_status === "late") {
      return '<span class="attendance-state late">! 迟到</span>';
    }
    if (person.attendance_status === "manual") {
      return '<span class="attendance-state manual">◆ 管理员补签</span>';
    }
    return '<span class="attendance-state normal">✓ 正常签到</span>';
  }

  function renderParticipants(participants) {
    participantCache = new Map(participants.map(person => [String(person.id), person]));
    if (!participants.length) {
      rows.innerHTML = `<tr><td colspan="${columnCount}" class="loading-cell">当前筛选条件下没有人员</td></tr>`;
      return;
    }
    rows.innerHTML = sortEntries(participants).map(({ person, sourceIndex }, index) => {
      const signed = Boolean(person.signed_in);
      const rowNumber = sortKey === "index" ? sourceIndex + 1 : index + 1;
      const state = signed
        ? '<span class="check-state signed"><i><span>✓</span></i>已签到</span>'
        : '<span class="check-state unsigned"><i><span>!</span></i>未签到</span>';
      const signAction = signed
        ? `<button class="btn btn-sm btn-outline-danger action-toggle" data-id="${person.id}" data-signed="false">取消</button>`
        : `<button class="btn btn-sm btn-outline-success action-toggle" data-id="${person.id}" data-signed="true">补签</button>`;
      const credentialAction = config.credentialEnabled && signed && person.credential_token
        ? `<a class="btn btn-sm btn-outline-success" href="${config.credentialUrlPattern.replace("TOKEN_PLACEHOLDER", encodeURIComponent(person.credential_token))}" target="_blank" rel="noopener">凭证</a>`
        : "";
      const action = `<div class="record-actions">
        ${signAction}
        ${credentialAction}
        <button class="btn btn-sm btn-outline-secondary action-edit" data-id="${person.id}">修改</button>
        <button class="btn btn-sm btn-outline-danger action-delete" data-id="${person.id}">删除</button>
      </div>`;
      const source = [person.source, person.note].filter(Boolean).map(escapeHtml).join(" · ") || "—";
      return `<tr class="${signed ? "signed-row" : "unsigned-row"} ${person.attendance_status === "late" ? "late-row" : ""}">
        <td>${rowNumber}</td>
        <td class="person-name">${escapeHtml(person.name)}</td>
        <td class="person-id">${escapeHtml(person.identifier)}</td>
        <td>${phoneLinkMarkup(person.phone)}</td>
        <td>${escapeHtml(person.shift || "—")}</td>
        <td>${escapeHtml(person.position || "—")}</td>
        <td>${state}</td>
        <td>${attendanceStatusMarkup(person)}</td>
        <td class="d-none d-sm-table-cell">${formatTime(person.sign_time)}</td>
        ${config.locationEnabled ? `<td>${locationCheckMarkup(person)}</td>` : ""}
        ${config.credentialEnabled ? `<td>${formatTime(person.credential_verified_at)}</td>` : ""}
        <td class="d-none d-lg-table-cell"><div class="source-note">${source}</div></td>
        <td>${action}</td>
      </tr>`;
    }).join("");
  }

  async function loadParticipants(showError = false) {
    const requestId = ++latestLoadRequest;
    const params = new URLSearchParams({
      status: currentFilter,
      q: search.value.trim()
    });
    appendGroupFilters(params);
    try {
      const response = await fetch(`${config.participantsUrl}?${params}`, { headers: { "Accept": "application/json" } });
      if (!response.ok) throw new Error("载入失败");
      const data = await response.json();
      if (requestId !== latestLoadRequest) return;
      updateSummary(data.summary);
      updateGroups(data.groups);
      updateExportLink();
      participantList = data.participants;
      renderParticipants(participantList);
    } catch (error) {
      if (showError && requestId === latestLoadRequest) rows.innerHTML = `<tr><td colspan="${columnCount}" class="loading-cell text-danger">名单载入失败，请刷新页面重试</td></tr>`;
    }
  }

  function applyFilter(filter) {
    currentFilter = filter;
    document.querySelectorAll("[data-filter]").forEach(item => {
      const selected = item.dataset.filter === currentFilter;
      item.classList.toggle("active", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
    updateExportLink();
    loadParticipants(true);
  }

  document.querySelectorAll("[data-filter]").forEach(control => {
    control.addEventListener("click", () => applyFilter(control.dataset.filter));
  });

  document.querySelectorAll('.stat-card[data-filter]').forEach(card => {
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        applyFilter(card.dataset.filter);
      }
    });
  });

  document.querySelectorAll("[data-sort]").forEach(button => {
    button.addEventListener("click", () => {
      const nextKey = button.dataset.sort;
      if (sortKey === nextKey) {
        sortDirection = sortDirection === "asc" ? "desc" : "asc";
      } else {
        sortKey = nextKey;
        sortDirection = "asc";
      }
      updateSortHeaders();
      renderParticipants(participantList);
    });
  });

  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    updateExportLink();
    searchTimer = setTimeout(() => loadParticipants(true), 260);
  });

  [shiftFilter, positionFilter].forEach(select => {
    select.addEventListener("change", () => {
      const kind = select === shiftFilter ? "shift" : "position";
      if (select.value === "__clear__") groupSelections[kind].clear();
      else if (select.value) toggleGroupSelection(kind, select.value);
      select.value = "";
      updateExportLink();
      loadParticipants(true);
    });
  });

  document.querySelector(".group-summary-panel").addEventListener("click", event => {
    const clearButton = event.target.closest("[data-clear-group]");
    if (clearButton) {
      groupSelections[clearButton.dataset.clearGroup].clear();
      updateExportLink();
      loadParticipants(true);
      return;
    }
    const button = event.target.closest("[data-group-kind]");
    if (!button) return;
    toggleGroupSelection(button.dataset.groupKind, button.dataset.groupValue);
    updateExportLink();
    loadParticipants(true);
  });

  rows.addEventListener("click", async event => {
    const button = event.target.closest("button[data-id]");
    if (!button) return;
    const person = participantCache.get(button.dataset.id);
    if (!person) return;

    if (button.classList.contains("action-edit")) {
      document.getElementById("editParticipantId").value = person.id;
      document.getElementById("editParticipantName").value = person.name || "";
      document.getElementById("editParticipantIdentifier").value = person.identifier || "";
      document.getElementById("editParticipantPhone").value = person.phone || "";
      document.getElementById("editParticipantShift").value = person.shift || "";
      document.getElementById("editParticipantPosition").value = person.position || "";
      document.getElementById("editParticipantNote").value = person.note || "";
      document.getElementById("participantEditError").hidden = true;
      participantDialog.showModal();
      return;
    }

    if (button.classList.contains("action-delete")) {
      if (!window.confirm(`确定从本活动名单中删除“${person.name}”吗？\n此操作会同时删除其签到记录，且无法撤销。`)) return;
      button.disabled = true;
      try {
        const url = config.participantUrlPattern.replace(/\/0$/, `/${person.id}`);
        const response = await fetch(url, { method: "DELETE", headers: { "Accept": "application/json" } });
        if (!response.ok) throw new Error("删除失败");
        await loadParticipants(true);
      } catch (error) {
        window.alert("删除失败，请稍后重试。");
        button.disabled = false;
      }
      return;
    }

    if (button.classList.contains("action-toggle")) {
      const signing = button.dataset.signed === "true";
      const note = window.prompt(signing ? "补签备注（可留空）" : "取消签到原因（可留空）", "");
      if (note === null) return;
      button.disabled = true;
      try {
        const url = config.toggleUrlPattern.replace(/\/0\/toggle$/, `/${person.id}/toggle`);
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({ signed: signing, note })
        });
        if (!response.ok) throw new Error("操作失败");
        await loadParticipants(true);
      } catch (error) {
        window.alert("操作失败，请稍后重试。");
        button.disabled = false;
      }
    }
  });

  participantEditForm.addEventListener("submit", async event => {
    event.preventDefault();
    const errorBox = document.getElementById("participantEditError");
    const submitButton = participantEditForm.querySelector('button[type="submit"]');
    const id = document.getElementById("editParticipantId").value;
    const payload = {
      name: document.getElementById("editParticipantName").value.trim(),
      identifier: document.getElementById("editParticipantIdentifier").value.trim(),
      phone: document.getElementById("editParticipantPhone").value.trim(),
      shift: document.getElementById("editParticipantShift").value.trim(),
      position: document.getElementById("editParticipantPosition").value.trim(),
      note: document.getElementById("editParticipantNote").value.trim()
    };
    errorBox.hidden = true;
    submitButton.disabled = true;
    try {
      const url = config.participantUrlPattern.replace(/\/0$/, `/${id}`);
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "修改失败");
      participantDialog.close();
      await loadParticipants(true);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      submitButton.disabled = false;
    }
  });

  function closeParticipantDialog() {
    participantDialog.close();
  }
  document.getElementById("closeParticipantDialog").addEventListener("click", closeParticipantDialog);
  document.getElementById("cancelParticipantEdit").addEventListener("click", closeParticipantDialog);
  participantDialog.addEventListener("click", event => {
    if (event.target === participantDialog) closeParticipantDialog();
  });

  const qrButton = document.getElementById("toggleQr");
  qrButton.addEventListener("click", () => {
    const drawer = document.getElementById("qrDrawer");
    drawer.hidden = !drawer.hidden;
    qrButton.textContent = drawer.hidden ? "▦ 显示签到二维码" : "▦ 收起签到二维码";
  });

  const activityEditButton = document.getElementById("toggleActivityEdit");
  const activityEditDrawer = document.getElementById("activityEditDrawer");
  activityEditButton.addEventListener("click", () => {
    activityEditDrawer.hidden = !activityEditDrawer.hidden;
    activityEditButton.textContent = activityEditDrawer.hidden ? "✎ 修改活动信息" : "✎ 收起修改表单";
  });
  document.getElementById("cancelActivityEdit").addEventListener("click", () => {
    activityEditDrawer.hidden = true;
    activityEditButton.textContent = "✎ 修改活动信息";
  });

  const copyObserverButton = document.getElementById("copyObserverLink");
  copyObserverButton.addEventListener("click", async () => {
    const observerUrl = new URL(copyObserverButton.dataset.url, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(observerUrl);
      const originalText = copyObserverButton.textContent;
      copyObserverButton.textContent = "已复制观察员链接";
      window.setTimeout(() => { copyObserverButton.textContent = originalText; }, 1800);
    } catch (error) {
      window.prompt("请复制观察员链接", observerUrl);
    }
  });

  loadParticipants(true);
  window.setInterval(() => loadParticipants(false), 5000);
})();
